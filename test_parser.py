"""Tests for the Hebrew+Math string parser."""

import pytest

from hebrew_math_parser import (
    Segment,
    SegmentType,
    classify_segments,
    count_outer_line_breaks,
    generate_phantom_source,
    generate_tagged_source,
    parse_segments,
    read_row_markers,
    reconstruct_line,
)


def _types(segs: list[Segment]) -> list[str]:
    return [s.seg_type.name for s in segs]


def _contents(segs: list[Segment]) -> list[str]:
    return [s.content for s in segs]


# ── parse_segments (auto-split) ─────────────────────────────────────

def test_simple_mixed():
    segs = parse_segments(r"אם $f(x)$ רציפה")
    assert _types(segs) == ["TEXT", "MATH", "TEXT"]
    assert _contents(segs) == ["אם ", "f(x)", " רציפה"]


def test_target_sentence():
    raw = r"משפט: אם $f(x)$ פונקציה רציפה בקטע $[a,b]$, אזי $\int_a^x f(t)\,{\rm d}t$ פונקציה גזירה."
    segs = parse_segments(raw)
    assert _types(segs) == ["TEXT", "MATH", "TEXT", "MATH", "TEXT", "MATH", "TEXT"]
    assert segs[0].content == "משפט: אם "
    assert segs[1].content == "f(x)"
    assert segs[3].content == "[a,b]"
    assert segs[5].content == r"\int_a^x f(t)\,{\rm d}t"
    assert segs[6].content == " פונקציה גזירה."


def test_pure_hebrew():
    segs = parse_segments("משפט פונדמנטלי של החשבון")
    assert len(segs) == 1
    assert segs[0].is_text
    assert segs[0].content == "משפט פונדמנטלי של החשבון"


def test_hebrew_split_double_pipe():
    """|| splits a text run into multiple TEXT segments (not in math)."""
    segs = parse_segments(r"חלק א || חלק ב || חלק ג")
    assert _types(segs) == ["TEXT", "TEXT", "TEXT"]
    assert _contents(segs) == ["חלק א ", " חלק ב ", " חלק ג"]


def test_double_pipe_with_math():
    segs = parse_segments(r"ראשון||שני$x$שלישי")
    assert _types(segs) == ["TEXT", "TEXT", "MATH", "TEXT"]
    assert _contents(segs) == ["ראשון", "שני", "x", "שלישי"]
    assert reconstruct_line(segs) == r"ראשוןשני$x$שלישי"


def test_double_pipe_inside_math_preserved():
    segs = parse_segments(r"$a||b$")
    assert len(segs) == 1
    assert segs[0].is_math
    assert segs[0].content == "a||b"


def test_pure_math():
    segs = parse_segments(r"$\int_0^1 f(x)\,dx$")
    assert len(segs) == 1
    assert segs[0].is_math
    assert segs[0].content == r"\int_0^1 f(x)\,dx"


def test_escaped_dollar():
    segs = parse_segments(r"המחיר הוא \$5 ולא \$10")
    assert len(segs) == 1
    assert segs[0].is_text
    assert r"\$" in segs[0].content


def test_math_at_start():
    segs = parse_segments(r"$x^2$ הוא פולינום")
    assert _types(segs) == ["MATH", "TEXT"]
    assert segs[0].content == "x^2"


def test_math_at_end():
    segs = parse_segments(r"הפתרון הוא $x=5$")
    assert _types(segs) == ["TEXT", "MATH"]
    assert segs[1].content == "x=5"


def test_adjacent_math():
    segs = parse_segments(r"$a$$b$")
    assert _types(segs) == ["MATH", "MATH"]
    assert _contents(segs) == ["a", "b"]


def test_empty_string():
    segs = parse_segments("")
    assert segs == []


# ── classify_segments (manual split) ────────────────────────────────

def test_classify_basic():
    segs = classify_segments("משפט: אם", "$f(x)$", "פונקציה רציפה")
    assert _types(segs) == ["TEXT", "MATH", "TEXT"]
    assert _contents(segs) == ["משפט: אם", "f(x)", "פונקציה רציפה"]


def test_classify_latex_delimiters():
    segs = classify_segments(r"\(f(x)\)", r"\[a+b\]")
    assert _types(segs) == ["MATH", "MATH"]
    assert _contents(segs) == ["f(x)", "a+b"]


def test_classify_skips_empty():
    segs = classify_segments("hello", "", "$x$")
    assert len(segs) == 2


def test_classify_target_sentence():
    segs = classify_segments(
        "משפט: אם",
        "$f(x)$",
        "פונקציה רציפה בקטע",
        "$[a,b]$",
        ", אזי",
        r"$\int_a^x f(t)\,{\rm d}t$",
        "פונקציה גזירה.",
    )
    assert len(segs) == 7
    assert _types(segs) == ["TEXT", "MATH", "TEXT", "MATH", "TEXT", "MATH", "TEXT"]
    assert segs[5].content == r"\int_a^x f(t)\,{\rm d}t"


# ── reconstruct_line ────────────────────────────────────────────────

def test_reconstruct_roundtrip():
    raw = r"אם $f(x)$ רציפה"
    segs = parse_segments(raw)
    assert reconstruct_line(segs) == raw


def test_reconstruct_target():
    raw = r"משפט: אם $f(x)$ פונקציה רציפה בקטע $[a,b]$, אזי $\int_a^x f(t)\,{\rm d}t$ פונקציה גזירה."
    segs = parse_segments(raw)
    assert reconstruct_line(segs) == raw


# ── generate_phantom_source ─────────────────────────────────────────

def test_phantom_single_visible():
    segs = parse_segments(r"אם $f(x)$ רציפה")
    src = generate_phantom_source(segs, visible=1)
    assert r"\phantom{אם }" in src
    assert "$f(x)$" in src
    assert r"\phantom{ רציפה}" in src
    # The math segment itself must NOT be phantomed
    assert r"$\phantom{f(x)}$" not in src


def test_phantom_text_visible():
    segs = parse_segments(r"אם $f(x)$ רציפה")
    src = generate_phantom_source(segs, visible=0)
    assert "אם " in src
    assert r"$\phantom{f(x)}$" in src
    assert r"\phantom{ רציפה}" in src


def test_phantom_multiple_visible():
    segs = parse_segments(r"אם $f(x)$ רציפה")
    src = generate_phantom_source(segs, visible={0, 2})
    assert "אם " in src
    assert r"$\phantom{f(x)}$" in src
    assert " רציפה" in src
    assert r"\phantom{אם }" not in src
    assert r"\phantom{ רציפה}" not in src


def test_phantom_preserves_full_width():
    """The phantom source must have the same total content as the
    reconstructed line — just with some parts wrapped in \\phantom."""
    segs = parse_segments(r"משפט $a+b$ סוף")
    full = reconstruct_line(segs)
    for i in range(len(segs)):
        src = generate_phantom_source(segs, visible=i)
        # Every piece of content must appear (either plain or inside \phantom)
        for seg in segs:
            assert seg.content in src


# ── Segment properties ──────────────────────────────────────────────

def test_segment_latex_property():
    s_text = Segment("שלום", SegmentType.TEXT)
    s_math = Segment("x^2", SegmentType.MATH)
    assert s_text.latex == "שלום"
    assert s_math.latex == "$x^2$"


def test_segment_phantom_property():
    s_text = Segment("שלום", SegmentType.TEXT)
    s_math = Segment("x^2", SegmentType.MATH)
    assert s_text.phantom_latex == r"\phantom{שלום}"
    assert s_math.phantom_latex == r"$\phantom{x^2}$"


if __name__ == "__main__":
    import pytest
    raise SystemExit(pytest.main([__file__, "-v"]))


# ── parity with the editor's parser (manim-timeline/src/lib/textSegments.ts) ──

def test_matches_shared_fixture():
    import json
    from pathlib import Path

    path = Path(__file__).parent / "manim-timeline" / "src" / "lib" / "__fixtures__" / "segmentParse.json"
    cases = json.loads(path.read_text(encoding="utf-8"))
    assert cases
    for case in cases:
        base_lang = "en" if case.get("baseDir") == "ltr" else "he"
        got = [
            {"text": s.content, "isMath": s.is_math, "lang": s.lang}
            for s in parse_segments(case["raw"], base_lang)
        ]
        assert got == case["segments"], case["name"]


def test_parts_round_trip_through_classify():
    """The exporter's parts (segment_part) classify back to the same segments."""
    from hebrew_math_parser import segment_part

    for raw, base in [
        (r"אם \en{the function $f$ || is continuous} אז $x>0$", "he"),
        (r"on \he{רציפה || בקטע} $[a,b]$", "en"),
    ]:
        segs = parse_segments(raw, base)
        parts = [segment_part(s, base) for s in segs]
        assert classify_segments(*parts, base_lang=base) == segs


def test_phantom_groups_foreign_run():
    segs = parse_segments(r"אם \en{a || b} אז", "he")
    assert generate_phantom_source(segs, visible=1) == (
        r"\phantom{אם }\textenglish{a \phantom{ b}}\phantom{ אז}"
    )


def test_phantom_ltr_line_uses_english_environment():
    segs = parse_segments(r"x \he{א}", "en")
    assert generate_phantom_source(segs, visible=0, base_lang="en") == (
        r"\begin{english}x \texthebrew{\phantom{א}}\end{english}"
    )


def test_line_break_sits_between_segment_groups():
    # A break inside a phantom box cannot break, and one inside a colour group loses the spaces
    # around the next math: each piece gets its own group, the break goes between them.
    segs = classify_segments("אב \\\\ גד ", "$y$", " הו")
    assert generate_phantom_source(segs, visible=1) == (
        r"\phantom{אב}\\\phantom{גד }$y$\phantom{ הו}"
    )
    tagged = generate_tagged_source(segs)
    assert tagged.startswith("\\leavevmode{\\color[RGB]{1,37,91}{}אב}\\\\{\\color[RGB]{1,37,91}{}גד }")


def test_line_break_in_a_foreign_run_closes_and_reopens_the_run():
    segs = parse_segments(r"אם \en{one \\[2pt] two} אז", "he")
    assert generate_phantom_source(segs, visible=0) == (
        r"אם \textenglish{\phantom{one}}\\[2pt]\textenglish{\phantom{two}}\phantom{ אז}"
    )


# ── intended rows (measurement-only line probe) ─────────────────────

@pytest.mark.parametrize(
    "raw, base, breaks",
    [
        (r"אם $f(x)$ רציפה", "he", 0),
        (r"שורה אחת \\ שורה שתיים", "he", 1),
        (r"אחת \\[6pt] שתיים $x$ \\ שלוש", "he", 2),
        (r"line one \\[-2pt] line two", "en", 1),
        (r"אם \en{one \\[2pt] two} אז", "he", 1),
        (r"on \he{א \\ ב} $x$ end", "en", 1),
        (r"המטריצה $\begin{pmatrix}1&2\\3&4\end{pmatrix}$ הפיכה", "he", 0),
        (r"סכום $\sum_{\substack{i<n\\j<m}} a_{ij}$ סופי", "he", 0),
        (r"$\begin{cases}1 & x>0\\0 & \text{else}\end{cases}$ \\ שורה", "he", 1),
    ],
)
def test_line_break_counts_outer_breaks(raw, base, breaks):
    assert count_outer_line_breaks(parse_segments(raw, base)) == breaks


def test_line_break_counts_styled_parts_not_raw_newlines():
    # Exporter parts: bold already applied, the break between groups; a raw newline is not a row.
    segs = classify_segments("\\textbf{אב} \\\\ גד ", "$y$", " הו\nוז")
    assert count_outer_line_breaks(segs) == 1
    assert count_outer_line_breaks(classify_segments("אב\nגד")) == 0


@pytest.mark.parametrize(
    "raw",
    [
        r"אחת \par שתיים",
        r"אחת \newline שתיים",
        r"one \linebreak two",
        "אחת\n\nשתיים",
        r"אחת \\* שתיים",
        r"\textbf{אחת \\ שתיים}",
        r"אם $a \\ b$ אז",
        r"\begin{itemize}\item א\end{itemize}",
    ],
)
def test_line_break_unsupported_forcing_is_unknown(raw):
    assert count_outer_line_breaks(parse_segments(raw)) is None


def test_line_break_probe_leaves_default_source_unchanged():
    for raw, base in [(r"אם $x$ \\ אז", "he"), (r"one \\ \he{א} two", "en")]:
        segs = parse_segments(raw, base)
        default = generate_tagged_source(segs, base)
        assert generate_tagged_source(segs, base, line_probe=False) == default
        probed = generate_tagged_source(segs, base, line_probe=True)
        assert probed != default
        assert "mtl-rows" not in default


def test_line_break_probe_markers_sit_after_breaks_and_end_the_paragraph():
    segs = parse_segments(r"אם \en{one \\[2pt] two} אז", "he")
    src = generate_tagged_source(segs, "he", line_probe=True)
    # The marker follows the break outside every group; the run closes and reopens around both.
    assert "}\\\\[2pt]\\ifvmode\\special{dvisvgm:raw <g id='mtl-rows-b0-P\\the\\prevgraf'/>}" in src
    assert "<g id='mtl-rows-b0-H'/>}\\fi \\textenglish{" in src
    assert src.endswith("<g id='mtl-rows-end-P\\the\\prevgraf'/>}\\fi ")
    assert src.count("mtl-rows-b") == 2 and src.count("mtl-rows-end") == 2
    ltr = generate_tagged_source(parse_segments("a \\\\ b", "en"), "en", line_probe=True)
    # Inside the LTR english environment, so the final \par ends the English paragraph.
    assert ltr.startswith("\\begin{english}\\def\\mtlrowsfirst{")
    assert "\\leavevmode\\special{dvisvgm:raw <g id='mtl-rows-start-{?y}'/>}{\\color" in ltr
    assert ltr.endswith("\\fi \\end{english}")
    # The first-row marker is prepended to \everypar once and then switches itself off.
    assert "\\global\\let\\mtlrowsfirst\\relax}" in src
    assert "\\everypar\\expandafter{\\expandafter\\mtlrowsfirst\\the\\everypar}\\leavevmode" in src


def test_line_break_row_markers_are_read_strictly():
    m = lambda tag, v: f"<g id='mtl-rows-{tag}-{v}'/>"
    same = m("first", "-66.77") + m("start", "-66.77")
    assert read_row_markers(same + m("end", "P4"), 0) == 4
    assert read_row_markers(m("b0", "P1") + m("b1", "P2") + same + m("end", "P1"), 2) == 4
    assert read_row_markers(m("b0", "H") + m("end", "P2") + same, 1) == 2
    # An empty first row (overfull first piece moved below the list label) is not a row.
    assert read_row_markers(m("first", "-72.0") + m("start", "-60.04") + m("end", "P2"), 0) == 1
    assert read_row_markers(same, 0) is None  # row marker lost
    assert read_row_markers(m("end", "P1"), 0) is None  # position markers lost
    assert read_row_markers(m("first", "{?y}") + m("start", "{?y}") + m("end", "P1"), 0) is None
    assert read_row_markers(same + m("end", "P1"), 1) is None  # break marker lost
    assert read_row_markers(same + m("end", "P1") + m("end", "P1"), 0) is None  # ambiguous
    assert read_row_markers(same + same + m("end", "P1"), 0) is None  # ambiguous
    assert read_row_markers(same + m("b0", "P1") + m("end", "V"), 1) is None  # trailing break
    assert read_row_markers(same + m("end", "P0"), 0) is None
