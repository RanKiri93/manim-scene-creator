import base64
import math
from io import BytesIO

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from hebrew_math_line import HebrewMathLine
from measure_server import (
    AXES_PREVIEW_METADATA_VERSION,
    AxesPreviewRequest,
    _axes_preview_group,
    app,
    mobject_to_cropped_png_base64,
    preview_axes_raster,
)


def _preview(**kwargs):
    return preview_axes_raster(AxesPreviewRequest(**kwargs))


def _group(**kwargs):
    return _axes_preview_group(AxesPreviewRequest(**kwargs))


def _ticks(axis):
    ticks = getattr(axis, "ticks", None)
    return len(ticks.submobjects) if ticks is not None else 0


def _numbers(axis):
    numbers = getattr(axis, "numbers", None)
    return len(numbers.submobjects) if numbers is not None else 0


def _has_tip(axis):
    return getattr(axis, "tip", None) is not None and axis.tip in axis.submobjects


def _alpha(result):
    img = Image.open(BytesIO(base64.b64decode(result.png_base64))).convert("RGBA")
    return np.asarray(img)[:, :, 3]


def _to_px(result, x, y):
    """Manim point -> (col, row) in the cropped PNG (crop edges are reported in Manim units)."""
    col = (x - result.left) / (result.right - result.left) * result.png_width
    row = (result.top - y) / (result.top - result.bottom) * result.png_height
    return int(round(col)), int(round(row))


def test_preview_axes_symmetric_labeled_origin_anchor():
    result = _preview(x_range=(-5, 5, 1), y_range=(-3, 3, 1), scale_x=1, scale_y=1,
                      x_label="x", y_label="y", include_numbers=True, include_tip=True)
    assert result.ok, result.error
    assert result.png_width > 0 and result.png_height > 0
    assert result.metadata_version == AXES_PREVIEW_METADATA_VERSION
    assert all(math.isfinite(v) for v in (result.left, result.right, result.top, result.bottom,
        result.origin_x, result.origin_y, result.x_unit_x, result.x_unit_y,
        result.y_unit_x, result.y_unit_y))
    # Recenter includes labels and therefore can move the graph origin off zero.
    # c2p(1, sin(1)) represented by the reported affine basis.
    px = result.origin_x + result.x_unit_x + math.sin(1) * result.y_unit_x
    py = result.origin_y + result.x_unit_y + math.sin(1) * result.y_unit_y
    assert math.isclose(px - result.origin_x, 1, abs_tol=1e-6)
    assert math.isclose(py - result.origin_y, math.sin(1), abs_tol=1e-6)


def test_preview_axes_non_symmetric_scaled_rect():
    result = _preview(x_range=(-2, 8, 2), y_range=(-1, 5, 1), scale_x=0.7, scale_y=1.3,
                      x_label="t", y_label="height", include_numbers=False, include_tip=False)
    assert result.ok, result.error
    assert math.isclose(result.coord_right - result.coord_left, 7, abs_tol=1e-6)
    assert math.isclose(result.coord_top - result.coord_bottom, 7.8, abs_tol=1e-6)


def test_preview_axes_crop_bounds_do_not_define_origin():
    result = _preview(x_range=(-5, 5, 1), y_range=(-3, 3, 1), x_label="x", y_label="height",
                      include_numbers=True)
    assert result.ok, result.error
    assert not math.isclose(result.origin_x, (result.left + result.right) / 2, abs_tol=1e-3) or not math.isclose(
        result.origin_y, (result.top + result.bottom) / 2, abs_tol=1e-3)


def test_preview_axes_rejects_bad_ranges_and_nonfinite_geometry():
    nonfinite = _preview(x_range=(-5, 5, float("nan")), y_range=(-3, 3, 1))
    assert not nonfinite.ok
    assert nonfinite.error and nonfinite.origin_x is None
    degenerate = _preview(x_range=(2, 2, 1), y_range=(-3, 3, 1))
    assert not degenerate.ok
    assert degenerate.error and degenerate.origin_x is None


@pytest.mark.parametrize("bad_number", ["NaN", "Infinity", "-Infinity"])
@pytest.mark.parametrize("field", ["scale_x", "x_range", "y_range"])
def test_preview_axes_api_returns_clean_error_for_nonfinite_json(field, bad_number):
    body = '{"x_range":[-5,5,1],"y_range":[-3,3,1],"scale_x":1,"scale_y":1}'
    if field == "scale_x":
        body = body.replace('"scale_x":1', f'"scale_x":{bad_number}')
    elif field == "x_range":
        body = body.replace('"x_range":[-5,5,1]', f'"x_range":[-5,5,{bad_number}]')
    else:
        body = body.replace('"y_range":[-3,3,1]', f'"y_range":[-3,3,{bad_number}]')
    response = TestClient(app).post("/api/preview_axes", content=body, headers={"content-type": "application/json"})
    assert response.status_code == 200
    payload = response.json()
    assert payload["ok"] is False
    assert payload["error"]
    assert payload["origin_x"] is None and payload["metadata_version"] is None
    assert payload["axis_options_applied"] is None


# ── per-axis options ────────────────────────────────────────────────

# The export's emitted construction (codegen/graphCodegen.ts `generateAxesDef` /
# `generateCustomAxesDef`), written as it prints: JS numbers, toFixed(2) lengths, labels added to
# the axes before `move_to`. The editor places points with the server's anchors, so the server's
# group must sit exactly where the video's does.
EXPORT_CASES = {
    "legacy_numbers_labels": (
        dict(x_range=(-5, 5, 1), y_range=(-3, 3, 1), x_label="x", y_label="y", include_numbers=True),
        """
ax = Axes(
    x_range=[-5, 5, 1],
    y_range=[-3, 3, 1],
    x_length=10.00,
    y_length=6.00,
    axis_config={"include_numbers": True},
)
ax_xlabel = HebrewMathLine("x", font_size=36, hebrew_font="Alef")
ax_xlabel.next_to(ax.x_axis.get_end(), DOWN, buff=0.25)
ax_ylabel = HebrewMathLine("y", font_size=36, hebrew_font="Alef")
ax_ylabel.next_to(ax.y_axis.get_end(), LEFT, buff=0.25)
ax.add(ax_xlabel, ax_ylabel)
""",
    ),
    "legacy_no_tips_labels_stay_beside": (
        dict(x_range=(-2, 8, 2), y_range=(-1, 5, 1), scale_x=0.7, scale_y=1.3, x_label="t",
             y_label="v", include_numbers=True, include_tip=False, tick_color="#ff0000",
             tick_stroke_width=3, number_font_size=20),
        """
ax = Axes(
    x_range=[-2, 8, 2],
    y_range=[-1, 5, 1],
    x_length=7.00,
    y_length=7.80,
    tips=False,
    axis_config={"include_numbers": True, "font_size": 20},
)
for _axis in [ax.x_axis, ax.y_axis]:
    if hasattr(_axis, "ticks"):
        _axis.ticks.set_stroke(color=ManimColor("#ff0000"), width=3)
ax_xlabel = HebrewMathLine("t", font_size=36, hebrew_font="Alef")
ax_xlabel.next_to(ax.x_axis.get_end(), DOWN, buff=0.25)
ax_ylabel = HebrewMathLine("v", font_size=36, hebrew_font="Alef")
ax_ylabel.next_to(ax.y_axis.get_end(), LEFT, buff=0.25)
ax.add(ax_xlabel, ax_ylabel)
""",
    ),
    # The reviewer's axes B (ProofGraphCheck): x ticks off with tip, y ticks without tip.
    "axes_b_tipless_y_label_above": (
        dict(x_range=(-2, 2, 1), y_range=(-2, 2, 1), scale_x=1, scale_y=0.5, x_label="x",
             y_label="y", include_numbers=True, include_tip=True, axis_visibility="both",
             x_ticks=False, y_ticks=True, x_tip=True, y_tip=False),
        """
ax = Axes(
    x_range=[-2, 2, 1],
    y_range=[-2, 2, 1],
    x_length=4.00,
    y_length=2.00,
    axis_config={"include_numbers": True},
    x_axis_config={"include_tip": True, "include_ticks": False},
    y_axis_config={"include_tip": False, "include_ticks": True},
)
ax_xlabel = HebrewMathLine("x", font_size=36, hebrew_font="Alef")
ax_xlabel.next_to(ax.x_axis.get_end(), DOWN, buff=0.25)
ax_ylabel = HebrewMathLine("y", font_size=36, hebrew_font="Alef")
ax_ylabel.next_to(ax.y_axis.get_end(), UP, buff=0.25)
ax.add(ax_xlabel, ax_ylabel)
""",
    ),
    "tipless_x_label_right": (
        dict(x_range=(-1, 3, 0.5), y_range=(0, 2, 1), scale_x=1.25, scale_y=1, x_label="t",
             y_label="v", include_numbers=True, include_tip=True, axis_visibility="both",
             x_ticks=True, y_ticks=True, x_tip=False, y_tip=True),
        """
ax = Axes(
    x_range=[-1, 3, 0.5],
    y_range=[0, 2, 1],
    x_length=5.00,
    y_length=2.00,
    axis_config={"include_numbers": True},
    x_axis_config={"include_tip": False, "include_ticks": True},
    y_axis_config={"include_tip": True, "include_ticks": True},
)
ax_xlabel = HebrewMathLine("t", font_size=36, hebrew_font="Alef")
ax_xlabel.next_to(ax.x_axis.get_end(), RIGHT, buff=0.25)
ax_ylabel = HebrewMathLine("v", font_size=36, hebrew_font="Alef")
ax_ylabel.next_to(ax.y_axis.get_end(), LEFT, buff=0.25)
ax.add(ax_xlabel, ax_ylabel)
""",
    ),
    "x_rail_tipless": (
        dict(x_range=(0, 8, 1), y_range=(-1, 1, 1), x_label="t", y_label="hidden",
             include_numbers=True, include_tip=False, axis_visibility="x", x_ticks=True,
             y_ticks=True, x_tip=False, y_tip=False),
        """
ax = Axes(
    x_range=[0, 8, 1],
    y_range=[-1, 1, 1],
    x_length=8.00,
    y_length=2.00,
    tips=False,
    axis_config={"include_numbers": True},
    x_axis_config={"include_tip": False, "include_ticks": True},
    y_axis_config={"include_tip": False, "include_ticks": False, "include_numbers": False},
)
ax.y_axis.set_stroke(opacity=0)
ax.y_axis.set_fill(opacity=0)
ax_xlabel = HebrewMathLine("t", font_size=36, hebrew_font="Alef")
ax_xlabel.next_to(ax.x_axis.get_end(), RIGHT, buff=0.25)
ax.add(ax_xlabel)
""",
    ),
}


def _export_axes(code):
    import manim

    scope = {name: getattr(manim, name) for name in dir(manim) if not name.startswith("_")}
    scope["HebrewMathLine"] = HebrewMathLine
    exec(code, scope)
    ax = scope["ax"]
    ax.move_to(manim.ORIGIN)
    return ax


@pytest.mark.parametrize("case", sorted(EXPORT_CASES))
def test_preview_axes_matches_export_construction(case):
    req, code = EXPORT_CASES[case]
    result = _preview(**req)
    assert result.ok, result.error
    assert result.axis_options_applied is True and result.metadata_version == AXES_PREVIEW_METADATA_VERSION
    ax = _export_axes(code)
    origin = ax.c2p(0, 0)
    assert math.isclose(result.origin_x, origin[0], abs_tol=1e-9), (result.origin_x, origin[0])
    assert math.isclose(result.origin_y, origin[1], abs_tol=1e-9), (result.origin_y, origin[1])
    x_unit = ax.c2p(1, 0) - origin
    y_unit = ax.c2p(0, 1) - origin
    assert math.isclose(result.x_unit_x, x_unit[0], abs_tol=1e-9)
    assert math.isclose(result.y_unit_y, y_unit[1], abs_tol=1e-9)
    # Same mobjects in the same place: the very same picture.
    assert mobject_to_cropped_png_base64(ax)[0] == result.png_base64


def test_preview_axes_axes_b_origin_moves_with_the_label_above():
    req = EXPORT_CASES["axes_b_tipless_y_label_above"][0]
    result = _preview(**req)
    assert result.ok
    # Reviewer's measurement of the emitted construction: (0.1174, -0.1946); the old server
    # gave (0.1847, -0.0016) (float ranges drew "-2.0", "y" beside the end).
    assert math.isclose(result.origin_x, 0.11744076, abs_tol=1e-6)
    assert math.isclose(result.origin_y, -0.19459522, abs_tol=1e-6)
    _, ax = _group(**req)
    labels = [m for m in _group(**req)[0].submobjects if isinstance(m, HebrewMathLine)]
    assert len(labels) == 2
    y_label = max(labels, key=lambda m: m.get_center()[1])
    assert y_label.get_bottom()[1] > ax.y_axis.get_end()[1]  # above the end, not beside it


def test_preview_axes_numbers_print_like_the_export():
    # Whole-number ranges draw "-2", not "-2.0"; a fractional step keeps its decimals.
    _, ax = _group(x_range=(-2.0, 2.0, 1.0), y_range=(-2.0, 2.0, 1.0), include_numbers=True)
    assert ax.x_axis.numbers[0].num_decimal_places == 0
    _, ax = _group(x_range=(-1, 1, 0.5), y_range=(-2, 2, 1), include_numbers=True)
    assert ax.x_axis.numbers[0].num_decimal_places == 1


def test_preview_axes_lengths_round_like_to_fixed():
    from measure_server import _js_number, _js_to_fixed2

    assert _js_to_fixed2(6.0 * 1.3) == 7.8
    assert _js_to_fixed2(0.125) == 0.13  # JS toFixed rounds an exact tie up
    assert _js_to_fixed2(1.005) == 1.0  # 1.005 is 1.00499999... in binary, as in JS
    assert _js_number(2.0) == 2 and isinstance(_js_number(2.0), int)
    assert _js_number(0.5) == 0.5 and _js_number(-3.0) == -3


def test_preview_axes_global_tips_off_and_per_axis_override():
    _, ax = _group(x_range=(-2, 2, 1), y_range=(-2, 2, 1), include_tip=False)
    assert not _has_tip(ax.x_axis) and not _has_tip(ax.y_axis)
    _, ax = _group(x_range=(-2, 2, 1), y_range=(-2, 2, 1), include_tip=False, x_tip=True)
    assert _has_tip(ax.x_axis) and not _has_tip(ax.y_axis)


@pytest.mark.parametrize("x_tip, y_tip", [(True, False), (False, True)])
def test_preview_axes_asymmetric_tips(x_tip, y_tip):
    _, ax = _group(x_range=(-2, 2, 1), y_range=(-2, 2, 1), x_tip=x_tip, y_tip=y_tip,
                   tip_shape="StealthTip", tip_fill_opacity=0.5, tip_stroke_width=2)
    assert _has_tip(ax.x_axis) is x_tip and _has_tip(ax.y_axis) is y_tip
    assert _preview(x_range=(-2, 2, 1), y_range=(-2, 2, 1), x_tip=x_tip, y_tip=y_tip,
                    tip_fill_opacity=0.5).ok


def test_preview_axes_ticks_off_keeps_numbers():
    _, ax = _group(x_range=(-3, 3, 1), y_range=(-2, 2, 1), include_numbers=True, x_ticks=False,
                   tick_color="#ff0000", tick_stroke_width=3)
    assert _ticks(ax.x_axis) == 0 and _numbers(ax.x_axis) > 0
    assert _ticks(ax.y_axis) > 0 and _numbers(ax.y_axis) > 0


@pytest.mark.parametrize("visible", ["x", "y"])
def test_preview_axes_single_rail_hides_the_other_axis(visible):
    req = dict(x_range=(0, 8, 1), y_range=(-1, 1, 1), axis_visibility=visible, x_label="t",
               y_label="hidden" if visible == "x" else "v", include_numbers=True, include_tip=True)
    if visible == "y":
        req.update(x_range=(-1, 1, 1), y_range=(0, 4, 1), x_label="hidden")
    grp, ax = _group(**req)
    shown, hidden = (ax.x_axis, ax.y_axis) if visible == "x" else (ax.y_axis, ax.x_axis)
    # Hidden: bare invisible shaft only, still part of the Axes; no label for it.
    assert hidden in ax.submobjects
    assert len(hidden.family_members_with_points()) == 1
    assert hidden.get_stroke_opacity() == 0
    assert _ticks(hidden) == 0 and _numbers(hidden) == 0 and not _has_tip(hidden)
    labels = [m for m in grp.submobjects if isinstance(m, HebrewMathLine)]
    assert len(labels) == 1
    assert _has_tip(shown) and _ticks(shown) > 0 and _numbers(shown) > 0

    result = _preview(**req)
    assert result.ok and result.axis_options_applied is True
    alpha = _alpha(result)
    # No ink along the hidden axis, away from the visible rail; ink along the visible one.
    if visible == "x":
        samples = [(result.origin_x, result.origin_y + d * result.y_unit_y) for d in (0.4, 0.7, 1.0, -0.5, -0.9)]
        rail = [(result.origin_x + k * result.x_unit_x, result.origin_y) for k in (0.5, 3.5, 6.5)]
    else:
        samples = [(result.origin_x + d * result.x_unit_x, result.origin_y) for d in (0.4, 0.7, 1.0, -0.5, -0.9)]
        rail = [(result.origin_x, result.origin_y + k * result.y_unit_y) for k in (0.5, 2.5, 3.5)]
    for x, y in samples:
        col, row = _to_px(result, x, y)
        if 0 <= row < alpha.shape[0] and 0 <= col < alpha.shape[1]:
            assert alpha[max(row - 2, 0) : row + 3, max(col - 2, 0) : col + 3].max() == 0, (x, y)
    for x, y in rail:
        col, row = _to_px(result, x, y)
        assert alpha[max(row - 2, 0) : row + 3, max(col - 2, 0) : col + 3].max() > 0, (x, y)


@pytest.mark.parametrize(
    "visible, x_range, y_range, sx, sy",
    [
        ("x", (0, 8, 1), (-0.01, 0.01, 0.01), 1.0, 1.0),  # tiny but valid unused range
        ("x", (-2, 6, 2), (-1, 3, 1), 0.5, 2.0),  # non-uniform scales
        ("y", (-1, 1, 1), (-3, 9, 3), 1.5, 0.25),
    ],
)
def test_preview_axes_hidden_axis_keeps_basis_and_domain(visible, x_range, y_range, sx, sy):
    result = _preview(x_range=x_range, y_range=y_range, scale_x=sx, scale_y=sy,
                      axis_visibility=visible, x_label="t", y_label="y")
    assert result.ok, result.error
    assert math.isclose(result.x_unit_x, sx, abs_tol=1e-9) and math.isclose(result.x_unit_y, 0, abs_tol=1e-9)
    assert math.isclose(result.y_unit_x, 0, abs_tol=1e-9) and math.isclose(result.y_unit_y, sy, abs_tol=1e-9)
    assert math.isclose(result.coord_right - result.coord_left, (x_range[1] - x_range[0]) * sx, abs_tol=1e-9)
    assert math.isclose(result.coord_top - result.coord_bottom, (y_range[1] - y_range[0]) * sy, abs_tol=1e-9)
    assert math.isclose(result.coord_left, result.origin_x + x_range[0] * sx, abs_tol=1e-9)
    assert math.isclose(result.coord_bottom, result.origin_y + y_range[0] * sy, abs_tol=1e-9)


def test_preview_axes_hidden_axis_still_rejects_invalid_ranges():
    for y_range in ((1, 1, 1), (2, 1, 1), (0, 1, 0)):
        result = _preview(x_range=(0, 8, 1), y_range=y_range, axis_visibility="x")
        assert not result.ok and result.error and result.axis_options_applied is None


def test_preview_axes_api_acknowledges_axis_options():
    body = {"x_range": [0, 8, 1], "y_range": [-1, 1, 1], "axis_visibility": "x", "x_label": "t",
            "y_label": "hidden", "x_ticks": False, "x_tip": True, "y_tip": False}
    payload = TestClient(app).post("/api/preview_axes", json=body).json()
    assert payload["ok"] is True and payload["axis_options_applied"] is True
    assert payload["metadata_version"] == AXES_PREVIEW_METADATA_VERSION and payload["png_base64"]
    bad = TestClient(app).post("/api/preview_axes", json={**body, "axis_visibility": "none"})
    assert bad.status_code == 422
