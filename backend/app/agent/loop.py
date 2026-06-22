"""
loop.py  —  *** YOUR IMPLEMENTATION (the agent's control loop) ***

This is the heart of Phase 2 and the direct sequel to your CLI lab's run_agent.
Instead of printing, this loop YIELDS StageEvent objects; the SSE plumbing
(app/sse.py) streams each one to the browser, where your React state machine
renders it live.

Same loop you already know:

    generate code  ->  render  ->  evaluate (error + feedback)  ->  revise  ->  ...
    stop when error <= threshold (converged) or attempts run out (max_loops)

The collaborators are injected for you (already constructed in app/main.py):
  - self.code_generator : .generate(prompt) and .revise(prompt, code, feedback, img)
  - self.renderer       : .render(code) -> RenderResult(image_data_url, errors, ok)
  - self.evaluator      : .evaluate(prompt, image_data_url) -> EvalResult(error, similarity, feedback, tokens)

-----------------------------------------------------------------------------
WHAT TO EMIT (map each step to a StageEvent — same names as the frontend)
-----------------------------------------------------------------------------
  GENERATE_CODE  iteration=0   payload.code=<initial code>           tokens=<total>
  RENDER         iteration=i   payload.render=<data url>             tokens=<total>
  COMPARE        iteration=i   error=<e> similarity=<s>              tokens=<total>
                               payload.message=<evaluator feedback>
  REVISE         iteration=i   payload.code=<revised code>           tokens=<total>
  DONE           iteration=i   status="converged" | "max_loops"     tokens=<total>
                               error=<final error>

`tokens` is CUMULATIVE — keep a running total and add the tokens returned by each
code_generator / evaluator call (RenderResult has no token cost).

NOTE: prompt_only mode skips GENERATE_IMAGE entirely (no target image). Phase 3
will add image_grounded mode (Flux + CLIP) on top of this same loop.
"""

from __future__ import annotations

import logging
import queue
import threading
from typing import Iterator

from ..config import HARD_CAP, REVISE_FROM_BEST, REVISE_WITH_IMAGE, REVISION_EXTRA
from ..providers import clip_metric
from ..providers.code_generator import CodeGenerator
from ..providers.evaluator import Evaluator
from ..providers.image_search import ImageSearcher
from ..providers.renderer import Renderer
from ..schemas import StageEvent, StagePayload

logger = logging.getLogger(__name__)


class AgentLoop:
    def __init__(
        self,
        prompt: str,
        model: str,
        mode: str,
        code_generator: CodeGenerator,
        renderer: Renderer,
        evaluator: Evaluator,
        max_loops: int,
        error_threshold: float,
        image_searcher: ImageSearcher | None = None,
        provided_target_image: str | None = None,
        seed_code: str | None = None,
        base_prompt: str | None = None,
    ) -> None:
        self.prompt = prompt
        self.model = model
        self.mode = mode
        self.code_generator = code_generator
        self.renderer = renderer
        self.evaluator = evaluator
        self.max_loops = max_loops
        self.error_threshold = error_threshold
        self.image_searcher = image_searcher
        self.provided_target_image = provided_target_image
        # Continuation: when seed_code is set, skip the cold initial codegen and
        # continue from a finished sketch. base_prompt carries the prior sketch
        # description (original + accumulated revisions); it is combined with the
        # new `prompt` to form the evolved goal the evaluator/actor work toward,
        # and `prompt` is also applied as the revision directive on the first
        # REVISE.
        self.seed_code = seed_code
        self.base_prompt = base_prompt

    def run(
        self,
        message_queue: queue.Queue[str] | None = None,
        pause_event: threading.Event | None = None,
        stop_event: threading.Event | None = None,
    ) -> Iterator[StageEvent]:
        """Drive the agent, yielding a StageEvent at each step."""
        total_tokens = 0
        target_image: str | None = None
        code: str | None = None
        error = 1.0
        last_iteration = 0

        # Continuation: judge + revise against the EVOLVED intent — the original
        # sketch description (base_prompt, which accumulates prior revisions)
        # combined with the new `prompt` — so additive edits (e.g. "add a sun")
        # aren't scored as clutter against the original prompt and reverted.
        seeded = self.seed_code is not None
        if seeded and self.base_prompt:
            goal_prompt = f"{self.base_prompt}\n{self.prompt}"
        else:
            goal_prompt = self.base_prompt if self.base_prompt else self.prompt
        # The revision directive to apply on the first REVISE (only when a
        # distinct original intent is supplied alongside the seed).
        pending_instruction: str | None = (
            self.prompt if (seeded and self.base_prompt) else None
        )

        # --- best-so-far tracking ---
        # The judge oscillates, so the LAST iteration can be WORSE than an earlier
        # one. Track the lowest-error iteration and use it for the terminal event
        # and persistence (both on max_loops AND on a user stop), instead of
        # returning whatever the final iteration happened to produce.
        best_code: str | None = None
        best_render: str | None = None
        best_error = 2.0  # sentinel above any real error (errors are in [0, 1])
        best_iteration = 0
        # Carried alongside best for REVISE_FROM_BEST seeding: the feedback and
        # the eval-resolution image that correspond to best_code's render, so a
        # revision anchored to best is paired with ITS critique/image (not the
        # latest, worse iteration's). Unused when REVISE_FROM_BEST is off.
        best_feedback: str | None = None
        best_eval_image: str | None = None

        def consider_best(
            c: str | None,
            render: str | None,
            err: float,
            it: int,
            fb: str | None = None,
            eval_image: str | None = None,
        ) -> None:
            nonlocal best_code, best_render, best_error, best_iteration
            nonlocal best_feedback, best_eval_image
            if c is not None and err < best_error:
                best_code, best_render, best_error, best_iteration = c, render, err, it
                best_feedback, best_eval_image = fb, eval_image

        def stopped() -> StageEvent:
            """Terminal event for a user-initiated stop, carrying the best-so-far
            work (falling back to the current code if nothing has been judged)."""
            have_best = best_code is not None
            return StageEvent(
                stage="DONE",
                iteration=best_iteration if have_best else last_iteration,
                tokens=total_tokens,
                status="stopped",
                error=best_error if have_best else error,
                payload=StagePayload(
                    code=best_code if have_best else code,
                    render=best_render if have_best else None,
                    message="Run stopped by user (best-so-far)",
                ),
            )

        def is_stopped() -> bool:
            return stop_event is not None and stop_event.is_set()

        # --- stop before any LLM call ---
        if is_stopped():
            yield stopped()
            return

        # --- generate target image for image_grounded mode ---
        if self.mode == "image_grounded":
            if self.provided_target_image is not None:
                target_image = self.provided_target_image
                yield StageEvent(
                    stage="GENERATE_IMAGE",
                    iteration=0,
                    tokens=0,
                    payload=StagePayload(
                        targetImage=target_image,
                        message="Using uploaded target image",
                    ),
                )
            elif self.image_searcher is not None:
                target_image = self.image_searcher.search(goal_prompt)
                yield StageEvent(
                    stage="GENERATE_IMAGE",
                    iteration=0,
                    tokens=0,
                    payload=StagePayload(
                        targetImage=target_image,
                        message=(
                            "Generated target image"
                            if target_image
                            else (
                                "Target-image generation is unavailable (local "
                                "Stable Diffusion is not installed in this deploy), so "
                                "this image_grounded run is degrading to prompt-only "
                                "judging. Upload a target image to enable deterministic "
                                "CLIP similarity scoring."
                            )
                        ),
                    ),
                )

            # Surface up front whether the deterministic CLIP metric will drive
            # the COMPARE score, instead of silently relying on the LLM judge.
            if target_image is not None:
                if clip_metric.is_available():
                    notice = (
                        "Deterministic ONNX CLIP similarity is active: it drives the "
                        "COMPARE score while the LLM provides textual feedback."
                    )
                else:
                    notice = (
                        "Deterministic CLIP metric is unavailable (onnxruntime/model "
                        "missing); the COMPARE score falls back to the non-deterministic "
                        "LLM vision judge."
                    )
                yield StageEvent(
                    stage="GENERATE_IMAGE",
                    iteration=0,
                    tokens=0,
                    payload=StagePayload(targetImage=target_image, message=notice),
                )

        # --- stop before generating the initial code (no LLM call) ---
        if is_stopped():
            yield stopped()
            return

        # --- initial code (iteration 0) ---
        if seeded:
            # Continue from the finished sketch's code instead of cold-generating.
            code = self.seed_code
            yield StageEvent(
                stage="GENERATE_CODE",
                iteration=0,
                tokens=total_tokens,
                payload=StagePayload(code=code, message="Continuing from previous sketch"),
            )
        else:
            code, used = self.code_generator.generate(self.prompt)
            total_tokens += used
            yield StageEvent(
                stage="GENERATE_CODE",
                iteration=0,
                tokens=total_tokens,
                payload=StagePayload(code=code, message="Drafted initial sketch"),
            )

        feedback_history: list[dict] = []

        i = 0
        while i < self.max_loops:
            # --- stop at the top of each iteration / before render ---
            if is_stopped():
                yield stopped()
                return

            i += 1
            last_iteration = i

            # --- render the current sketch ---
            result = self.renderer.render(code)
            yield StageEvent(
                stage="RENDER",
                iteration=i,
                tokens=total_tokens,
                payload=StagePayload(render=result.image_data_url),
            )

            # --- observe / evaluate ---
            if result.image_data_url is None:
                # Nothing rendered (e.g. no canvas). Treat as worst-case and feed
                # the runtime errors back as the critique so the next REVISE can fix it.
                error = 1.0
                feedback = (
                    "The sketch did not render any canvas. Errors: "
                    + "; ".join(result.errors or ["unknown error"])
                    + ". Make sure setup() calls createCanvas and the code is valid p5.js."
                )
                yield StageEvent(
                    stage="COMPARE",
                    iteration=i,
                    tokens=total_tokens,
                    error=error,
                    similarity=0.0,
                    payload=StagePayload(message=feedback),
                )
                consider_best(code, None, error, i, fb=feedback, eval_image=None)
            else:
                # --- stop before the evaluator's vision LLM call ---
                if is_stopped():
                    yield stopped()
                    return
                try:
                    # Judge the full-resolution still (for animated sketches this
                    # avoids the GIF the model can't fully perceive); falls back
                    # to the display image for static sketches.
                    ev = self.evaluator.evaluate(
                        goal_prompt, result.eval_image_data_url, target_image
                    )
                except Exception as exc:  # noqa: BLE001 - surface a clear, actionable error
                    # The evaluator does VISION. If the selected model's endpoint
                    # rejects image inputs (e.g. a non-multimodal Opencode Go tier)
                    # surface an actionable message instead of crashing with an
                    # opaque provider error.
                    yield StageEvent(
                        stage="DONE",
                        iteration=i,
                        tokens=total_tokens,
                        status="max_loops",
                        error=error,
                        payload=StagePayload(
                            message=(
                                "Visual evaluation failed: "
                                f"{type(exc).__name__}: {exc}. The selected model may not "
                                "support image inputs for the validation step. Try a Claude "
                                "tier, or set OPENCODE_GO_EVALUATOR_MODEL to a vision-capable "
                                "model on the Opencode Go endpoint."
                            )
                        ),
                    )
                    return
                total_tokens += ev.tokens
                error = ev.error
                feedback = ev.feedback
                # If the sketch also threw runtime errors, surface them alongside.
                if result.errors:
                    feedback += " (runtime errors: " + "; ".join(result.errors) + ")"
                yield StageEvent(
                    stage="COMPARE",
                    iteration=i,
                    tokens=total_tokens,
                    error=ev.error,
                    similarity=ev.similarity,
                    payload=StagePayload(message=feedback),
                )
                # Persist the display image (GIF for animated) as the best render;
                # carry the eval-resolution still + this feedback for revise-from-best.
                consider_best(
                    code, result.image_data_url, error, i,
                    fb=feedback, eval_image=result.eval_image_data_url,
                )

            feedback_history.append({"iteration": i, "error": error, "feedback": feedback})

            # --- stop if converged ---
            # On a continuation the seed already converged on the ORIGINAL prompt,
            # so don't break before applying the user's new revision directive;
            # force at least the first revise while it's still pending.
            if error <= self.error_threshold and pending_instruction is None:
                break

            # --- don't revise on the final iteration (no further render would show) ---
            if i == self.max_loops:
                break

            # --- stop before revising (no LLM call after this point) ---
            if is_stopped():
                yield stopped()
                return

            # --- check pause between COMPARE and REVISE ---
            if pause_event is not None and not pause_event.is_set():
                yield StageEvent(
                    stage="PAUSED",
                    iteration=i,
                    tokens=total_tokens,
                )
                # Block until resumed. A stop also sets pause_event so the wait
                # returns; observe it here instead of blocking forever.
                pause_event.wait()
                if is_stopped():
                    yield stopped()
                    return
                yield StageEvent(
                    stage="RESUMED",
                    iteration=i,
                    tokens=total_tokens,
                )

            # --- drain message queue for user revisions ---
            queued_message: str | None = None
            if message_queue is not None:
                messages: list[str] = []
                while True:
                    try:
                        msg = message_queue.get_nowait()
                        messages.append(msg)
                    except queue.Empty:
                        break
                if messages:
                    queued_message = "\n".join(messages)
                    self.max_loops = min(self.max_loops + REVISION_EXTRA, HARD_CAP)
                    yield StageEvent(
                        stage="REVISION_QUEUED",
                        iteration=i,
                        tokens=total_tokens,
                        maxLoops=self.max_loops,
                        payload=StagePayload(message=queued_message),
                    )

            # Apply the continuation's new directive on the first revise (already
            # shown in the chat by the client, so no REVISION_QUEUED event/budget
            # bump), combined with any mid-run revision drained above.
            parts = [p for p in (pending_instruction, queued_message) if p]
            user_message: str | None = "\n".join(parts) if parts else None
            pending_instruction = None

            # --- stop before the revision LLM call ---
            if is_stopped():
                yield stopped()
                return

            # --- choose which iteration SEEDS this revision ---
            # Normally we revise from the LATEST iteration's code/feedback/render.
            # When REVISE_FROM_BEST is on and the latest iteration REGRESSED
            # (error worse than best_error), anchor the revision to the best-so-far
            # iteration instead (hill climbing), pairing best_code with ITS own
            # feedback/render so the critique matches the code being revised. When
            # the latest IS the best, this is a no-op and behavior is unchanged.
            revise_code = code
            revise_feedback = feedback
            revise_source_image = result.eval_image_data_url
            revise_has_render = result.image_data_url is not None
            if (
                REVISE_FROM_BEST
                and best_code is not None
                and error > best_error
            ):
                logger.info(
                    "REVISE_FROM_BEST: iteration %d regressed (error=%.3f > "
                    "best=%.3f from iteration %d); seeding revision from best.",
                    i, error, best_error, best_iteration,
                )
                revise_code = best_code
                revise_feedback = best_feedback if best_feedback is not None else feedback
                revise_source_image = best_eval_image
                revise_has_render = best_eval_image is not None

            # --- revise -> new code for the next render ---
            # By default only the evaluator's text feedback is passed (saving
            # ~1,590 tokens per revision). When REVISE_WITH_IMAGE is enabled the
            # chosen iteration's render is also attached so the actor can see it;
            # the full-res still is used for animated sketches.
            revise_image = (
                revise_source_image
                if (REVISE_WITH_IMAGE and revise_has_render)
                else None
            )
            code, used = self.code_generator.revise(
                goal_prompt, revise_code, revise_feedback,
                feedback_history=feedback_history,
                user_message=user_message,
                has_target_image=(target_image is not None),
                render_image=revise_image,
            )
            total_tokens += used
            yield StageEvent(
                stage="REVISE",
                iteration=i,
                tokens=total_tokens,
                payload=StagePayload(code=code, message="Revised from visual feedback"),
            )

        # Emit the BEST-so-far iteration, not the last one (the judge oscillates,
        # so the final render can be worse than an earlier one). For a converged
        # run the converged iteration is already the lowest-error one, so best ==
        # last there; on max_loops this may be an earlier iteration. Carrying the
        # code/render in the terminal event lets sse.py persist the best sketch.
        have_best = best_code is not None
        final_code = best_code if have_best else code
        final_error = best_error if have_best else error
        status = "converged" if final_error <= self.error_threshold else "max_loops"
        yield StageEvent(
            stage="DONE",
            iteration=best_iteration if have_best else last_iteration,
            tokens=total_tokens,
            status=status,
            error=final_error,
            payload=StagePayload(code=final_code, render=best_render),
        )
