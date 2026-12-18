---
slug: empty-segment-bounds
created: 2026-12-18
status: done
owner_role: server-dev
next_tool: any
source: bug report (off-centre pinned proof summary, 1 of 2)
---

<!--
Copy this file to docs/handoffs/<created>-<slug>.md.
Each role appends ONLY its own section. Never edit a section written by an earlier role;
add a dated note under your own section instead. Update the frontmatter `status`,
`owner_role`, and `next_tool` when you hand off.
-->

## Plan (architect)

### Goal
Moving a line such as `$a$ $b$` or `א||   ||ב` away from the origin must not enlarge it or the box around one or more such lines. Keep the visible TeX space **and** its addressable, inkless segment. A pinned two-line summary was reported as 6.07 × 1.88 instead of 3.44 × 0.27; those are observations for that scene, not expected dimensions for the small test case.

**Order:** fix and verify this shared Python behaviour first. Then [2 — explicitly selected segments](2026-12-18-empty-segment-surrounds.md), since that export constructs a new `VGroup` without the line. One docs pass after both.

### Non-goals
- No parsing, source normalization, index remapping, project migration or `PROJECT_VERSION` bump. No changes to `lineCodegen`, positioning, pin logic, animation timing, server API, matrices or the user's `.gitignore`.
- Do not monkey-patch Manim, insert invisible geometry, or turn an explicitly targeted blank into another target.

### Touched files
**Server / shared Manim runtime**
- `hebrew_math_line.py` — override only `HebrewMathLine.reduce_across_dimension(reduce_func, dim)` to reduce the live point coordinates of family members **with points**, with a finite zero for a wholly point-free family.

**Python tests**
- `test_segment_order.py` — extend the existing real XeLaTeX tests to cover bounds after placement, spacing, indexing and grouped surrounds.

**Docs (docs-keeper after stage 2)**
- `manim-timeline/README.md` — note in “Text line” that blank pieces retain spacing and indices but do not enlarge boxes; extend the `*Last updated:*` trailer once.

### Invariants at risk
- **Dimensions, not the centre.** In [Manim CE 0.20.1 `Mobject`](https://github.com/ManimCommunity/manim/blob/v0.20.1/manim/mobject/mobject.py#L2131-L2151), `length_over_dim` subtracts recursive min from max. An empty leaf returns 0, so once the ink is entirely on one side of zero that zero becomes a false extreme. `get_critical_point` uses boundary points instead; `next_to` on the line may already be correct. `SurroundingRectangle` in `manim/mobject/geometry/shape_matchers.py` sizes an enclosing `Group`, which calls each child's reducer. Overriding only `width`, `height`, `length_over_dim` or `get_center` misses that recursion.
- **Use the same geometry as ordinary lines.** In `hebrew_math_line.py`, reduce each nonempty member's own `points[:, dim]`, then the resulting extrema (not recursive calls on the same family). Include control points, not just anchors or raster ink. No cached bounds, opacity checks, string trimming or mutation of `submobjects`. This covers both `_compile_tagged`'s empty `VGroup` and `_compile_phantom`'s empty SVG, including non-whitespace TeX that draws nothing. Leave `hebrew_math_parser.py`'s TeX assembly intact: the space advances the following glyph even though it has no paths.
- **Stable addresses.** `manim-timeline/src/lib/textSegments.ts`, `hebrew_math_parser.py` and `src/lib/__fixtures__/segmentParse.json` distinguish an empty split (already dropped) from a space (kept). `src/lib/segmentReconcile.ts` and `remapSegmentRefs.ts` remap **on edit**, not on opening a saved project (see both 2026-10-15 typed-order and reconcile handoffs). Dropping/merging would shift styles, waits, blink/target/surround indices, `next_to` indices and transform pairs. Filtering only exporter parts would break `src/codegen/lineCodegen.ts`'s indexed writes/colours and parity with `src/services/measureClient.ts` and `measure_server.py:measure_line`. No stored data changes.
- **Pin and preview parity.** `src/codegen/screenPinsCodegen.ts` scales and shifts the already placed objects. Fix the target before boxing, not the camera. `/measure` measures a centred line and optionally crops ink; unchanged results there alone cannot establish the fix.

### Test plan
From the repo root, record the installed version (`python -c "import manim; print(manim.__version__)"`). Add these tests in `test_segment_order.py` and show the moved-line regression fails **before** changing `hebrew_math_line.py`:

- `test_blank_segment_bounds_follow_points` — parameterize forced `single` and `phantom`; cover export parts `("$a$", " ", "$b$")` and raw `א||   ||ב`. Assert three slots, no points in slot 1, slot 2 independently colourable. Compare width, height and centre to `VGroup(line[0], line[2])` at the origin, shifted well into opposite quadrants, then scaled about a noncentral point and shifted like a pin. Use a numerical tolerance, not specific font dimensions. Check a no-blank control and zero finite dimensions when no paths remain.
- `test_blank_segment_keeps_math_gap` — compare the horizontal gap between the two glyph boxes with the adjacent-parts control `("$a$", "$b$")`; the spaced gap must be larger. Check the math indices are 0 and 2, not 0 and 1.
- `test_blank_segment_surround_after_placement` — box the moved line, then two lines together via `VGroup` with the second placed using `next_to`. Compare the rectangle centres and sizes to the corresponding nonempty-path groups plus twice `buff`; check a label placed `next_to` the box keeps its gap. Exercise the default compile mode.

```powershell
pytest test_segment_order.py -k blank_segment -q
pytest test_parser.py test_script_alignment.py test_segment_order.py -q
python -c "import measure_server; print(measure_server.app is not None)"
```

**Real before/after check (server-dev, then verifier/manim-reviewer).** Start a separate instance from the root with `python -m uvicorn measure_server:app --host 127.0.0.1 --port 8766` (use a free port; leave existing servers alone). Run this block on the original runtime, then restart only that instance with the fix and repeat with `$phase = 'after'`. Use the same client PowerShell session:

```powershell
$phase = 'before'
$url = 'http://127.0.0.1:8766'
Invoke-RestMethod "$url/health"
$body = '{"tex":"$a$ $b$","parts":["$a$"," ","$b$"],"font_size":36,"hebrew_font":"Alef","include_preview":true,"segment_styles":[{"parse_index":2,"color":"#ffff00"}]}'
$m = Invoke-RestMethod "$url/measure" -Method Post -ContentType 'application/json' -Body $body
$m | Select-Object ok,width,height,width_ink,height_ink,error
$m.segment_boxes
$m.math_child_boxes | Select-Object segment_index
$src = @'
from manim import *
from hebrew_math_line import HebrewMathLine
class BlankBounds(Scene):
    def construct(self):
        line = HebrewMathLine("$a$", " ", "$b$", hebrew_font="Alef", font_size=36)
        line[2].set_color(YELLOW)
        line.shift(4.5 * RIGHT + 2 * UP)
        self.add(line, SurroundingRectangle(line, buff=0.12))
        self.wait(0.5)
'@
$req = @{python_code=$src;scene_name='BlankBounds';time=0.25;quality='l'} | ConvertTo-Json
$f = Invoke-RestMethod "$url/api/render_frame" -Method Post -ContentType 'application/json' -Body $req
$png = Join-Path $env:LOCALAPPDATA "Temp\opencode\empty-segment-$phase.png"
[IO.File]::WriteAllBytes($png,[Convert]::FromBase64String($f.png_base64))
```

Expect `/health` status `ok`, import `True`, measure `ok` true and stable positive ink dimensions, three boxes (zero-size middle), math children still tied to 0 and 2. Inspect both PNGs: same spaced glyphs with only `b` yellow, oversized/clipped box before, tight on-screen box after. Record before/after sizes from the geometry test and PNG paths. If the baseline does not reproduce, check the installed reducer and module path before proceeding.

### Open questions
None.

## Implementation notes (server-dev)

Manim CE **0.20.1** (`site-packages\manim`); `VMobject.reduce_across_dimension is Mobject.reduce_across_dimension` → the recursive reducer returning `0` for a point-free leaf, as the plan describes.

**Changes**
- `hebrew_math_line.py` — new `HebrewMathLine.reduce_across_dimension(reduce_func, dim)` (section "bounds", before the accessors). It applies `reduce_func` to `m.points[:, dim]` for each `family_members_with_points()` member (all control points), then to those per-member extrema; returns `0` when no member has points. No other method touched: no parsing, caching, opacity checks or `submobjects` mutation. Covers the empty `VGroup` from `_compile_tagged` and the empty SVG from `_compile_phantom`.
- `test_segment_order.py` — new block "blank (inkless) segments must not enlarge the line's bounds":
  - `test_blank_segment_bounds_follow_points[{export_parts,raw_hebrew}-{single,phantom}]`: 3 slots, slot 1 has no paths, `line[2]` turns yellow alone (fill checked on path members, because phantom segments are SVG containers). Width/height/centre match the min/max of the `line[0]`+`line[2]` path points at the origin, after shifts of `4.5·UR` and `5·DL`, and after `scale(0.6, about_point=(-3,2))` plus a shift (pin-like). Tolerance 1e-6, with no font-specific numbers.
  - `test_blank_segment_bounds_control_and_empty`: no-blank `$a$`,`$b$` control stays invariant under a shift; `HebrewMathLine(" ", compile_mode="phantom")` has no paths and finite, zero width/height/centre.
  - `test_blank_segment_keeps_math_gap`: math at indices 0 and 2 (blank at 1). The horizontal gap between glyph boxes is direction-agnostic, because RTL puts `line[0]` on the right. The spaced gap must exceed the adjacent-parts gap by more than 0.05.
  - `test_blank_segment_surround_after_placement` (default compile mode): `SurroundingRectangle` of the moved line, and of `VGroup(first, second)` with `second.next_to(first, DOWN)`, equals the ink-group size + 2·buff with the same centre; a `Dot` placed `next_to(box, DOWN, buff=0.2)` keeps exactly 0.2 from both the box and ink−buff.
- Deviation: I split the "no-blank control + zero dims when no paths" checks into their own test instead of parameterising them into `…follow_points`. Same coverage.

**Commands**
- Before fix: `pytest test_segment_order.py -k blank_segment -q` → `5 failed, 2 passed`. All 4 `follow_points` variants and `surround_after_placement` failed, e.g. `assert 4.789755924999994 == 0.5795118499999887` (single, export parts, after `4.5·UR`) and box width `5.0298 == 0.8195`. The gap and control/empty tests are guards and passed both before and after the fix.
- After fix: `pytest test_segment_order.py -k blank_segment -q` → `7 passed`; `pytest test_parser.py test_script_alignment.py test_segment_order.py -q` → `70 passed`; import check → `True`.
- Real check on a separate instance at `127.0.0.1:8766` (8765 left running, untouched), using script `%LOCALAPPDATA%\Temp\opencode\empty-segment-check.ps1 -phase before|after`. Its body is the plan's block verbatim; it ran in a fresh shell per phase, not one session. The instance was restarted between phases and stopped afterwards.
  - Both phases: `/health` ok; `/measure` `ok=True`, width 0.43463, height 0.26339, width_ink 0.47407, height_ink 0.29630 (identical before/after, as expected for a centred line). There were 3 `segment_boxes` with the middle one 0×0 `is_math=False`; `math_child_boxes.segment_index` = 0, 2.
  - `empty-segment-before.png`: "b a" top right, only `b` yellow, with a spaced gap. The yellow box is hugely oversized: about 300×140 px, running from the right frame edge far down and left toward the origin, around a tiny glyph pair.
  - `empty-segment-after.png`: same glyphs, same position and colours; the box is tight around "b a" (about 40×30 px) and fully on screen.
  - Both PNGs are at `C:\Users\ranki\AppData\Local\Temp\opencode\empty-segment-{before,after}.png`.
- No API/request/response fields changed → **no `measureClient.ts` delta**.

**Not done / notes**
- README is docs-keeper's job after stage 2 and was not touched. Stage 2 files were not touched.
- During this run `.opencode/agents/orchestrator.md` stopped showing as modified in `git status`. I did not touch it.

## Verification (verifier)

2026-12-18. Run from the repo root. Manim CE `0.20.1`; `VMobject.reduce_across_dimension is Mobject.reduce_across_dimension` → `True`; `hebrew_math_line` resolves to the repo file.

| Gate | Command | Result |
|---|---|---|
| New tests | `pytest test_segment_order.py -k blank_segment -q` | **pass**: `7 passed, 12 deselected` |
| Regression is real | same selection run in a process that first does `del HebrewMathLine.reduce_across_dimension` (no file edits) | **fails as expected**: `5 failed, 2 passed`. All 4 `follow_points` variants and `surround_after_placement` fail, e.g. `4.8215 == 0.6431` and box width `5.0298 == 0.8195` |
| Python suites | `pytest test_parser.py test_script_alignment.py test_segment_order.py -q` | **pass**: `70 passed` |
| Import | `python -c "import measure_server; print(measure_server.app is not None)"` | **pass**: `True` |
| Liveness | own instance `python -m uvicorn measure_server:app --host 127.0.0.1 --port 8767`, `GET /health` | **pass**: `{"status":"ok"}`. Instance stopped afterwards; the user's 8765 (PID 27568) was not touched |
| `/measure` (plan body) | `POST /measure` `$a$ $b$`, parts `["$a$"," ","$b$"]` | **pass**: `ok=True`, width 0.43463, height 0.26339, width_ink 0.47407, height_ink 0.29630 (same as the implementer's numbers). 3 `segment_boxes`, the middle one `w=0,h=0,is_math=false`; `math_child_boxes.segment_index` = `0,2` |
| Real frame | `POST /api/render_frame` with the plan's `BlankBounds` scene → `%LOCALAPPDATA%\Temp\opencode\empty-segment-verify.png` | **pass**: tight box (~42×31 px) around "b a" at top right, only `b` yellow, spaced gap kept. Byte-identical size (2196 B) to `empty-segment-after.png` |
| Before/after PNGs | inspected `empty-segment-{before,after}.png` | **confirmed**: before has an oversized box (~300×142 px ≈ 5.03×2.37 units, matching the failing test's 5.0298 width) around the same glyphs. After has the tight box |
| Scope of fix | `git diff -- hebrew_math_line.py` | **pass**: +19 lines, one new method `HebrewMathLine.reduce_across_dimension` (per-member `points[:, dim]` over `family_members_with_points()`, then reduce the extrema; `0` when none). `HebrewMathLine` does not override `width`/`height`/`length_over_dim`/`get_center`/`get_critical_point`, and there is no caching, opacity check, parsing change or `submobjects` mutation |

Invariants checked against the diff:
- Recursion through `SurroundingRectangle`'s `Group` is covered: `test_blank_segment_surround_after_placement` boxes `VGroup(first, second)` and passes.
- Stable addresses: the tests assert 3 slots, an inkless slot 1, math at indices 0/2, `line[2]` colourable alone and a spaced gap greater than the adjacent gap + 0.05. No TS, parser, codegen or schema files changed.
- `single` and `phantom` (empty SVG) compile modes are both parameterised; the wholly point-free `" "` phantom line gives finite zero dimensions.

- Out-of-scope changes found in the diff (files not in "Touched files"): none. `git status --short` also shows ` M .gitignore` (the user's WIP, excluded by the plan) and the untracked stage-2 handoff `2026-12-18-empty-segment-surrounds.md`, both expected. `.opencode/agents/orchestrator.md` is clean and was committed in c76ca40.
- Claims in "Implementation notes" that could not be confirmed: none materially. One wording nit: the "before" box is centred on the glyphs, about 5.0×2.4 units, and stays inside the frame. It does not run "toward the origin". The ~300×140 px size is accurate. I did not re-run the "before" render on a pristine runtime; the in-process reducer removal reproduces the same defect numerically.

Verdict: **pass**. Stage 1 is done. Moving to stage 2 (`2026-12-18-empty-segment-surrounds.md`) with `codegen-dev`; README docs pass after stage 2.

## Review notes (manim-reviewer / ui-reviewer — optional)

Findings in severity order, each with file:line and a concrete fix suggestion.

## Docs delta (docs-keeper)

- README sections touched, `*Last updated:*` trailer extended: yes — "Text line" row of the features table (one sentence on blank pieces); trailer extended once (shared with the stage 2 handoff)
- ARCHITECTURE.md touched: no
- idea.md item closed or updated: none (no fitting backlog spot). Follow-ups for the user: an all-blank selection draws a tiny box at the centre; pinned outlines get thinner when zoomed out.
