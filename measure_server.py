"""Local HTTP API: compile ``HebrewMathLine`` and return Manim-space size (and optional PNG).

Run (from this directory)::

    pip install fastapi uvicorn
    uvicorn measure_server:app --reload --port 8765

POST /measure with JSON body::

    {
      "tex": "אם $x>0$ ...",
      "hebrew_font": "Alef",
      "font_size": 36,
      "math_font": null,
      "include_preview": true
    }

Set ``include_preview`` to ``true`` to also get a Cairo raster of the line (cropped PNG,
base64), matching what Manim draws.

Response::

    { "ok": true, "width": ..., "height": ...,
      "width_ink": ..., "height_ink": ...,  # tight ink from raster (preview); may be < width/height
      "left": ..., "right": ..., "top": ..., "bottom": ...,
      "png_base64": "...", "png_width": ..., "png_height": ... }

Requires the same toolchain as Manim + HebrewMathLine (XeLaTeX, dvisvgm, fonts).

**Future / spike:** per-segment boxes are returned today; exposing stable **math glyph**
sub-boxes (nested under each ``HebrewMathLine`` segment) would require enumerating
submobjects in a deterministic order and versioning that contract with the UI/preview.

**Merge videos:** ``POST /api/concat_mp4`` accepts multiple uploads (multipart field ``files``)
and concatenates them with ``ffmpeg`` (must be on ``PATH``). See endpoint docstring in code.

**Normalize audio:** ``POST /api/normalize_audio`` applies EBU R128 loudness normalization
(ffmpeg ``loudnorm``) to an uploaded file or an existing ``assets/audio/...`` path; requires
``ffmpeg`` and optionally ``ffprobe`` on ``PATH``.

**Axes preview:** ``POST /api/preview_axes`` returns a transparent PNG of ``Axes`` (same config as timeline export).

**Security:** Do not expose this on the public internet without a sandbox: TeX can
execute shell commands if templates are attacker-controlled.

**Bold / italic:** When ``segment_styles`` requests bold or italic, the server builds a
modified LaTeX line (``\\textbf``, ``\\textit``, ``\\mathbf``, ``\\mathit``). If that
fails to compile, it falls back to the original ``tex``. To disable this behaviour
without reverting code, set :data:`APPLY_TEX_BOLD_ITALIC` to ``False`` in
``measure_server.py``.
"""

from __future__ import annotations

import os
import sys
import traceback
import json
import math

# Project root on sys.path when launched from elsewhere
_ROOT = os.path.dirname(os.path.abspath(__file__))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)


def _default_data_root() -> str:
    configured = os.environ.get("MANIM_TIMELINE_DATA_DIR")
    if configured:
        return configured
    if getattr(sys, "frozen", False):
        base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
        return os.path.join(base, "Manim Timeline", "measure-server")
    return _ROOT


_DATA_ROOT = _default_data_root()
os.makedirs(_DATA_ROOT, exist_ok=True)
_RENDER_DEBUG_DIR = os.path.join(_DATA_ROOT, "render_debug")

import base64
import difflib
import re
import shutil
import subprocess
import tempfile
import threading
import uuid
from datetime import datetime, timezone
from io import BytesIO
from typing import Literal

import numpy as np
from PIL import Image
from pydantic import BaseModel, Field

from manim import WHITE, config
from manim.camera.camera import Camera
from manim.mobject.mobject import Mobject

try:
    from manim.utils.color import ManimColor
except ImportError:  # older Manim CE: no ManimColor wrapper
    ManimColor = None  # type: ignore[misc, assignment]

# Headless-friendly renderer (no OpenGL window)
config.renderer = "cairo"

from hebrew_math_line import HebrewMathLine
from hebrew_matrix import BRACKETS as MATRIX_BRACKETS, MAX_SIZE as MATRIX_MAX_SIZE, HebrewMatrix
from dataclasses import replace as dc_replace

from hebrew_math_parser import Segment, parse_segments, segment_part
from tex_errors import summarize_tex_failure
import audio_mixdown
import video_concat

# Manim compiles TeX in one shared media/Tex folder; two compiles at once can delete each
# other's .aux files, so measuring (which builds HebrewMathLine / HebrewMatrix) runs one at a time.
_TEX_LOCK = threading.Lock()

# Set to False to disable LaTeX wrapping for bold/italic (instant rollback if TeX breaks).
APPLY_TEX_BOLD_ITALIC: bool = True


class SegmentStyleIn(BaseModel):
    """Style for segment *parse_index*, which is also ``line[parse_index]`` (typed order)."""

    parse_index: int = Field(..., ge=0)
    color: str | None = Field(None, description="CSS hex, e.g. #ffcc00")
    bold: bool = False
    italic: bool = False


class MeasureRequest(BaseModel):
    tex: str = Field(..., description="Full line: Hebrew + $math$ segments")
    parts: list[str] | None = Field(
        None,
        description=(
            "Exact HebrewMathLine(...) arguments the exporter emits (math $-wrapped, "
            "bold/italic already applied). When set, the line is built from these and "
            "`tex` is not parsed."
        ),
    )
    hebrew_font: str | None = Field(None, description="Font passed to get_hebrew_tex_template")
    math_font: str | None = None
    english_font: str | None = Field(
        None, description="English font; None = same as the Hebrew font, 'Latin Modern Roman' = LaTeX default"
    )
    base_dir: Literal["rtl", "ltr"] = Field("rtl", description="Line base direction")
    font_size: float = 48.0
    include_preview: bool = Field(
        False,
        description="If true, rasterize the line with Manim and return a cropped PNG (base64).",
    )
    segment_styles: list[SegmentStyleIn] | None = Field(
        None,
        description="Per-segment colours (typed order = line[i]); applied before rasterizing preview.",
    )


class SegmentBoxOut(BaseModel):
    """One ``HebrewMathLine`` submobject bbox in the line's frame (line centered)."""

    cx: float
    cy: float
    w: float
    h: float
    is_math: bool | None = None


class MathChildBoxOut(BaseModel):
    """Nested submobject inside one math segment; index matches ``line[seg][child]``."""

    child_index: int
    cx: float
    cy: float
    w: float
    h: float


class MathSegmentChildrenOut(BaseModel):
    segment_index: int
    children: list[MathChildBoxOut]


class MeasureResponse(BaseModel):
    ok: bool
    width: float | None = None
    height: float | None = None
    # Tight horizontal/vertical extent of visible ink (from raster), in Manim units — use for UI preview.
    # May be smaller than width/height when the axis-aligned VGroup bbox has empty margin (e.g. RTL lines).
    width_ink: float | None = None
    height_ink: float | None = None
    # Corners in Manim space (line is centred at origin after HebrewMathLine.__init__)
    left: float | None = None
    right: float | None = None
    top: float | None = None
    bottom: float | None = None
    png_base64: str | None = None
    png_width: int | None = None
    png_height: int | None = None
    # Ink bbox center minus mobject center (Manim units) — preview chip must be shifted by this
    # so raster aligns with video; RTL lines often have ink shifted vs symmetric VGroup bbox.
    offset_ink_x: float | None = None
    offset_ink_y: float | None = None
    # Ink bbox edges in Manim coords when mobject center is at origin (matches raster columns/rows).
    ink_left_x: float | None = None
    ink_right_x: float | None = None
    ink_top_y: float | None = None
    ink_bottom_y: float | None = None
    segment_boxes: list[SegmentBoxOut] | None = None
    math_child_boxes: list[MathSegmentChildrenOut] | None = None
    # Whether TeX broke the line into more rows than its own ``\\`` breaks ask for:
    # true = it wrapped, false = exactly the typed rows, null = no trustworthy count
    # (unsupported forcing command, trailing break, per-segment fallback, error).
    auto_wrapped: bool | None = None
    error: str | None = None


class MatrixMeasureRequest(BaseModel):
    """A ``HebrewMatrix`` exactly as the exporter emits it."""

    entries: list[list[str]] = Field(..., description="Rows of LaTeX math entries (no $), '' = empty")
    bracket: Literal["square", "round", "curly", "bars", "double_bars", "none"] = "square"
    align: Literal["center", "left", "right"] = "center"
    augment_col: int | None = Field(None, ge=1, description="Vertical bar after this many columns")
    row_spacing: float = Field(1.0, ge=0.5, le=4.0)
    col_spacing: float = Field(1.0, ge=0.2, le=8.0)
    font_size: float = Field(48.0, gt=0, le=400)
    color: str | None = Field(None, description="CSS hex for entries and brackets")
    entry_colors: list[list[str | None]] | None = Field(None, description="Per-entry CSS hex, None = color")
    include_preview: bool = False


class MatrixCellBoxOut(BaseModel):
    """Ink box of entry (row, col) with the matrix centred at the origin; empty cells are left out."""

    row: int
    col: int
    cx: float
    cy: float
    w: float
    h: float


class MatrixMeasureResponse(BaseModel):
    ok: bool
    width: float | None = None
    height: float | None = None
    width_ink: float | None = None
    height_ink: float | None = None
    offset_ink_x: float | None = None
    offset_ink_y: float | None = None
    ink_left_x: float | None = None
    ink_right_x: float | None = None
    ink_top_y: float | None = None
    ink_bottom_y: float | None = None
    png_base64: str | None = None
    png_width: int | None = None
    png_height: int | None = None
    cell_boxes: list[MatrixCellBoxOut] | None = None
    left_bracket_box: SegmentBoxOut | None = None
    right_bracket_box: SegmentBoxOut | None = None
    bar_box: SegmentBoxOut | None = None
    error: str | None = None


class AxesPreviewRequest(BaseModel):
    """JSON body for raster preview of coordinate axes (matches timeline export fields)."""

    x_range: tuple[float, float, float] = Field(..., description="x_min, x_max, x_step")
    y_range: tuple[float, float, float] = Field(..., description="y_min, y_max, y_step")
    # Validate inside the endpoint so JSON NaN/Infinity produce its typed ok:false
    # response instead of leaking non-finite input through FastAPI's 422 encoder.
    scale_x: float = 1.0
    scale_y: float = 1.0
    x_label: str = ""
    y_label: str = ""
    include_numbers: bool = False
    include_tip: bool = True
    axis_color: str | None = None
    axis_stroke_width: float | None = Field(None, ge=0.5)
    tick_length: float | None = Field(None, ge=0.01)
    tick_color: str | None = None
    tick_stroke_width: float | None = Field(None, ge=0.5)
    number_color: str | None = None
    number_font_size: float | None = Field(None, ge=1.0)
    tip_shape: str | None = Field(None, description="Manim tip class name, e.g. StealthTip")
    tip_height: float | None = Field(None, ge=0.05)
    tip_width: float | None = Field(None, ge=0.05)
    tip_stroke_width: float | None = Field(None, ge=0.0)
    tip_fill_opacity: float | None = Field(None, ge=0.0, le=1.0)
    # Per-axis options. A hidden axis keeps its (invisible) shaft so c2p and the anchors
    # still use its range; it gets no numbers, label, ticks or tip.
    axis_visibility: Literal["both", "x", "y"] = "both"
    x_ticks: bool = True
    y_ticks: bool = True
    x_tip: bool | None = Field(None, description="None = include_tip")
    y_tip: bool | None = Field(None, description="None = include_tip")


# Must equal AXES_PREVIEW_METADATA_VERSION in manim-timeline/src/lib/axesPreviewRequest.ts; the
# editor ignores anchors from any other version.
AXES_PREVIEW_METADATA_VERSION = 2


class AxesPreviewResponse(BaseModel):
    ok: bool
    png_base64: str | None = None
    png_width: int | None = None
    png_height: int | None = None
    left: float | None = None
    right: float | None = None
    top: float | None = None
    bottom: float | None = None
    offset_ink_x: float | None = None
    offset_ink_y: float | None = None
    # Post-recenter Manim coordinates, not crop-relative pixels. v2 (same fields as v1): the
    # group is built exactly as the export builds it (label sides for per-axis display, range
    # numbers as JS prints them, lengths rounded like toFixed(2), number size on the NumberLine),
    # so v1 pictures and anchors from an older server are stale.
    metadata_version: int | None = None
    origin_x: float | None = None
    origin_y: float | None = None
    x_unit_x: float | None = None
    x_unit_y: float | None = None
    y_unit_x: float | None = None
    y_unit_y: float | None = None
    coord_left: float | None = None
    coord_right: float | None = None
    coord_top: float | None = None
    coord_bottom: float | None = None
    # True when axis_visibility / x_ticks / y_ticks / x_tip / y_tip were applied; an older
    # server ignores those fields and leaves this out.
    axis_options_applied: bool | None = None
    error: str | None = None


def mobject_to_cropped_png_base64(
    mob: Mobject,
) -> tuple[str, int, int, float, float, float, float, float, float, float, float]:
    """Rasterize *mob*, crop to ink, return PNG + pixel size + ink extents in Manim units.

    **Critical:** ``mob.get_image()`` renders onto a **full-frame Camera**
    (``config.frame_width × config.frame_height``), NOT just the mobject bbox.
    Pixel↔Manim mapping must use the *camera frame*, not mob edges.
    """
    frame_w = float(config.frame_width)
    frame_h = float(config.frame_height)

    # Manim 0.21's Mobject.get_image() calls Camera() without importing it.
    # Pass an explicit camera so preview PNG rasterization still works.
    img = mob.get_image(camera=Camera())
    pil_rgba = img.convert("RGBA")
    arr = np.asarray(pil_rgba, dtype=np.uint8).copy()
    hpx, wpx = arr.shape[0], arr.shape[1]

    # Manim scene background is black; make it transparent
    r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]
    is_bg = (r <= 12) & (g <= 12) & (b <= 12)
    arr[is_bg] = (0, 0, 0, 0)

    mask = arr[:, :, 3] > 10
    if not np.any(mask) or wpx <= 0 or hpx <= 0:
        tiny = Image.new("RGBA", (1, 1), (0, 0, 0, 0))
        buf = BytesIO()
        tiny.save(buf, format="PNG")
        fw = float(mob.get_width())
        fh = float(mob.get_height())
        return (
            base64.b64encode(buf.getvalue()).decode("ascii"),
            1, 1, fw, fh, 0.0, 0.0,
            float(mob.get_left()[0]), float(mob.get_right()[0]),
            float(mob.get_top()[1]), float(mob.get_bottom()[1]),
        )

    rows = np.where(np.any(mask, axis=1))[0]
    cols = np.where(np.any(mask, axis=0))[0]
    y0, y1 = int(rows[0]), int(rows[-1])
    x0, x1 = int(cols[0]), int(cols[-1])
    pad = 2
    y0 = max(0, y0 - pad)
    y1 = min(hpx - 1, y1 + pad)
    x0 = max(0, x0 - pad)
    x1 = min(wpx - 1, x1 + pad)

    # Pixel↔Manim: full-frame camera, origin at center.
    #   col c  →  x = -frame_w/2 + c/wpx * frame_w
    #   row r  →  y = +frame_h/2 - r/hpx * frame_h
    ink_left_x   = -frame_w / 2 + x0 / wpx * frame_w
    ink_right_x  = -frame_w / 2 + (x1 + 1) / wpx * frame_w
    ink_top_y    =  frame_h / 2 - y0 / hpx * frame_h
    ink_bottom_y =  frame_h / 2 - (y1 + 1) / hpx * frame_h

    ink_w = max(ink_right_x - ink_left_x, 1e-12)
    ink_h = max(ink_top_y - ink_bottom_y, 1e-12)

    cx_mob = float(mob.get_center()[0])
    cy_mob = float(mob.get_center()[1])
    off_x = (ink_left_x + ink_right_x) / 2.0 - cx_mob
    off_y = (ink_top_y + ink_bottom_y) / 2.0 - cy_mob

    cropped = arr[y0 : y1 + 1, x0 : x1 + 1]
    out = Image.fromarray(cropped, mode="RGBA")
    buf = BytesIO()
    out.save(buf, format="PNG")
    return (
        base64.b64encode(buf.getvalue()).decode("ascii"),
        out.width,
        out.height,
        ink_w,
        ink_h,
        off_x,
        off_y,
        ink_left_x,
        ink_right_x,
        ink_top_y,
        ink_bottom_y,
    )


def _wrap_segment_for_style(seg: Segment, bold: bool, italic: bool) -> Segment:
    """Wrap segment content with standard LaTeX (polyglossia + amsmath).

    Skips wrapping if ``{`` / ``}`` appear in content (avoid brittle TeX).
    """
    if not bold and not italic:
        return seg
    c = seg.content
    if "{" in c or "}" in c:
        return seg
    if seg.is_math:
        if bold and italic:
            c = rf"\mathbf{{\mathit{{{c}}}}}"
        elif bold:
            c = rf"\mathbf{{{c}}}"
        else:
            c = rf"\mathit{{{c}}}"
    else:
        if bold and italic:
            c = rf"\textbf{{\textit{{{c}}}}}"
        elif bold:
            c = rf"\textbf{{{c}}}"
        else:
            c = rf"\textit{{{c}}}"
    return dc_replace(seg, content=c)


def _segments_with_style_wraps(
    tex: str, styles: list[SegmentStyleIn] | None, base_lang: str = "he"
) -> list[Segment]:
    """Same segment list as ``parse_segments(tex)``, with bold/italic LaTeX wraps applied per style."""
    parsed = parse_segments(tex, base_lang)
    if not APPLY_TEX_BOLD_ITALIC or not styles:
        return parsed
    if not any(s.bold or s.italic for s in styles):
        return parsed
    by_j = {s.parse_index: s for s in styles}
    new_segs: list[Segment] = []
    for j, seg in enumerate(parsed):
        st = by_j.get(j)
        if st is not None and (st.bold or st.italic):
            new_segs.append(_wrap_segment_for_style(seg, st.bold, st.italic))
        else:
            new_segs.append(seg)
    return new_segs


def _apply_segment_styles(line: HebrewMathLine, styles: list[SegmentStyleIn]) -> None:
    for st in styles:
        j = st.parse_index
        if j < 0 or j >= len(line.submobjects):
            continue
        mob = line[j]
        if st.color:
            try:
                if ManimColor is not None:
                    mob.set_color(ManimColor(st.color))
                else:
                    mob.set_color(st.color)
            except Exception:
                mob.set_color(st.color)


def _failure_text(e: BaseException, tb: str | None = None) -> str:
    """Error text for a failed measure: a plain-words first line when TeX failed, then details."""
    details = f"{type(e).__name__}: {e}" + (f"\n{tb}" if tb else "")
    summary = summarize_tex_failure(e)
    return f"{summary}\n\n{details}" if summary else details


def _auto_wrapped(line: HebrewMathLine) -> bool | None:
    """Rows TeX typeset vs. rows the line's own outer breaks ask for (None = unknown)."""
    rows = getattr(line, "typeset_rows", None)
    breaks = getattr(line, "explicit_breaks", None)
    if rows is None or breaks is None:
        return None
    if rows > breaks + 1:
        return True
    if rows == breaks + 1:
        return False
    return None


def measure_line(req: MeasureRequest) -> MeasureResponse:
    try:
        kwargs: dict = {"font_size": req.font_size, "count_rows": True}
        if req.hebrew_font is not None:
            kwargs["hebrew_font"] = req.hebrew_font
        if req.math_font is not None:
            kwargs["math_font"] = req.math_font
        kwargs["base_dir"] = req.base_dir
        if req.english_font is not None:
            kwargs["english_font"] = req.english_font
        base_lang = "en" if req.base_dir == "ltr" else "he"

        # Always the multi-arg form the exporter emits, so line[i] is segment i as typed.
        if req.parts:
            line = HebrewMathLine(*req.parts, **kwargs)
        else:
            styled_segs = _segments_with_style_wraps(req.tex, req.segment_styles, base_lang)
            line = HebrewMathLine(*[segment_part(s, base_lang) for s in styled_segs], **kwargs)
        w = float(line.get_width())
        h = float(line.get_height())

        png_b64: str | None = None
        pw: int | None = None
        ph: int | None = None
        w_ink: float | None = None
        h_ink: float | None = None
        ox_ink: float | None = None
        oy_ink: float | None = None
        ilx = irx = ity = iby = None
        if req.include_preview:
            if req.segment_styles:
                _apply_segment_styles(line, req.segment_styles)
            (
                png_b64,
                pw,
                ph,
                w_ink,
                h_ink,
                ox_ink,
                oy_ink,
                ilx,
                irx,
                ity,
                iby,
            ) = mobject_to_cropped_png_base64(line)
        else:
            png_b64 = None
            pw = ph = None
            w_ink, h_ink = w, h
            ox_ink, oy_ink = 0.0, 0.0
            ilx = float(line.get_left()[0])
            irx = float(line.get_right()[0])
            ity = float(line.get_top()[1])
            iby = float(line.get_bottom()[1])

        seg_boxes: list[SegmentBoxOut] = []
        for i, sub in enumerate(line):
            c = sub.get_center()
            seg = line.segments[i] if i < len(line.segments) else None
            seg_boxes.append(
                SegmentBoxOut(
                    cx=float(c[0]),
                    cy=float(c[1]),
                    w=float(sub.get_width()),
                    h=float(sub.get_height()),
                    is_math=bool(getattr(seg, "is_math", False)) if seg is not None else None,
                )
            )

        _MIN_BOX = 1e-3
        math_child_boxes: list[MathSegmentChildrenOut] = []
        for i, sub in enumerate(line):
            seg = line.segments[i] if i < len(line.segments) else None
            is_math = bool(getattr(seg, "is_math", False)) if seg is not None else False
            if not is_math:
                continue
            kids: list[MathChildBoxOut] = []
            for j, ch in enumerate(sub.submobjects):
                cw = float(ch.get_width())
                chh = float(ch.get_height())
                if cw < _MIN_BOX and chh < _MIN_BOX:
                    continue
                cc = ch.get_center()
                kids.append(
                    MathChildBoxOut(
                        child_index=j,
                        cx=float(cc[0]),
                        cy=float(cc[1]),
                        w=cw,
                        h=chh,
                    )
                )
            if kids:
                math_child_boxes.append(
                    MathSegmentChildrenOut(segment_index=i, children=kids)
                )

        return MeasureResponse(
            ok=True,
            width=w,
            height=h,
            width_ink=w_ink,
            height_ink=h_ink,
            offset_ink_x=ox_ink,
            offset_ink_y=oy_ink,
            ink_left_x=ilx,
            ink_right_x=irx,
            ink_top_y=ity,
            ink_bottom_y=iby,
            left=float(line.get_left()[0]),
            right=float(line.get_right()[0]),
            top=float(line.get_top()[1]),
            bottom=float(line.get_bottom()[1]),
            png_base64=png_b64,
            png_width=pw,
            png_height=ph,
            segment_boxes=seg_boxes or None,
            math_child_boxes=math_child_boxes or None,
            auto_wrapped=_auto_wrapped(line),
        )
    except Exception as e:
        return MeasureResponse(ok=False, error=_failure_text(e, traceback.format_exc()))


def _mob_box(mob: Mobject) -> SegmentBoxOut | None:
    if not mob.family_members_with_points():
        return None
    c = mob.get_center()
    return SegmentBoxOut(cx=float(c[0]), cy=float(c[1]), w=float(mob.get_width()), h=float(mob.get_height()))


def measure_matrix(req: MatrixMeasureRequest) -> MatrixMeasureResponse:
    """Build the ``HebrewMatrix`` the exporter would emit; return its boxes (and a preview PNG)."""
    try:
        rows = len(req.entries)
        cols = len(req.entries[0]) if rows else 0
        if not (1 <= rows <= MATRIX_MAX_SIZE and 1 <= cols <= MATRIX_MAX_SIZE):
            raise ValueError(f"a matrix needs 1-{MATRIX_MAX_SIZE} rows and columns")
        if any(len(r) != cols for r in req.entries):
            raise ValueError("every row needs the same number of entries")
        if any(len(e) > 500 for r in req.entries for e in r):
            raise ValueError("an entry is longer than 500 characters")
        if req.bracket not in MATRIX_BRACKETS:
            raise ValueError(f"unknown bracket {req.bracket!r}")
        color = _manim_color_maybe(req.color) if req.color else WHITE
        entry_colors = None
        if req.entry_colors is not None:
            if len(req.entry_colors) != rows or any(len(r) != cols for r in req.entry_colors):
                raise ValueError("entry_colors must have the same shape as entries")
            entry_colors = [[_manim_color_maybe(c) if c else None for c in r] for r in req.entry_colors]
        m = HebrewMatrix(
            req.entries,
            bracket=req.bracket,
            align=req.align,
            augment_col=req.augment_col,
            row_spacing=req.row_spacing,
            col_spacing=req.col_spacing,
            font_size=req.font_size,
            color=color,
            entry_colors=entry_colors,
        )
        out = MatrixMeasureResponse(ok=True, width=float(m.get_width()), height=float(m.get_height()))
        if req.include_preview:
            (
                out.png_base64, out.png_width, out.png_height, out.width_ink, out.height_ink,
                out.offset_ink_x, out.offset_ink_y, out.ink_left_x, out.ink_right_x,
                out.ink_top_y, out.ink_bottom_y,
            ) = mobject_to_cropped_png_base64(m)
        else:
            out.width_ink, out.height_ink = out.width, out.height
            out.offset_ink_x = out.offset_ink_y = 0.0
            out.ink_left_x = float(m.get_left()[0])
            out.ink_right_x = float(m.get_right()[0])
            out.ink_top_y = float(m.get_top()[1])
            out.ink_bottom_y = float(m.get_bottom()[1])
        cells: list[MatrixCellBoxOut] = []
        for i in range(m.n_rows):
            for j in range(m.n_cols):
                b = _mob_box(m.get_entry(i, j))
                if b is not None:
                    cells.append(MatrixCellBoxOut(row=i, col=j, cx=b.cx, cy=b.cy, w=b.w, h=b.h))
        out.cell_boxes = cells
        left, right = m.get_brackets()
        out.left_bracket_box = _mob_box(left)
        out.right_bracket_box = _mob_box(right)
        out.bar_box = _mob_box(m.get_bar())
        return out
    except Exception as e:
        return MatrixMeasureResponse(ok=False, error=_failure_text(e))


def _manim_color_maybe(hex_str: str) -> object:
    s = hex_str.strip()
    if not s:
        return s
    if ManimColor is not None:
        try:
            return ManimColor(s)
        except Exception:
            return s
    return s


def _resolve_tip_shape_class(name: str | None) -> type | None:
    if not name:
        return None
    n = name.strip()
    if not n or n.lower() == "default":
        return None
    try:
        import manim as m

        cls = getattr(m, n, None)
        return cls if isinstance(cls, type) else None
    except Exception:
        return None


def preview_axes_raster(req: AxesPreviewRequest) -> AxesPreviewResponse:
    """Build ``Axes`` like the timeline exporter and return a transparent cropped PNG."""
    try:
        grp, ax = _axes_preview_group(req)
        x_min, x_max, _ = req.x_range
        y_min, y_max, _ = req.y_range

        # Capture the actual graph transform after the whole export group has been
        # recentered. Crop ink bounds are intentionally independent of this geometry.
        origin = ax.c2p(0, 0)
        x_unit = ax.c2p(1, 0) - origin
        y_unit = ax.c2p(0, 1) - origin
        corners = [ax.c2p(x_min, y_min), ax.c2p(x_max, y_max)]

        (
            png_b64,
            pw,
            ph,
            _w_ink,
            _h_ink,
            ox_ink,
            oy_ink,
            ilx,
            irx,
            ity,
            iby,
        ) = mobject_to_cropped_png_base64(grp)

        return AxesPreviewResponse(
            ok=True,
            png_base64=png_b64,
            png_width=pw,
            png_height=ph,
            left=float(ilx),
            right=float(irx),
            top=float(ity),
            bottom=float(iby),
            offset_ink_x=float(ox_ink),
            offset_ink_y=float(oy_ink),
            metadata_version=AXES_PREVIEW_METADATA_VERSION,
            origin_x=float(origin[0]), origin_y=float(origin[1]),
            x_unit_x=float(x_unit[0]), x_unit_y=float(x_unit[1]),
            y_unit_x=float(y_unit[0]), y_unit_y=float(y_unit[1]),
            coord_left=float(min(c[0] for c in corners)),
            coord_right=float(max(c[0] for c in corners)),
            coord_top=float(max(c[1] for c in corners)),
            coord_bottom=float(min(c[1] for c in corners)),
            axis_options_applied=True,
        )
    except Exception as e:
        return AxesPreviewResponse(
            ok=False,
            error=f"{type(e).__name__}: {e}\n{traceback.format_exc()}",
        )


def _js_number(v: float) -> int | float:
    """A range value as the exporter writes it: JS prints a whole number without ``.0``.

    Manim takes the numbers' decimal places from the step, so ``1.0`` would draw ``-2.0``
    where the video draws ``-2``, and the wider numbers move the centred group.
    """
    f = float(v)
    if f.is_integer() and abs(f) < 1e21:  # JS switches to exponent notation at 1e21
        return int(f)
    return f


def _js_to_fixed2(v: float) -> float:
    """``Number(v.toFixed(2))`` for the exporter's ``x_length``/``y_length`` (ties away from zero)."""
    from decimal import ROUND_HALF_UP, Decimal

    return float(Decimal(float(v)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def _axes_preview_group(req: AxesPreviewRequest):
    """The centred export group (axes + visible labels) and its ``Axes``; raises on bad input."""
    from manim import Axes, DOWN, LEFT, ORIGIN, RIGHT, UP, VGroup

    x_min, x_max, x_step = req.x_range
    y_min, y_max, y_step = req.y_range
    numeric_values = (*req.x_range, *req.y_range, req.scale_x, req.scale_y)
    if not all(math.isfinite(v) for v in numeric_values):
        raise ValueError("axis ranges and scales must be finite")
    if req.scale_x < 0.01 or req.scale_y < 0.01:
        raise ValueError("axis scales must be at least 0.01")
    if x_min >= x_max or y_min >= y_max or x_step <= 0 or y_step <= 0:
        raise ValueError("axis ranges must be increasing and steps positive")
    # The export writes lengths with JS ``toFixed(2)`` and ranges as JS prints them.
    x_length = _js_to_fixed2((x_max - x_min) * req.scale_x)
    y_length = _js_to_fixed2((y_max - y_min) * req.scale_y)
    x_min, x_max, x_step = (_js_number(v) for v in (x_min, x_max, x_step))
    y_min, y_max, y_step = (_js_number(v) for v in (y_min, y_max, y_step))

    show_x = req.axis_visibility in ("both", "x")
    show_y = req.axis_visibility in ("both", "y")
    stored_x_tip = req.include_tip if req.x_tip is None else req.x_tip
    stored_y_tip = req.include_tip if req.y_tip is None else req.y_tip
    x_tip = show_x and stored_x_tip
    y_tip = show_y and stored_y_tip
    # Same test as the editor's ``resolveAxisDisplay(...).custom``, which picks the export path.
    custom = (
        req.axis_visibility != "both"
        or not req.x_ticks
        or not req.y_ticks
        or stored_x_tip != req.include_tip
        or stored_y_tip != req.include_tip
    )

    axis_config: dict = {}
    if req.include_numbers:
        axis_config["include_numbers"] = True
    if req.number_font_size is not None:
        # The export passes the number size to the NumberLine (``axis_config["font_size"]``).
        axis_config["font_size"] = float(req.number_font_size)

    dec_cfg: dict = {}
    if req.number_color and req.number_color.strip():
        dec_cfg["color"] = _manim_color_maybe(req.number_color)
    if dec_cfg:
        axis_config["decimal_number_config"] = dec_cfg

    if req.axis_color and req.axis_color.strip():
        axis_config["stroke_color"] = _manim_color_maybe(req.axis_color)
    if req.axis_stroke_width is not None:
        axis_config["stroke_width"] = float(req.axis_stroke_width)
    if req.tick_length is not None:
        axis_config["tick_size"] = float(req.tick_length)

    if x_tip or y_tip:
        tip_cls = _resolve_tip_shape_class(req.tip_shape)
        if tip_cls is not None:
            axis_config["tip_shape"] = tip_cls
        if req.tip_height is not None:
            axis_config["tip_height"] = float(req.tip_height)
        if req.tip_width is not None:
            axis_config["tip_width"] = float(req.tip_width)

    # Per-axis choices go in x_axis_config / y_axis_config, which Manim merges over
    # axis_config (and over the global ``tips``), so one axis cannot inherit the other's.
    x_axis_config: dict = {"include_tip": x_tip, "include_ticks": show_x and req.x_ticks}
    y_axis_config: dict = {"include_tip": y_tip, "include_ticks": show_y and req.y_ticks}
    if not show_x:
        x_axis_config["include_numbers"] = False
    if not show_y:
        y_axis_config["include_numbers"] = False

    kwargs: dict = {
        "x_range": [x_min, x_max, x_step],
        "y_range": [y_min, y_max, y_step],
        "x_length": x_length,
        "y_length": y_length,
        "x_axis_config": x_axis_config,
        "y_axis_config": y_axis_config,
    }
    if not (x_tip or y_tip):
        kwargs["tips"] = False
    if axis_config:
        kwargs["axis_config"] = axis_config

    ax = Axes(**kwargs)
    # A hidden axis keeps its bare shaft (no ticks, numbers or tip) as part of the Axes,
    # so c2p, the anchors and the centred group still use its range; it just has no ink.
    for axis, shown in ((ax.x_axis, show_x), (ax.y_axis, show_y)):
        if not shown:
            axis.set_stroke(opacity=0)
            axis.set_fill(opacity=0)

    tick_kw: dict = {}
    if req.tick_color and req.tick_color.strip():
        tick_kw["color"] = _manim_color_maybe(req.tick_color)
    if req.tick_stroke_width is not None:
        tick_kw["width"] = float(req.tick_stroke_width)
    if tick_kw:
        for axis in (ax.x_axis, ax.y_axis):
            ticks = getattr(axis, "ticks", None)
            if ticks is not None and len(ticks.submobjects) > 0:
                ticks.set_stroke(**tick_kw)

    if req.tip_stroke_width is not None or req.tip_fill_opacity is not None:
        for axis, has_tip in ((ax.x_axis, x_tip), (ax.y_axis, y_tip)):
            _tip = getattr(axis, "tip", None) if has_tip else None
            if _tip is None:
                continue
            if req.tip_stroke_width is not None:
                _tip.set_stroke(width=float(req.tip_stroke_width))
            if req.tip_fill_opacity is not None:
                _tip.set_fill(opacity=float(req.tip_fill_opacity))

    # Labels as the export places them (codegen/graphCodegen.ts): the ordinary look puts x below
    # and y left of the axis end; per-axis display does that only beside a tip and puts the label
    # past the end of a tipless axis (x right, y above). Labels count toward the centred group.
    parts: list = [ax]
    xl = req.x_label.strip() if req.x_label and show_x else ""
    yl = req.y_label.strip() if req.y_label and show_y else ""
    if xl:
        label = HebrewMathLine(xl, font_size=36, hebrew_font="Alef")
        label.next_to(ax.x_axis.get_end(), RIGHT if custom and not x_tip else DOWN, buff=0.25)
        parts.append(label)
    if yl:
        label = HebrewMathLine(yl, font_size=36, hebrew_font="Alef")
        label.next_to(ax.y_axis.get_end(), UP if custom and not y_tip else LEFT, buff=0.25)
        parts.append(label)
    grp = VGroup(*parts)
    grp.move_to(ORIGIN)
    return grp, ax


_NIQQUD_RE = re.compile(r"[\u0591-\u05C7]")
_PUNCT_RE = re.compile(r"[^\w\s]", re.UNICODE)


def _normalize_hebrew(s: str) -> str:
    """Normalize text for alignment matching (not for display)."""
    cleaned = s.strip().lower()
    cleaned = _NIQQUD_RE.sub("", cleaned)
    cleaned = _PUNCT_RE.sub("", cleaned)
    return " ".join(cleaned.split())


def _tokenize_script(script: str | None) -> list[dict[str, str | None]]:
    """Split script into text words and opaque $...$ math spans."""
    if not script or not script.strip():
        return []
    tokens: list[dict[str, str | None]] = []
    for part in re.split(r"(\$[^$]*\$)", script):
        if not part.strip():
            continue
        if part.startswith("$") and part.endswith("$") and len(part) >= 2:
            tokens.append({"kind": "math", "display": part, "norm": None})
            continue
        for word in re.findall(r"\S+", part):
            word = word.strip()
            if word:
                tokens.append(
                    {
                        "kind": "text",
                        "display": word,
                        "norm": _normalize_hebrew(word),
                    }
                )
    return tokens


def _script_words(script: str | None) -> list[str]:
    """Display tokens from script (text words + math spans)."""
    return [str(t["display"]) for t in _tokenize_script(script)]


def _token_similarity(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    return difflib.SequenceMatcher(None, a, b).ratio()


def _fuzzy_anchor_pairs(
    script_norms: list[str],
    whisper_norms: list[str],
    sim_floor: float = 0.45,
    ins_cost: float = 0.4,
    del_cost: float = 0.6,
) -> list[tuple[int, int]]:
    """Monotonically align script text tokens to Whisper words by fuzzy similarity.

    Uses Needleman-Wunsch so ASR misspellings still anchor (e.g. "פונקציית" ~ "פונקציה"), while
    merged/extra Whisper words (like a spoken formula split into many tokens) are treated as
    insertions/deletions rather than forcing a bad 1:1 mapping. Returns (script_index, whisper_index)
    pairs whose similarity clears ``sim_floor``.
    """
    k = len(script_norms)
    n = len(whisper_norms)
    if k == 0 or n == 0:
        return []

    dp = [[0.0] * (n + 1) for _ in range(k + 1)]
    back = [[0] * (n + 1) for _ in range(k + 1)]
    for i in range(1, k + 1):
        dp[i][0] = i * del_cost
        back[i][0] = 1
    for j in range(1, n + 1):
        dp[0][j] = j * ins_cost
        back[0][j] = 2

    for i in range(1, k + 1):
        for j in range(1, n + 1):
            sim = _token_similarity(script_norms[i - 1], whisper_norms[j - 1])
            diag = dp[i - 1][j - 1] + (1.0 - sim)
            up = dp[i - 1][j] + del_cost  # skip a script token
            left = dp[i][j - 1] + ins_cost  # skip a Whisper word
            best, choice = diag, 0
            if up < best:
                best, choice = up, 1
            if left < best:
                best, choice = left, 2
            dp[i][j] = best
            back[i][j] = choice

    pairs: list[tuple[int, int]] = []
    i, j = k, n
    while i > 0 and j > 0:
        choice = back[i][j]
        if choice == 0:
            if _token_similarity(script_norms[i - 1], whisper_norms[j - 1]) >= sim_floor:
                pairs.append((i - 1, j - 1))
            i -= 1
            j -= 1
        elif choice == 1:
            i -= 1
        else:
            j -= 1
    pairs.reverse()
    return pairs


def _fill_gap_by_whisper_index(
    gap_tokens: list[int],
    w_lo: int,
    w_hi: int,
    word_boundaries: list[dict[str, float | str]],
    timings: list[tuple[float, float] | None],
) -> None:
    """Map gap tokens onto Whisper words [w_lo, w_hi] by proportional index.

    This preserves the actual speech rhythm (from Whisper's word times) even when the script text
    does not string-match the ASR output, so bookmarks are never spread evenly across the clip.
    """
    m = len(gap_tokens)
    available = w_hi - w_lo + 1
    for j, tok_i in enumerate(gap_tokens):
        a = min(w_lo + (j * available) // m, w_hi)
        b = min(max(w_lo + ((j + 1) * available) // m - 1, a), w_hi)
        timings[tok_i] = (
            float(word_boundaries[a]["start"]),
            float(word_boundaries[b]["end"]),
        )


def _align_script_to_word_timings(
    script: str | None,
    word_boundaries: list[dict[str, float | str]],
    duration: float,
) -> list[dict[str, float | str]]:
    """Align script tokens to Whisper word timings using text anchors and index interpolation."""
    tokens = _tokenize_script(script)
    if not tokens:
        return word_boundaries

    n_whisper = len(word_boundaries)
    if n_whisper == 0:
        if duration <= 0.0:
            return [{"word": str(t["display"]), "start": 0.0, "end": 0.0} for t in tokens]
        step = duration / max(len(tokens), 1)
        return [
            {
                "word": str(t["display"]),
                "start": i * step,
                "end": (i + 1) * step,
            }
            for i, t in enumerate(tokens)
        ]

    whisper_norms = [_normalize_hebrew(str(wb["word"])) for wb in word_boundaries]

    text_indices = [i for i, t in enumerate(tokens) if t["kind"] == "text"]
    script_text_norms = [str(tokens[i]["norm"]) for i in text_indices]

    # Fuzzy-align script text tokens to Whisper words (tolerates ASR errors and merged/split words),
    # then treat matches as timing anchors. Unmatched runs (incl. math) are filled from the gap.
    anchors = sorted(
        (text_indices[ti], wj)
        for ti, wj in _fuzzy_anchor_pairs(script_text_norms, whisper_norms)
    )

    timings: list[tuple[float, float] | None] = [None] * len(tokens)
    for tok_i, w_i in anchors:
        wb = word_boundaries[w_i]
        timings[tok_i] = (float(wb["start"]), float(wb["end"]))

    # Fill the token spans between consecutive anchors (with virtual anchors at the ends) by
    # mapping onto the Whisper words that fall between the same anchors, proportionally by index.
    sentinels = [(-1, -1)] + anchors + [(len(tokens), n_whisper)]
    for (s_left, w_left), (s_right, w_right) in zip(sentinels, sentinels[1:]):
        gap_tokens = list(range(s_left + 1, s_right))
        if not gap_tokens:
            continue
        w_lo = w_left + 1
        w_hi = w_right - 1
        if w_hi >= w_lo:
            _fill_gap_by_whisper_index(gap_tokens, w_lo, w_hi, word_boundaries, timings)
        else:
            # No Whisper words between these anchors: interpolate across the empty time span.
            left_t = float(word_boundaries[w_left]["end"]) if w_left >= 0 else 0.0
            right_t = (
                float(word_boundaries[w_right]["start"]) if w_right < n_whisper else duration
            )
            span = max(right_t - left_t, 0.01)
            step = span / len(gap_tokens)
            for j, tok_i in enumerate(gap_tokens):
                start = left_t + j * step
                timings[tok_i] = (start, max(start + 0.01, left_t + (j + 1) * step))

    aligned: list[dict[str, float | str]] = []
    prev_end = 0.0
    for i, token in enumerate(tokens):
        if timings[i] is None:
            start = prev_end
            end = min(duration, start + 0.01) if duration > 0 else start + 0.01
        else:
            start, end = timings[i]
        if start < prev_end:
            start = prev_end
        if end <= start:
            end = start + 0.01
        aligned.append({"word": str(token["display"]), "start": start, "end": end})
        prev_end = end

    return aligned


def _script_match_ratio(
    script: str | None,
    word_boundaries: list[dict[str, float | str]],
) -> float | None:
    """Share of the script's text words that Whisper heard (fuzzy anchors), or None without a script.

    A low value means the speaker strayed from the script, so script-aligned bookmarks may be off;
    the editor then offers Whisper's own words instead.
    """
    tokens = _tokenize_script(script)
    text_norms = [str(t["norm"]) for t in tokens if t["kind"] == "text"]
    if not text_norms:
        return None
    if not word_boundaries:
        return 0.0
    whisper_norms = [_normalize_hebrew(str(wb["word"])) for wb in word_boundaries]
    return round(len(_fuzzy_anchor_pairs(text_norms, whisper_norms)) / len(text_norms), 3)


def _dump_transcribe_debug(payload: dict) -> None:
    """Write the latest transcription/alignment details to a JSON file for diagnosis."""
    try:
        path = os.path.join(_DATA_ROOT, "transcribe_debug_latest.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
    except Exception:
        pass


def _decode_audio_mono(abs_path: str, sr: int = 16000):
    """Decode an audio file to a mono float32 numpy waveform via ffmpeg. Best-effort."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg or not abs_path or not os.path.isfile(abs_path):
        return None, sr
    try:
        proc = subprocess.run(
            [
                ffmpeg,
                "-v",
                "error",
                "-i",
                abs_path,
                "-ac",
                "1",
                "-ar",
                str(sr),
                "-f",
                "f32le",
                "-",
            ],
            capture_output=True,
            check=True,
        )
        samples = np.frombuffer(proc.stdout, dtype=np.float32)
        return samples, sr
    except Exception:
        return None, sr


def _snap_boundaries_to_onsets(
    word_boundaries: list[dict[str, float | str]],
    abs_path: str,
) -> list[dict[str, float | str]]:
    """Correct boundary starts that fall in silence to the following speech onset.

    Whisper word starts can be early: a word may be timestamped inside a silent lead-in or pause.
    Only when a word's start lands in silence do we move it forward to the next speech onset
    (bounded by the next word). Words whose start is already inside speech (continuous talking)
    keep Whisper's timing, since energy gives no reliable per-word onset there. Best-effort: any
    failure returns the input unchanged.
    """
    if not word_boundaries:
        return word_boundaries

    samples, sr = _decode_audio_mono(abs_path)
    if samples is None or samples.size == 0:
        return word_boundaries

    win = max(1, int(sr * 0.025))
    hop = max(1, int(sr * 0.010))
    n = samples.size
    if n < win:
        return word_boundaries

    num_frames = 1 + (n - win) // hop
    if num_frames <= 1:
        return word_boundaries

    sq = samples.astype(np.float64) ** 2
    csum = np.concatenate([[0.0], np.cumsum(sq)])
    starts = np.arange(num_frames) * hop
    frame_energy = np.sqrt((csum[starts + win] - csum[starts]) / win)
    frame_times = (starts + win / 2.0) / sr
    clip_end = float(frame_times[-1])

    noise = float(np.percentile(frame_energy, 20))
    peak = float(np.percentile(frame_energy, 95))
    if peak <= noise:
        return word_boundaries
    threshold = noise + 0.15 * (peak - noise)

    count = len(word_boundaries)

    def frame_index(t: float) -> int:
        idx = int(np.searchsorted(frame_times, t))
        return min(max(idx, 0), num_frames - 1)

    result: list[dict[str, float | str]] = []
    prev_start = 0.0
    for i, wb in enumerate(word_boundaries):
        start = float(wb["start"])
        end = float(wb["end"])
        next_start = (
            float(word_boundaries[i + 1]["start"]) if i + 1 < count else clip_end
        )

        snapped = start
        # Only correct the start if Whisper placed it inside silence; then advance to the first
        # speech frame before the next word begins. Starts already inside speech are trusted.
        if frame_energy[frame_index(start)] < threshold:
            hi = max(start, min(next_start, clip_end))
            mask = (frame_times >= start) & (frame_times <= hi)
            if mask.any():
                for k in np.where(mask)[0]:
                    if frame_energy[k] >= threshold:
                        snapped = float(frame_times[k])
                        break

        upper = max(prev_start, min(end - 0.01, next_start))
        snapped = max(prev_start, min(snapped, upper))
        new_wb = dict(wb)
        new_wb["start"] = snapped
        if float(new_wb["end"]) <= snapped:
            new_wb["end"] = snapped + 0.01
        result.append(new_wb)
        prev_start = snapped

    return result


# Peak control before a loudness gain. The final true-peak limiter is meant for occasional peaks;
# a quiet take raised by +10 dB or more would otherwise be limited up to ~10 dB on the loudest
# syllables, which sounds harsh and squashed. When the limiter would cut more than
# _LIMITER_MAX_DB, a gentle speech compressor (only above the loudest syllables) runs before the
# gain, so the limiter is left with a few dB on short peaks. Measured on real narration takes
# (-28 LUFS, peaks -4 dBTP, to -16 LUFS): cuts over 4 dB drop from ~40 frames to ~8 per 15 s.
_LIMITER_MAX_DB = 3.0
_PEAK_COMP_RATIO = 3.0
_PEAK_COMP_ABOVE_LOUDNESS_DB = 10.0
_PEAK_COMP_FILTER = "acompressor=threshold={t:.2f}dB:ratio={r:g}:attack=5:release=120:knee=4"


def _peak_compressor_threshold_db(
    input_i: float, input_tp: float, target_i: float, target_tp: float
) -> float | None:
    """Compressor threshold (dBFS, before the gain), or None when the plain gain leaves the
    limiter at most ``_LIMITER_MAX_DB`` to cut (it only trims occasional peaks then).

    The threshold sits ``_PEAK_COMP_ABOVE_LOUDNESS_DB`` above the speech loudness, so only the
    loudest syllables are compressed and the body of the voice keeps its dynamics.
    """
    if input_i < -60.0:  # (near) silence: nothing to level
        return None
    overshoot = input_tp + (target_i - input_i) - target_tp
    if overshoot <= _LIMITER_MAX_DB:
        return None
    return input_i + _PEAK_COMP_ABOVE_LOUDNESS_DB


# Trailing-silence trim for recordings. Whisper often ends the last word early, which cut off the
# last syllable of a take. These control how far past that end the clip keeps going.
_SPEECH_END_TAIL_S = 0.3  # silence kept after the last audible speech
_SPEECH_END_MAX_GAP_S = 0.2  # quiet gap that still counts as the same utterance
_SPEECH_END_SEARCH_S = 1.5  # how far past Whisper's end to look for trailing speech


def _speech_end_seconds(whisper_end: float, abs_path: str) -> float | None:
    """Clip length for a take: the end of audible speech plus a short tail.

    Starts from Whisper's last word end and follows the waveform forward while it is still above a
    low energy threshold (soft final consonants count), bridging gaps up to
    ``_SPEECH_END_MAX_GAP_S``. A sound well after that (such as the click on the stop button) is not
    followed. Never shorter than ``whisper_end + tail`` and never longer than the file. Returns None
    when the audio can't be decoded.
    """
    samples, sr = _decode_audio_mono(abs_path)
    if samples is None or samples.size == 0:
        return None
    file_len = samples.size / float(sr)

    win = max(1, int(sr * 0.025))
    hop = max(1, int(sr * 0.010))
    n = samples.size
    if n < win:
        return file_len
    num_frames = 1 + (n - win) // hop
    sq = samples.astype(np.float64) ** 2
    csum = np.concatenate([[0.0], np.cumsum(sq)])
    starts = np.arange(num_frames) * hop
    frame_energy = np.sqrt((csum[starts + win] - csum[starts]) / win)
    frame_times = (starts + win / 2.0) / sr

    speech_end = max(0.0, whisper_end)
    noise = float(np.percentile(frame_energy, 20))
    peak = float(np.percentile(frame_energy, 95))
    if peak > noise:
        threshold = noise + 0.05 * (peak - noise)
        limit = whisper_end + _SPEECH_END_SEARCH_S
        k = int(np.searchsorted(frame_times, whisper_end))
        last_loud = whisper_end
        while k < num_frames and frame_times[k] <= limit:
            t = float(frame_times[k])
            if t - last_loud > _SPEECH_END_MAX_GAP_S:
                break
            if frame_energy[k] >= threshold:
                last_loud = t + win / (2.0 * sr)
            k += 1
        speech_end = max(speech_end, last_loud)

    return min(file_len, speech_end + _SPEECH_END_TAIL_S)


try:
    from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
    from fastapi.middleware.cors import CORSMiddleware
    from fastapi.responses import FileResponse
    from fastapi.staticfiles import StaticFiles
    from starlette.background import BackgroundTask
    from starlette.concurrency import run_in_threadpool

    app = FastAPI(title="HebrewMathLine measure", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
        # Chrome: fetch from http://localhost:5173 → http://127.0.0.1:8765 needs this on preflight.
        allow_private_network=True,
    )

    _AUDIO_ASSETS_DIR = os.path.join(_DATA_ROOT, "assets", "audio")
    os.makedirs(_AUDIO_ASSETS_DIR, exist_ok=True)

    class GenerateAudioRequest(BaseModel):
        text: str = Field(..., description="Text to synthesize")
        lang: str = Field("iw", description="Language code (e.g. iw → Hebrew for gTTS/Whisper)")

    class WordBoundaryOut(BaseModel):
        word: str
        start: float
        end: float

    class GenerateAudioResponse(BaseModel):
        """TTS output; *file_path* is stored under static ``/assets/audio/`` like upload."""

        audio_base64: str
        duration: float
        word_boundaries: list[WordBoundaryOut]
        file_path: str

    _whisper_model = None

    def _whisper_language_code(lang: str | None) -> str:
        incoming = (lang or "iw").strip().lower()
        if incoming in ("he", "iw"):
            return "he"
        return incoming or "he"

    def _get_whisper_model():
        global _whisper_model
        if _whisper_model is None:
            import whisper

            model_dir = os.environ.get("MANIM_TIMELINE_WHISPER_MODEL_DIR")
            if model_dir and os.path.isdir(model_dir):
                _whisper_model = whisper.load_model("base", download_root=model_dir)
            else:
                _whisper_model = whisper.load_model("base")
        return _whisper_model

    def _word_boundaries_from_whisper_result(result: dict) -> list[dict[str, float | str]]:
        word_boundaries: list[dict[str, float | str]] = []
        for seg in result.get("segments") or []:
            for w in seg.get("words") or []:
                raw = w.get("word") or ""
                word_boundaries.append(
                    {
                        "word": raw.strip(),
                        "start": float(w.get("start", 0.0)),
                        "end": float(w.get("end", 0.0)),
                    }
                )
        if not word_boundaries:
            for seg in result.get("segments") or []:
                txt = (seg.get("text") or "").strip()
                word_boundaries.append(
                    {
                        "word": txt or "...",
                        "start": float(seg.get("start", 0.0)),
                        "end": float(seg.get("end", 0.0)),
                    }
                )
        return word_boundaries

    def _duration_from_boundaries_or_result(
        word_boundaries: list[dict[str, float | str]],
        result: dict,
        abs_path: str | None = None,
    ) -> float:
        duration = 0.0
        for wb in word_boundaries:
            duration = max(duration, float(wb["end"]))
        if duration > 0.0 and abs_path:
            # Whisper's last word end is often early; extend to where the speech really stops.
            try:
                measured = _speech_end_seconds(duration, abs_path)
            except Exception:
                measured = None
            if measured is not None and measured > 0.0:
                return measured
        if duration <= 0.0 and result.get("segments"):
            duration = float(result["segments"][-1].get("end", 0.0))
        if duration <= 0.0 and abs_path:
            try:
                duration = _ffprobe_duration_seconds(abs_path)
            except Exception:
                duration = 0.0
        return duration

    @app.post("/measure", response_model=MeasureResponse)
    def measure(req: MeasureRequest) -> MeasureResponse:
        with _TEX_LOCK:
            return measure_line(req)

    @app.post("/api/measure_matrix", response_model=MatrixMeasureResponse)
    def measure_matrix_route(req: MatrixMeasureRequest) -> MatrixMeasureResponse:
        with _TEX_LOCK:
            return measure_matrix(req)

    @app.post("/api/preview_axes", response_model=AxesPreviewResponse)
    def preview_axes(req: AxesPreviewRequest) -> AxesPreviewResponse:
        return preview_axes_raster(req)

    @app.post("/api/generate_audio", response_model=GenerateAudioResponse)
    def generate_audio(req: GenerateAudioRequest) -> GenerateAudioResponse:
        try:
            from gtts import gTTS
        except ImportError as e:
            raise HTTPException(status_code=501, detail=f"gTTS not installed: {e}") from e
        try:
            import whisper
        except ImportError as e:
            raise HTTPException(status_code=501, detail=f"openai-whisper not installed: {e}") from e

        incoming = (req.lang.strip() or "iw")
        if incoming in ("he", "iw"):
            tts_lang = "iw"
        else:
            tts_lang = incoming
        whisper_lang = _whisper_language_code(incoming)
        tmp_path = None
        abs_saved: str | None = None
        try:
            fd, tmp_path = tempfile.mkstemp(suffix=".mp3")
            os.close(fd)
            gTTS(text=req.text, lang=tts_lang).save(tmp_path)

            filename = f"{uuid.uuid4().hex}.mp3"
            rel_path = f"assets/audio/{filename}"
            abs_saved = os.path.join(_AUDIO_ASSETS_DIR, filename)
            shutil.copy2(tmp_path, abs_saved)

            with open(abs_saved, "rb") as f:
                audio_b64 = base64.b64encode(f.read()).decode("ascii")

            model = _get_whisper_model()
            result = model.transcribe(
                abs_saved,
                word_timestamps=True,
                language=whisper_lang,
            )

            raw_boundaries = _word_boundaries_from_whisper_result(result)
            duration = _duration_from_boundaries_or_result(raw_boundaries, result, abs_saved)
            raw_boundaries = _snap_boundaries_to_onsets(raw_boundaries, abs_saved)
            word_boundaries = [
                WordBoundaryOut(
                    word=str(wb["word"]),
                    start=float(wb["start"]),
                    end=float(wb["end"]),
                )
                for wb in _align_script_to_word_timings(req.text, raw_boundaries, duration)
            ]

            return GenerateAudioResponse(
                audio_base64=audio_b64,
                duration=duration,
                word_boundaries=word_boundaries,
                file_path=rel_path,
            )
        except HTTPException:
            raise
        except Exception as e:
            if abs_saved and os.path.isfile(abs_saved):
                try:
                    os.unlink(abs_saved)
                except OSError:
                    pass
            raise HTTPException(
                status_code=500,
                detail=f"{type(e).__name__}: {e}\n{traceback.format_exc()}",
            ) from e
        finally:
            if tmp_path and os.path.isfile(tmp_path):
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass

    @app.post("/api/upload_audio")
    async def upload_audio(
        file: UploadFile = File(...),
        lang: str = Form("iw"),
        script: str = Form(""),
        transcribe: str = Form("true"),
    ) -> dict[str, object]:
        ext = os.path.splitext(file.filename or "")[1] or ".webm"
        filename = f"{uuid.uuid4().hex}{ext}"
        rel_path = f"assets/audio/{filename}"
        abs_path = os.path.join(_AUDIO_ASSETS_DIR, filename)

        try:
            body = await file.read()
            with open(abs_path, "wb") as out_f:
                shutil.copyfileobj(BytesIO(body), out_f)

            skip_transcription = transcribe.strip().lower() in ("false", "0", "no")
            if skip_transcription:
                return {
                    "file_path": rel_path,
                    "duration": _ffprobe_duration_seconds(abs_path),
                    "word_boundaries": [],
                    "transcription_source": "skipped",
                }

            try:
                import whisper  # noqa: F401
            except ImportError:
                return {
                    "file_path": rel_path,
                    "duration": _ffprobe_duration_seconds(abs_path),
                    "word_boundaries": [],
                    "transcription_error": "openai-whisper not installed",
                }

            model = _get_whisper_model()
            result = model.transcribe(
                abs_path,
                word_timestamps=True,
                language=_whisper_language_code(lang),
            )

            raw_boundaries = _word_boundaries_from_whisper_result(result)
            duration = _duration_from_boundaries_or_result(raw_boundaries, result, abs_path)
            snapped_boundaries = _snap_boundaries_to_onsets(raw_boundaries, abs_path)
            word_boundaries = _align_script_to_word_timings(script, snapped_boundaries, duration)
            print(f"DEBUG: Found {len(word_boundaries)} words")
            _dump_transcribe_debug(
                {
                    "file_path": rel_path,
                    "script": script,
                    "lang": lang,
                    "duration": duration,
                    "whisper_raw": raw_boundaries,
                    "whisper_snapped": snapped_boundaries,
                    "aligned": word_boundaries,
                }
            )
            response: dict[str, object] = {
                "file_path": rel_path,
                "duration": duration,
                "word_boundaries": word_boundaries,
                "transcription_source": "script" if _script_words(script) else "whisper",
            }
            match = _script_match_ratio(script, snapped_boundaries)
            if match is not None:
                # Guided transcription: how well the recording followed the script, and Whisper's own
                # words so the editor can fall back to them.
                response["script_match"] = match
                response["whisper_word_boundaries"] = snapped_boundaries
            return response
        except HTTPException:
            raise
        except Exception as e:
            if os.path.isfile(abs_path):
                try:
                    os.unlink(abs_path)
                except OSError:
                    pass
            raise HTTPException(
                status_code=500,
                detail=f"{type(e).__name__}: {e}\n{traceback.format_exc()}",
            ) from e

    @app.post("/api/sync_audio_asset")
    async def sync_audio_asset(
        rel_path: str = Form(...),
        file: UploadFile = File(...),
    ) -> dict[str, object]:
        """Persist a bundled project audio asset at its exported ``assets/audio/...`` path."""
        abs_path = _resolve_safe_audio_asset_target(rel_path)
        os.makedirs(os.path.dirname(abs_path), exist_ok=True)
        try:
            body = await file.read()
            with open(abs_path, "wb") as out_f:
                shutil.copyfileobj(BytesIO(body), out_f)
            return {
                "file_path": rel_path.strip().replace("\\", "/"),
                "bytes": len(body),
            }
        except Exception as e:
            if os.path.isfile(abs_path):
                try:
                    os.unlink(abs_path)
                except OSError:
                    pass
            raise HTTPException(
                status_code=500,
                detail=f"{type(e).__name__}: {e}\n{traceback.format_exc()}",
            ) from e

    def _which_ffmpeg() -> str | None:
        return shutil.which("ffmpeg")

    def _which_ffprobe() -> str | None:
        return shutil.which("ffprobe")

    def _resolve_safe_audio_asset(rel: str) -> str:
        """Resolve a repo-relative ``assets/audio/...`` path to an absolute file under ``_AUDIO_ASSETS_DIR``."""
        raw = (rel or "").strip().replace("\\", "/")
        if not raw or ".." in raw or raw.startswith("/"):
            raise HTTPException(status_code=400, detail="Invalid source_path")
        if not raw.startswith("assets/audio/"):
            raise HTTPException(
                status_code=400,
                detail="source_path must start with assets/audio/",
            )
        filename = raw.removeprefix("assets/audio/")
        abs_path = os.path.normpath(os.path.join(_AUDIO_ASSETS_DIR, filename))
        root_norm = os.path.normpath(_AUDIO_ASSETS_DIR)
        common = os.path.commonpath([abs_path, root_norm])
        if common != root_norm:
            raise HTTPException(status_code=400, detail="Invalid source_path")
        if not os.path.isfile(abs_path):
            raise HTTPException(status_code=404, detail=f"Audio file not found: {raw}")
        return abs_path

    def _resolve_safe_audio_asset_target(rel: str) -> str:
        """Resolve a writable repo-relative ``assets/audio/...`` target under ``_AUDIO_ASSETS_DIR``."""
        raw = (rel or "").strip().replace("\\", "/")
        if not raw or ".." in raw or raw.startswith("/"):
            raise HTTPException(status_code=400, detail="Invalid rel_path")
        if not raw.startswith("assets/audio/"):
            raise HTTPException(
                status_code=400,
                detail="rel_path must start with assets/audio/",
            )
        filename = raw.removeprefix("assets/audio/")
        abs_path = os.path.normpath(os.path.join(_AUDIO_ASSETS_DIR, filename))
        root_norm = os.path.normpath(_AUDIO_ASSETS_DIR)
        common = os.path.commonpath([abs_path, root_norm])
        if common != root_norm:
            raise HTTPException(status_code=400, detail="Invalid rel_path")
        return abs_path

    def _wav_data_duration_seconds(path: str) -> float:
        """PCM WAV duration from ``fmt`` + ``data`` chunks (no ffprobe)."""
        try:
            with open(path, "rb") as f:
                if f.read(4) != b"RIFF":
                    return 0.0
                f.read(4)
                if f.read(4) != b"WAVE":
                    return 0.0
                sr = 0
                bytes_per_frame = 0
                while True:
                    cid = f.read(4)
                    if len(cid) < 4:
                        break
                    sz = int.from_bytes(f.read(4), "little")
                    payload = f.read(sz)
                    if cid == b"fmt " and len(payload) >= 16:
                        ch = int.from_bytes(payload[2:4], "little")
                        sr = int.from_bytes(payload[4:8], "little")
                        bits = int.from_bytes(payload[14:16], "little") if len(payload) >= 16 else 16
                        bytes_per_frame = max(1, ch) * max(1, bits // 8)
                    elif cid == b"data" and sr > 0 and bytes_per_frame > 0:
                        return max(0.01, len(payload) / float(sr * bytes_per_frame))
        except OSError:
            pass
        return 0.0

    def _ffprobe_duration_seconds(path: str) -> float:
        """Return media duration in seconds using ffprobe, or fall back for PCM WAV."""
        prob = _which_ffprobe()
        if prob:
            try:
                proc = subprocess.run(
                    [
                        prob,
                        "-v",
                        "error",
                        "-show_entries",
                        "format=duration",
                        "-of",
                        "default=noprint_wrappers=1:nokey=1",
                        path,
                    ],
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=120,
                )
                if proc.returncode == 0 and proc.stdout:
                    d = float(proc.stdout.strip())
                    if d > 0 and d < 1e7:
                        return d
            except (ValueError, subprocess.TimeoutExpired, OSError):
                pass
        return _wav_data_duration_seconds(path)

    def _loudnorm_json_from_ffmpeg_stderr(stderr: str) -> dict[str, object]:
        """Extract the loudnorm JSON object (contains ``input_i``) from ffmpeg stderr."""
        combined = stderr or ""
        idx = 0
        while True:
            start = combined.find("{", idx)
            if start < 0:
                raise ValueError("No JSON in ffmpeg loudnorm output")
            depth = 0
            end = -1
            for i, ch in enumerate(combined[start:], start=start):
                if ch == "{":
                    depth += 1
                elif ch == "}":
                    depth -= 1
                    if depth == 0:
                        end = i + 1
                        break
            if end < 0:
                raise ValueError("Unbalanced JSON in ffmpeg loudnorm output")
            snippet = combined[start:end]
            if "input_i" in snippet:
                return json.loads(snippet)
            idx = start + 1

    def _parse_output_integrated_lufs(stderr: str) -> float | None:
        """Parse ``Output Integrated loudness:`` line from loudnorm summary (pass 2)."""
        for line in (stderr or "").splitlines():
            m = re.search(
                r"Output Integrated loudness:\s*([-0-9.]+)\s*LUFS",
                line,
                re.IGNORECASE,
            )
            if m:
                try:
                    return float(m.group(1))
                except ValueError:
                    return None
        return None

    def _ffmpeg_loudnorm_two_pass(
        ffmpeg_bin: str,
        input_path: str,
        output_path: str,
        target_i: float,
        target_tp: float,
        target_lra: float,
        pre_filters: str = "",
    ) -> tuple[float | None, float | None]:
        """Two-pass EBU R128 loudnorm. Returns (measured_input_lufs, measured_output_lufs).

        ``pre_filters`` is an optional ffmpeg ``-af`` chain (no trailing comma) applied *before*
        ``loudnorm`` in **both** passes. Keeping it identical in both passes is what makes the
        two-pass measurement correct: pass 1 measures the post-filter signal, pass 2 applies linear
        gain to that same post-filter signal.
        """
        null_out = "NUL" if sys.platform == "win32" else "/dev/null"
        pre = f"{pre_filters.strip().rstrip(',')}," if pre_filters and pre_filters.strip() else ""
        af1 = f"{pre}loudnorm=I={target_i}:TP={target_tp}:LRA={target_lra}:print_format=json"
        cmd1 = [
            ffmpeg_bin,
            "-hide_banner",
            "-nostats",
            "-i",
            input_path,
            "-af",
            af1,
            "-f",
            "null",
            null_out,
        ]
        p1 = subprocess.run(
            cmd1,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=3600,
        )
        err1 = (p1.stderr or "") + (p1.stdout or "")
        if p1.returncode != 0:
            raise HTTPException(
                status_code=500,
                detail=f"loudnorm pass 1 failed (exit {p1.returncode}): {err1[-2500:]}",
            )
        try:
            meta = _loudnorm_json_from_ffmpeg_stderr(err1)
        except (json.JSONDecodeError, ValueError) as e:
            raise HTTPException(
                status_code=500,
                detail=f"loudnorm pass 1 JSON parse failed: {e}\n{err1[-2500:]}",
            ) from e

        def _fnum(key: str) -> float:
            v = meta.get(key)
            if v is None:
                return 0.0
            return float(str(v).replace("LUFS", "").strip())

        measured_i = _fnum("input_i")
        measured_tp = _fnum("input_tp")
        measured_lra = _fnum("input_lra")
        measured_thresh = _fnum("input_thresh")
        offset = _fnum("target_offset")

        measured_in = measured_i if measured_i != 0.0 else None

        af2 = (
            f"{pre}loudnorm=I={target_i}:TP={target_tp}:LRA={target_lra}:"
            f"measured_I={measured_i}:measured_TP={measured_tp}:measured_LRA={measured_lra}:"
            f"measured_thresh={measured_thresh}:offset={offset}:linear=true:print_format=summary"
        )
        cmd2 = [
            ffmpeg_bin,
            "-hide_banner",
            "-y",
            "-i",
            input_path,
            "-af",
            af2,
            "-ar",
            "48000",
            output_path,
        ]
        p2 = subprocess.run(
            cmd2,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=3600,
        )
        err2 = (p2.stderr or "") + (p2.stdout or "")
        if p2.returncode != 0 or not os.path.isfile(output_path):
            raise HTTPException(
                status_code=500,
                detail=f"loudnorm pass 2 failed (exit {p2.returncode}): {err2[-2500:]}",
            )
        out_lufs = _parse_output_integrated_lufs(err2)
        return (measured_in, out_lufs)

    def _ffmpeg_transparent_loudness(
        ffmpeg_bin: str,
        input_path: str,
        output_path: str,
        target_i: float,
        target_tp: float,
        target_lra: float = 11.0,  # accepted for signature parity; unused (no dynamic-range remap)
        pre_filters: str = "",
    ) -> tuple[float | None, float | None]:
        """Transparent loudness normalization (no ``loudnorm`` dynamic mode).

        Measures integrated loudness, applies a single **static gain** to hit ``target_i`` exactly,
        then a true-peak limiter (ceiling ``target_tp``) that only catches occasional peaks. When the
        gain is so large that the limiter would cut more than ``_LIMITER_MAX_DB`` (a quiet take with
        sharp peaks), a gentle speech compressor runs before the gain instead. Because
        nothing continuously reshapes the signal — unlike ``loudnorm`` which falls back to its dynamic
        limiter on short, low-LRA spoken clips and produces a "metallic"/musical artifact — the natural
        voice is preserved while every clip still lands at the same loudness. ``pre_filters`` is an
        optional ffmpeg ``-af`` chain applied before the gain (e.g. cleanup chain or match-EQ).
        """
        null_out = "NUL" if sys.platform == "win32" else "/dev/null"
        pre = f"{pre_filters.strip().rstrip(',')}," if pre_filters and pre_filters.strip() else ""

        def _measure(path: str, extra_pre: str) -> tuple[float | None, float | None]:
            """(integrated loudness LUFS, true peak dBTP) of *path* through *extra_pre*."""
            af = f"{extra_pre}loudnorm=I={target_i}:TP={target_tp}:LRA=11:print_format=json"
            proc = subprocess.run(
                [ffmpeg_bin, "-hide_banner", "-nostats", "-i", path, "-af", af, "-f", "null", null_out],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=3600,
            )
            err = (proc.stderr or "") + (proc.stdout or "")
            if proc.returncode != 0:
                raise HTTPException(
                    status_code=500,
                    detail=f"loudness measure failed (exit {proc.returncode}): {err[-2500:]}",
                )
            try:
                meta = _loudnorm_json_from_ffmpeg_stderr(err)
            except (json.JSONDecodeError, ValueError) as e:
                raise HTTPException(
                    status_code=500,
                    detail=f"loudness measure JSON parse failed: {e}\n{err[-2500:]}",
                ) from e
            def _num(key: str) -> float | None:
                v = meta.get(key)
                if v is None:
                    return None
                try:
                    return float(str(v).replace("LUFS", "").replace("dBTP", "").strip())
                except ValueError:
                    return None

            return _num("input_i"), _num("input_tp")

        measured_i, measured_tp = _measure(input_path, pre)
        # Peak control (see _peak_compressor_threshold_db). The compressor lowers the loudness a
        # little, so the gain below is measured again with it in the chain.
        chain = pre
        level_i = measured_i
        if measured_i is not None and measured_tp is not None:
            threshold = _peak_compressor_threshold_db(measured_i, measured_tp, target_i, target_tp)
            if threshold is not None:
                comp = _PEAK_COMP_FILTER.format(t=threshold, r=_PEAK_COMP_RATIO)
                chain = f"{pre}{comp},"
                level_i = _measure(input_path, chain)[0]
        # Static gain to hit target. Clamp so silence / parse-garbage can't produce an extreme gain.
        base_i = level_i if level_i is not None else target_i
        gain_db = max(-30.0, min(30.0, target_i - base_i))
        limit_lin = 10 ** (target_tp / 20.0)  # dBFS ceiling -> linear amplitude for alimiter
        af2 = f"{chain}volume={gain_db:.3f}dB,alimiter=limit={limit_lin:.6f}:level=false"
        cmd2 = [
            ffmpeg_bin,
            "-hide_banner",
            "-y",
            "-i",
            input_path,
            "-af",
            af2,
            "-ar",
            "48000",
            output_path,
        ]
        p2 = subprocess.run(
            cmd2,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=3600,
        )
        err2 = (p2.stderr or "") + (p2.stdout or "")
        if p2.returncode != 0 or not os.path.isfile(output_path):
            raise HTTPException(
                status_code=500,
                detail=f"loudness gain pass failed (exit {p2.returncode}): {err2[-2500:]}",
            )
        out_lufs = _measure(output_path, "")[0]
        measured_in = measured_i if (measured_i is not None and measured_i != 0.0) else None
        return (measured_in, out_lufs)

    class NormalizeAudioResponse(BaseModel):
        file_path: str
        duration: float
        measured_input_lufs: float | None = None
        measured_output_lufs: float | None = None

    @app.post("/api/normalize_audio", response_model=NormalizeAudioResponse)
    async def normalize_audio(
        file: UploadFile | None = File(default=None),
        source_path: str | None = Form(default=None),
        target_lufs: float = Form(default=-16.0),
        true_peak: float = Form(default=-1.5),
        lra: float = Form(default=11.0),
    ) -> NormalizeAudioResponse:
        """EBU R128 loudness normalization via ffmpeg ``loudnorm``. Writes WAV under ``assets/audio/``."""
        ffmpeg_bin = _which_ffmpeg()
        if not ffmpeg_bin:
            raise HTTPException(
                status_code=503,
                detail=(
                    "ffmpeg not found on PATH. Install ffmpeg and ensure it is available "
                    "to the server process."
                ),
            )

        has_file = file is not None
        has_src = bool(source_path and str(source_path).strip())

        if has_file == has_src:
            raise HTTPException(
                status_code=400,
                detail="Provide exactly one of: multipart file upload, or form field source_path.",
            )

        input_abs: str | None = None
        temp_input: str | None = None

        try:
            if has_src:
                input_abs = _resolve_safe_audio_asset(source_path.strip())
            else:
                assert file is not None
                ext = os.path.splitext(file.filename or "")[1] or ".wav"
                fd, temp_input = tempfile.mkstemp(suffix=ext)
                os.close(fd)
                body = await file.read()
                if not body:
                    raise HTTPException(status_code=400, detail="Empty upload")
                with open(temp_input, "wb") as out_f:
                    out_f.write(body)
                input_abs = temp_input

            out_name = f"normalized_{uuid.uuid4().hex}.wav"
            out_rel = f"assets/audio/{out_name}"
            out_abs = os.path.join(_AUDIO_ASSETS_DIR, out_name)

            min_i, max_i = -70.0, -5.0
            tl = float(target_lufs)
            if tl < min_i or tl > max_i:
                raise HTTPException(
                    status_code=400,
                    detail=f"target_lufs must be between {min_i} and {max_i}",
                )
            tp = float(true_peak)
            lr = float(lra)
            if tp > 0.0 or tp < -9.0:
                raise HTTPException(
                    status_code=400,
                    detail="true_peak must be in [-9, 0] dBTP",
                )
            if lr < 1.0 or lr > 20.0:
                raise HTTPException(
                    status_code=400,
                    detail="lra must be between 1 and 20",
                )

            in_lufs, out_lufs = _ffmpeg_transparent_loudness(
                ffmpeg_bin,
                input_abs,
                out_abs,
                tl,
                tp,
                lr,
            )

            duration = _ffprobe_duration_seconds(out_abs)
            if duration <= 0.0:
                duration = _ffprobe_duration_seconds(input_abs)
            if duration <= 0.0:
                duration = 0.01

            return NormalizeAudioResponse(
                file_path=out_rel,
                duration=float(duration),
                measured_input_lufs=in_lufs,
                measured_output_lufs=out_lufs,
            )
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(
                status_code=500,
                detail=f"{type(e).__name__}: {e}\n{traceback.format_exc()}",
            ) from e
        finally:
            if temp_input and os.path.isfile(temp_input):
                try:
                    os.unlink(temp_input)
                except OSError:
                    pass

    def _build_cleanup_filtergraph(
        highpass_hz: float,
        denoise: bool,
        denoise_db: float,
        compress: bool,
    ) -> str:
        """Deterministic spoken-voice cleanup chain applied before ``loudnorm``.

        Identical settings produce identical processing for every clip — that determinism is the
        point: it is what makes sentence-by-sentence takes sound like one continuous recording.
        Order: high-pass (rumble/handling) -> FFT denoise (steady noise floor) -> compressor (even
        out dynamics). Final loudness is handled by the transparent gain+limiter stage that follows.
        """
        parts: list[str] = []
        if highpass_hz and highpass_hz > 0:
            parts.append(f"highpass=f={highpass_hz:g}")
        if denoise:
            # nr = noise reduction amount (dB); nf = assumed noise floor. Kept gentle: a high nf
            # (e.g. -25) treats quiet real content as noise and produces "musical"/metallic
            # artifacts on already-clean voice. -40 only removes a genuinely low noise bed.
            nr = max(0.01, min(97.0, denoise_db))
            parts.append(f"afftdn=nr={nr:g}:nf=-40")
        if compress:
            # Gentle leveling only (1.5:1, slow-ish attack to preserve transients). A heavier ratio
            # squashes the voice; the goal here is subtle evenness, not character change.
            parts.append("acompressor=threshold=-24dB:ratio=1.5:attack=30:release=300")
        return ",".join(parts)

    def _analyze_input_noise_floor(ffmpeg_bin: str, path: str) -> float | None:
        """Best-effort noise floor (dBFS) of *path* via ffmpeg ``astats``. Returns None on failure."""
        null_out = "NUL" if sys.platform == "win32" else "/dev/null"
        try:
            proc = subprocess.run(
                [
                    ffmpeg_bin,
                    "-hide_banner",
                    "-nostats",
                    "-i",
                    path,
                    "-af",
                    "astats=metadata=1:reset=0",
                    "-f",
                    "null",
                    null_out,
                ],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=600,
            )
        except (subprocess.TimeoutExpired, OSError):
            return None
        combined = (proc.stderr or "") + (proc.stdout or "")
        vals: list[float] = []
        for line in combined.splitlines():
            m = re.search(r"Noise floor dB:\s*([-0-9.]+)", line, re.IGNORECASE)
            if m:
                try:
                    vals.append(float(m.group(1)))
                except ValueError:
                    pass
        if vals:
            # astats prints per-channel then an Overall block last; the last value is Overall.
            return vals[-1]
        return None

    class ProcessAudioResponse(BaseModel):
        file_path: str
        duration: float
        measured_input_lufs: float | None = None
        measured_output_lufs: float | None = None
        measured_input_noise_floor_db: float | None = None

    @app.post("/api/process_audio", response_model=ProcessAudioResponse)
    async def process_audio(
        file: UploadFile | None = File(default=None),
        source_path: str | None = Form(default=None),
        target_lufs: float = Form(default=-16.0),
        true_peak: float = Form(default=-1.5),
        lra: float = Form(default=11.0),
        highpass_hz: float = Form(default=80.0),
        denoise: bool = Form(default=False),
        denoise_db: float = Form(default=8.0),
        compress: bool = Form(default=True),
    ) -> ProcessAudioResponse:
        """Full deterministic cleanup chain (high-pass + denoise + compress) then EBU R128 loudnorm.

        Same contract as ``/api/normalize_audio`` (exactly one of multipart ``file`` or form
        ``source_path``), but applies the voice cleanup chain so every clip is processed identically.
        Writes a WAV under ``assets/audio/``.
        """
        ffmpeg_bin = _which_ffmpeg()
        if not ffmpeg_bin:
            raise HTTPException(
                status_code=503,
                detail=(
                    "ffmpeg not found on PATH. Install ffmpeg and ensure it is available "
                    "to the server process."
                ),
            )

        has_file = file is not None
        has_src = bool(source_path and str(source_path).strip())
        if has_file == has_src:
            raise HTTPException(
                status_code=400,
                detail="Provide exactly one of: multipart file upload, or form field source_path.",
            )

        input_abs: str | None = None
        temp_input: str | None = None
        try:
            if has_src:
                input_abs = _resolve_safe_audio_asset(source_path.strip())
            else:
                assert file is not None
                ext = os.path.splitext(file.filename or "")[1] or ".wav"
                fd, temp_input = tempfile.mkstemp(suffix=ext)
                os.close(fd)
                body = await file.read()
                if not body:
                    raise HTTPException(status_code=400, detail="Empty upload")
                with open(temp_input, "wb") as out_f:
                    out_f.write(body)
                input_abs = temp_input

            tl = float(target_lufs)
            if tl < -70.0 or tl > -5.0:
                raise HTTPException(status_code=400, detail="target_lufs must be between -70 and -5")
            tp = float(true_peak)
            if tp > 0.0 or tp < -9.0:
                raise HTTPException(status_code=400, detail="true_peak must be in [-9, 0] dBTP")
            lr = float(lra)
            if lr < 1.0 or lr > 20.0:
                raise HTTPException(status_code=400, detail="lra must be between 1 and 20")
            hp = float(highpass_hz)
            if hp < 0.0 or hp > 500.0:
                raise HTTPException(status_code=400, detail="highpass_hz must be between 0 and 500")

            out_name = f"cleaned_{uuid.uuid4().hex}.wav"
            out_rel = f"assets/audio/{out_name}"
            out_abs = os.path.join(_AUDIO_ASSETS_DIR, out_name)

            # Measure raw noise floor *before* the chain so the readout reflects the take, not the result.
            noise_floor = _analyze_input_noise_floor(ffmpeg_bin, input_abs)

            pre = _build_cleanup_filtergraph(hp, bool(denoise), float(denoise_db), bool(compress))
            in_lufs, out_lufs = _ffmpeg_transparent_loudness(
                ffmpeg_bin,
                input_abs,
                out_abs,
                tl,
                tp,
                lr,
                pre_filters=pre,
            )

            duration = _ffprobe_duration_seconds(out_abs)
            if duration <= 0.0:
                duration = _ffprobe_duration_seconds(input_abs)
            if duration <= 0.0:
                duration = 0.01

            return ProcessAudioResponse(
                file_path=out_rel,
                duration=float(duration),
                measured_input_lufs=in_lufs,
                measured_output_lufs=out_lufs,
                measured_input_noise_floor_db=noise_floor,
            )
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(
                status_code=500,
                detail=f"{type(e).__name__}: {e}\n{traceback.format_exc()}",
            ) from e
        finally:
            if temp_input and os.path.isfile(temp_input):
                try:
                    os.unlink(temp_input)
                except OSError:
                    pass

    def _decode_mono_f32(ffmpeg_bin: str, path: str, sr: int = 48000) -> "np.ndarray":
        """Decode *path* to a mono float32 numpy array at *sr* via ffmpeg (raw f32le on stdout)."""
        proc = subprocess.run(
            [
                ffmpeg_bin,
                "-hide_banner",
                "-nostats",
                "-i",
                path,
                "-ac",
                "1",
                "-ar",
                str(sr),
                "-f",
                "f32le",
                "-",
            ],
            capture_output=True,
            timeout=600,
        )
        if proc.returncode != 0:
            tail = (proc.stderr or b"")[-1500:].decode("utf-8", "replace")
            raise HTTPException(status_code=500, detail=f"audio decode failed: {tail}")
        return np.frombuffer(proc.stdout, dtype=np.float32)

    def _avg_mag_spectrum(
        samples: "np.ndarray", win: int = 8192, hop: int = 4096
    ) -> "np.ndarray | None":
        """Average magnitude spectrum (Hann-windowed STFT, averaged over frames)."""
        if samples.size == 0:
            return None
        if samples.size < win:
            samples = np.pad(samples, (0, win - samples.size))
        window = np.hanning(win).astype(np.float32)
        n_frames = 1 + (samples.size - win) // hop
        if n_frames <= 0:
            return None
        acc = np.zeros(win // 2 + 1, dtype=np.float64)
        for i in range(n_frames):
            start = i * hop
            frame = samples[start : start + win] * window
            acc += np.abs(np.fft.rfft(frame))
        return acc / float(n_frames)

    def _band_levels_db(
        avg_mag: "np.ndarray", sr: int, win: int, centers: list[float], spacing_oct: float
    ) -> list[float]:
        """Mean magnitude (dB) of *avg_mag* within a ``spacing_oct`` band around each center freq."""
        freqs = np.fft.rfftfreq(win, 1.0 / sr)
        half = spacing_oct / 2.0
        eps = 1e-9
        out: list[float] = []
        for fc in centers:
            lo = fc * (2.0 ** (-half))
            hi = fc * (2.0 ** half)
            idx = np.where((freqs >= lo) & (freqs < hi))[0]
            if idx.size == 0:
                j = int(np.argmin(np.abs(freqs - fc)))
                band = float(avg_mag[j])
            else:
                band = float(np.mean(avg_mag[idx]))
            out.append(20.0 * float(np.log10(band + eps)))
        return out

    def _match_eq_band_centers(
        f_lo: float = 80.0, f_hi: float = 12000.0, spacing_oct: float = 2.0 / 3.0
    ) -> tuple[list[float], float]:
        n = int(np.floor(np.log2(f_hi / f_lo) / spacing_oct)) + 1
        centers = [float(f_lo * (2.0 ** (spacing_oct * i))) for i in range(max(1, n))]
        return centers, spacing_oct

    def _compute_match_eq_gains(
        ref_db: list[float], tgt_db: list[float], max_gain_db: float
    ) -> list[float]:
        """Corrective per-band gain = reference - target, de-meaned, smoothed, and clamped.

        De-meaning removes any overall level difference (loudnorm owns loudness); smoothing avoids
        narrow resonant corrections; clamping keeps the curve musical rather than surgical.
        """
        gains = [r - t for r, t in zip(ref_db, tgt_db)]
        if not gains:
            return gains
        med = float(np.median(np.asarray(gains)))
        gains = [g - med for g in gains]
        n = len(gains)
        smoothed = [
            (gains[max(0, i - 1)] + gains[i] + gains[min(n - 1, i + 1)]) / 3.0
            for i in range(n)
        ]
        m = abs(float(max_gain_db))
        return [max(-m, min(m, g)) for g in smoothed]

    def _build_match_eq_filter(
        centers: list[float], gains_db: list[float], width_oct: float = 1.0
    ) -> str:
        """Chain of peaking biquad ``equalizer`` filters (one per band). Skips ~0 dB bands."""
        parts: list[str] = []
        for fc, g in zip(centers, gains_db):
            if abs(g) < 0.1:
                continue
            parts.append(
                f"equalizer=f={fc:.1f}:width_type=o:width={width_oct:g}:g={g:.2f}"
            )
        return ",".join(parts)

    class MatchEqBand(BaseModel):
        freq: float
        gain_db: float

    class MatchEqResponse(BaseModel):
        file_path: str
        duration: float
        measured_input_lufs: float | None = None
        measured_output_lufs: float | None = None
        bands: list[MatchEqBand] = []

    @app.post("/api/match_eq", response_model=MatchEqResponse)
    async def match_eq(
        file: UploadFile | None = File(default=None),
        source_path: str | None = Form(default=None),
        reference_path: str = Form(...),
        target_lufs: float = Form(default=-16.0),
        true_peak: float = Form(default=-1.5),
        lra: float = Form(default=11.0),
        max_gain_db: float = Form(default=9.0),
    ) -> MatchEqResponse:
        """Match the tonal balance of the target clip to a reference take, then loudness-normalize.

        Computes the average magnitude spectrum of both clips, derives a corrective multiband EQ
        (reference minus target per band), applies it as peaking biquads, then runs two-pass
        ``loudnorm`` so the result also hits ``target_lufs``. Provide the target as exactly one of
        multipart ``file`` or form ``source_path``; ``reference_path`` is a server ``assets/audio/...``.
        """
        ffmpeg_bin = _which_ffmpeg()
        if not ffmpeg_bin:
            raise HTTPException(
                status_code=503,
                detail="ffmpeg not found on PATH. Install ffmpeg and ensure it is available.",
            )

        has_file = file is not None
        has_src = bool(source_path and str(source_path).strip())
        if has_file == has_src:
            raise HTTPException(
                status_code=400,
                detail="Provide exactly one of: multipart file upload, or form field source_path.",
            )

        ref_abs = _resolve_safe_audio_asset(reference_path.strip())

        temp_input: str | None = None
        try:
            if has_src:
                input_abs = _resolve_safe_audio_asset(source_path.strip())
            else:
                assert file is not None
                ext = os.path.splitext(file.filename or "")[1] or ".wav"
                fd, temp_input = tempfile.mkstemp(suffix=ext)
                os.close(fd)
                body = await file.read()
                if not body:
                    raise HTTPException(status_code=400, detail="Empty upload")
                with open(temp_input, "wb") as out_f:
                    out_f.write(body)
                input_abs = temp_input

            tl = float(target_lufs)
            if tl < -70.0 or tl > -5.0:
                raise HTTPException(status_code=400, detail="target_lufs must be between -70 and -5")
            tp = float(true_peak)
            if tp > 0.0 or tp < -9.0:
                raise HTTPException(status_code=400, detail="true_peak must be in [-9, 0] dBTP")
            lr = float(lra)
            if lr < 1.0 or lr > 20.0:
                raise HTTPException(status_code=400, detail="lra must be between 1 and 20")
            mg = float(max_gain_db)
            if mg <= 0.0 or mg > 24.0:
                raise HTTPException(status_code=400, detail="max_gain_db must be in (0, 24]")

            sr = 48000
            win = 8192
            centers, spacing = _match_eq_band_centers()

            ref_mag = _avg_mag_spectrum(_decode_mono_f32(ffmpeg_bin, ref_abs, sr), win)
            tgt_mag = _avg_mag_spectrum(_decode_mono_f32(ffmpeg_bin, input_abs, sr), win)
            if ref_mag is None or tgt_mag is None:
                raise HTTPException(
                    status_code=400,
                    detail="Could not analyze audio (clip too short or silent).",
                )

            ref_db = _band_levels_db(ref_mag, sr, win, centers, spacing)
            tgt_db = _band_levels_db(tgt_mag, sr, win, centers, spacing)
            gains = _compute_match_eq_gains(ref_db, tgt_db, mg)
            eq_filter = _build_match_eq_filter(centers, gains)

            out_name = f"matched_{uuid.uuid4().hex}.wav"
            out_rel = f"assets/audio/{out_name}"
            out_abs = os.path.join(_AUDIO_ASSETS_DIR, out_name)

            in_lufs, out_lufs = _ffmpeg_transparent_loudness(
                ffmpeg_bin, input_abs, out_abs, tl, tp, lr, pre_filters=eq_filter
            )

            duration = _ffprobe_duration_seconds(out_abs)
            if duration <= 0.0:
                duration = _ffprobe_duration_seconds(input_abs)
            if duration <= 0.0:
                duration = 0.01

            return MatchEqResponse(
                file_path=out_rel,
                duration=float(duration),
                measured_input_lufs=in_lufs,
                measured_output_lufs=out_lufs,
                bands=[
                    MatchEqBand(freq=round(fc, 1), gain_db=round(g, 2))
                    for fc, g in zip(centers, gains)
                ],
            )
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(
                status_code=500,
                detail=f"{type(e).__name__}: {e}\n{traceback.format_exc()}",
            ) from e
        finally:
            if temp_input and os.path.isfile(temp_input):
                try:
                    os.unlink(temp_input)
                except OSError:
                    pass

    @app.post("/api/concat_mp4")
    async def concat_mp4(files: list[UploadFile] = File()) -> FileResponse:
        """Join uploaded MP4s in order (``video_concat``: scenes with different or no sound keep theirs)."""
        if len(files) < 2:
            raise HTTPException(
                status_code=400,
                detail="Provide at least 2 video files (multipart field name: files).",
            )
        ffmpeg_bin = _which_ffmpeg()
        if not ffmpeg_bin:
            raise HTTPException(
                status_code=503,
                detail="ffmpeg not found on PATH. Install ffmpeg and ensure it is available to the server process.",
            )

        work_dir = tempfile.mkdtemp(prefix="manim_concat_")

        def _cleanup_concat_workdir(path: str) -> None:
            shutil.rmtree(path, ignore_errors=True)

        try:
            abs_paths: list[str] = []
            for i, uf in enumerate(files):
                body = await uf.read()
                if not body:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Empty upload for part {i + 1}.",
                    )
                seg = os.path.join(work_dir, f"part_{i:04d}.mp4")
                with open(seg, "wb") as out_f:
                    out_f.write(body)
                abs_paths.append(os.path.abspath(seg))

            try:
                out_mp4 = await run_in_threadpool(
                    video_concat.concat_mp4_files, ffmpeg_bin, abs_paths, work_dir
                )
            except video_concat.ConcatError as e:
                raise HTTPException(status_code=500, detail=str(e)[-4000:]) from None

            return FileResponse(
                out_mp4,
                media_type="video/mp4",
                filename="merged.mp4",
                background=BackgroundTask(_cleanup_concat_workdir, work_dir),
            )
        except HTTPException:
            _cleanup_concat_workdir(work_dir)
            raise
        except Exception as e:
            _cleanup_concat_workdir(work_dir)
            raise HTTPException(
                status_code=500,
                detail=f"{type(e).__name__}: {e}\n{traceback.format_exc()}",
            ) from e

    class MixdownClip(BaseModel):
        rel_path: str
        start_sec: float = 0
        fade_in_ms: float = 0
        fade_out_ms: float = 0
        gain_db: float = 0
        # Piece of the file this clip plays (non-destructive edits); None = to the end of the file.
        source_in_sec: float = 0
        duration_sec: float | None = None

    class MixdownBed(BaseModel):
        rel_path: str
        gain_db: float = -24

    class MixdownRequest(BaseModel):
        total_duration_sec: float
        clips: list[MixdownClip] = Field(default_factory=list)
        bed: MixdownBed | None = None

    def _ffmpeg_mixdown_audio(req: MixdownRequest) -> tuple[str, float]:
        """Build a single master WAV from narration clips (+ optional looped bed)."""
        ffmpeg = _which_ffmpeg()
        if not ffmpeg:
            raise HTTPException(status_code=500, detail="ffmpeg not found on PATH")

        total = max(0.01, float(req.total_duration_sec))
        if not req.clips and not req.bed:
            raise HTTPException(
                status_code=400,
                detail="mixdown requires at least one clip or a background bed",
            )

        inputs: list[str] = []
        mix_clips: list[audio_mixdown.MixClip] = []
        for clip in req.clips:
            abs_path = _resolve_safe_audio_asset(clip.rel_path)
            inputs.extend(["-i", abs_path])
            mix_clips.append(
                audio_mixdown.MixClip(
                    file_duration=_ffprobe_duration_seconds(abs_path),
                    start_sec=clip.start_sec,
                    fade_in_ms=clip.fade_in_ms,
                    fade_out_ms=clip.fade_out_ms,
                    gain_db=clip.gain_db,
                    source_in_sec=clip.source_in_sec,
                    duration_sec=clip.duration_sec,
                )
            )

        bed_gain: float | None = None
        if req.bed:
            bed_path = _resolve_safe_audio_asset(req.bed.rel_path)
            inputs.extend(["-stream_loop", "-1", "-i", bed_path])
            bed_gain = req.bed.gain_db

        try:
            graph = audio_mixdown.mixdown_filter_graph(mix_clips, total, bed_gain)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e)) from e

        out_name = f"master_{uuid.uuid4().hex}.wav"
        out_abs = os.path.join(_AUDIO_ASSETS_DIR, out_name)
        rel_out = f"assets/audio/{out_name}"

        cmd = [
            ffmpeg,
            "-y",
            *inputs,
            "-filter_complex",
            graph,
            "-map",
            "[out]",
            "-ar",
            "48000",
            "-ac",
            "2",
            out_abs,
        ]
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=600,
        )
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout or "ffmpeg mixdown failed").strip()
            raise HTTPException(status_code=500, detail=err[-4000:])

        duration = _ffprobe_duration_seconds(out_abs)
        if duration <= 0:
            duration = total
        return rel_out, duration

    @app.post("/api/mixdown_audio")
    def mixdown_audio(req: MixdownRequest) -> dict[str, object]:
        try:
            rel_path, duration = _ffmpeg_mixdown_audio(req)
            return {"file_path": rel_path, "duration": duration}
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(
                status_code=500,
                detail=f"{type(e).__name__}: {e}\n{traceback.format_exc()}",
            ) from e

    class GenerateBedNoiseRequest(BaseModel):
        color: str = Field("pink", description="Noise color: pink, brown, or white")
        duration_sec: float = Field(8.0, description="Clip length in seconds (looped at export)")
        level_db: float = Field(-40.0, description="Output level in dBFS before mix gain")

    _BED_NOISE_COLORS = frozenset({"pink", "brown", "white"})

    def _ffmpeg_generate_bed_noise(
        color: str,
        duration_sec: float,
        level_db: float,
    ) -> tuple[str, float]:
        ffmpeg = _which_ffmpeg()
        if not ffmpeg:
            raise HTTPException(status_code=500, detail="ffmpeg not found on PATH")

        c = (color or "pink").strip().lower()
        if c not in _BED_NOISE_COLORS:
            raise HTTPException(
                status_code=400,
                detail=f"color must be one of: {', '.join(sorted(_BED_NOISE_COLORS))}",
            )
        dur = max(1.0, min(30.0, float(duration_sec)))
        level = max(-80.0, min(0.0, float(level_db)))

        out_name = f"bed_noise_{uuid.uuid4().hex}.wav"
        out_abs = os.path.join(_AUDIO_ASSETS_DIR, out_name)
        rel_out = f"assets/audio/{out_name}"

        cmd = [
            ffmpeg,
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"anoisesrc=color={c}:d={dur:.4f}:a=0.5",
            "-af",
            f"volume={level:.2f}dB",
            "-ar",
            "48000",
            "-ac",
            "2",
            out_abs,
        ]
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
        )
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout or "ffmpeg bed noise failed").strip()
            raise HTTPException(status_code=500, detail=err[-4000:])

        duration = _ffprobe_duration_seconds(out_abs)
        if duration <= 0:
            duration = dur
        return rel_out, duration

    @app.post("/api/generate_bed_noise")
    def generate_bed_noise(req: GenerateBedNoiseRequest) -> dict[str, object]:
        try:
            rel_path, duration = _ffmpeg_generate_bed_noise(
                req.color,
                req.duration_sec,
                req.level_db,
            )
            return {"file_path": rel_path, "duration": duration}
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(
                status_code=500,
                detail=f"{type(e).__name__}: {e}\n{traceback.format_exc()}",
            ) from e

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    # ── Copilot: OpenAI through a ChatGPT subscription (see chatgpt_auth.py) ──
    import chatgpt_auth

    class ChatgptRefreshRequest(BaseModel):
        refresh_token: str = Field(..., min_length=1)

    @app.post("/api/chatgpt/login/start")
    def chatgpt_login_start(open_browser: bool = False) -> dict:
        try:
            return chatgpt_auth.start_login(open_browser=open_browser)
        except RuntimeError as e:
            raise HTTPException(status_code=409, detail=str(e)) from None

    @app.get("/api/chatgpt/login/status")
    def chatgpt_login_status(state: str) -> dict:
        return chatgpt_auth.login_status(state)

    @app.post("/api/chatgpt/refresh")
    def chatgpt_refresh(req: ChatgptRefreshRequest) -> dict:
        try:
            return chatgpt_auth.refresh_tokens(req.refresh_token)
        except RuntimeError as e:
            raise HTTPException(status_code=401, detail=str(e)) from None

    @app.get("/api/chatgpt/models")
    def chatgpt_models(
        authorization: str = Header(...),
        chatgpt_account_id: str = Header(..., alias="chatgpt-account-id"),
    ) -> dict:
        """Models this ChatGPT account can use through Codex."""
        token = authorization.removeprefix("Bearer ").strip()
        if not token:
            raise HTTPException(status_code=401, detail="Missing ChatGPT access token")
        try:
            return {"models": chatgpt_auth.list_models(token, chatgpt_account_id)}
        except PermissionError as e:
            raise HTTPException(status_code=401, detail=str(e)) from None
        except RuntimeError as e:
            raise HTTPException(status_code=502, detail=str(e)) from None

    @app.post("/api/chatgpt/responses")
    def chatgpt_responses(
        body: dict,
        authorization: str = Header(...),
        chatgpt_account_id: str = Header(..., alias="chatgpt-account-id"),
    ) -> dict:
        """Forward one Responses request to the ChatGPT Codex backend; return the final response."""
        token = authorization.removeprefix("Bearer ").strip()
        if not token:
            raise HTTPException(status_code=401, detail="Missing ChatGPT access token")
        try:
            return chatgpt_auth.send_responses(body, token, chatgpt_account_id)
        except PermissionError as e:
            raise HTTPException(status_code=401, detail=str(e)) from None
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e)) from None
        except RuntimeError as e:
            raise HTTPException(status_code=502, detail=str(e)) from None

    class RenderRequest(BaseModel):
        python_code: str = Field(..., description="Full Manim scene Python source")
        quality: str = Field(..., description="Render quality: l, m, h, or k")
        scene_name: str = Field(..., description="Scene class name for manim CLI")
        master_audio_path: str | None = Field(
            None,
            description="Optional repo-relative assets/audio/... master WAV to replace Manim audio",
        )
        job_id: str | None = Field(
            None,
            description="Client-chosen id to poll /api/render/progress with (letters, digits, _ and -)",
        )
        expected_duration: float | None = Field(
            None,
            ge=0,
            le=36000,
            description="Scene length in seconds, for the progress percentage",
        )

    import render_progress

    _render_jobs = render_progress.RenderJobs()

    @app.get("/api/render/progress")
    def render_progress_status(job_id: str) -> dict:
        """Progress of a render started with this ``job_id``: phase, scene time and percent."""
        if not render_progress.JOB_ID_RE.match(job_id):
            raise HTTPException(status_code=400, detail="invalid job_id")
        return _render_jobs.get(job_id)

    @app.post("/api/render/cancel")
    def cancel_render(job_id: str) -> dict:
        """Stop the render started with this ``job_id`` (also one whose request is still on its way)."""
        if not render_progress.JOB_ID_RE.match(job_id):
            raise HTTPException(status_code=400, detail="invalid job_id")
        _render_jobs.cancel(job_id)
        return {"ok": True}

    def _mux_master_audio_over_mp4(video_path: str, audio_abs: str, out_path: str) -> None:
        ffmpeg = _which_ffmpeg()
        if not ffmpeg:
            raise HTTPException(status_code=500, detail="ffmpeg not found on PATH")
        cmd = [
            ffmpeg,
            "-y",
            "-i",
            video_path,
            "-i",
            audio_abs,
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-shortest",
            out_path,
        ]
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=600,
        )
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout or "ffmpeg mux failed").strip()
            raise HTTPException(status_code=500, detail=err[-4000:])

    def _cleanup_render_workdir(path: str) -> None:
        shutil.rmtree(path, ignore_errors=True)

    def _write_render_debug_snapshot(req: RenderRequest) -> None:
        """Persist the last render request so UI/export mismatches can be inspected."""
        os.makedirs(_RENDER_DEBUG_DIR, exist_ok=True)
        # Not ``.py``: `uvicorn --reload` would restart the server mid-render (and lose its progress).
        source_path = os.path.join(_RENDER_DEBUG_DIR, "last_render.py.txt")
        meta_path = os.path.join(_RENDER_DEBUG_DIR, "last_render_meta.json")
        with open(source_path, "w", encoding="utf-8") as f:
            f.write(req.python_code)
        meta = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "scene_name": req.scene_name,
            "quality": req.quality,
            "source_path": source_path,
            "source_chars": len(req.python_code),
        }
        with open(meta_path, "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False, indent=2)

    def _stage_project_assets_for_render(work_dir: str) -> None:
        """Copy ``assets/audio`` from the repo into *work_dir*.

        Timeline export emits ``self.add_sound("assets/audio/...")`` paths relative to the
        process cwd. ``manim`` is run with ``cwd=work_dir`` (a temp directory), so without
        this step audio files are missing and ``construct()`` fails.
        """
        src = _AUDIO_ASSETS_DIR
        if not os.path.isdir(src):
            return
        dst = os.path.join(work_dir, "assets", "audio")
        os.makedirs(dst, exist_ok=True)
        for name in os.listdir(src):
            path = os.path.join(src, name)
            if os.path.isfile(path):
                shutil.copy2(path, os.path.join(dst, name))

    def _manim_env() -> dict[str, str]:
        env = os.environ.copy()
        env["PYTHONPATH"] = _ROOT + os.pathsep + env.get("PYTHONPATH", "")
        # Windows defaults to cp1252; Manim + Rich log Unicode and crash when piping logs.
        if sys.platform == "win32":
            env.setdefault("PYTHONUTF8", "1")
            env.setdefault("PYTHONIOENCODING", "utf-8")
        return env

    def _run_manim_render(
        python_code: str,
        scene: str,
        quality: str,
        work_dir: str,
        timeout: int = 3600,
        job_id: str | None = None,
    ) -> str:
        """Render *python_code* with the Manim CLI inside *work_dir*; return the scene's MP4 path.

        The code is written to a file and run as an argument list (no shell), like the export it is.
        Manim runs through ``manim_progress``, which reports the scene time for *job_id*.
        """
        script_path = os.path.join(work_dir, "timeline_export_scene.py")
        _stage_project_assets_for_render(work_dir)
        with open(script_path, "w", encoding="utf-8") as f:
            f.write(python_code)

        env = _manim_env()
        cmd = [
            sys.executable,
            "-m",
            "manim_progress",
            "render",
            script_path,
            scene,
            f"-q{quality}",
            "--format=mp4",
            "--progress_bar=none",
        ]
        returncode, stdout, stderr = render_progress.run_streaming(
            cmd,
            cwd=work_dir,
            env=env,
            timeout=timeout,
            on_mark=_render_jobs.on_mark(job_id) if job_id else None,
            stop=_render_jobs.stop_event(job_id) if job_id else None,
        )
        if returncode != 0:
            detail = render_progress.failure_detail(stdout, stderr, "manim failed")
            raise HTTPException(status_code=500, detail=detail)

        media_videos = os.path.join(work_dir, "media", "videos")
        candidates: list[str] = []
        if os.path.isdir(media_videos):
            for root, _dirs, files in os.walk(media_videos):
                for fn in files:
                    if fn.lower().endswith(".mp4"):
                        candidates.append(os.path.join(root, fn))
        if not candidates:
            logs = "\n".join(part for part in (stderr.strip(), stdout.strip()) if part)
            raise HTTPException(
                status_code=500,
                detail=(
                    "No MP4 file found under media/videos after render."
                    + (f"\n\nManim output:\n{logs[-3000:]}" if logs else "")
                ),
            )

        for p in candidates:
            if os.path.splitext(os.path.basename(p))[0] == scene:
                return p
        return max(candidates, key=lambda p: os.path.getmtime(p))

    class RenderFrameRequest(BaseModel):
        python_code: str = Field(..., description="Full Manim scene Python source")
        scene_name: str = Field(..., description="Scene class name for manim CLI")
        time: float = Field(..., ge=0, le=36000, description="Scene time in seconds")
        quality: Literal["l", "m", "h"] = Field("l", description="Picture size: 480, 720 or 1080 lines")
        job_id: str | None = Field(None, description="Client-chosen id to poll /api/render/progress with")

    class RenderFrameResponse(BaseModel):
        png_base64: str
        time: float
        duration: float | None = None

    # One frame at a time: the runs share a folder of compiled TeX (see _TEX_LOCK).
    _frame_lock = threading.Lock()
    _FRAME_TEX_DIR = os.path.join(_DATA_ROOT, "media", "frame_tex")

    def _share_measured_tex() -> None:
        """Copy TeX that measuring already compiled, so a first frame need not compile it again."""
        src = str(config.get_dir("tex_dir"))
        os.makedirs(_FRAME_TEX_DIR, exist_ok=True)
        if not os.path.isdir(src):
            return
        have = set(os.listdir(_FRAME_TEX_DIR))
        with _TEX_LOCK:
            for name in os.listdir(src):
                if name.endswith(".svg") and name not in have:
                    shutil.copy2(os.path.join(src, name), os.path.join(_FRAME_TEX_DIR, name))

    @app.post("/api/render_frame", response_model=RenderFrameResponse)
    def render_scene_frame(req: RenderFrameRequest) -> RenderFrameResponse:
        """One frame of the scene at *time*, without rendering the video (``manim_frame``).

        Used by the canvas's *Real frame* button and by the Copilot to look at what the export
        will show. Times past the end give the final state.
        """
        scene = req.scene_name.strip()
        if not scene or not scene.isidentifier():
            raise HTTPException(status_code=400, detail="scene_name must be a Python identifier")
        job_id = (req.job_id or "").strip() or None
        if job_id:
            if not render_progress.JOB_ID_RE.match(job_id):
                raise HTTPException(status_code=400, detail="invalid job_id")
            _render_jobs.start(
                job_id, req.time, text_total=render_progress.count_text_objects(req.python_code)
            )

        work_dir = tempfile.mkdtemp(prefix="manim_frame_")
        try:
            script_path = os.path.join(work_dir, "timeline_export_scene.py")
            with open(script_path, "w", encoding="utf-8") as f:
                f.write(req.python_code)
            png_path = os.path.join(work_dir, "frame.png")
            saved: list[str] = []
            on_job_mark = _render_jobs.on_mark(job_id) if job_id else None

            def on_mark(kind: str, value: str) -> None:
                if kind == "frame":
                    saved.append(value)
                elif on_job_mark:
                    on_job_mark(kind, value)

            cmd = [
                sys.executable,
                "-m",
                "manim_frame",
                f"{req.time:.6f}",
                png_path,
                "render",
                script_path,
                scene,
                f"-q{req.quality}",
                "--fps=30",
                "--progress_bar=none",
            ]
            env = _manim_env()
            env["MT_FRAME_TEX_DIR"] = _FRAME_TEX_DIR
            with _frame_lock:
                _share_measured_tex()
                returncode, stdout, stderr = render_progress.run_streaming(
                    cmd, cwd=work_dir, env=env, timeout=900, on_mark=on_mark
                )
            if returncode != 0 or not saved or not os.path.isfile(png_path):
                detail = render_progress.failure_detail(stdout, stderr, "Manim did not draw the frame")
                raise HTTPException(status_code=500, detail=detail)
            at, _, ended = saved[-1].partition("/")
            with open(png_path, "rb") as f:
                data = base64.b64encode(f.read()).decode("ascii")
            return RenderFrameResponse(
                png_base64=data, time=float(at), duration=float(at) if ended == "ended" else None
            )
        except subprocess.TimeoutExpired:
            raise HTTPException(status_code=504, detail="Render timed out") from None
        finally:
            if job_id:
                _render_jobs.update(job_id, phase="done")
            _cleanup_render_workdir(work_dir)

    @app.post("/api/render")
    def render_scene_mp4(req: RenderRequest) -> FileResponse:
        q = req.quality.strip().lower()
        if q not in ("l", "m", "h", "k"):
            raise HTTPException(
                status_code=400,
                detail="quality must be one of: l, m, h, k",
            )
        scene = req.scene_name.strip()
        if not scene:
            raise HTTPException(status_code=400, detail="scene_name is required")

        job_id = (req.job_id or "").strip() or None
        if job_id and not render_progress.JOB_ID_RE.match(job_id):
            raise HTTPException(status_code=400, detail="invalid job_id")

        work_dir = tempfile.mkdtemp(prefix="manim_render_")
        if job_id:
            _render_jobs.start(
                job_id, req.expected_duration, text_total=render_progress.count_text_objects(req.python_code)
            )

        try:
            _write_render_debug_snapshot(req)
            mp4_path = _run_manim_render(req.python_code, scene, q, work_dir, job_id=job_id)

            deliver_path = mp4_path
            if req.master_audio_path:
                if job_id:
                    _render_jobs.update(job_id, phase="audio")
                master_rel = req.master_audio_path.strip().replace("\\", "/")
                master_abs = _resolve_safe_audio_asset(master_rel)
                muxed_path = os.path.join(work_dir, f"{scene}_master_mux.mp4")
                _mux_master_audio_over_mp4(mp4_path, master_abs, muxed_path)
                deliver_path = muxed_path

            if job_id:
                _render_jobs.update(job_id, phase="done")
            return FileResponse(
                deliver_path,
                media_type="video/mp4",
                filename=f"{scene}.mp4",
                background=BackgroundTask(_cleanup_render_workdir, work_dir),
            )
        except HTTPException:
            if job_id:
                _render_jobs.update(job_id, phase="error")
            _cleanup_render_workdir(work_dir)
            raise
        except render_progress.RenderStopped:
            _render_jobs.update(job_id, phase="stopped")
            _cleanup_render_workdir(work_dir)
            raise HTTPException(status_code=409, detail="Render stopped") from None
        except subprocess.TimeoutExpired:
            if job_id:
                _render_jobs.update(job_id, phase="error")
            _cleanup_render_workdir(work_dir)
            raise HTTPException(status_code=504, detail="Render timed out") from None
        except Exception as e:
            if job_id:
                _render_jobs.update(job_id, phase="error")
            _cleanup_render_workdir(work_dir)
            raise HTTPException(
                status_code=500,
                detail=f"{type(e).__name__}: {e}\n{traceback.format_exc()}",
            ) from e

    # Uploaded timeline audio (`/api/upload_audio`) is stored under this folder; the app
    # plays it and `.mtproj` bundling fetches via GET — must be exposed as static files.
    app.mount(
        "/assets/audio",
        StaticFiles(directory=_AUDIO_ASSETS_DIR),
        name="timeline_audio_assets",
    )

except ImportError:
    app = None  # type: ignore[misc, assignment]

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "measure_server:app",
        host="127.0.0.1",
        port=8765,
        reload=True,
    )
