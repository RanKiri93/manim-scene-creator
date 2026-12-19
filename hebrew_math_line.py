"""HebrewMathLine – a VGroup of individually addressable Hebrew+math segments.

Each segment is compiled in the context of the *full line* (via phantom
overlays), so LaTeX handles baseline alignment, bidi layout, and math-axis
centering natively.  The segments are then overlaid in a single VGroup
where every sub-mobject can be coloured, animated, or voiced independently.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from manim import BLACK, RIGHT, WHITE, config, logger
from manim.constants import DEFAULT_FONT_SIZE

try:
    from manim.constants import SCALE_FACTOR_PER_FONT_POINT
except ImportError:  # older Manim CE: lives on Tex/MathTex module
    from manim.mobject.text.tex_mobject import SCALE_FACTOR_PER_FONT_POINT
from manim.mobject.svg.svg_mobject import SVGMobject
from manim.mobject.types.vectorized_mobject import VGroup, VMobject
from manim.utils.tex_file_writing import tex_to_svg_file

from hebrew_math_parser import (
    Segment,
    classify_segments,
    count_outer_line_breaks,
    generate_phantom_source,
    generate_tagged_source,
    parse_segments,
    read_row_markers,
    reconstruct_line,
    segment_tag_rgb,
)
from hebrew_tex_template import get_hebrew_tex_template

from manim.utils.tex import TexTemplate


class HebrewMathLine(VGroup):
    r"""A line of mixed Hebrew + math with individually addressable segments.

    Accepts **either** a single raw LaTeX string (auto-split on ``$…$``)
    **or** multiple pre-split positional arguments (auto-classified as
    text/math).

    Examples
    --------
    Auto-split::

        line = HebrewMathLine(
            r"משפט: אם $f(x)$ רציפה בקטע $[a,b]$"
        )

    Pre-split::

        line = HebrewMathLine(
            "משפט: אם", "$f(x)$", "רציפה בקטע", "$[a,b]$"
        )

    Custom font and size::

        line = HebrewMathLine(
            r"אם $x>0$",
            hebrew_font="FrankRuehl",
            font_size=36,
        )

    English inside a Hebrew line goes in ``\en{…}``; a mainly-English line
    passes ``base_dir="ltr"`` and wraps Hebrew in ``\he{…}``.  English uses
    the Hebrew font unless ``english_font`` is given (``"Latin Modern Roman"``
    = the LaTeX default)::

        line = HebrewMathLine(r"אם \en{the function $f$} רציפה", hebrew_font="Alef")
        line = HebrewMathLine(r"The function is \he{רציפה}", base_dir="ltr")

    The line is compiled once, with each segment in its own tag colour, and
    the SVG paths are split by colour; if that is not possible (e.g. the
    source sets its own colours) it falls back to one compile per segment with
    the others hidden.  ``compile_mode="single"`` / ``"phantom"`` forces one.

    Access individual segments for styling / animation.  ``line[i]`` is
    the i-th segment in the order it was given (typed order), which is
    also reading order, so ``Write(line)`` reveals the line as it is read::

        line[0].set_color(YELLOW)       # first text segment
        self.play(Write(line[1]))       # animate the math f(x)
    """

    def __init__(
        self,
        *args: str,
        hebrew_font: str | None = None,
        hebrew_font_scale: float | str | None = None,
        math_font: str | None = None,
        tex_template: TexTemplate | None = None,
        tex_environment: str | None = "center",
        font_size: float = DEFAULT_FONT_SIZE,
        color: Any = WHITE,
        base_dir: str = "rtl",
        english_font: str | None = None,
        compile_mode: str = "auto",
        count_rows: bool = False,
        **kwargs: Any,
    ):
        if base_dir not in ("rtl", "ltr"):
            raise ValueError(f"base_dir must be 'rtl' or 'ltr', got {base_dir!r}")
        if compile_mode not in ("auto", "single", "phantom"):
            raise ValueError(f"compile_mode must be 'auto', 'single' or 'phantom', got {compile_mode!r}")
        self._compile_mode = compile_mode
        # Measurement only (the measure server): count the rows TeX typeset the line into.
        # ``typeset_rows`` stays None unless the one full-line compile carried every marker.
        self._count_rows = count_rows
        self.explicit_breaks: int | None = None
        self.typeset_rows: int | None = None
        self.base_dir = base_dir
        self._base_lang = "en" if base_dir == "ltr" else "he"
        self._tex_environment = tex_environment
        self._target_color = color

        # ── 1. Parse ────────────────────────────────────────────────
        if len(args) == 1:
            self.segments: list[Segment] = parse_segments(args[0], self._base_lang)
        else:
            self.segments = classify_segments(*args, base_lang=self._base_lang)

        if tex_template is not None:
            self._tex_template = tex_template
        else:
            tmpl_kwargs: dict[str, Any] = {}
            if hebrew_font is not None:
                tmpl_kwargs["hebrew_font"] = hebrew_font
            if hebrew_font_scale is not None:
                tmpl_kwargs["hebrew_font_scale"] = hebrew_font_scale
            if math_font is not None:
                tmpl_kwargs["math_font"] = math_font
            if self._uses_english():
                # English font defaults to the Hebrew font so a mixed line reads as one typeface.
                tmpl_kwargs["mixed_language"] = True
                tmpl_kwargs["english_font"] = (
                    english_font if english_font is not None else (hebrew_font or "David")
                )
            self._tex_template = get_hebrew_tex_template(**tmpl_kwargs)

        self.full_tex: str = reconstruct_line(self.segments, self._base_lang)

        # ── 2. Compile each segment via phantom overlay ─────────────
        seg_mobs = self._compile_all_segments()

        # ── 3. Assemble VGroup ──────────────────────────────────────
        super().__init__(*seg_mobs, **kwargs)

        # ── 4. Order glyphs inside each segment for Write ─────────
        self._sort_glyphs_for_bidi()

        # ── 5. Scale to desired font_size and centre ────────────────
        if self.submobjects and any(m.submobjects for m in self.submobjects):
            scale = font_size * SCALE_FACTOR_PER_FONT_POINT
            self.scale(scale)
            self.center()

    # ── compilation internals ───────────────────────────────────────

    def _uses_english(self) -> bool:
        r"""Whether the line needs the language preamble (English run, LTR base, or a nested ``\en{}``)."""
        if self._base_lang == "en":
            return True
        return any(
            seg.lang == "en" or r"\en{" in seg.content or r"\he{" in seg.content
            for seg in self.segments
        )

    def _compile_all_segments(self) -> list[VMobject]:
        """Return one mobject per segment, all in the same coordinate frame.

        ``compile_mode="auto"`` (default) compiles the line once with tag-coloured
        segments (:meth:`_compile_tagged`) and falls back to one phantom compile
        per segment if that fails or leaves an untagged path (e.g. the source sets
        its own colour).  ``"single"`` / ``"phantom"`` force one method (tests).
        """
        if self._compile_mode != "phantom":
            try:
                mobs = self._compile_tagged()
            except Exception:
                if self._compile_mode == "single":
                    raise
                mobs = None
            if mobs is not None:
                return mobs
            if self._compile_mode == "single":
                raise ValueError("single compile left paths without a segment tag colour")
            logger.debug("HebrewMathLine: single compile not usable, using per-segment compile")
        return self._compile_phantom()

    def _compile_tagged(self) -> list[VMobject] | None:
        """Compile the line once and split its paths by segment tag colour.

        Same geometry as :meth:`_compile_phantom` in one TeX run instead of one
        per segment.  Returns ``None`` when a path carries no known tag colour.
        """
        probe = False
        if self._count_rows:
            self.explicit_breaks = count_outer_line_breaks(self.segments)
            probe = self.explicit_breaks is not None
        try:
            svg_file = tex_to_svg_file(
                generate_tagged_source(self.segments, self._base_lang, line_probe=probe),
                environment=self._tex_environment,
                tex_template=self._tex_template,
            )
        except Exception:
            if not probe:
                raise
            # The markers must never turn a valid line into an error: compile it as exported.
            probe = False
            svg_file = tex_to_svg_file(
                generate_tagged_source(self.segments, self._base_lang),
                environment=self._tex_environment,
                tex_template=self._tex_template,
            )
        rows: int | None = None
        if probe:
            try:
                with open(svg_file, encoding="utf-8", errors="replace") as fh:
                    rows = read_row_markers(fh.read(), self.explicit_breaks or 0)
            except OSError:
                rows = None
        mob = SVGMobject(
            file_name=svg_file,
            should_center=False,
            height=None,
            stroke_width=0,
            path_string_config={
                "should_subdivide_sharp_curves": True,
                "should_remove_null_curves": True,
            },
            use_svg_cache=False,
        )
        tag_index = {segment_tag_rgb(i): i for i in range(len(self.segments))}
        buckets: list[list[VMobject]] = [[] for _ in self.segments]
        for path in mob.family_members_with_points():
            rgb = tuple(int(round(c * 255)) for c in path.get_fill_color().to_rgb())
            idx = tag_index.get(rgb)
            if idx is None:
                return None
            path.color = self._target_color
            path.set_fill(self._target_color, opacity=1)
            path.set_stroke(self._target_color, width=0)
            buckets[idx].append(path)
        mob.submobjects = []
        # Only evidence from the accepted single compile counts.
        self.typeset_rows = rows
        return [VGroup(*paths) for paths in buckets]

    def _compile_phantom(self) -> list[VMobject]:
        """Return one SVGMobject per segment, all in the same coordinate frame.

        SVGMobject.generate_mobject() flips y via ``self.flip(RIGHT)``,
        using each mobject's own bounding-box centre.  Because each
        phantom-compiled segment has different visible vertical extent,
        the flip centres differ and the shared TeX baseline drifts apart.

        Fix: undo each per-segment flip, then re-flip *all* segments
        around a single common centre so the baseline stays aligned.
        """
        mobs: list[VMobject] = []
        for idx in range(len(self.segments)):
            mob = self._compile_one_segment(idx)
            mob.flip(RIGHT)  # undo per-segment flip
            mobs.append(mob)

        common_center = VGroup(*mobs).get_center()
        for mob in mobs:
            mob.rotate(np.pi, RIGHT, about_point=common_center)
        return mobs

    def _compile_one_segment(self, idx: int) -> VMobject:
        """Compile the line with only segment *idx* visible (rest phantom)."""
        phantom_src = generate_phantom_source(self.segments, visible=idx, base_lang=self._base_lang)
        svg_file = tex_to_svg_file(
            phantom_src,
            environment=self._tex_environment,
            tex_template=self._tex_template,
        )
        mob = SVGMobject(
            file_name=svg_file,
            should_center=False,
            height=None,
            stroke_width=0,
            path_string_config={
                "should_subdivide_sharp_curves": True,
                "should_remove_null_curves": True,
            },
            use_svg_cache=False,
        )
        self._apply_default_color(mob)
        return mob

    def _apply_default_color(self, mob: SVGMobject) -> None:
        """Recolour BLACK paths (TeX default) to the target colour."""
        for sub in mob.submobjects:
            if sub.color == BLACK:
                sub.color = self._target_color
                sub.set_fill(self._target_color)
                sub.set_stroke(self._target_color, width=0)

    # ── bidi glyph ordering ───────────────────────────────────────

    def _sort_glyphs_for_bidi(self) -> None:
        """Order glyphs inside each segment for direction-aware ``Write``.

        * Hebrew text segments: glyphs sorted right → left so ``Write``
          reveals them in natural Hebrew reading order.
        * English text and math segments: glyphs sorted left → right.

        The segments themselves keep the order they were given in, so
        ``line[i]`` always matches the i-th parsed / passed segment.
        """
        for seg, mob in zip(self.segments, self.submobjects):
            if not mob.submobjects:
                continue
            reverse = seg.is_rtl
            mob.submobjects.sort(
                key=lambda m: m.get_center()[0],
                reverse=reverse,
            )

    # ── bounds ────────────────────────────────────────────────────

    def reduce_across_dimension(self, reduce_func, dim: int):
        """Min/max of *dim* over the points of family members that have points.

        Manim's recursive reducer returns ``0`` for a leaf with no points, so a
        blank segment (``" "``, ``||   ||``; an empty ``VGroup`` or an empty
        SVG) acts as a false extreme at the origin once the line has moved,
        inflating ``width``/``height`` and any ``SurroundingRectangle``.  Blank
        segments keep their slot and TeX spacing; they just carry no geometry.
        A wholly point-free line reduces to ``0``, as Manim does for an empty
        mobject.
        """
        assert 0 <= dim <= 2
        values = [reduce_func(m.points[:, dim]) for m in self.family_members_with_points()]
        if not values:
            return 0
        return reduce_func(values)

    # ── convenience accessors ───────────────────────────────────────

    def get_segment(self, idx: int) -> VMobject:
        """Return the mobject for segment *idx*."""
        return self.submobjects[idx]

    def get_text_segments(self) -> list[VMobject]:
        """Return mobjects for all TEXT segments."""
        return [
            self.submobjects[i]
            for i, seg in enumerate(self.segments)
            if seg.is_text
        ]

    def get_math_segments(self) -> list[VMobject]:
        """Return mobjects for all MATH segments."""
        return [
            self.submobjects[i]
            for i, seg in enumerate(self.segments)
            if seg.is_math
        ]
