# Targeted Element-Scoped Revision — Implementation Plan

**Goal**: Replace the current full-regeneration revision strategy with targeted
element-scoped edits, reducing oscillation/regression while preserving the
ability to do holistic rewrites when needed.

**Branch**: `devin/<ts>-targeted-revision-loop` (off `main`)

**Guiding principle**: every phase is **additive and non-destructive**. The
existing `revise()` path remains untouched and is always the fallback. A new
config flag `TARGETED_REVISION` (default `False`) gates the new path so it can
be tested without affecting production.

---

## Phase 1 — Structured Evaluator Output

### What changes

The evaluator currently returns `{ score, feedback }`. We extend its tool schema
to also return **per-element verdicts** so the revision step can programmatically
decide which `@element` blocks need work and which to leave untouched.

### Files touched

| File | Change |
|------|--------|
| `backend/app/providers/evaluator.py` | Expand `_EVAL_TOOL` schema, update system prompts, update `_parse_eval` |
| `backend/app/providers/evaluator.py` | New field on `EvalResult`: `elements: list[ElementVerdict]` |
| `backend/app/schemas.py` _(optional)_ | `ElementVerdict` dataclass if shared outside evaluator |

### Detailed changes

#### 1a. New `ElementVerdict` dataclass

```python
# evaluator.py (top of file, near EvalResult)
@dataclass
class ElementVerdict:
    """Per-element judgement from the evaluator."""
    name: str                              # matches @element short-name
    status: Literal["ok", "weak", "missing"]
    fix: str | None = None                 # concrete one-line fix (weak/missing only)
```

#### 1b. Expand `_EVAL_TOOL` input schema

Add an `elements` array and a `structural_issue` field to the tool's
`input_schema.properties`:

```python
"elements": {
    "type": "array",
    "description": (
        "Per-element verdict. For each @element marker in the p5.js code, "
        "report whether it is ok, weak, or missing vs. the prompt/target. "
        "Use the exact short-name from the marker comment."
    ),
    "items": {
        "type": "object",
        "properties": {
            "name":   { "type": "string",
                        "description": "The @element short-name (e.g. 'sky', 'lighthouse')." },
            "status": { "type": "string", "enum": ["ok", "weak", "missing"],
                        "description": "ok = correct, weak = present but needs work, missing = not rendered." },
            "fix":    { "type": "string",
                        "description": "One concrete change to fix this element (weak/missing only)." },
        },
        "required": ["name", "status"],
    },
},
"structural_issue": {
    "type": "string",
    "description": (
        "If the overall composition, layout, or z-ordering is fundamentally "
        "wrong and individual element fixes won't suffice, describe the issue "
        "here. null/omitted when element-level fixes are sufficient."
    ),
},
```

Keep `"required": ["score", "feedback"]` — `elements` and `structural_issue`
are optional so the evaluator degrades gracefully if a model omits them (the
loop falls back to full-regen).

#### 1c. Update evaluator system prompts

Append to both `_EVAL_SYSTEM_PROMPT_ONLY` and `_EVAL_SYSTEM_IMAGE_GROUNDED`:

```
Additionally, populate the `elements` array in the tool call: for each
`// @element:` block in the sketch's source code, report its short-name and
whether it is `ok`, `weak`, or `missing`. For weak/missing elements, include a
one-line `fix` describing exactly what to change.

If the overall composition or z-ordering is fundamentally wrong and cannot be
fixed by editing individual elements, set `structural_issue` to a short
description; otherwise omit it.
```

**Note**: the evaluator already receives the rendered *image*, not the source
code, so it judges visually. The element names must be inferred from the prompt
and the visual output (the evaluator knows which subjects should be present from
the prompt text). The feedback format already asks the evaluator to list
subjects and mark them, so this is an incremental step — we're just asking it to
formalize what it already writes in prose.

To give the evaluator the actual element names (so it can map its visual
assessment to code blocks), we pass the element list from the parsed code in the
user message alongside the prompt. This is a small addition to
`Evaluator.evaluate()`:

```python
def evaluate(self, prompt, render_data_url, target_data_url=None,
             *, element_names: list[str] | None = None) -> EvalResult:
    # ...existing code...
    element_hint = ""
    if element_names:
        element_hint = (
            "\n\nThe sketch defines these @element blocks: "
            + ", ".join(element_names)
            + ". Use these exact names in the `elements` array."
        )
    # Append element_hint to the first text content block (the prompt line)
```

#### 1d. Update `_parse_eval` and `EvalResult`

```python
@dataclass
class EvalResult:
    similarity: float
    error: float
    feedback: str
    tokens: int
    metric: str = "llm"
    elements: list[ElementVerdict] = field(default_factory=list)  # NEW
    structural_issue: str | None = None                            # NEW
```

In `_parse_eval`, after extracting `score`/`feedback` from the tool call data,
also extract:

```python
raw_elements = data.get("elements", [])
elements = []
for el in raw_elements:
    if isinstance(el, dict) and "name" in el and "status" in el:
        elements.append(ElementVerdict(
            name=el["name"],
            status=el["status"] if el["status"] in ("ok", "weak", "missing") else "weak",
            fix=el.get("fix"),
        ))
structural_issue = data.get("structural_issue")
```

Return these alongside `score`/`feedback`. If parsing fails or `elements` is
empty, the caller (the loop) treats this as "no structured data available" and
falls back to full-regen.

### Testing (Phase 1)

Add `backend/tests/test_structured_eval.py`:
- Mock the Anthropic client to return a canned tool_use block with `elements`
  and `structural_issue`.
- Verify `_parse_eval` extracts `ElementVerdict` objects correctly.
- Verify graceful fallback when `elements` is absent or malformed.
- Verify `element_names` hint is appended to the prompt.

---

## Phase 2 — `@element` Code Parser

### What changes

New utility that splits p5.js source code at `// @element:` marker comments into
a structured list of blocks, plus a preamble (everything before the first
marker — typically variable declarations, `setup()` head, helper functions).

### Files touched

| File | Change |
|------|--------|
| `backend/app/element_parser.py` | **New file** — parser + reassembly |
| `backend/tests/test_element_parser.py` | **New file** — unit tests |

### Data model

```python
@dataclass
class ElementBlock:
    """One @element region of a p5.js sketch."""
    name: str           # short-name from the marker
    layer: str          # "background" | "midground" | "foreground"
    z: int              # integer z-index from the marker
    lines: list[str]    # raw source lines INCLUDING the marker comment
    start_line: int     # 0-based index in the original source

@dataclass
class ParsedSketch:
    """A p5.js sketch split into preamble + element blocks + postamble."""
    preamble: list[str]           # lines before the first @element marker
    elements: list[ElementBlock]  # in original source order
    postamble: list[str]          # lines after the last element block (rare)

    def element_names(self) -> list[str]:
        """Ordered list of element short-names."""
        return [e.name for e in self.elements]

    def reassemble(
        self,
        replacements: dict[str, list[str]] | None = None,
        additions: list[ElementBlock] | None = None,
        removals: set[str] | None = None,
    ) -> str:
        """Rebuild the full sketch source from (possibly edited) blocks.

        - replacements: { name: new_lines } for elements to replace in-place.
        - additions: new ElementBlock objects to insert at the correct z-position.
        - removals: element names to drop entirely.

        Blocks are emitted in ascending z-order. Preamble and postamble are
        always preserved verbatim.
        """
```

### Parser logic

```python
_ELEMENT_RE = re.compile(
    r"//\s*@element:\s*(?P<name>\S+)"
    r"\s*\|\s*layer:\s*(?P<layer>\w+)"
    r"\s*\|\s*z:\s*(?P<z>-?\d+)",
    re.IGNORECASE,
)

def parse_sketch(code: str) -> ParsedSketch:
    lines = code.split("\n")
    preamble: list[str] = []
    elements: list[ElementBlock] = []
    current: ElementBlock | None = None

    for i, line in enumerate(lines):
        m = _ELEMENT_RE.search(line)
        if m:
            if current:
                elements.append(current)
            current = ElementBlock(
                name=m.group("name"),
                layer=m.group("layer"),
                z=int(m.group("z")),
                lines=[line],
                start_line=i,
            )
        elif current:
            current.lines.append(line)
        else:
            preamble.append(line)

    if current:
        elements.append(current)

    # Detect postamble: trailing closing braces (e.g. the } that closes draw())
    # that don't belong to any element. We check if the last element's final
    # line is a lone '}' that closes draw() — if so, split it as postamble.
    # Heuristic: if the last line of the last block is just '}' and there's a
    # function draw() in the preamble, that '}' belongs to draw(), not the
    # element.
    postamble: list[str] = []
    if elements:
        last = elements[-1]
        # Trim trailing blank/closing lines that belong to draw() scope
        while last.lines and last.lines[-1].strip() in ("}", ""):
            candidate = last.lines[-1]
            # If this is a lone '}' and we haven't popped too many, move to postamble
            if candidate.strip() == "}":
                postamble.insert(0, last.lines.pop())
            elif candidate.strip() == "":
                postamble.insert(0, last.lines.pop())
            else:
                break

    return ParsedSketch(preamble=preamble, elements=elements, postamble=postamble)
```

### Reassembly logic

```python
def reassemble(self, replacements=None, additions=None, removals=None) -> str:
    replacements = replacements or {}
    removals = removals or set()

    # Start with existing elements (minus removals, with replacements applied)
    blocks: list[ElementBlock] = []
    for el in self.elements:
        if el.name in removals:
            continue
        if el.name in replacements:
            # Build a new block preserving the original marker's z/layer
            blocks.append(ElementBlock(
                name=el.name, layer=el.layer, z=el.z,
                lines=replacements[el.name], start_line=-1,
            ))
        else:
            blocks.append(el)

    # Add new elements
    if additions:
        blocks.extend(additions)

    # Sort by z-index (ascending = farthest first)
    blocks.sort(key=lambda b: b.z)

    # Reassemble
    parts = self.preamble[:]
    for block in blocks:
        parts.extend(block.lines)
    parts.extend(self.postamble)
    return "\n".join(parts)
```

### Edge cases to handle

1. **No markers found** — `parse_sketch` returns an empty `elements` list with
   everything in `preamble`. The loop sees `len(parsed.elements) == 0` and falls
   back to full-regen (can't do targeted edits without structure).
2. **Malformed markers** — Lines that look like comments but don't match the
   regex are treated as continuation of the current block (or preamble).
3. **draw() closing brace** — The postamble heuristic above handles the common
   case where the last element's code is followed by the `}` that closes
   `draw()`.
4. **Helper functions between elements** — Rare, but if present they'll be
   part of the preceding element's lines. Acceptable: targeted edits for that
   element will include the helper.

### Testing (Phase 2)

`backend/tests/test_element_parser.py`:

```python
SAMPLE_CODE = """\
function setup() {
  createCanvas(512, 512);
}

function draw() {
  // @element: sky | layer: background | z: 0
  background(135, 206, 235);

  // @element: mountains | layer: midground | z: 1
  fill(100, 100, 100);
  triangle(0, 300, 256, 100, 512, 300);

  // @element: lake | layer: foreground | z: 2
  fill(30, 100, 200);
  rect(0, 350, 512, 162);
}
"""

def test_parse_element_count():
    parsed = parse_sketch(SAMPLE_CODE)
    assert len(parsed.elements) == 3
    assert parsed.element_names() == ["sky", "mountains", "lake"]

def test_round_trip():
    """Parse then reassemble should produce identical code."""
    parsed = parse_sketch(SAMPLE_CODE)
    assert parsed.reassemble() == SAMPLE_CODE.rstrip("\n")

def test_replacement():
    parsed = parse_sketch(SAMPLE_CODE)
    new_sky = ["  // @element: sky | layer: background | z: 0", "  background(255, 165, 0);", ""]
    result = parsed.reassemble(replacements={"sky": new_sky})
    assert "background(255, 165, 0)" in result
    assert "background(135, 206, 235)" not in result
    assert "triangle(0, 300, 256, 100, 512, 300)" in result  # mountains untouched

def test_no_markers_returns_empty_elements():
    parsed = parse_sketch("function setup() { createCanvas(512,512); }")
    assert len(parsed.elements) == 0

def test_addition():
    parsed = parse_sketch(SAMPLE_CODE)
    new_el = ElementBlock(name="boat", layer="foreground", z=3,
                          lines=["  // @element: boat | layer: foreground | z: 3",
                                 "  fill(139, 69, 19);",
                                 "  rect(200, 340, 60, 20);", ""],
                          start_line=-1)
    result = parsed.reassemble(additions=[new_el])
    assert "boat" in result
    # boat (z=3) should appear after lake (z=2)
    assert result.index("lake") < result.index("boat")

def test_removal():
    parsed = parse_sketch(SAMPLE_CODE)
    result = parsed.reassemble(removals={"mountains"})
    assert "mountains" not in result
    assert "sky" in result
    assert "lake" in result
```

---

## Phase 3 — `CodeGenerator.revise_targeted()`

### What changes

New method on `CodeGenerator` that receives the parsed sketch + element verdicts,
sends only the elements that need work to the LLM, and splices the revised blocks
back into the unchanged code.

### Files touched

| File | Change |
|------|--------|
| `backend/app/providers/code_generator.py` | New `revise_targeted()` method, new targeted-revision system prompt section |
| `backend/tests/test_targeted_revision.py` | **New file** — unit tests with a mock LLM |

### Detailed design

#### 3a. New method signature

```python
def revise_targeted(
    self,
    prompt: str,
    parsed: ParsedSketch,
    verdicts: list[ElementVerdict],
    *,
    feedback: str,
    feedback_history: list[dict] | None = None,
    user_message: str | None = None,
    has_target_image: bool = False,
    render_image: str | None = None,
) -> tuple[str, int]:
    """Targeted revision: only rewrite the elements that need work.

    Elements marked 'ok' by the evaluator are preserved verbatim.
    Elements marked 'weak' are sent to the LLM for revision.
    Elements marked 'missing' are sent to the LLM for generation.

    Returns the reassembled full sketch code and token count.
    """
```

#### 3b. Prompt construction

The prompt for targeted revision is structured differently from full-regen:

```python
# Build the context: which elements are OK (untouchable) and which need work
verdict_map = {v.name: v for v in verdicts}

ok_elements = [e for e in parsed.elements if verdict_map.get(e.name, _WEAK).status == "ok"]
fix_elements = [e for e in parsed.elements if verdict_map.get(e.name, _WEAK).status in ("weak", "missing")]
missing_names = [v.name for v in verdicts if v.status == "missing" and v.name not in {e.name for e in parsed.elements}]

ok_summary = ", ".join(f"{e.name} (z:{e.z})" for e in ok_elements) or "none"

instructions = (
    f"You are iterating on a p5.js sketch meant to depict: {prompt}\n\n"
    f"{target_image_guidance}"
    f"{user_direction}"
    f"{history_section}"
    "TARGETED REVISION: edit ONLY the elements listed below. "
    f"These elements are CORRECT and must NOT be changed: [{ok_summary}].\n\n"
)

# For each element that needs work, include its current code + the verdict
for el in fix_elements:
    v = verdict_map.get(el.name, _WEAK)
    instructions += (
        f"--- Element: {el.name} (layer: {el.layer}, z: {el.z}) — status: {v.status} ---\n"
        f"Current code:\n```javascript\n{''.join(el.lines)}\n```\n"
        f"Fix: {v.fix or feedback}\n\n"
    )

# For genuinely missing elements (not in code at all)
for name in missing_names:
    v = verdict_map[name]
    instructions += (
        f"--- NEW Element: {name} — MISSING, needs to be added ---\n"
        f"Fix: {v.fix or 'Add this element to the scene.'}\n\n"
    )

instructions += (
    f"{render_image_note}"
    f"Overall evaluator feedback:\n{feedback}\n\n"
    "For EACH element above, return a revised (or new) block as a SEPARATE "
    "fenced code block labeled with the element name:\n\n"
    "```element:sky\n// @element: sky | layer: background | z: 0\n...\n```\n\n"
    "Return ONLY the revised/new element blocks. Do NOT return unchanged elements. "
    "Each block must include the full @element marker comment as its first line."
)
```

#### 3c. Response parsing

The model returns multiple labeled code blocks. Parse them:

```python
_ELEMENT_BLOCK_RE = re.compile(
    r"```(?:element:)?(\w[\w-]*)\s*\n(.*?)```",
    re.DOTALL,
)

def _parse_targeted_response(text: str) -> dict[str, list[str]]:
    """Parse labeled element blocks from the model's response.

    Returns { element_name: [lines] }.
    Falls back to a single-block parse (treating the whole response as one
    element) if no labels are found — allows graceful fallback.
    """
    blocks: dict[str, list[str]] = {}
    for m in _ELEMENT_BLOCK_RE.finditer(text):
        name = m.group(1).strip()
        code = m.group(2).strip()
        blocks[name] = code.split("\n")
    return blocks
```

#### 3d. Reassembly

```python
# Parse returned blocks
revised_blocks = _parse_targeted_response(text)

# Build new ElementBlock objects for truly new elements (missing)
additions: list[ElementBlock] = []
for name in missing_names:
    if name in revised_blocks:
        # Try to parse z from the marker in the returned code
        new_block = _block_from_lines(name, revised_blocks.pop(name))
        additions.append(new_block)

# Splice revised blocks + additions into the parsed sketch
return parsed.reassemble(
    replacements=revised_blocks,
    additions=additions,
)
```

#### 3e. Fallback

If `_parse_targeted_response` returns an empty dict (model didn't follow the
labeled-block format), fall through to `parse_code_block(text)` and treat the
response as a full rewrite — same as today's `revise()`. Log a warning so we
can track how often models comply with the format.

### Testing (Phase 3)

`backend/tests/test_targeted_revision.py`:

```python
class FakeTargetedCodeGenerator(CodeGenerator):
    """Overrides _call to return canned labeled blocks."""

    def __init__(self, response: str):
        self._response = response
        super().__init__(model="fake")

    def _call(self, messages):
        return self._response, 100

def test_targeted_revise_splices_correctly():
    code = SAMPLE_CODE  # from Phase 2 tests
    parsed = parse_sketch(code)
    verdicts = [
        ElementVerdict("sky", "ok"),
        ElementVerdict("mountains", "weak", fix="Add snow on peaks"),
        ElementVerdict("lake", "ok"),
    ]
    response = '''```element:mountains
  // @element: mountains | layer: midground | z: 1
  fill(100, 100, 100);
  triangle(0, 300, 256, 100, 512, 300);
  // snow
  fill(255);
  triangle(200, 120, 256, 100, 312, 120);
```'''
    cg = FakeTargetedCodeGenerator(response)
    result, tokens = cg.revise_targeted(
        "mountain lake scene", parsed, verdicts, feedback="Add snow"
    )
    assert "background(135, 206, 235)" in result      # sky unchanged
    assert "fill(255)" in result                        # new snow added
    assert "rect(0, 350, 512, 162)" in result           # lake unchanged

def test_targeted_fallback_on_unparseable_response():
    """When the model returns a single unlabeled block, treat as full rewrite."""
    ...

def test_targeted_handles_missing_element():
    """When verdict says 'missing' and model returns a new block, it's inserted."""
    ...
```

---

## Phase 4 — Hybrid Routing in AgentLoop

### What changes

The loop decides per-iteration whether to use targeted or full-regen revision
based on the evaluator's structured output. A new config flag
`TARGETED_REVISION` gates the feature.

### Files touched

| File | Change |
|------|--------|
| `backend/app/config.py` | New `TARGETED_REVISION` flag |
| `backend/app/agent/loop.py` | Routing logic between targeted and full-regen |
| `backend/app/providers/evaluator.py` | Pass `element_names` to evaluate |
| `backend/app/schemas.py` | _(optional)_ New `TARGETED_REVISE` stage for the SSE log |
| `backend/tests/test_targeted_loop.py` | **New file** — end-to-end with scripted fakes |

### Config

```python
# config.py
TARGETED_REVISION = _env_flag("TARGETED_REVISION", False)
```

### Loop changes (pseudo-diff of loop.py)

After the COMPARE step and before the REVISE step, insert the routing decision:

```python
# --- choose revision strategy ---
use_targeted = False
parsed: ParsedSketch | None = None

if TARGETED_REVISION and revise_code is not None:
    from ..element_parser import parse_sketch
    parsed = parse_sketch(revise_code)

    # Conditions for targeted revision:
    #   1. Parser found @element blocks (structured code)
    #   2. Evaluator returned element verdicts (structured eval)
    #   3. No structural_issue flag (composition is fundamentally OK)
    #   4. At least one element is marked OK (there's something to preserve)
    has_structure = len(parsed.elements) >= 2
    has_verdicts = len(ev_result.elements) > 0  # ev_result captured from COMPARE
    no_structural = ev_result.structural_issue is None
    has_ok = any(v.status == "ok" for v in ev_result.elements)

    use_targeted = has_structure and has_verdicts and no_structural and has_ok

if use_targeted:
    code, used = self.code_generator.revise_targeted(
        self.prompt, parsed, ev_result.elements,
        feedback=revise_feedback,
        feedback_history=feedback_history,
        user_message=user_message,
        has_target_image=(target_image is not None),
        render_image=revise_image,
    )
else:
    # Existing full-regen path (unchanged)
    code, used = self.code_generator.revise(
        self.prompt, revise_code, revise_feedback,
        feedback_history=feedback_history,
        user_message=user_message,
        has_target_image=(target_image is not None),
        render_image=revise_image,
    )
```

### Passing element names to the evaluator

To enable the evaluator to return verdicts keyed to the correct `@element`
names, the loop parses the code *before* calling `evaluator.evaluate()` and
passes the names:

```python
# In the evaluate block (before the try/except):
from ..element_parser import parse_sketch
code_parsed = parse_sketch(code)
element_names = code_parsed.element_names() if code_parsed.elements else None

ev = self.evaluator.evaluate(
    self.prompt, result.eval_image_data_url, target_image,
    element_names=element_names,
)
```

Store `ev` as `ev_result` so the routing decision can access `ev_result.elements`
and `ev_result.structural_issue`.

### SSE event enrichment (optional)

Add a `revision_strategy` field to the REVISE StageEvent's message payload so
the frontend can display whether each iteration used targeted or full-regen:

```python
yield StageEvent(
    stage="REVISE",
    iteration=i,
    tokens=total_tokens,
    payload=StagePayload(
        code=code,
        message=f"Revised {'targeted elements' if use_targeted else 'full sketch'} from feedback",
    ),
)
```

### Testing (Phase 4)

`backend/tests/test_targeted_loop.py` — extends the pattern from
`test_revise_from_best.py`:

```python
class FakeTargetedCodeGenerator:
    """Records whether revise() or revise_targeted() was called."""
    def generate(self, prompt): ...
    def revise(self, ...): self.used_full = True; ...
    def revise_targeted(self, ...): self.used_targeted = True; ...

class FakeStructuredEvaluator:
    """Returns EvalResult with element verdicts."""
    def evaluate(self, prompt, image, target=None, *, element_names=None):
        return EvalResult(
            similarity=0.7, error=0.3, feedback="...", tokens=5,
            elements=[
                ElementVerdict("sky", "ok"),
                ElementVerdict("tree", "weak", fix="Make it taller"),
            ],
        )

def test_targeted_revision_used_when_structured():
    """With TARGETED_REVISION=True and structured eval, targeted path is chosen."""
    ...

def test_full_regen_fallback_on_structural_issue():
    """When evaluator flags structural_issue, full-regen is used even with flag on."""
    ...

def test_full_regen_fallback_on_no_markers():
    """When code has no @element markers, full-regen is used."""
    ...

def test_flag_off_always_uses_full_regen():
    """With TARGETED_REVISION=False, targeted path is never used."""
    ...
```

---

## Implementation Order & Dependencies

```
Phase 1 (evaluator)  ──┐
                        ├──> Phase 4 (loop routing)
Phase 2 (parser)     ──┤
                        │
Phase 3 (generator)  ──┘
```

Phases 1, 2, and 3 are independent of each other and can be built/tested in
parallel. Phase 4 integrates them all.

**Suggested serial order**: Phase 2 → Phase 1 → Phase 3 → Phase 4

- Phase 2 first because it's pure string parsing with no LLM dependency — fast
  to build and test, and provides the data model (ParsedSketch, ElementBlock)
  that Phases 3 and 4 depend on.
- Phase 1 next because evaluator changes are isolated and testable with mock
  responses.
- Phase 3 depends on Phase 2's data model.
- Phase 4 wires everything together.

## Rollout strategy

1. `TARGETED_REVISION=false` (default) — ship all phases merged but gated off.
2. Enable in dev/staging, run the eval harness (`backend/scripts/eval_harness.py`)
   on a set of prompts and compare convergence speed, final error, and token
   usage against the baseline full-regen path.
3. If metrics improve, flip the default to `true`.
4. If REVISE_FROM_BEST + TARGETED_REVISION both prove beneficial, consider
   making REVISE_FROM_BEST default-on too (they're complementary: targeted edits
   reduce the *frequency* of regressions, REVISE_FROM_BEST handles the
   remaining ones).

## Files summary (new + modified)

| File | Status | Phase |
|------|--------|-------|
| `backend/app/element_parser.py` | **New** | 2 |
| `backend/app/providers/evaluator.py` | Modified | 1 |
| `backend/app/providers/code_generator.py` | Modified | 3 |
| `backend/app/agent/loop.py` | Modified | 4 |
| `backend/app/config.py` | Modified | 4 |
| `backend/tests/test_element_parser.py` | **New** | 2 |
| `backend/tests/test_structured_eval.py` | **New** | 1 |
| `backend/tests/test_targeted_revision.py` | **New** | 3 |
| `backend/tests/test_targeted_loop.py` | **New** | 4 |
