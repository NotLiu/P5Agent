"""
renderer.py

The "environment" for the visual agent: it runs the model's p5.js code in a real
headless browser, lets the sketch draw, screenshots the canvas, and returns the
image as a data URL (plus any runtime errors the sketch threw).

Supports two output modes:
  - Static sketches (no draw() loop): single JPEG screenshot
  - Animated sketches (has draw() loop): animated GIF (multiple frames)

Uses Playwright's SYNC API. That's fine because the whole agent loop runs in a
worker thread (see app/sse.py), not on the async event loop.

The Chromium browser is launched once per worker thread and reused across
renders (a single agent run does 5-15 renders). Playwright's sync objects are
bound to the thread that created them, so the persistent browser is stored in
thread-local state rather than a single shared instance. Per render we only
create and close a page (~50ms) instead of launching a whole browser (~1-2s).
Call ``Renderer.shutdown_thread()`` when a worker thread finishes to release its
browser (see app/sse.py).

One-time setup after `pip install -r requirements.txt`:
    playwright install chromium
"""

from __future__ import annotations

import base64
import contextlib
import io
import os
import re
import signal
import threading
from dataclasses import dataclass, field
from pathlib import Path

from PIL import Image
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError
from playwright.sync_api import sync_playwright

from ..config import CANVAS_SIZE

# Per-thread persistent Playwright + Browser. Sync Playwright objects can only
# be driven from the thread that created them, so we key them by thread.
_thread_local = threading.local()

# Serializes browser launches across worker threads so the /proc diff that
# attributes a Chromium process to *this* launch (see _get_browser) is reliable
# even when several threads launch at once.
_launch_lock = threading.Lock()

_APP_DIR = Path(__file__).resolve().parent.parent

# The pinned p5.js bundle is vendored in the repo (backend/app/static/p5.min.js,
# p5.js v1.9.4) and inlined into the sketch HTML so a render never touches the
# network. Inlining (rather than a <script src>) lets us drop every external
# origin from the CSP and block ALL external network in the route guard below.
# `</script` is escaped so an embedded literal can't prematurely close the inline
# <script>; the current bundle has none, but a future version bump might.
_P5_LIB = (
    (_APP_DIR / "static" / "p5.min.js")
    .read_text(encoding="utf-8")
    .replace("</script", "<\\/script")
)

_TEMPLATE = (_APP_DIR / "templates" / "sketch.html").read_text(encoding="utf-8").replace(
    "/* __P5_LIB__ */", _P5_LIB
)

# Regex patterns to detect a draw() function definition in p5.js code
_DRAW_PATTERNS = re.compile(
    r"""
      (?:function\s+draw\s*\()    # function draw(
    | (?:(?:let|const|var)\s+)?    # optional let/const/var
      draw\s*=\s*                  # draw =
      (?:function\s*\(|\(.*?\)\s*=>)  # function( or ()=>
    """,
    re.VERBOSE,
)

# GIF capture settings. The frame count was halved (20 -> 10) to cut the
# ~2s/render GIF capture latency; judging no longer depends on the GIF (see
# RenderResult.judge_image_data_url), so a shorter display loop is fine.
_GIF_FRAME_COUNT = 10
_GIF_FRAME_INTERVAL_MS = 100
_GIF_MAX_SIZE = 256
_JPEG_QUALITY = 85

# Hard wall-clock ceiling for a single render(), enforced by a watchdog thread
# (see Renderer.render). A sketch with an infinite/blocking loop in setup()
# wedges the page's JS event loop; crucially, Playwright's page.evaluate() has
# NO timeout option and blocks the worker thread forever in that case, and the
# page/browser cannot be closed from another thread ("cannot switch to a
# different thread"). So the only reliable way to un-wedge is to SIGKILL the
# Chromium process tree from a watchdog thread, which makes the blocked call
# raise and lets render() return a graceful timeout RenderResult. Normal
# renders (static ~1s, animated GIF ~3-4s) finish well under this ceiling.
_RENDER_TIMEOUT_MS = 15000

# SSRF / data-exfiltration mitigation: the model-generated sketch is untrusted,
# so the renderer ABORTS every external network request. p5.js is now inlined
# from disk (see _P5_LIB) instead of fetched from a CDN, so there is nothing
# left to allowlist — ALL external network is blocked. Only the local,
# non-network schemes below (about:, data:, blob:) are allowed through the route
# guard. Keep this tuple empty unless a future feature genuinely needs an
# external origin, and audit any addition carefully.
_ALLOWED_RESOURCE_PREFIXES: tuple[str, ...] = ()

# URL schemes that never hit the network (local document, inline data, canvas
# blobs) and are therefore always allowed through the route guard.
_ALLOWED_SCHEMES: tuple[str, ...] = ("about:", "data:", "blob:")


def _has_draw_function(code: str) -> bool:
    """Check if the p5.js code defines a draw() function (heuristic)."""
    return _DRAW_PATTERNS.search(code) is not None


def _main_browser_pids() -> set[int]:
    """PIDs of top-level Chromium *browser* processes (Linux /proc).

    The browser process is the one launched with ``--remote-debugging-pipe`` and
    no ``--type=`` (helpers/zygotes/renderers/gpu all carry ``--type=``). Used to
    attribute a freshly launched Chromium to this thread so the watchdog can kill
    exactly that browser. Returns an empty set on non-Linux (no /proc), where the
    watchdog kill is a best-effort no-op."""
    pids: set[int] = set()
    try:
        entries = os.listdir("/proc")
    except OSError:
        return pids
    for entry in entries:
        if not entry.isdigit():
            continue
        try:
            with open(f"/proc/{entry}/cmdline", "rb") as fh:
                parts = fh.read().split(b"\0")
        except OSError:
            continue
        if not parts or not parts[0] or b"chrome" not in parts[0].lower():
            continue
        if b"--remote-debugging-pipe" in b" ".join(parts) and not any(
            p.startswith(b"--type=") for p in parts
        ):
            pids.add(int(entry))
    return pids


def _process_descendants(root: int) -> list[int]:
    """All descendant PIDs of ``root`` (Linux /proc), so the whole Chromium tree
    can be killed and no renderer is left spinning at 100% CPU."""
    children: dict[int, list[int]] = {}
    try:
        entries = os.listdir("/proc")
    except OSError:
        return []
    for entry in entries:
        if not entry.isdigit():
            continue
        try:
            with open(f"/proc/{entry}/stat", "rb") as fh:
                # comm may contain spaces/parens; PPID is the field after the
                # final ')'.
                ppid = int(fh.read().rsplit(b")", 1)[1].split()[1])
        except (OSError, IndexError, ValueError):
            continue
        children.setdefault(ppid, []).append(int(entry))
    out: list[int] = []
    stack = [root]
    while stack:
        for child in children.get(stack.pop(), []):
            out.append(child)
            stack.append(child)
    return out


def _kill_process_tree(pids: set[int]) -> None:
    """SIGKILL each browser PID and all of its descendants. Best effort: missing
    or already-dead processes are ignored."""
    for pid in pids:
        for descendant in _process_descendants(pid):
            with contextlib.suppress(OSError):
                os.kill(descendant, signal.SIGKILL)
        with contextlib.suppress(OSError):
            os.kill(pid, signal.SIGKILL)


@dataclass
class RenderResult:
    """What the environment observed after running the sketch."""

    image_data_url: str | None  # data URL of the canvas, or None if nothing rendered
    errors: list[str] = field(default_factory=list)
    is_animated: bool = False
    # Full-resolution still (JPEG) of a representative frame, used by the vision
    # evaluator so animated sketches are judged at the SAME fidelity as static
    # ones (a 512px JPEG) instead of from a downscaled GIF whose later frames the
    # model usually cannot perceive. None for static sketches, where the
    # evaluator falls back to image_data_url (already a full-res JPEG).
    judge_image_data_url: str | None = None

    @property
    def ok(self) -> bool:
        return self.image_data_url is not None and not self.errors

    @property
    def eval_image_data_url(self) -> str | None:
        """Image the evaluator should judge: the full-res still when present
        (animated sketches), otherwise the display image (static sketches)."""
        return self.judge_image_data_url or self.image_data_url


class Renderer:
    def __init__(
        self,
        canvas_size: int = CANVAS_SIZE,
        settle_ms: int = 600,
        timeout_ms: int = _RENDER_TIMEOUT_MS,
    ) -> None:
        self.canvas_size = canvas_size
        self.settle_ms = settle_ms
        self.timeout_ms = timeout_ms

    @staticmethod
    def _get_browser():  # type: ignore[no-untyped-def]
        """Return this thread's persistent Chromium, launching it on first use
        (or relaunching if it crashed/disconnected)."""
        browser = getattr(_thread_local, "browser", None)
        if browser is not None and browser.is_connected():
            return browser

        # The previous browser disconnected/was killed by the watchdog; stop its
        # stale Playwright driver before relaunching so it doesn't leak.
        old_pw = getattr(_thread_local, "playwright", None)
        if old_pw is not None:
            with contextlib.suppress(Exception):
                old_pw.stop()
            _thread_local.playwright = None

        # Serialize launches so the before/after /proc diff attributes exactly
        # the Chromium process this thread just spawned (used by the watchdog).
        with _launch_lock:
            before = _main_browser_pids()
            pw = sync_playwright().start()
            # --no-sandbox is required because the deployed container runs as
            # root (see Dockerfile — no USER directive); Chromium refuses to
            # start its setuid/namespace sandbox as root. Re-enabling the sandbox
            # would mean adding a non-root user to the image, which risks
            # breaking the Railway deploy, so we keep --no-sandbox and instead
            # contain the untrusted sketch with: (1) a strict CSP in sketch.html,
            # (2) page.route network blocking, and (3) the watchdog render
            # timeout below. --disable-dev-shm-usage avoids /dev/shm exhaustion
            # in the small container.
            browser = pw.chromium.launch(args=["--no-sandbox", "--disable-dev-shm-usage"])
            _thread_local.browser_pids = _main_browser_pids() - before
        _thread_local.playwright = pw
        _thread_local.browser = browser
        return browser

    @staticmethod
    def _block_network(page) -> None:  # type: ignore[no-untyped-def]
        """Abort every external request the untrusted sketch makes; only local
        about:/data:/blob: resources are allowed through (p5.js is inlined, so
        nothing external is needed). This is the real SSRF / exfiltration
        mitigation — without it the sketch could fetch internal endpoints or POST
        canvas data anywhere."""

        def _guard(route):  # type: ignore[no-untyped-def]
            url = route.request.url
            if url.startswith(_ALLOWED_SCHEMES) or url.startswith(_ALLOWED_RESOURCE_PREFIXES):
                route.continue_()
            else:
                route.abort()

        page.route("**/*", _guard)

    @staticmethod
    def shutdown_thread() -> None:
        """Close the calling thread's persistent browser, if any. Call this when
        a worker thread is about to exit so Chromium doesn't leak."""
        browser = getattr(_thread_local, "browser", None)
        if browser is not None:
            try:
                browser.close()
            except Exception:
                pass
            _thread_local.browser = None
        pw = getattr(_thread_local, "playwright", None)
        if pw is not None:
            try:
                pw.stop()
            except Exception:
                pass
            _thread_local.playwright = None
        _thread_local.browser_pids = set()

    def render(self, code: str, capture_animation: bool = True) -> RenderResult:
        """Run `code` as a p5.js sketch and return an image.

        Static sketches produce a JPEG; animated sketches produce an animated GIF
        (when *capture_animation* is True, otherwise animated sketches also get a
        single JPEG for speed).
        """
        html = _TEMPLATE.replace("/* __SKETCH__ */", code)
        has_draw = _has_draw_function(code)

        browser = self._get_browser()
        page = browser.new_page(viewport={"width": self.canvas_size, "height": self.canvas_size})
        page.set_default_timeout(self.timeout_ms)
        page.set_default_navigation_timeout(self.timeout_ms)
        self._block_network(page)

        # Watchdog: page.evaluate() has no timeout and blocks forever if the
        # sketch wedges the JS loop, and Playwright objects can't be touched from
        # another thread. So a separate thread SIGKILLs this browser's Chromium
        # process tree once the deadline passes; that makes the blocked call
        # raise PlaywrightError, which we turn into a timeout RenderResult below.
        # pids are read here (on the owning thread) and captured by the closure.
        pids = set(getattr(_thread_local, "browser_pids", set()))
        finished = threading.Event()
        timed_out = threading.Event()

        def _watchdog() -> None:
            if finished.wait(self.timeout_ms / 1000.0):
                return  # render completed in time
            timed_out.set()
            _kill_process_tree(pids)

        watcher = threading.Thread(target=_watchdog, daemon=True)
        watcher.start()
        try:
            return self._render_on_page(page, html, has_draw, capture_animation)
        except (PlaywrightTimeoutError, PlaywrightError):
            # A wedged sketch (e.g. while(true) in setup()) is killed by the
            # watchdog, which surfaces here as a closed-target error. Report it
            # as a graceful timeout instead of propagating.
            msg = (
                f"Render timed out after {self.timeout_ms} ms "
                "(possible infinite or blocking loop in the sketch)."
                if timed_out.is_set()
                else "Render failed: the browser page closed unexpectedly."
            )
            return RenderResult(image_data_url=None, errors=[msg])
        finally:
            finished.set()
            watcher.join(timeout=1.0)
            with contextlib.suppress(Exception):
                page.close()
            if timed_out.is_set():
                # The browser was killed; drop the dead handle + stale pids so
                # the next render() relaunches a fresh Chromium.
                _thread_local.browser = None
                _thread_local.browser_pids = set()

    def _render_on_page(  # type: ignore[no-untyped-def]
        self, page, html: str, has_draw: bool, capture_animation: bool
    ) -> RenderResult:
        page.set_content(html, wait_until="networkidle", timeout=self.timeout_ms)
        try:
            page.wait_for_function("window.__ready === true", timeout=5000)
        except PlaywrightTimeoutError:
            pass

        page.wait_for_timeout(self.settle_ms)

        errors: list[str] = page.evaluate("window.__errors || []")

        canvas = page.query_selector("canvas")
        if canvas is None:
            errors = errors or ["No <canvas> was created -- did setup() call createCanvas()?"]
            return RenderResult(image_data_url=None, errors=errors)

        animated = False
        if has_draw and capture_animation:
            animated = self._detect_animation(page)

        if animated:
            return self._capture_gif(page, canvas, errors)
        else:
            return self._capture_jpeg(canvas, errors)

    @staticmethod
    def _detect_animation(page) -> bool:  # type: ignore[no-untyped-def]
        """Compare two canvas snapshots ~200ms apart to detect pixel changes."""
        js = """
        () => {
            const c = document.querySelector('canvas');
            if (!c) return false;
            const snap1 = c.toDataURL('image/png');
            return new Promise(resolve => {
                setTimeout(() => {
                    const snap2 = c.toDataURL('image/png');
                    resolve(snap1 !== snap2);
                }, 200);
            });
        }
        """
        try:
            return bool(page.evaluate(js))
        except Exception:
            return False

    def _capture_jpeg(self, canvas, errors: list[str]) -> RenderResult:  # type: ignore[no-untyped-def]
        """Screenshot the canvas and return a JPEG data URL."""
        png_bytes = canvas.screenshot()
        img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=_JPEG_QUALITY)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return RenderResult(
            image_data_url=f"data:image/jpeg;base64,{b64}",
            errors=errors,
            is_animated=False,
        )

    def _capture_gif(self, page, canvas, errors: list[str]) -> RenderResult:  # type: ignore[no-untyped-def]
        """Capture multiple frames and assemble an animated GIF for display, plus
        a full-resolution still for the evaluator to judge.

        The first screenshot is kept at full resolution and encoded as a JPEG
        (``judge_image_data_url``) so animated sketches are evaluated at the same
        fidelity as static ones; the GIF, downscaled to ``_GIF_MAX_SIZE``, is only
        for the live UI.
        """
        full_res_frames: list[Image.Image] = []
        for _ in range(_GIF_FRAME_COUNT):
            png_bytes = canvas.screenshot()
            full_res_frames.append(Image.open(io.BytesIO(png_bytes)).convert("RGB"))
            page.wait_for_timeout(_GIF_FRAME_INTERVAL_MS)

        if not full_res_frames:
            return self._capture_jpeg(canvas, errors)

        # Full-resolution still for the judge (first frame, same encoding as the
        # static path so judging fidelity is consistent across sketch types).
        judge_buf = io.BytesIO()
        full_res_frames[0].save(judge_buf, format="JPEG", quality=_JPEG_QUALITY)
        judge_b64 = base64.b64encode(judge_buf.getvalue()).decode("ascii")
        judge_url = f"data:image/jpeg;base64,{judge_b64}"

        # Downscale frames for the display GIF.
        small_frames: list[Image.Image] = []
        for frame in full_res_frames:
            small = frame.copy()
            if small.width > _GIF_MAX_SIZE or small.height > _GIF_MAX_SIZE:
                small.thumbnail((_GIF_MAX_SIZE, _GIF_MAX_SIZE), Image.LANCZOS)
            small_frames.append(small)

        # Build a global palette from all frames combined so every frame
        # maps to the same color table — eliminates palette-flicker artifacts.
        w, h = small_frames[0].size
        combined = Image.new("RGB", (w, h * len(small_frames)))
        for i, f in enumerate(small_frames):
            combined.paste(f, (0, i * h))
        global_palette_img = combined.quantize(colors=256, method=Image.Quantize.MEDIANCUT)
        palette_frames = [
            f.quantize(palette=global_palette_img, dither=Image.Dither.NONE)
            for f in small_frames
        ]

        buf = io.BytesIO()
        palette_frames[0].save(
            buf,
            format="GIF",
            save_all=True,
            append_images=palette_frames[1:],
            duration=_GIF_FRAME_INTERVAL_MS,
            loop=0,
        )

        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return RenderResult(
            image_data_url=f"data:image/gif;base64,{b64}",
            errors=errors,
            is_animated=True,
            judge_image_data_url=judge_url,
        )
