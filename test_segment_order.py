"""HebrewMathLine keeps segments in the order they were given (needs xelatex)."""

from hebrew_math_line import HebrewMathLine
from hebrew_math_parser import parse_segments


def _legacy_visual_order(line: HebrewMathLine) -> list[int]:
    """Segment order the old top-level sort produced: right to left by centre x."""
    keys = [
        (mob.get_center()[0] if mob.submobjects else 0.0, i)
        for i, mob in enumerate(line.submobjects)
    ]
    return [i for _, i in sorted(keys, key=lambda k: k[0], reverse=True)]


def _build(raw: str) -> HebrewMathLine:
    return HebrewMathLine(*[s.latex for s in parse_segments(raw)], hebrew_font="Alef")


def test_submobjects_follow_given_order():
    parts = ["אם", "$f(x)$", "רציפה", "$[a,b]$"]
    line = HebrewMathLine(*parts, hebrew_font="Alef")
    assert [s.latex for s in line.segments] == parts
    assert len(line.submobjects) == len(parts)


def test_typed_order_matches_legacy_for_single_row_rtl():
    corpus = [
        r"אם $f(x)$ רציפה בקטע $[a,b]$",
        r"$x^2$ הוא פולינום",
        r"הפתרון הוא $x=5$",
        r"$a$ $b$",
        # No blank pieces: the old sort put ink-less segments at x=0, so lines with
        # " || $f(x)$ || " did reorder (see test_whitespace_only_segment_keeps_position).
        r"חלק א||חלק ב||$f(x)$||חלק ג",
        r"שלב 1: נחשב $\int_0^1 x\,dx$, ואז 2.5 פעמים",
    ]
    for raw in corpus:
        line = _build(raw)
        assert _legacy_visual_order(line) == list(range(len(line.submobjects))), raw


def test_whitespace_only_segment_keeps_position():
    line = _build("א||   ||ב")
    assert [s.content for s in line.segments] == ["א", "   ", "ב"]
    # The first segment (rightmost in RTL) stays first; the blank piece stays in the middle.
    assert line[0].get_center()[0] > line[2].get_center()[0]


def test_math_after_blank_piece_keeps_its_index():
    # The old sort moved the blank piece (index 4) ahead of f(x), so line[3] was blank.
    line = _build("חלק א || חלק ב || $f(x)$ || חלק ג")
    assert [s.is_math for s in line.segments] == [False, False, False, True, False, False]
    assert [bool(m.submobjects) for m in line.submobjects] == [True, True, False, True, False, True]


# ── English runs and left-to-right lines ──────────────────────────────


def _cx(mob) -> float:
    return float(mob.get_center()[0])


def test_english_run_reads_left_to_right_inside_hebrew_line():
    line = HebrewMathLine(r"אם \en{the function || is continuous} אז", hebrew_font="Alef")
    assert [(s.content, s.lang) for s in line.segments] == [
        ("אם ", "he"),
        ("the function ", "en"),
        (" is continuous", "en"),
        (" אז", "he"),
    ]
    he_first, en_a, en_b, he_last = (_cx(m) for m in line.submobjects)
    # Hebrew flows right to left around the run; inside the run English flows left to right.
    assert he_first > en_b > en_a > he_last


def test_ltr_line_with_hebrew_run():
    line = HebrewMathLine(
        r"The function $f$ is \he{רציפה || בקטע}", hebrew_font="Alef", base_dir="ltr"
    )
    assert [s.lang for s in line.segments] == ["en", "en", "en", "he", "he"]
    en_a, f, en_b, he_a, he_b = (_cx(m) for m in line.submobjects)
    assert en_a < f < en_b < he_b < he_a


def test_glyph_order_follows_segment_language():
    line = HebrewMathLine(r"אם \en{word}", hebrew_font="Alef")
    he_xs = [_cx(g) for g in line[0].submobjects]
    en_xs = [_cx(g) for g in line[1].submobjects]
    assert he_xs == sorted(he_xs, reverse=True)
    assert en_xs == sorted(en_xs)


def test_segments_line_up_with_full_compile():
    from manim import SVGMobject
    from manim.utils.tex_file_writing import tex_to_svg_file

    # No `||` here: spaces on both sides of `||` stay two spaces in the per-segment compiles
    # (each phantom is a box) but collapse in one compile, as they always have for Hebrew.
    line = HebrewMathLine(r"אם \en{the function $f$ is continuous} אז $x>0$", hebrew_font="Alef")
    svg = tex_to_svg_file(line.full_tex, environment="center", tex_template=line._tex_template)
    full = SVGMobject(svg, should_center=False, height=None, stroke_width=0)
    full.scale(line.height / full.height)
    assert abs(full.width - line.width) < 0.005 * line.width


def test_plain_hebrew_line_keeps_its_preamble():
    from hebrew_tex_template import get_hebrew_tex_template

    line = HebrewMathLine(r"אם $x>0$", hebrew_font="Alef")
    assert line._tex_template.preamble == get_hebrew_tex_template(hebrew_font="Alef").preamble


def test_english_font_defaults_to_hebrew_font():
    line = HebrewMathLine(r"אם \en{x}", hebrew_font="Alef")
    assert r"\newfontfamily\englishfont{Alef}" in line._tex_template.preamble
    latin = HebrewMathLine(r"אם \en{x}", hebrew_font="Alef", english_font="Latin Modern Roman")
    assert r"\englishfont" not in latin._tex_template.preamble


# ── single compile (tag colours) vs one phantom compile per segment ───


def _geometry(line):
    out = []
    for seg in line.submobjects:
        paths = seg.family_members_with_points()
        if not paths:
            out.append(None)
            continue
        c = seg.get_center()
        out.append((round(float(c[0]), 4), round(float(c[1]), 4), round(float(seg.width), 4),
                    round(float(seg.height), 4), len(paths)))
    return out


def test_single_compile_matches_phantom_compile():
    corpus = [
        ("rtl", r"משפט: אם $f(x)$ פונקציה רציפה בקטע $[a,b]$, אזי $\int_a^x f(t)\,{\rm d}t$ פונקציה גזירה."),
        ("rtl", r"חלק א||חלק ב||$\frac{1}{2}$||$\sqrt{x+1}$||חלק ג"),
        ("rtl", r"חלק א || חלק ב || $f(x)$ || חלק ג"),
        ("rtl", r"אם \en{the function $f$ || is continuous} אז $x>0$"),
        ("ltr", r"The function $f(x)$ is \he{רציפה בקטע} on $[a,b]$"),
    ]
    for base, raw in corpus:
        single = HebrewMathLine(raw, hebrew_font="Alef", base_dir=base, compile_mode="single")
        phantom = HebrewMathLine(raw, hebrew_font="Alef", base_dir=base, compile_mode="phantom")
        assert _geometry(single) == _geometry(phantom), raw


def test_auto_falls_back_when_the_source_sets_its_own_colour():
    import pytest

    raw = r"אם \textcolor{red}{מילה} אז"
    with pytest.raises(ValueError):
        HebrewMathLine(raw, hebrew_font="Alef", compile_mode="single")
    auto = HebrewMathLine(raw, hebrew_font="Alef")
    phantom = HebrewMathLine(raw, hebrew_font="Alef", compile_mode="phantom")
    assert _geometry(auto) == _geometry(phantom)


# ── blank (inkless) segments must not enlarge the line's bounds ───────

import numpy as np
import pytest

_TOL = 1e-6
_BLANK_SOURCES = {
    "export_parts": ("$a$", " ", "$b$"),
    "raw_hebrew": ("א||   ||ב",),
}


def _blank_line(source: str, mode: str = "auto") -> HebrewMathLine:
    return HebrewMathLine(*_BLANK_SOURCES[source], hebrew_font="Alef", compile_mode=mode)


def _ink_bounds(mobs) -> tuple[np.ndarray, np.ndarray]:
    """Min/max over every path point of the given mobjects (the reference geometry)."""
    pts = np.vstack([p.points for m in mobs for p in m.family_members_with_points()])
    return pts.min(axis=0), pts.max(axis=0)


def _assert_box_matches_ink(line: HebrewMathLine, ink_mobs) -> None:
    lo, hi = _ink_bounds(ink_mobs)
    assert line.width == pytest.approx(hi[0] - lo[0], abs=_TOL)
    assert line.height == pytest.approx(hi[1] - lo[1], abs=_TOL)
    assert np.allclose(line.get_center()[:2], ((lo + hi) / 2)[:2], atol=_TOL)


@pytest.mark.parametrize("mode", ["single", "phantom"])
@pytest.mark.parametrize("source", list(_BLANK_SOURCES))
def test_blank_segment_bounds_follow_points(source, mode):
    from manim import DL, UR, YELLOW, VGroup, WHITE as W

    line = _blank_line(source, mode)
    assert len(line.submobjects) == 3
    assert not line[1].family_members_with_points()
    line[2].set_color(YELLOW)

    def fills(seg):
        return {p.get_fill_color().to_hex().lower() for p in seg.family_members_with_points()}

    assert fills(line[2]) == {YELLOW.to_hex().lower()}
    assert fills(line[0]) == {W.to_hex().lower()}

    ink = (line[0], line[2])
    _assert_box_matches_ink(line, ink)  # at the origin
    base_w, base_h = VGroup(*ink).width, VGroup(*ink).height
    assert base_w > 0 and base_h > 0

    for shift in (4.5 * UR, 5 * DL):  # ink wholly on one side of zero, both quadrants
        line.shift(shift)
        _assert_box_matches_ink(line, ink)
        assert line.width == pytest.approx(base_w, abs=_TOL)
        assert line.height == pytest.approx(base_h, abs=_TOL)
        line.shift(-shift)

    # Pin-style: scale about a noncentral point, then shift.
    line.scale(0.6, about_point=np.array([-3.0, 2.0, 0.0]))
    line.shift(np.array([5.0, 1.5, 0.0]))
    _assert_box_matches_ink(line, ink)
    assert line.width == pytest.approx(0.6 * base_w, abs=_TOL)
    assert line.height == pytest.approx(0.6 * base_h, abs=_TOL)


def test_blank_segment_bounds_control_and_empty():
    from manim import UR

    control = HebrewMathLine("$a$", "$b$", hebrew_font="Alef")
    w, h = control.width, control.height
    control.shift(4.5 * UR)
    assert control.width == pytest.approx(w, abs=_TOL)
    assert control.height == pytest.approx(h, abs=_TOL)
    _assert_box_matches_ink(control, control.submobjects)

    # A wholly point-free family has finite zero dimensions.
    blank = HebrewMathLine(" ", hebrew_font="Alef", compile_mode="phantom")
    assert not blank.family_members_with_points()
    blank.shift(3 * UR)
    for v in (blank.width, blank.height, *blank.get_center()):
        assert np.isfinite(v)
    assert blank.width == 0 and blank.height == 0


def test_blank_segment_keeps_math_gap():
    spaced = HebrewMathLine("$a$", " ", "$b$", hebrew_font="Alef")
    tight = HebrewMathLine("$a$", "$b$", hebrew_font="Alef")
    assert [s.is_math for s in spaced.segments] == [True, False, True]
    assert [bool(m.family_members_with_points()) for m in spaced.submobjects] == [True, False, True]

    def gap(a, b):  # horizontal gap between two glyph boxes, whichever side each is on
        return max(a.get_left()[0] - b.get_right()[0], b.get_left()[0] - a.get_right()[0])

    assert gap(spaced[0], spaced[2]) > gap(tight[0], tight[1]) + 0.05


def test_blank_segment_surround_after_placement():
    from manim import DOWN, RIGHT, UP, SurroundingRectangle, VGroup, Dot

    buff = 0.12
    first = HebrewMathLine("$a$", " ", "$b$", hebrew_font="Alef")  # default compile mode
    first.shift(4.5 * RIGHT + 2 * UP)
    box = SurroundingRectangle(first, buff=buff)
    ink = VGroup(first[0], first[2])
    assert box.width == pytest.approx(ink.width + 2 * buff, abs=_TOL)
    assert box.height == pytest.approx(ink.height + 2 * buff, abs=_TOL)
    assert np.allclose(box.get_center(), ink.get_center(), atol=_TOL)

    second = HebrewMathLine("א||   ||ב", hebrew_font="Alef")
    second.next_to(first, DOWN, buff=0.3)
    pair = VGroup(first, second)
    pair_box = SurroundingRectangle(pair, buff=buff)
    pair_ink = VGroup(first[0], first[2], second[0], second[2])
    assert pair_box.width == pytest.approx(pair_ink.width + 2 * buff, abs=_TOL)
    assert pair_box.height == pytest.approx(pair_ink.height + 2 * buff, abs=_TOL)
    assert np.allclose(pair_box.get_center(), pair_ink.get_center(), atol=_TOL)

    label = Dot(radius=0.05).next_to(pair_box, DOWN, buff=0.2)
    assert pair_box.get_bottom()[1] - label.get_top()[1] == pytest.approx(0.2, abs=_TOL)
    assert pair_ink.get_bottom()[1] - buff - label.get_top()[1] == pytest.approx(0.2, abs=_TOL)
