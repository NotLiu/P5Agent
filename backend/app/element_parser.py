"""
element_parser.py — Parse and reassemble p5.js sketches by @element markers.

Splits a sketch into a preamble (setup, helpers, variable declarations), a list
of ElementBlock objects (one per ``// @element: ...`` marker), and a postamble
(trailing closing braces that belong to draw()).  The ParsedSketch can then be
reassembled with selective replacements, additions, or removals — enabling the
targeted-revision path to edit only the elements flagged by the evaluator while
leaving correct elements untouched.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field


_ELEMENT_RE = re.compile(
    r"//\s*@element:\s*(?P<name>\S+)"
    r"\s*\|\s*layer:\s*(?P<layer>\w+)"
    r"\s*\|\s*z:\s*(?P<z>-?\d+)",
    re.IGNORECASE,
)


@dataclass
class ElementBlock:
    """One @element region of a p5.js sketch."""

    name: str
    layer: str
    z: int
    lines: list[str] = field(default_factory=list)
    start_line: int = 0


@dataclass
class ParsedSketch:
    """A p5.js sketch split into preamble + element blocks + postamble."""

    preamble: list[str] = field(default_factory=list)
    elements: list[ElementBlock] = field(default_factory=list)
    postamble: list[str] = field(default_factory=list)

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

        *replacements*: ``{name: new_lines}`` for elements to replace in-place.
        *additions*: new ``ElementBlock`` objects to insert at the correct z.
        *removals*: element names to drop entirely.

        Blocks are emitted in ascending z-order. Preamble and postamble are
        always preserved verbatim.
        """
        replacements = replacements or {}
        removals = removals or set()

        blocks: list[ElementBlock] = []
        for el in self.elements:
            if el.name in removals:
                continue
            if el.name in replacements:
                blocks.append(ElementBlock(
                    name=el.name,
                    layer=el.layer,
                    z=el.z,
                    lines=replacements[el.name],
                    start_line=-1,
                ))
            else:
                blocks.append(el)

        if additions:
            blocks.extend(additions)

        blocks.sort(key=lambda b: b.z)

        parts: list[str] = list(self.preamble)
        for block in blocks:
            parts.extend(block.lines)
        parts.extend(self.postamble)
        return "\n".join(parts)


def parse_sketch(code: str) -> ParsedSketch:
    """Split a p5.js sketch into preamble, @element blocks, and postamble."""
    lines = code.split("\n")
    preamble: list[str] = []
    elements: list[ElementBlock] = []
    current: ElementBlock | None = None

    for i, line in enumerate(lines):
        m = _ELEMENT_RE.search(line)
        if m:
            if current is not None:
                elements.append(current)
            current = ElementBlock(
                name=m.group("name"),
                layer=m.group("layer"),
                z=int(m.group("z")),
                lines=[line],
                start_line=i,
            )
        elif current is not None:
            current.lines.append(line)
        else:
            preamble.append(line)

    if current is not None:
        elements.append(current)

    # Heuristic: peel trailing blank lines and the draw()-closing ``}`` off the
    # last element into a postamble so they aren't treated as element code.
    postamble: list[str] = []
    if elements:
        last = elements[-1]
        while last.lines and last.lines[-1].strip() in ("}", ""):
            postamble.insert(0, last.lines.pop())

    return ParsedSketch(preamble=preamble, elements=elements, postamble=postamble)
