---
slug: empty-segment-surrounds
created: 2026-12-18
status: done
owner_role: codegen-dev
next_tool: any
source: bug report (off-centre pinned proof summary, 2 of 2)
---

<!--
Copy this file to docs/handoffs/<created>-<slug>.md.
Each role appends ONLY its own section. Never edit a section written by an earlier role;
add a dated note under your own section instead. Update the frontmatter `status`,
`owner_role`, and `next_tool` when you hand off.
-->

## Plan (architect)

### Goal
**After [1 — line bounds](2026-12-18-empty-segment-bounds.md) passes verification**, cover the one surround path that bypasses the line's reducer. With “Text segments to surround” set to `1, 2` on `$a$ $b$`, the box must fit `b` alone, even far from the origin. `VGroup(line_1[1], line_1[2])` is a fresh Manim group, not a `HebrewMathLine`. Reproduce with stage 1 installed before changing the expression.

### Non-goals
No parser, constructor, playback, project migration, API or UI changes. Do not renumber, delete or copy segments, change the whole-line preview for a selection, or redefine what targeting only a blank means. Leave `.gitignore` alone.

### Touched files
**Codegen** (relative to `manim-timeline/`)
- `src/codegen/surroundCodegen.ts` — in `resolveSurroundTargetExpr`, only for multiple explicit text indices, form the temporary `VGroup` from the selected `line[i]` objects whose `family_members_with_points()` is nonempty at placement time. Use an inline Python comprehension; no new helper, import or dependency. Do not broaden an all-blank selection to the whole line: the empty group retains zero extent.

**Tests**
- `src/codegen/manimExporter.overlap.test.ts` — pin the emitted selection, intact constructor and timed playback in the existing exporter suite.

**Docs**
- `manim-timeline/README.md` — docs-keeper makes the shared update specified in stage 1 after verification and visual review.

### Invariants at risk
- `src/codegen/surroundCodegen.ts` normalizes, deduplicates and sorts indices. Preserve whole-line, single-index, matrix and multi-object branches. Check actual compiled descendants, not `seg.points` (visible groups often have no points of their own), `trim()` or opacity. Only the rectangle's temporary target changes; `src/codegen/manimExporter.ts` still builds it after positioning, before pinning.
- `src/codegen/texUtils.ts`, `lineCodegen.ts` and `blinkCodegen.ts` preserve all typed indices, styles, writes and references. `src/lib/segmentAnimDurations.ts` assigns even a blank a share. `src/codegen/groupPlaybackSpan.ts` and `src/lib/time.ts` must still agree on the emitted seconds, including `waitAfterSec`. No timing change or timing sweep expected.

### Test plan
In `src/codegen/manimExporter.overlap.test.ts`, under `exportManimCode concurrent overlap (composable leaves)`, add a regression next to “surrounding rect on text line segments uses VGroup of submobjects”:

- Export `$a$ $b$` with a distinct colour on index 2 and a rectangle targeting `[2, 1, 2]`. Assert the exact point-filtered group expression iterates original indices 1 and 2 once each, not 0, and `SurroundingRectangle` uses it. Retain all three constructor parts, `line_1[2].set_color` and all three writes. With no audio, duration 2, explicit times 0.75/0.5/0.75 and a 0.25 wait on the blank, check `Write(line_1[1], run_time=0.500000)`, `Wait(0.2500)`, succession duration 2.25 and `_wait_to(self, 3.0000)` for a rectangle starting at 3.
- Check no selection still targets the line and `[2]` still targets `line_1[2]` directly. Keep existing nonblank and two-shape tests intact. A source with two blank pieces selected must not fall back to enclosing unrelated glyphs.

From `manim-timeline/`:

```powershell
npx vitest run src/codegen/manimExporter.overlap.test.ts src/codegen/lineCodegen.test.ts src/codegen/texUtils.test.ts src/codegen/blinkCodegen.test.ts src/codegen/screenPinsCodegen.test.ts src/lib/textSegments.test.ts src/lib/segmentReconcile.test.ts src/lib/remapSegmentRefs.test.ts src/store/useSceneStore.textSource.test.ts
npm run build
npm run test
npm run lint
npx eslint src/codegen/surroundCodegen.ts src/codegen/manimExporter.overlap.test.ts
```

**Real frame (manim-reviewer):** use stage 1's server and `/api/render_frame` block with the line shifted as there. For `before-selection` pass `VGroup(line[1], line[2])` to `SurroundingRectangle`; for `after-selection` substitute the exact new emitted target (match the variable name). Use the phase labels for separate PNGs. The second rectangle should match the control `SurroundingRectangle(line[2], buff=0.12)` without moving either glyph. Inspect a full export of two off-centre pinned lines with their shared box before and after a camera move using the same endpoint at quality `l`; the box should stay tight and fixed relative to the screen. Record results separately from the centred measurement.

### Open questions
None.

## Implementation notes (codegen-dev)

Ran with stage 1's `hebrew_math_line.py` fix uncommitted in the working tree.

**Changes**
- `manim-timeline/src/codegen/surroundCodegen.ts`: in `resolveSurroundTargetExpr`, only the branch for several explicit text indices changed. It now emits `VGroup(*[_m for _m in (v[i], v[j], …) if _m.family_members_with_points()])` instead of `VGroup(v[i], v[j], …)`. It uses an inline comprehension, with no new helper, import or dependency. Indices are still normalized, deduplicated and sorted, and the filter runs at placement time, after positioning. An all-blank selection gives an empty `VGroup`, with no fallback to the line. Whole-line, single-index, matrix and multi-object branches are unchanged.
- `manim-timeline/src/codegen/manimExporter.overlap.test.ts`: two new tests sit next to "surrounding rect on text line segments uses VGroup of submobjects". The existing nonblank and two-shape tests are unchanged and still pass.
  - `surrounding rect on selected segments skips point-free (blank) segments` uses `$a$ $b$` with segment 2 set to `#ffff00` and the selection `[2, 1, 2]`, with the rectangle at t=3. It checks:
    - the exact filtered expression over `(line_1[1], line_1[2])`, with no `line_1[0]` and no plain `VGroup(line_1[1], line_1[2])`;
    - that `SurroundingRectangle(sr_1_tgt, …)` uses it;
    - that the constructor keeps all three parts and `line_1[2].set_color(` is still emitted;
    - three `Write(line_1[i], run_time=…)` calls.
    - Timing by hand (no audio, anim 0.75/0.5/0.75, 0.25 wait on the blank): `Write(line_1[0], run_time=0.750000)`, `Write(line_1[1], run_time=0.500000)`, `Wait(0.2500)`, `Write(line_1[2], run_time=0.750000), run_time=2.250000))`, then `_wait_to(self, 3.0000)`.
  - `surrounding rect segment selection: none -> line, single -> line[i], all blank -> no fallback` checks three cases:
    - `[]` gives `_tgt = line_1`;
    - `[2]` gives `_tgt = line_1[2]`;
    - in `$a$ || $b$` (segments a, ' ', ' ', b), selecting `[1, 2]` gives the filtered group over `line_1[1], line_1[2]` only. That is neither `line_1` nor a group containing `line_1[0]`/`line_1[3]`.
- No timing change: `groupPlaybackSpan.ts`, `lib/time.ts` and `lineCodegen.ts` are untouched. Only the rectangle's temporary target expression changed, so no timing sweep is needed (per the plan).
- No deviations from the plan.

**Commands** (from `manim-timeline/`)
- Regression before fix: `npx vitest run src/codegen/manimExporter.overlap.test.ts -t "surrounding rect"` gave `2 failed | 3 passed`. Emitted was `sr_1_tgt = VGroup(line_1[1], line_1[2])`, and both new tests failed on the expected filtered expression.
- After fix, the plan's vitest list (9 files) gave `145 passed`.
- `npm run build`: exit 0, with only the usual chunk-size warning.
- `npm run test`: `176 files, 1378 tests passed`.
- `npx eslint src/codegen/surroundCodegen.ts src/codegen/manimExporter.overlap.test.ts`: clean (exit 0).
- `npm run lint`: exit 1, with 27 problems that were already there, all in files this change does not touch: `lib/functionSeriesPreview.ts`, `functionSeriesValidation.ts`, `migrateProjectToV13.ts`, `migrateProjectToV19.ts`, `time.ts`, `panels/MathSubobjectPicker.tsx`, `SegmentMapperModal.tsx`, `timeline/AudioClipEditPopup.tsx`, `BoundaryLabel.tsx` and `Timeline.tsx`. None are in the touched files.

**Real frame** (own instance `python -m uvicorn measure_server:app --host 127.0.0.1 --port 8768`; `/health` ok; stopped afterwards; the user's 8765 was not touched)
- Script: `%LOCALAPPDATA%\Temp\opencode\empty-surround-check.ps1`. It uses the stage-1 `/api/render_frame` scene: `$a$`, `" "`, `$b$`, `line[2]` yellow, shifted by `4.5·RIGHT + 2·UP`, quality `l`, t=0.25. Only the target passed to `SurroundingRectangle(…, buff=0.12)` changes between phases:
  - `before-selection`: `VGroup(line[1], line[2])` gives an oversized box, about 280×142 px, from the right frame edge to about x=548 px, around the tiny "b a" pair.
  - `after-selection`: the exact new emitted expression with `line` gives a tight box around `b` alone (about 24×30 px). The glyphs sit where they do in the other phases.
  - `control`: `line[2]` gives the same tight box. Its PNG is **byte-identical** to `after-selection` (2193 B each, base64 compared equal).
  - PNGs: `C:\Users\ranki\AppData\Local\Temp\opencode\empty-surround-{before-selection,after-selection,control}.png`.
- **Not done**: the plan's extra check, a full export of two off-centre pinned lines with a shared box before and after a camera move. It is left to manim-reviewer. The emitted Python changed shape, since the surround target is now a comprehension, so **manim-reviewer is requested**.

**Left for later**
- README text-line note and `*Last updated:*` trailer: docs-keeper, after verification and review (as stage 1 specifies).
- Files left alone: `.gitignore`, `hebrew_math_line.py`, `test_segment_order.py`. Nothing committed.

## Verification (verifier)

2026-12-18. npm commands run from `manim-timeline/`, with stage 1's `hebrew_math_line.py` fix in the working tree.

| Gate | Command | Result |
|---|---|---|
| Targeted vitest (9 files) | `npx vitest run src/codegen/manimExporter.overlap.test.ts … src/store/useSceneStore.textSource.test.ts` (the plan's list) | **pass**: `Test Files 9 passed (9)`, `Tests 145 passed (145)` |
| Build | `npm run build` | **pass**: exit 0, `✓ built in 1.60s`; the only warning is the usual chunk-size one |
| Full tests | `npm run test` | **pass**: `Test Files 176 passed (176)`, `Tests 1378 passed (1378)` |
| ESLint, touched files | `npx eslint src/codegen/surroundCodegen.ts src/codegen/manimExporter.overlap.test.ts` | **pass**: exit 0, no output |
| `npm run lint` | `npm run lint` (+ `npx eslint . -f json`) | **fails, but the failures were already there**: `✖ 27 problems (23 errors, 4 warnings)`, in `lib/functionSeriesPreview.ts` (1w), `lib/functionSeriesValidation.ts` (1w), `lib/migrateProjectToV13.ts` (5e), `lib/migrateProjectToV19.ts` (4e), `lib/time.ts` (6e), `panels/MathSubobjectPicker.tsx` (2e/1w), `panels/SegmentMapperModal.tsx` (2e), `timeline/AudioClipEditPopup.tsx` (1e), `timeline/BoundaryLabel.tsx` (1e) and `timeline/Timeline.tsx` (2e/1w). None of these are in touched files. `git diff --name-only HEAD` on those 10 files plus `eslint.config.js`, `package.json`, `package-lock.json` and the tsconfigs is empty. `eslint.config.js` has no type-aware linting (`projectService`/`parserOptions`/`*TypeChecked` absent), so results depend on each file alone. Because the files and config match HEAD, HEAD has the same 27 problems. I did not stash anything. |
| Fix scope | `git diff -- src/codegen/surroundCodegen.ts` | **pass**: one line in `resolveSurroundTargetExpr`, only the branch for several text indices (`idxs.length > 1`). It now emits `VGroup(*[_m for _m in (v[i], …) if _m.family_members_with_points()])`. Normalize/dedupe/sort, the `[]` → `v` branch, the single-index branch, the matrix branch and the several-objects `VGroup(parts)` branch are unchanged. The only caller is `surroundTargetExpr` (`surroundCodegen.ts:113`). No new import or helper. |
| Test pins emitted numbers | `git diff -- src/codegen/manimExporter.overlap.test.ts` | **pass**: asserts the exact filtered expression, `SurroundingRectangle(\w+_tgt, buff=`, the three-part constructor, `line_1[2].set_color(`, three writes, `run_time=0.750000/0.500000`, `Wait(0.2500)`, succession `run_time=2.250000`, `_wait_to(self, 3.0000)`; plus none → `line_1`, `[2]` → `line_1[2]`, and a two-blank selection with no `line_1`/`line_1[0|3]` fallback. Emitted timing is unchanged, so the timing sweep is not required. |
| Python semantics of the emitted expression | temp script `%LOCALAPPDATA%\Temp\opencode\verify_surround_expr.py` (Manim 0.20.1, line shifted `4.5·RIGHT+2·UP`) | **pass**: filtered selection box == `SurroundingRectangle(line_1[2])` (centre, width 0.4233, height 0.5912 all equal). An all-blank selection gives an empty group with a 0.24×0.24 box at the origin, identical to what the old `VGroup(l[1], l[2])` gave for two blanks, so its behaviour is unchanged, as the plan says. |
| PNGs | inspected `empty-surround-{before-selection,after-selection,control}.png` | **confirmed**: before has an oversized box (~280×142 px) around "b a" at the top right. After has a tight box around yellow `b` only, and the glyphs have not moved. `after-selection` and `control` are byte-identical (2193 B each, SHA-256 `4EFB9C77C5227C9E…` both). |

- Out-of-scope changes found in the diff (files not in "Touched files"): none for stage 2. `git status --short` also shows stage 1's `hebrew_math_line.py`, `test_segment_order.py` and its handoff, plus ` M .gitignore` (the user's WIP). All are expected.
- Claims in "Implementation notes" that could not be confirmed:
  - The "before fix: 2 failed | 3 passed" run. I did not revert the code to reproduce it. By reading the code, the old emitted `VGroup(line_1[1], line_1[2])` cannot satisfy either new test's `toContain(sel)`.
  - The plan's full export of two off-centre pinned lines across a camera move was not done, as the implementer says. That is left to manim-reviewer.
- Note for manim-reviewer: an all-blank multi-selection still draws a buff-sized (0.24) square at the origin. The behaviour is unchanged and is out of scope per the plan's non-goals, but it is visible if a user ever selects only blanks.

Verdict: **pass**. Next: `manim-reviewer` (emitted Python changed shape, plus the deferred pinned two-line / camera-move export check), then docs-keeper for the shared README update.

## Review notes (manim-reviewer / ui-reviewer — optional)

Findings in severity order, each with file:line and a concrete fix suggestion.

### manim-reviewer (2026-12-18)

Run with stage 1's `hebrew_math_line.py` and stage 2's `surroundCodegen.ts` both uncommitted in the working tree. Manim CE 0.20.1.

**Setup**
- Export from the app's own exporter (`npx vite-node`, from `manim-timeline/`): `%LOCALAPPDATA%\Temp\opencode\review-empty-seg\export.ts` → `scene.py` (`Scene1(MovingCameraScene)`).
- The scene has two pinned, off-centre lines:
  - line A, `$a$ $b$` (parts `"$a$"`, `" "`, `"$b$"`, with `b` yellow), at (4.5, 2.6);
  - line B, `סכום $x+y$`, at (4.5, 1.9).
- Two boxes:
  - a shared amber box on [A, B] at t=2;
  - a cyan box on A with `segmentIndices [2, 1]` at t=2.2. It is there so the new comprehension also runs pinned.
- Camera:
  - an unpinned `הוכחה` on frame 2;
  - a pan to frame 2 at 3–4 s;
  - a zoom-out to 1.5× width at 5.5–6.5 s.
- Frames came from my own server instance on `127.0.0.1:8771`, through `/api/render_frame` at quality `l`. The instance was stopped afterwards and the user's 8765 was not touched.
- Baseline: the same export with the old `VGroup(line_1[1], line_1[2])` and `del HebrewMathLine.reduce_across_dimension` inserted after the import. The repo files were not edited.

**Static: 8 checks, 0 fails**
- Text: all three objects are `HebrewMathLine` with `font_size=36, hebrew_font="Alef"`. There is no `Text(`/`Tex(`/`MathTex(`, and no `Axes`.
- Selection target, `scene.py:100`: `sr_1_tgt = VGroup(*[_m for _m in (line_1[1], line_1[2]) if _m.family_members_with_points()])`. It comes from `surroundCodegen.ts:76-77`, with indices deduplicated and sorted (`[2, 1]` → 1, 2).
  - Against the rules, it passes. It creates no text, so the HebrewMathLine rule is unaffected. It does no positioning (no `move_to`), and it is built after `line_1.move_to` (`:97`) and before pinning (`:114`).
  - It reads the live points at placement time. `_m` is local to the comprehension, so it does not leak and cannot collide with exporter variables (`line_n`, `sr_n`).
  - It is only ever emitted as `<sr>_tgt = …` inside `construct`, never at class scope (`surroundCodegen.ts:185` is the only consumer), so comprehension scoping is safe.
  - It runs on one indexed slice of the constructor. The constructor keeps all three parts (`:79-84`), and `line_1[2].set_color` and the three `Write`s are intact.
- Shared box, `scene.py:105-106`: `VGroup(line_1, line_2)` → `SurroundingRectangle`. It goes through the stage-1 reducer and is unchanged by stage 2, as planned.
- Pins, `scene.py:114`: both lines and both boxes are pinned with home (0, 0, 14.222222).
- Running clock: 0 → `play` 1.0 → 1.0 (B starts at 1 ✓) → 2.0 → `AnimationGroup` 0.65 (shared box at 2.0 ✓, selection box behind `Wait(0.2)` at 2.2 ✓) → 2.65 → `_wait_to 3` → pan 3–4 ✓ → `Write(line_3)` at 4.0 ✓ → `_wait_to 5.5` → zoom 5.5–6.5 ✓. All deviations are 0.
- Sound: none. Web export: not used.

**Frames** (854×480; 60 px = 1 unit; pixel bounds by hue in `bounds2.py`)

| PNG (`%LOCALAPPDATA%\Temp\opencode\review-empty-seg\`) | Camera | Shared box (px, x0,y0–x1,y1) | Selection box | `b` glyph |
|---|---|---|---|---|
| `after-t2.9.png` | home, before the pan | 637,66–756,144 (120×79) | 680,71–696,95 (17×25) | 684,76–692,91 |
| `after-t3.5.png` | mid-pan | identical (pin region pixel diff = 0) | identical | identical |
| `after-t4.9.png` | frame 2, `הוכחה` centred | identical (pin region pixel diff = 0) | identical | identical |
| `after-t7.0.png` | frame 2 zoomed out 1.5×, `הוכחה` smaller | 637,66–756,143 | 680,72–696,95 | 684,76–692,91 |
| `baseline-t2.9.png` | home | 527,13–853,196 (327×184, clipped at the right edge) | 551,0–825,169 (275×170, clipped at the top) | 684,76–692,91 |
| `baseline-t7.0.png` | zoomed out | the same oversized boxes | | |

- **Tight.** Glyph ink spans about x 648–746 and y 76–132. Adding the shared buff (0.15 = 9 px) predicts a box at 639–755 × 67–141, and the measured box is within 2–3 px of that (stroke and anti-aliasing). The selection box encloses `b` alone, with 4 px each side (buff 0.06 = 3.6 px), not `a` and not the blank. This matches the codegen-dev control (`line[2]`).
- **Fixed on screen.** Across the pan, the pinned region is byte-for-byte identical (max pixel diff 0). After the zoom, the box and glyph bounds stay within 1 px. Only the pinned boxes' stroke gets thinner (see finding 2).
- **Baseline reproduces the bug**, so the check is sensitive. Both boxes stretch toward the world origin and are clipped by the frame. Glyph positions are the same as after the fix.
- **Empty selection, direct Python check (no render).** `$a$`, `" "`, `" "`, `$b$` at (4.5, 2.6):
  - Selection `[1, 2]` gives an empty group. The box is 0.12×0.12 at (0, 0, 0). There is no fallback to the line, as planned.
  - Selection `[1, 3]` gives points identical to `SurroundingRectangle(line_1[3])`.

**Findings (severity order)**
1. **Low (accepted by the plan, no regression): a selection that is only blank draws a small box at the world origin.**
   - What happens: a selection made only of blanks (`[1, 2]` above), or a single blank index (`[1]` → `line_1[1]`, unchanged branch `surroundCodegen.ts:72`), gives a 0.12×0.12 rectangle at (0, 0). When pinned, it is pinned there. It is not hidden and not near the line.
   - The old `VGroup(line[1], line[2])` did the same, so nothing regressed. The plan says not to redefine what targeting only a blank means.
   - Suggested follow-up for the architect, not for this handoff: flag a surround whose selection has no ink in the panel or the exporter warnings. Alternatively, have `manimExporter.ts` skip `Create` for it.
2. **Info (existing behaviour, out of scope): pinned strokes thin on a camera zoom.**
   - What happens: after the zoom-out to 1.5×, the amber box's ink drops from 780 to 584 px. Its geometry does not move.
   - Cause: the `_ScreenPins.sync` helper (`scene.py:65-74`, emitted by `screenPinsCodegen.ts`) scales points but not `stroke_width`.
   - The same happens to any pinned stroke, with or without this change. Possible fix: in `sync`, follow `mob.scale(w / pw, about_point=pc)` with `mob.set_stroke(width=…)` scaled by `w / pw` for each stroked family member, or use `scale_stroke=True` on Manim versions that support it. That would need its own handoff.

No changes requested to the stage-2 expression.

Cleanup: deleted the 9 TeX cache files this run created under `media/Tex` and `media/frame_tex`. Only scripts and PNGs remain, in the temp folder.

Verdict: **pass**.

## Docs delta (docs-keeper)

- README sections touched, `*Last updated:*` trailer extended: yes — shared with stage 1: the "Text line" row note and one trailer entry cover both stages
- ARCHITECTURE.md touched: no
- idea.md item closed or updated: none (no fitting backlog spot). Follow-ups for the user: an all-blank selection draws a tiny box at the centre; pinned outlines get thinner when zoomed out.
