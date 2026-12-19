"""Real-TeX checks for ``auto_wrapped`` on /measure (did TeX add rows beyond the typed breaks?).

Every case compiles with XeLaTeX + dvisvgm; no height or width threshold stands in for the count.
"""

import uuid

import numpy as np
import pytest
from fastapi.testclient import TestClient

import hebrew_math_line
from hebrew_math_line import HebrewMathLine
from measure_server import MeasureRequest, app, measure_line, mobject_to_cropped_png_base64

LONG_HE = "משפט ארוך מאוד על פונקציה רציפה בקטע סגור " * 6
LONG_EN = "a short test phrase " * 15


def _measure(**kw):
    kw.setdefault("hebrew_font", "Alef")
    kw.setdefault("font_size", 36)
    return measure_line(MeasureRequest(**kw))


def _line_pair(*args, **kw):
    kw.setdefault("hebrew_font", "Alef")
    return HebrewMathLine(*args, count_rows=True, **kw), HebrewMathLine(*args, **kw)


def _assert_same_geometry(probed, plain):
    assert len(probed) == len(plain)
    for a, b in zip(probed, plain):
        assert len(a.submobjects) == len(b.submobjects)
        assert np.allclose(a.get_center(), b.get_center(), atol=1e-9)
        assert np.isclose(a.width, b.width, atol=1e-9) and np.isclose(a.height, b.height, atol=1e-9)
    assert np.array_equal(probed.get_all_points(), plain.get_all_points())


@pytest.mark.parametrize(
    "tex, base_dir",
    [(LONG_HE, "rtl"), (LONG_EN, "ltr"), (r"אם \en{" + LONG_EN + "} אז", "rtl")],
)
def test_auto_wrap_long_breakable_paragraph_is_true(tex, base_dir):
    r = _measure(tex=tex, base_dir=base_dir)
    assert r.ok, r.error
    assert r.auto_wrapped is True


@pytest.mark.parametrize(
    "tex, base_dir",
    [
        (r"אם $x>0$ אז", "rtl"),
        (r"The function $f$ is continuous", "ltr"),
        (r"אם $\dfrac{\dfrac{a}{b}}{\dfrac{c}{d}}$ אז $\displaystyle\int_0^1 f$", "rtl"),
        (r"נסמן $x_{i_{j}}^{2^{k}}$ ו-$a_n$", "rtl"),
        (r"המטריצה $\begin{pmatrix}1&2\\3&4\end{pmatrix}$ הפיכה", "rtl"),
    ],
)
def test_auto_wrap_short_and_tall_lines_are_false(tex, base_dir):
    r = _measure(tex=tex, base_dir=base_dir)
    assert r.ok, r.error
    assert r.auto_wrapped is False


@pytest.mark.parametrize(
    "tex, base_dir",
    [
        (r"line one \\ line two \\[4pt] line three", "ltr"),
        (r"אם \en{one \\[2pt] two} אז", "rtl"),
    ],
)
def test_auto_wrap_typed_rows_exactly_are_false(tex, base_dir):
    r = _measure(tex=tex, base_dir=base_dir)
    assert r.ok, r.error
    assert r.auto_wrapped is False


def test_auto_wrap_extra_rows_after_a_typed_break_are_true():
    r = _measure(tex=r"short \\ " + LONG_EN, base_dir="ltr")
    assert r.ok, r.error
    assert r.auto_wrapped is True


def test_auto_wrap_unbreakable_overfull_line_is_false():
    # One overfull row (no break point in the math) is not a wrap.
    # TeX sets an empty first row before it (the list label's \penalty0); that row draws nothing.
    for base_dir in ("rtl", "ltr"):
        r = _measure(tex="$" + "x" * 150 + "$", base_dir=base_dir)
        assert r.ok, r.error
        assert r.width > 14
        assert r.auto_wrapped is False
    # A word before it moves the math to a second, visible row: a real wrap.
    r = _measure(tex="אם $" + "x" * 150 + "$")
    assert r.ok, r.error
    assert r.auto_wrapped is True


def test_auto_wrap_uses_parts_not_tex():
    short = _measure(tex=LONG_HE, parts=["אם ", "$x>0$", " אז"])
    assert short.ok and short.auto_wrapped is False
    long = _measure(tex="אם", parts=["\\textbf{" + LONG_HE + "}", "$x$"])
    assert long.ok and long.auto_wrapped is True


@pytest.mark.parametrize(
    "tex",
    [
        r"שורה אחת \\ שורה שתיים",  # Hebrew row after a break: per-segment fallback
        r"אם \textcolor{red}{א} אז",  # own colour: per-segment fallback
        r"אחת \newline שתיים",  # unsupported forcing command
        r"שורה \\",  # trailing break
    ],
)
def test_auto_wrap_unknown_cases_are_null(tex):
    r = _measure(tex=tex)
    assert r.ok, r.error
    assert r.auto_wrapped is None


def test_auto_wrap_lost_marker_is_null_and_keeps_geometry(monkeypatch):
    real = hebrew_math_line.generate_tagged_source
    monkeypatch.setattr(
        hebrew_math_line, "generate_tagged_source", lambda segs, base, line_probe=False: real(segs, base)
    )
    r = _measure(tex=LONG_HE)
    monkeypatch.undo()
    assert r.ok and r.auto_wrapped is None
    ref = _measure(tex=LONG_HE)
    assert ref.auto_wrapped is True
    assert (r.width, r.height, r.left, r.top) == (ref.width, ref.height, ref.left, ref.top)


def test_auto_wrap_phantom_fallback_has_no_count():
    line = HebrewMathLine(LONG_HE, hebrew_font="Alef", count_rows=True, compile_mode="phantom")
    assert line.typeset_rows is None


def test_auto_wrap_tex_error_is_null():
    r = _measure(tex=r"אם $\frac{1}{$ אז")
    assert not r.ok
    assert r.auto_wrapped is None


@pytest.mark.parametrize(
    "args, base_dir",
    [
        ((LONG_HE,), "rtl"),
        ((LONG_EN,), "ltr"),
        (("אם ", "$x_{i}^{2}$", " רציפה ", r"$\dfrac{a}{b}$"), "rtl"),
        ((r"line one \\[3pt] two $y$",), "ltr"),
        ((r"אם \en{one \\ two} אז",), "rtl"),
        ((r"שורה אחת \\ שורה שתיים",), "rtl"),
        (("$" + "x" * 150 + "$",), "rtl"),
    ],
)
def test_auto_wrap_probe_keeps_segments_bounds_and_ink(args, base_dir):
    probed, plain = _line_pair(*args, base_dir=base_dir)
    _assert_same_geometry(probed, plain)
    ink_a = mobject_to_cropped_png_base64(probed)
    ink_b = mobject_to_cropped_png_base64(plain)
    assert ink_a == ink_b


def test_auto_wrap_same_with_or_without_png_and_from_cache():
    # A fresh token makes the first compile cold; the repeat is a TeX cache hit.
    tex = f"מבחן {uuid.uuid4().hex[:8]} " + LONG_HE
    cold = _measure(tex=tex, include_preview=False)
    warm = _measure(tex=tex, include_preview=True)
    again = _measure(tex=tex, include_preview=False)
    assert cold.ok and warm.ok and again.ok
    assert cold.auto_wrapped is True and warm.auto_wrapped is True and again.auto_wrapped is True
    for r in (warm, again):
        assert (r.width, r.height, r.left, r.right, r.top, r.bottom) == (
            cold.width, cold.height, cold.left, cold.right, cold.top, cold.bottom
        )
        assert r.segment_boxes == cold.segment_boxes
    short_tex = f"קצר {uuid.uuid4().hex[:8]}"
    assert _measure(tex=short_tex).auto_wrapped is False
    assert _measure(tex=short_tex, include_preview=True).auto_wrapped is False


def test_auto_wrap_in_measure_response():
    client = TestClient(app)
    body = {"tex": LONG_EN, "base_dir": "ltr", "hebrew_font": "Alef", "include_preview": False}
    payload = client.post("/measure", json=body).json()
    assert payload["ok"] is True and payload["auto_wrapped"] is True
    payload = client.post("/measure", json={"tex": "אם $x$", "hebrew_font": "Alef"}).json()
    assert payload["ok"] is True and payload["auto_wrapped"] is False
