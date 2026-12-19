"""Parse mixed Hebrew + LaTeX-math strings into typed segments.

Two entry-points:

* :func:`parse_segments` – takes a single raw LaTeX string and splits it
  automatically on ``$…$`` boundaries.
* :func:`classify_segments` – takes pre-split parts (as the user typed
  them) and auto-detects whether each part is math or text.

Both return a list of :class:`Segment` objects that carry enough
information to reconstruct the full LaTeX line and to generate
*phantom* variants for isolated per-segment compilation.

Languages: a line has a base language (``"he"`` for right-to-left lines,
``"en"`` for left-to-right lines).  ``\\en{…}`` / ``\\he{…}`` at brace depth 0
outside math open a run in that language; everything inside it (text and
math, split further by ``$…$`` and ``||``) belongs to the run.  Consecutive
segments in a language other than the base are typeset as one
``\\textenglish{…}`` / ``\\texthebrew{…}`` group, so a run split for timing
keeps its reading order.

Kept in step with ``manim-timeline/src/lib/textSegments.ts`` by
``manim-timeline/src/lib/__fixtures__/segmentParse.json``.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from enum import Enum, auto

LANGS = ("he", "en")
_WRAPPERS = {"en": "\\en{", "he": "\\he{"}
_GROUP_CMD = {"en": "\\textenglish", "he": "\\texthebrew"}
# A ``\\`` line break (optionally ``\\[len]``) in a text segment; captured so it is kept as written.
_LINE_BREAK = re.compile(r"(?<!\\)(\\\\(?:\[[^\]]*\])?)")


# ── Segment types ────────────────────────────────────────────────────

class SegmentType(Enum):
    TEXT = auto()
    MATH = auto()


@dataclass
class Segment:
    """One contiguous piece of a mixed Hebrew+math line.

    Attributes
    ----------
    content
        The raw text *without* ``$`` delimiters for math segments,
        or the plain Hebrew/text string for text segments.
    seg_type
        Whether this segment is inline math or regular text.
    lang
        The language run the segment belongs to (``"he"`` or ``"en"``).
        Hebrew text is written right to left; English text and all math
        left to right.
    """
    content: str
    seg_type: SegmentType
    lang: str = "he"

    @property
    def is_math(self) -> bool:
        return self.seg_type is SegmentType.MATH

    @property
    def is_text(self) -> bool:
        return self.seg_type is SegmentType.TEXT

    @property
    def is_rtl(self) -> bool:
        """Whether the segment's glyphs read right to left (Hebrew text)."""
        return self.is_text and self.lang == "he"

    # -- LaTeX source helpers ------------------------------------------------

    @property
    def latex(self) -> str:
        """The LaTeX source for this segment (with ``$`` for math)."""
        if self.is_math:
            return f"${self.content}$"
        return self.content

    @property
    def phantom_latex(self) -> str:
        r"""The LaTeX source wrapped in ``\phantom`` (same size, invisible)."""
        if self.is_math:
            return rf"$\phantom{{{self.content}}}$"
        return rf"\phantom{{{self.content}}}"

    def __repr__(self) -> str:
        tag = "MATH" if self.is_math else "TEXT"
        return f"Segment({tag}, {self.content!r}, {self.lang})"


def segment_part(seg: Segment, base_lang: str = "he") -> str:
    r"""The ``HebrewMathLine(*parts)`` argument for *seg*.

    Wrapped in ``\en{…}`` / ``\he{…}`` when its language differs from the
    line's base language; :func:`classify_segments` reads it back.
    """
    if seg.lang == base_lang:
        return seg.latex
    return _WRAPPERS[seg.lang] + seg.latex + "}"


# ── Language runs ────────────────────────────────────────────────────

def _matching_brace(s: str, open_idx: int) -> int:
    r"""Index of the ``}`` closing the ``{`` at *open_idx*, or -1. Skips ``\{`` / ``\}``."""
    depth = 0
    i = open_idx
    while i < len(s):
        c = s[i]
        if c == "\\" and i + 1 < len(s):
            i += 2
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def _split_language_runs(raw: str, base_lang: str) -> list[tuple[str, str]]:
    r"""Split *raw* into ``(lang, chunk)`` runs on top-level ``\en{…}`` / ``\he{…}``.

    A wrapper counts only outside math and at brace depth 0; an unclosed
    wrapper stays plain text.
    """
    runs: list[tuple[str, str]] = []
    buf: list[str] = []
    in_math = False
    depth = 0
    i = 0
    while i < len(raw):
        c = raw[i]
        if c == "\\" and i + 1 < len(raw) and raw[i + 1] in "${}":
            buf.append(raw[i : i + 2])
            i += 2
            continue
        if c == "$":
            in_math = not in_math
        elif not in_math and depth == 0 and c == "\\":
            lang = next((l for l, w in _WRAPPERS.items() if raw.startswith(w, i)), None)
            if lang is not None:
                open_idx = i + len(_WRAPPERS[lang]) - 1
                close = _matching_brace(raw, open_idx)
                if close >= 0:
                    if buf:
                        runs.append((base_lang, "".join(buf)))
                        buf = []
                    runs.append((lang, raw[open_idx + 1 : close]))
                    i = close + 1
                    continue
        elif not in_math and c == "{":
            depth += 1
        elif not in_math and c == "}" and depth > 0:
            depth -= 1
        buf.append(c)
        i += 1
    if buf:
        runs.append((base_lang, "".join(buf)))
    return runs


# ── Auto-split parser ───────────────────────────────────────────────

def _split_text_run_into_segments(text: str, lang: str = "he") -> list[Segment]:
    r"""Split one text run on ``||`` into multiple TEXT segments.

    ``||`` is not written to LaTeX output — it is only a source delimiter so you
    can colour or animate Hebrew chunks separately.  Math segments use ``$…$``
    as usual; ``||`` inside ``$…$`` is left untouched.
    """
    if "||" not in text:
        return [Segment(content=text, seg_type=SegmentType.TEXT, lang=lang)]
    out: list[Segment] = []
    for piece in text.split("||"):
        if piece == "":
            continue
        out.append(Segment(content=piece, seg_type=SegmentType.TEXT, lang=lang))
    # A run made only of ``||`` contributes no segment (same as the editor's parser).
    return out


def _parse_chunk(chunk: str, lang: str) -> list[Segment]:
    """Split one language run on ``$…$`` and ``||``; every segment gets *lang*."""
    segments: list[Segment] = []
    # Replace escaped dollars with a placeholder so the split logic
    # doesn't treat them as delimiters.
    _ESCAPED = "\x00"
    cleaned = chunk.replace(r"\$", _ESCAPED)

    parts = cleaned.split("$")
    # After splitting on '$', even-indexed parts are text and
    # odd-indexed parts are math.
    for idx, part in enumerate(parts):
        part = part.replace(_ESCAPED, r"\$")
        if not part:
            continue
        if idx % 2 == 1:
            segments.append(Segment(content=part, seg_type=SegmentType.MATH, lang=lang))
        else:
            segments.extend(_split_text_run_into_segments(part, lang))

    return segments


def parse_segments(raw: str, base_lang: str = "he") -> list[Segment]:
    r"""Split a raw LaTeX string on ``$…$`` boundaries.

    Escaped dollar signs (``\$``) are treated as literal characters and
    do **not** delimit math mode.  Display-math ``$$…$$`` is not
    supported (we target inline expressions only).

    Within each **text** run (outside ``$…$``), you may split further with
    ``||`` to create multiple TEXT segments, e.g.
    ``"משפט: || אם || $f(x)$"`` → three text pieces plus math.

    ``\en{…}`` / ``\he{…}`` mark a run in that language (see module docs);
    everything else is in *base_lang*.

    Parameters
    ----------
    raw
        A LaTeX string such as
        ``"משפט: אם $f(x)$ פונקציה רציפה בקטע $[a,b]$"``.
    base_lang
        ``"he"`` for a right-to-left line, ``"en"`` for a left-to-right line.

    Returns
    -------
    list[Segment]
        TEXT / MATH segments in order.  Empty pieces are dropped.

    Examples
    --------
    >>> segs = parse_segments(r"אם $f(x)$ רציפה")
    >>> [(s.seg_type.name, s.content) for s in segs]
    [('TEXT', 'אם '), ('MATH', 'f(x)'), ('TEXT', ' רציפה')]

    >>> segs = parse_segments(r"חלק א || חלק ב || חלק ג")
    >>> [s.content for s in segs]
    ['חלק א ', ' חלק ב ', ' חלק ג']
    """
    segments: list[Segment] = []
    for lang, chunk in _split_language_runs(raw, base_lang):
        segments.extend(_parse_chunk(chunk, lang))
    return segments


# ── Manual-split classifier ─────────────────────────────────────────

_MATH_RE = re.compile(
    r"^\$.*\$$"        # wrapped in single $
    r"|"
    r"^\\\(.*\\\)$"    # or \( ... \)
    r"|"
    r"^\\\[.*\\\]$",   # or \[ ... \]
    re.DOTALL,
)


def classify_segments(*parts: str, base_lang: str = "he") -> list[Segment]:
    r"""Classify pre-split string parts as TEXT or MATH.

    A part is considered **math** if it is wrapped in ``$…$``,
    ``\(…\)``, or ``\[…\]``.  Everything else is **text**.  A part wrapped
    as a whole in ``\en{…}`` / ``\he{…}`` is in that language (its inside is
    classified the same way); every other part is in *base_lang*.

    Parameters
    ----------
    *parts
        Positional string arguments, e.g.::

            classify_segments("משפט: אם", "$f(x)$", "פונקציה רציפה")

    Returns
    -------
    list[Segment]
        One :class:`Segment` per non-empty input part.

    Examples
    --------
    >>> segs = classify_segments("אם", "$f(x)$", "רציפה")
    >>> [(s.seg_type.name, s.content) for s in segs]
    [('TEXT', 'אם'), ('MATH', 'f(x)'), ('TEXT', 'רציפה')]
    """
    segments: list[Segment] = []
    for part in parts:
        if not part:
            continue
        lang = base_lang
        for wl, w in _WRAPPERS.items():
            if part.startswith(w) and _matching_brace(part, len(w) - 1) == len(part) - 1:
                lang, part = wl, part[len(w) : -1]
                break
        if not part:
            continue
        if _MATH_RE.match(part):
            inner = _strip_math_delimiters(part)
            segments.append(Segment(content=inner, seg_type=SegmentType.MATH, lang=lang))
        else:
            segments.append(Segment(content=part, seg_type=SegmentType.TEXT, lang=lang))
    return segments


def _strip_math_delimiters(s: str) -> str:
    """Remove the outermost math delimiters from *s*."""
    if s.startswith("$") and s.endswith("$"):
        return s[1:-1]
    if s.startswith(r"\(") and s.endswith(r"\)"):
        return s[2:-2]
    if s.startswith(r"\[") and s.endswith(r"\]"):
        return s[2:-2]
    return s


# ── Full-line reconstruction ────────────────────────────────────────

def reconstruct_line(segments: list[Segment], base_lang: str = "he") -> str:
    """Concatenate segments back into a single LaTeX source string."""
    return generate_phantom_source(segments, set(range(len(segments))), base_lang)


def generate_phantom_source(
    segments: list[Segment],
    visible: int | set[int],
    base_lang: str = "he",
) -> str:
    r"""Build a LaTeX source where only *visible* segment(s) have ink.

    Every other segment is wrapped in ``\phantom{…}`` so it occupies
    the same space but is invisible.  This is the key trick for
    per-segment compilation with correct baseline alignment.

    Consecutive segments in a language other than *base_lang* share one
    ``\textenglish{…}`` / ``\texthebrew{…}`` group (separate groups would be
    laid out in the base direction and reverse the run).  A left-to-right
    line (``base_lang="en"``) is wrapped in the ``english`` environment.

    Parameters
    ----------
    segments
        The full list of segments for the line.
    visible
        Index (or set of indices) of the segment(s) to leave visible.
    base_lang
        ``"he"`` for a right-to-left line, ``"en"`` for a left-to-right line.

    Returns
    -------
    str
        A LaTeX source string ready for compilation.

    Examples
    --------
    >>> segs = parse_segments(r"אם $f(x)$ רציפה")
    >>> print(generate_phantom_source(segs, visible=1))
    \phantom{אם }$f(x)$\phantom{ רציפה}
    """
    if isinstance(visible, int):
        visible = {visible}
    return _assemble_line(
        segments,
        base_lang,
        lambda idx, seg: seg.latex if idx in visible else seg.phantom_latex,
    )


def segment_tag_rgb(idx: int) -> tuple[int, int, int]:
    """Tag colour for segment *idx* in :func:`generate_tagged_source` (never black)."""
    return (1 + idx % 255, 37 + idx // 255, 91)


def generate_tagged_source(
    segments: list[Segment], base_lang: str = "he", line_probe: bool = False
) -> str:
    r"""Build the whole line in one source, every segment in its own tag colour.

    Compiling this once and splitting the SVG paths by fill colour gives the
    same per-segment geometry as one phantom compile per segment.  The
    ``\leavevmode`` starts the paragraph before the first colour switch
    (otherwise the right-to-left paragraph setup drops it), and the ``{}``
    after each ``\color`` keeps a segment's leading space, which ``\color``
    would otherwise swallow.  Needs ``xcolor`` in the preamble.

    *line_probe* (measurement only, never in exported Python) adds the
    non-drawing row markers read by :func:`read_row_markers`: one after each
    outer line break and one that ends the last paragraph.
    """

    def tagged(idx: int, seg: Segment) -> str:
        r, g, b = segment_tag_rgb(idx)
        return "{\\color[RGB]{" + f"{r},{g},{b}" + "}{}" + seg.latex + "}"

    if not line_probe:
        return _assemble_line(segments, base_lang, tagged, prefix="\\leavevmode")
    # The pieces themselves stay exactly as exported, so the probed compile is accepted or
    # rejected (per-segment fallback, no count) exactly when the exported one is.
    return _assemble_line(
        segments,
        base_lang,
        tagged,
        prefix=_START_PROBE,
        after_break=_break_probe,
        suffix=_END_PROBE,
    )


# ── Row count (measurement only) ────────────────────────────────────
#
# Inside the ``center`` environment ``\\`` ends the paragraph, so TeX's
# ``\prevgraf`` (lines in the paragraph just finished) is read after every
# outer break and once more after a final ``\par``.  Each reading is a
# ``dvisvgm:raw`` empty ``<g>`` with a numeric id: it draws nothing and adds no
# box, glue or path.  A break that leaves TeX in horizontal mode (``\\`` as a
# plain ``\newline``) reports ``H``: its rows are counted by the next reading.
#
# ``center`` starts its first paragraph with an empty list label and a
# ``\penalty0``.  When the first unbreakable piece is wider than the line, TeX
# breaks there and leaves an empty first row that draws nothing.  So the first
# paragraph also gets two position markers (dvisvgm expands ``{?y}`` to the DVI
# position): ``first`` before the label (prepended once to ``\everypar``) and
# ``start`` after the ``\leavevmode`` that runs it.  They sit on the same row,
# with the same ``y``, unless that first row is empty.

_ROW_MARKER = "mtl-rows"
_ROW_MARKER_RE = re.compile(r"mtl-rows-(b\d+|end)-(P\d+|H|V)(?![\w-])")
_ROW_POS_RE = re.compile(r"mtl-rows-(first|start)-([^'\"/>\s]*)")


def _row_special(tag: str, value: str) -> str:
    return "\\special{dvisvgm:raw <g id='" + _ROW_MARKER + "-" + tag + "-" + value + "'/>}"


_START_PROBE = (
    "\\def\\mtlrowsfirst{" + _row_special("first", "{?y}")
    + "\\global\\let\\mtlrowsfirst\\relax}"
    + "\\everypar\\expandafter{\\expandafter\\mtlrowsfirst\\the\\everypar}"
    + "\\leavevmode" + _row_special("start", "{?y}")
)


def _break_probe(k: int) -> str:
    tag = f"b{k}"
    return (
        "\\ifvmode" + _row_special(tag, "P\\the\\prevgraf")
        + "\\else" + _row_special(tag, "H") + "\\fi "
    )


_END_PROBE = (
    "\\ifvmode" + _row_special("end", "V")
    + "\\else\\par" + _row_special("end", "P\\the\\prevgraf") + "\\fi "
)


def read_row_markers(svg_text: str, explicit_breaks: int) -> int | None:
    """Rows TeX typeset the line's outer text into, from the probe markers in *svg_text*.

    ``None`` when any marker is missing, repeated, zero, unexpanded, or ends
    outside a paragraph (e.g. a trailing break): no trustworthy count, never a guess.
    An empty first row (see the notes above) is not counted.
    """
    positions: dict[str, float] = {}
    for tag, value in _ROW_POS_RE.findall(svg_text):
        if tag in positions:
            return None
        try:
            positions[tag] = float(value)
        except ValueError:
            return None
        if not math.isfinite(positions[tag]):
            return None
    if set(positions) != {"first", "start"}:
        return None
    empty_first_row = positions["first"] != positions["start"]
    found: dict[str, str] = {}
    for tag, value in _ROW_MARKER_RE.findall(svg_text):
        if tag in found:
            return None
        found[tag] = value
    expected = {f"b{k}" for k in range(explicit_breaks)} | {"end"}
    if set(found) != expected:
        return None
    rows = 0
    for value in found.values():
        if value == "V":
            return None
        if value == "H":
            continue
        n = int(value[1:])
        if n <= 0:
            return None
        rows += n
    if empty_first_row:
        rows -= 1
    return rows if rows > 0 else None


# Commands that end a paragraph or force a line break other than a plain ``\\``.
_FORCING_RE = re.compile(
    r"\\(?:par|newline|linebreak|break|pagebreak|newpage|clearpage|endgraf|item|cr|crcr"
    r"|begin|end)(?![A-Za-z])"
    r"|\n[ \t]*\n"
)
_MATH_FORCING_RE = re.compile(
    r"\\(?:par|newline|linebreak|break|pagebreak|newpage|clearpage|endgraf)(?![A-Za-z])"
    r"|\n[ \t]*\n"
)
_BEGIN_END_RE = re.compile(r"\\(begin|end)\s*\{[^{}]*\}")


def _brace_depths(s: str) -> list[int]:
    r"""Brace depth before each character of *s* (``\{`` / ``\}`` do not count)."""
    depths: list[int] = []
    depth = 0
    i = 0
    while i < len(s):
        depths.append(depth)
        c = s[i]
        if c == "\\" and i + 1 < len(s):
            depths.append(depth)
            i += 2
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
        i += 1
    return depths


def _math_has_outer_break(content: str) -> bool:
    r"""Whether math *content* has a ``\\`` outside every brace group and environment."""
    env_spans: list[tuple[int, int]] = []
    stack: list[int] = []
    for m in _BEGIN_END_RE.finditer(content):
        if m.group(1) == "begin":
            stack.append(m.start())
        elif stack:
            env_spans.append((stack.pop(), m.end()))
    if stack:
        return True
    depths = _brace_depths(content)
    for m in re.finditer(r"\\\\", content):
        pos = m.start()
        if pos > 0 and content[pos - 1] == "\\":
            continue
        if depths[pos] > 0:
            continue
        if any(a <= pos < b for a, b in env_spans):
            continue
        return True
    return False


def count_outer_line_breaks(segments: list[Segment]) -> int | None:
    r"""Number of outer ``\\`` breaks the line is assembled with, or ``None`` if unsupported.

    Counts exactly the breaks :func:`_assemble_line` places between groups (with
    or without a ``[len]`` spacing argument, also across a foreign run that
    closes and reopens).  ``None`` when the line could start rows some other way:
    another forcing command, a blank line, an environment in text, a ``\\``
    inside braces in text, ``\\*``, or an outer ``\\`` in math.
    """
    breaks = 0
    for seg in segments:
        if seg.is_math:
            if _MATH_FORCING_RE.search(seg.content) or _math_has_outer_break(seg.content):
                return None
            continue
        depths = _brace_depths(seg.content)
        for m in _LINE_BREAK.finditer(seg.content):
            if depths[m.start()] != 0:
                return None
        parts = _LINE_BREAK.split(seg.content)
        for j in range(0, len(parts), 2):
            text = parts[j]
            if j > 0 and text.startswith("*"):
                return None
            if "\\\\" in text or _FORCING_RE.search(text):
                return None
        breaks += (len(parts) - 1) // 2
    return breaks


def _assemble_line(
    segments: list[Segment],
    base_lang: str,
    piece,
    prefix: str = "",
    after_break=None,
    suffix: str = "",
) -> str:
    """Join per-segment pieces, grouping foreign-language runs and wrapping LTR lines.

    *prefix* goes first inside the line and *suffix* last (both inside the
    ``english`` environment for LTR lines).  *after_break(k)*, when given, is
    placed right after the k-th outer line break, outside every group.
    """
    pieces: list[str] = [prefix]
    n_breaks = 0
    group_lang: str | None = None
    for idx, seg in enumerate(segments):
        foreign = seg.lang if seg.lang != base_lang else None
        if foreign != group_lang:
            if group_lang is not None:
                pieces.append("}")
            if foreign is not None:
                pieces.append(_GROUP_CMD[foreign] + "{")
            group_lang = foreign
        if not seg.is_text:
            pieces.append(piece(idx, seg))
            continue
        # A line break goes between the segment's groups, never inside one: a new line that
        # starts inside a colour group loses the spaces around the next math, and a
        # ``\phantom`` box cannot break at all.
        parts = _LINE_BREAK.split(seg.content)
        for j in range(0, len(parts), 2):
            if j > 0:
                if group_lang is not None:
                    pieces.append("}")
                pieces.append(parts[j - 1])
                if after_break is not None:
                    pieces.append(after_break(n_breaks))
                n_breaks += 1
                if group_lang is not None:
                    pieces.append(_GROUP_CMD[group_lang] + "{")
            text = parts[j]
            if len(parts) > 1:
                # Like ``\\`` itself: no space survives either side of the break.
                text = text.lstrip() if j > 0 else text
                text = text.rstrip() if j < len(parts) - 1 else text
            if text or len(parts) == 1:
                pieces.append(piece(idx, Segment(text, seg.seg_type, seg.lang)))
    if group_lang is not None:
        pieces.append("}")
    pieces.append(suffix)
    body = "".join(pieces)
    if base_lang == "en":
        return "\\begin{english}" + body + "\\end{english}"
    return body
