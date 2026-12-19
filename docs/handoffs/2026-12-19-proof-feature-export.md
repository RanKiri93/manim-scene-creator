---
slug: proof-feature-export
created: 2026-12-19
status: done
owner_role: codegen-dev
next_tool: any
source: user request — approved proof graph features, autonomous §d3/5/10/12 and Picard §d3
---

<!--
Copy this file to docs/handoffs/<created>-<slug>.md.
Each role appends ONLY its own section. Never edit a section written by an earlier role;
add a dated note under your own section instead. Update the frontmatter `status`,
`owner_role`, and `next_tool` when you hand off.
-->

> **Orchestrator note (2026-12-19):** Two user-approved follow-ups from the render review run outside
> this handoff's codegen files, in parallel because their files are disjoint:
> (a) `server-dev`: the `/api/preview_axes` label placement past a tipless axis end, matching the
> export, plus whatever preview-version bump the cache needs; also investigate the 0.067 origin-x
> offset. (b) `editor-dev`: the preview graph-follow easing switches to Manim's `smooth` (user
> decision: preview follows Manim; export unchanged). Then manim-reviewer re-checks that the editor
> origin matches the video.

### editor-dev, 2026-12-19: Preview easing

User decision: every preview animation eases as the video plays it; export unchanged. Each site was
checked against the emitted Python and Manim 0.20.1 defaults (`Animation` = `smooth`, `Write` =
`linear`, `AnimationGroup`/`Succession`/`LaggedStart` = linear wrappers whose children keep their own
rate). All easing uses `manimSmooth` (`lib/axesCreatePlan.ts`), the exact sigmoid formula.

- **Graph follow** (`lib/graphMotion.ts` `graphFollowEase`, also the dot trail in `lib/graphDotTrail.ts`):
  smoothstep → Manim `smooth` for `rate_func=smooth` rows; linear rows stay linear. Export reads
  positions only at clip start/end, so it is unaffected.
- **Intros** (`lib/visualPlaybackPreview.ts` `manimSmoothProgress`, now `manimSmooth`): `FadeIn` of
  text, images, graph dots, graph areas, shapes, surrounding boxes; shape `Create` per member; area
  sweep/rise; Riemann steps; text `ReplacementTransform`; matrix fade-in, frame fade, colour clips and
  `MatrixStep` (linear outside, inner Transforms `smooth`).
- **Text Write** → linear (Manim's `Write` default), was eased. FadeIn text stays `smooth`.
- **Target clips** (`targetAnimPreviewAccum`): move, scale, rotate, colour (`.animate` /
  `ApplyFunction`) and path (`MoveAlongPath`, also inside the linear `_DelayedPathGroup`) → `smooth`.
- **Exits** (`exitPreviewForTarget`): `FadeOut`, `ShrinkToCenter` → `smooth`; `Uncreate` →
  `smooth(1 − alpha)` (`reverse_rate_function`). `progress` stays linear for `uncreateAsUndraw`.
- **Blinks** (`blinkEnvelope`, also used by `lib/matrixPreview.ts` matrix blinks): each half
  `smooth`, back half `1 − smooth`.
- **Unchanged:** camera moves (the exported `_CameraPoseAnimation` uses smoothstep itself,
  `cameraCodegen.ts:70`); matrix Write/lagged entries (already linear).
- **Follow-ups, not done:** Uncreate member order on multi-part shapes (Manim removes the first
  member first; preview the last); `.animate.rotate` moves points on straight lines (preview rotates
  rigidly); parametric `MoveAlongPath` runs at even arc length (preview at even `t`).
- Tests: `graphMotion.test.ts` (`graphFollowEase`), `visualPlaybackPreview.test.ts` (smoothstep values
  0.15625/0.84375 → 0.0701037/0.9298963; Write linear; target-clip, exit and blink easing). No
  `src/codegen`, `src/lib/time.ts` or `src/agent` edits; codegen tests unchanged.
- Commands (from `manim-timeline/`): `npm run build` ✓; `npm run test` 1707 passed, 1 skipped;
  `npx eslint` on the touched files exit 0. No browser or render comparison done.

## Plan (architect)

### Goal
Export the editor's four graph options faithfully: live parametric `{t}`, clock rails, direction-only arrows and a live function-series index, without adding timeline time. **Stage 6 of 7.** Verified prerequisites in order: `2026-12-19-proof-project-validation.md` → `2026-12-19-proof-export-fixes.md` → `2026-12-19-proof-copilot-checks.md` → `2026-12-19-proof-feature-measurement.md` → `2026-12-19-proof-feature-editor.md`. Read the actual v49 helpers and stage-4 Manim evidence before starting. Hand verified exports to `2026-12-19-proof-feature-copilot.md`.

### Non-goals
- No schema bump, UI, server, `src/lib`, `src/agent`, project data or narration changes. Wrapping, fill guidance and opt-in are editor concerns, not reasons to alter exported content. No new leaf, separate clock, hidden source curve, bands, dash controls, point-sequence labels or axis recentring.
- Preserve stage 2's `_coord`/guide frame shift, decimal baseline, validation and duration fixes. Do not edit earlier handoffs, external proofs or the user's `.gitignore`; no staging or commit.

### Touched files

Under `manim-timeline/src/codegen/`. Load `codegen-invariants`. Consume the shared stage-5 model and helpers read-only.

**Axes, dots and fields**
- `graphCodegen.ts` — `generateAxesDef` mirrors stage 4 using `resolveAxisDisplay`: explicit full x/y triples, no rescaling or degenerate range, per-axis ticks and tips, independent number visibility, guarded tick/tip styling, suppressed label and invisible bare shaft for a hidden axis. Keep that shaft in the transformed coordinate system. Apply before positioning and keep the legacy path for default settings.
- `graphCodegen.ts` — extend template validation and `_graph_value_texts` to accept `{t}` only on a valid parametric attachment. Give an actionable `EXPORT ERROR` for active free/function misuse and retain independent slope checks. In `generateGraphDotSnapToAxes` pass the resolved initial t. Thread the optional parameter separately through the live-label updater; leave `(x, y)` a pair for guides. Keep existing non-parameter call sites, precision and the cached glyph path.
- `targetAnimationCodegen.ts` — for labelled parametric `graphFollow` use the **same** `pExpr` sample for x, y and t, including `speed: 'constant'` arc interpolation, easing, negative or decreasing intervals and chained holds. Bind the sample once rather than duplicating a long table. Do not infer from x, scene time, alpha alone or a second updater.
- `graphCodegen.ts` — in `generateGraphFieldDef`, apply `directionOnly` only to vector arrow geometry. Use stage 5's scene-length policy and near-zero guard. Preserve the sampled start; align the shaft with the axis-scaled P/Q direction and set a common visible length after fitting, not merely a constant pre-fit `length_func` on stretched axes. Suppress degenerate samples without a spurious arrowhead or division by zero. Keep magnitude colours, chosen stroke and the raw function for RK4 streams. No change for slope, none or disabled mode.

**Series lifecycle and timing**
- `functionSeriesCodegen.ts` — when `showIndexLabel` and indices exist, create **one** companion label separate from the curve `VGroup`. Use a fixed `HebrewMathLine` prefix and cached signed digits, no per-frame TeX. Match the editor's top-right domain anchor, inset and font, keeping the right edge stable across digit changes. In `generateGraphFunctionSeriesPlay` and `functionSeriesConcurrentBranch` switch that same label at the start of each existing `Create` or `_FSRevealTransform` step. Use branch-local start/update semantics, not eager mutation while constructing the entire `Succession`. Keep hidden until the branch starts, including an initial delay. Hold through waits and after the last curve. No extra play, wait or independent clock.
- `graphCodegen.ts` — assign the label's layer and include it only in the series' **exit** resolution for both standalone and clustered exits. Keep the accumulation group or replacement first curve as before, plus the label; never include future targets. Leave `purpose: 'surround'` unchanged.
- `manimExporter.ts` — register the companion once in its parent axes' frame. Ensure replacements after the shift use the shifted anchor, not an unshifted prototype. Supply required helpers in snippets and full files, including series without dots; reuse existing glyph support where practical. Keep any new per-series logic local to the scene, not a second variant of the shared header.
- `staticAddCodegen.ts` — add the final index once with a scene-start accumulation series. No extra animation. Disabled, empty and ordinary unlabelled series emit no companion.
- `timingSweep.ts` — exercise the new series step shape in sequential and delayed overlapping playback, mapping companion variables with their parent. Retain existing control coverage. No intended cursor change.

**Tests**
- `axesCodegen.test.ts`, `graphLiveValueCodegen.test.ts`, `targetAnimationCodegen.test.ts` — exact emitted axes, parameter validation, snap and motion.
- `functionSeriesCodegen.test.ts`, `manimExporter.overlap.test.ts`, `projectExporter.test.ts`, `timingSweep.test.ts` — series label lifecycle, field arrow/stream separation, waits, helper loading and fixture coverage.

**Docs hand-back only** — provide the verified graph behaviour, render evidence and timing-table confirmation for the single docs-keeper pass after stage 7.

### Invariants at risk
- `graphCodegen.ts`, `targetAnimationCodegen.ts`, `lib/graphMotion.ts`: all content text uses `HebrewMathLine` with font and size. Coordinate/guide geometry remains two-dimensional. No early or retired glyphs, floating decimals, shifted trails or duplicate transforms. `measure_server.py` and `lib/axesCreatePlan.ts` must agree with visible axis members and anchor basis.
- `functionSeriesCodegen.ts`, `graphCodegen.ts`, `leafConcurrentCodegen.ts`: replacement transforms always source the first curve; hide future **strokes** only, not fills. Maintain one index, never flash it during a lead-in or resurrect curves on exit. The curve group alone determines surround geometry. Static accumulation means all curves at time zero.
- `groupPlaybackSpan.ts` (`sequentialAnimSecondsForLeaf`), `lib/time.ts`, `leafConcurrentCodegen.ts` and `manimExporter.ts`: the companion consumes zero additional seconds. Keep authored per-n runtime, intermediate waits, omitted last wait, delayed `Wait(rel)`, cluster wall time, sound and capped tail. No `run_time` on a whole delayed succession. If actual seconds change, stop and reconcile the duration invariant and scope with the Orchestrator, not the expected numbers.
- `projectExporter.ts` splits headers at the first class and merges line by line. Avoid new order-dependent helper bodies. `manimExporter.ts` must keep full-file/snippet error behaviour and generate usable helpers when an index is the only text on the graph.

### Test plan
- `axesCodegen.test.ts` → `axes labels in export`: both rails, opposite tips, ticks off with numbers on, hidden label, style guards, static and Create, legacy `includeTip: false`, exact explicit ranges and unchanged graph coordinates after shift. Compare kwargs and member ordering with the stage-4 fixtures.
- `graphLiveValueCodegen.test.ts` → `live value labels in export`, `targetAnimationCodegen.test.ts` → `formatTargetAnimationClipPlay`: stationary t distinct from x/y, repeated `{t}` and `{x}`, negative and reverse motion, linear/smooth and arc-table values, wrong attachments and unknown keys. Keep non-t template and slope tests. `manimExporter.overlap.test.ts` → `exportManimCode concurrent overlap (composable leaves)`: add `{t}` to a variant of the chained 1–2 and 3–4 s motion; two 1 s runs, exact `_wait_to` targets 1, 3, 5, no label time or guide tuple error.
- `manimExporter.overlap.test.ts` → `exportManimCode graph field stream lines`: vector option on/off, unequal scales, zeros, identical raw RK4 and colour input, slope unchanged. Field with streams takes 1.2 s, next wait targets 2.0000; overlapped cluster still lasts 1.2000 s.
- `functionSeriesCodegen.test.ts` → `function series codegen`, `manimExporter.overlap.test.ts` → `exportManimCode delayed cluster branches` / `exportManimCode visibleAtSceneStart (static self.add)`: accumulation, replacement, partial sums, negative/zero/multi-digit indices, empty/off, offset frame, static final n, first-curve exits, grouped exits and curve-only surrounds. Example: two steps 0.5 and 0.75 s with 0.25 s between; switches at local 0 and 0.75, ends at 1.5. Start at 1 s, next clip at 3 s: absolute waits at 1 and 3. In a cluster starting at 0, keep a 1 s lead-in and finish at 2.5, without an extra wait. Compare bound-audio controls with labels off/on.
- `projectExporter.test.ts` → `projectExporter`: series-only, alongside `{t}`, with plain dots and in both scene orders, no duplicate/missing glyph or replacement helpers. `timingSweep.test.ts` → `timing sweep fixtures`: new labelled branches are actually exported and mapped, not just inert flags.

From `manim-timeline/`, set the variable before each test session:

```powershell
$env:PRACTICE_PROVIDER = 'disabled'
npx vitest run src/codegen/axesCodegen.test.ts src/codegen/graphLiveValueCodegen.test.ts src/codegen/graphDotTrailCodegen.test.ts src/codegen/targetAnimationCodegen.test.ts src/codegen/functionSeriesCodegen.test.ts src/codegen/manimExporter.overlap.test.ts src/codegen/projectExporter.test.ts src/codegen/timingSweep.test.ts
npm run build
npm run test
npm run lint
```

Require the sweep from repo root because the emitted step composition changes, even though the intended duration does not:

```powershell
python manim-timeline/scripts/timing-sweep/run_sweep.py
```

Verifier plus manim-reviewer (`manim-render-check`): record baseline lint separately, touched files clean. After static checks use a short synthetic full-file export named `ProofGraphCheck` from the real editor and compare against the same stage-5 fixtures. From repo root:

```powershell
$env:PYTHONUTF8 = '1'
$tmp = 'C:\Users\ranki\AppData\Local\Temp\opencode'
python -m manim render "$tmp\ProofGraphCheck.py" ProofGraphCheck -ql --format=mp4 --media_dir "$tmp\ProofGraphCheck-output"
```

Inspect frames before delayed entry, during motion, at the held index and the next morph, and after exit. Check no origin mark on the rail, no axis jump, t follows the actual dot, nonzero arrows are equal on stretched axes, and the sole index changes at the curve boundary with no ghost or drift. Record any blocked check explicitly.

### Open questions

None.

## Implementation notes (<owner_role>)

- What changed, per file.
- Deviations from the plan and why.
- Commands run and their result (paste short excerpts, not full logs).
- Anything left undone and why.

### codegen-dev, 2026-12-19

**What changed**
- `graphCodegen.ts`
  - Axes: `generateAxesDef` returns the legacy text unchanged when `resolveAxisDisplay(item).custom` is false. Otherwise the new `generateCustomAxesDef` mirrors `_axes_preview_group`:
    - same global `axis_config` keys, with the tip keys only when some axis has a tip;
    - `x_axis_config` / `y_axis_config` = `{"include_tip", "include_ticks"}`, plus `"include_numbers": False` on a hidden axis;
    - `tips=False` only when neither axis has a tip;
    - a hidden axis gets `set_stroke(opacity=0)` and `set_fill(opacity=0)` and stays inside the Axes;
    - tick styling only on axes with ticks, guarded by `hasattr` and non-empty `ticks`;
    - tip styling only on axes with a tip (`getattr(_axis, "tip", None)`);
    - labels only from `display.x/y.label`.
  - `{t}`: new `graphDotShowsParameter(item)`.
    - The dot updater becomes `lambda point, param=None:` and passes `param` only for such dots; other dots keep `lambda point:` byte-identical.
    - `_graph_update_dot`, `_graph_update_coordinate` and `_graph_value_texts` take `param=None`, and `values["t"]` is NaN when the value is missing (shown as `?`). The parameter is named `param`, not `t`, so it cannot be confused with the helpers' `t` loop variables.
    - Validation: `{t}` on a non-parametric dot is an EXPORT ERROR that says what to do. The unknown-key message now lists `{t}`.
    - Snap passes the resolved t (`parameterKind === 't'`): `_update((1, 0.25), 0.5)`.
  - Direction-only field (vector mode and `directionOnly === true` only): after `fit_to_coordinate_system`, each arrow is rebuilt.
    - The new arrow starts at `get_start()` and points along `c2p(p+v) - c2p(p)`, with length `graphFieldArrowLength(scaleX, scaleY)` written as a literal.
    - It keeps the fitted arrow's colour.
    - Non-finite and zero vectors (`GRAPH_FIELD_ZERO_VECTOR`) are dropped.
    - This runs before the existing stroke loop. Streams still use the raw field function.
  - Series label:
    - `functionSeriesHasIndexLabel` and `functionSeriesIndexLabelVar` (`<ax>_fs_<suf>_idx`).
    - The label gets the series' z in `generateGraphOverlayZIndexLines`.
    - It is added to `resolveExitTargetsForExport` only when `purpose === 'exit'`: `<ax>_fs_<suf>[_n<first>], <ax>_fs_<suf>_idx`. Surround targets are unchanged.
- `functionSeriesCodegen.ts`
  - `generateGraphFunctionSeriesDef(item, axVar, indent, axes?)` adds the label when it is on:
    - `VGroup()`, plus a `HebrewMathLine("$n =$", font_size=28, color=ManimColor("#f8fafc"), hebrew_font="Alef")` prefix built once;
    - a setter `<lbl>_set(n)` that retires the old glyphs, builds the digits with `_graph_coordinate_glyphs`, arranges them with `buff=0.08*28/18`, places the row with `move_to(ax.coords_to_point(xmax, ymax) + [-0.15, -0.15, 0], aligned_edge=UR)` (read when called, so it follows the frame shift) and re-applies `z_index`.
  - A scene-start series calls the setter at definition time: the last n for accumulation, the first n for replacement (see the deviations).
  - Sequential playback: `<lbl>_set(n)` (plus `self.add(<lbl>)` the first time) runs right before each step's `self.play`. These statements take no time.
  - Cluster playback: each step becomes `AnimationGroup(step, _fs_index_switch(lbl, lbl_set, n, rt))`.
  - `functionSeriesIndexSwitchSource` and `anyFunctionSeriesIndexLabel` are new.
- `targetAnimationCodegen.ts`: a graphFollow of a `{t}` dot binds the parameter once per frame: `lambda _mob, alpha: (lambda _t: upd(((lambda t: X)(_t), (lambda t: Y)(_t)), _t))(<pExpr>)`. This works with both the linear and the arc-table `pExpr`. Other dots produce the same output as before.
- `manimExporter.ts`
  - The series def receives its axes.
  - The label is registered as a frame var next to `<ax>_fs_<suf>`.
  - Any labelled series pulls in the coordinate variant of `graphDotAnnotationHelperSource` (one shared variant) plus `_fs_index_switch`, in both the snippet and the full-file header (placed before the first `class`).
- `staticAddCodegen.ts`: a scene-start labelled series also gets `self.add(<lbl>)`.
- `projectExporter.ts`: headers are now merged by whole top-level statements instead of line by line.
  - Identical blocks are dropped.
  - When two scenes define a same-named `def` or `class`, the superset variant wins (for example, the coordinate `_graph_update_dot`). Otherwise the first one is kept.
  - Functions and classes are separated by two blank lines.
- `timingSweep.ts`: new `SweepProof` scene with a one-rail axes without ticks, a `{t}` dot following a parametric curve, a direction-only field with streams, an accumulation series played alone, and a replacement series with indices -1..1 inside a cluster with a 0.4 s lead-in, then a grouped exit.
- Tests:
  - `axesCodegen.test.ts`: legacy output byte-identical; exact output for a hidden y axis; opposite tips with style guards; no tip on either axis; Create and static.
  - `graphLiveValueCodegen.test.ts`: stationary t ≠ x/y; negative t; repeated `{t}` next to `{x}`; wrong attachments; non-t dots unchanged; one updated message expectation.
  - `targetAnimationCodegen.test.ts`: reverse linear, constant-speed arc table, and the non-t follow unchanged.
  - `functionSeriesCodegen.test.ts`: the new `function series index label` describe block.
  - `manimExporter.overlap.test.ts`: `{t}` chained follow; direction-only on/off/slope; the new `exportManimCode function series index label` describe block.
  - `projectExporter.test.ts`: three scene orders plus a series-only scene.
  - `timingSweep.test.ts`: checks that `SweepProof` really exports each option.

**Hand-derived timings asserted**
- Series with steps of 0.5 s and 0.75 s and a 0.25 s wait: switches at local 0 and 0.75, end at 1.5.
- Starting at 1 s with a line at 3 s: `_wait_to(self, 1.0000)`, then `_set(1)`, `self.add`, `Create … run_time=0.500000`, `self.wait(0.2500)`, `_set(2)`, `Create … 0.750000`, then `_wait_to(self, 3.0000)`. The play/wait lines are identical to the unlabelled export.
- Cluster: `Succession(Wait(1.0000), AnimationGroup(…0.5…, switch …0.5…), Wait(0.2500), AnimationGroup(…0.75…, switch …0.75…))` with `run_time=2.5000` and no extra wait.
- `{t}` chain: two runs of 1 s, `_wait_to` at 1, 3 and 5.
- Field: 1.2 s and `_wait_to(self, 2.0000)`; cluster `run_time=1.2000`; length 0.45·sigmoid(1)·min(2, 0.5) = 0.164488.
- `sequentialAnimSecondsForLeaf` is untouched; no emitted seconds changed.

**Deviations from the plan**
- The index switch is a module-level **function** `_fs_index_switch(label, setter, n, run_time)` (an `Animation` whose `begin` is wrapped), not a class `_FSIndexSwitch`. The multi-scene export splits each file at its first `class`, so a helper class would land in each scene body. A function stays in the shared header. The behaviour is the same: `setter(n)` runs when the step begins (Succession activates children one at a time), and the run time equals the step's.
- `projectExporter.ts` merge rewrite: the plan listed the file. The old line merge would have scattered lines of the coordinate helpers outside their functions whenever a scene without them came first (plain dot, then labelled series). This is now tested in three orders, and both merged files pass `py_compile` and Manim `--dry_run` for every scene.
- A scene-start **replacement** series shows its **first** n, because the video draws only the first curve for it. The preview's `functionSeriesIndexAt` only special-cases scene-start accumulation, so a scene-start replacement series with a label may show a different n in the preview. Flag for editor-dev if exact parity is wanted there.
- `timelineWaitCodegen.ts` (out of scope, not edited) still has a comment saying headers merge "line by line". That comment is now stale; docs-keeper or a later task can update it.

**Commands (from `manim-timeline/`, `PRACTICE_PROVIDER=disabled`)**
- The 8-file vitest set: pass. All of `src/codegen`: 25 files, 344 tests pass.
- `npm run build`: pass (only the existing chunk-size warning).
- `npm run test`: 187 files pass, 1 skipped; 1677 tests pass.
- `npx eslint` on the 14 touched files: exit 0. `npm run lint`: 23 errors and 3 warnings, the baseline in untouched files.
- `python manim-timeline/scripts/timing-sweep/run_sweep.py` (repo root): **59 ok, 0 failed**, including all 9 `SweepProof` rows (series 7.6–13.8, clustered series 14.8–18.4, exit 18.9–19.5).
- Multi-scene merge: `py_compile` exit 0. `manim --dry_run` of SeriesScene, ParamScene and PlainDotScene: exit 0 in both orders.
- Control-character and mojibake scan: all 14 files clean. Each file keeps a single line-ending style.

**Render check needed:** yes. The emitted Python changed shape (custom Axes kwargs, the arrow rebuild, the `{t}` lambda, the index label and its switch). Please run manim-reviewer `ProofGraphCheck` as described in the Test plan. Dry runs prove the code executes but not that it looks right: label placement and inset, the hidden rail, equal arrows, and the switch timing with no ghost or flash in the lead-in.

### codegen-dev, 2026-12-19 (review fixes)

Fixes for manim-reviewer findings 2–5, plus the verifier's `quoteOneLine` note and the stale comment, as the user requested. Finding 1 (smooth-easing parity) was not requested and is not touched.

**What changed**
- **Axis label vs top number (finding 3)** `graphCodegen.ts` `generateCustomAxesDef`:
  - Each label now goes past its axis end when that axis has no tip: x → `next_to(x_axis.get_end(), RIGHT, buff=0.25)`, y → `next_to(y_axis.get_end(), UP, buff=0.25)`.
  - With a tip, the placement is unchanged (`DOWN` / `LEFT`).
  - The user asked for "no tip", so this applies whether or not numbers are on (the reviewer suggested "no tip but numbers").
  - The legacy (non-custom) path is unchanged.
- **Curve over the index label (finding 4)** `graphCodegen.ts` `generateGraphOverlayZIndexLines`: `<lbl>.set_z_index(z + 0.5)`. The setter's `set_z_index(lbl.z_index)` carries it to each swapped-in text.
- **Mixed fonts in "n = −1" (finding 5)** `functionSeriesCodegen.ts` `functionSeriesIndexLabelDef`:
  - The label no longer uses the dot glyph atlas.
  - The def builds `<lbl>_texts = {n: HebrewMathLine("$n = k$", font_size=28, color=ManimColor("#f8fafc"), hebrew_font="Alef"), …}`, one entry per index, each whole "n = k" typeset by TeX.
  - The minus is TeX's math minus, in the same font and spacing as "n =".
  - The setter empties the shown copy (clear points, remove) and adds `<lbl>_texts[n].copy()` at the same corner and inset, so nothing is built during playback.
  - Cost: one small TeX compile per index at scene setup (Manim's TeX cache makes re-renders free). The series already builds one curve per index.
  - Consequence in `manimExporter.ts`: a labelled series no longer pulls in the coordinate glyph helpers, only `_fs_index_switch`. Scenes without a label are unchanged.
- **Lead-in flash (finding 2)** `functionSeriesCodegen.ts`:
  - Cause: `Transform` is not an introducer, so the outer `AnimationGroup`'s group holds the morph's source `n1` from the cluster's start (`Create` is an introducer and stays out until active).
  - New `hidesFirstCurveUntilDrawn(item)` covers a replacement series with 2 or more curves that is not visible at scene start.
  - For such a series, the def also stroke-hides `n1`, and its first step is `_FSRevealCreate(n1, …)`: a `Create` subclass whose `begin()` runs `self.mobject.set_stroke(opacity=1)` and then `super().begin()`. It is emitted with `_FSRevealTransform` in `functionSeriesRevealTransformSource`, under the same `anyReplacementFunctionSeries` condition.
  - Sequential playback uses the same class.
  - Accumulation series, one-curve series and scene-start series are unchanged.
  - Run times are identical: the class is used in place of `Create` with the same `run_time`.
- **Escaping** `graphCodegen.ts`: new `graphDotErrorName(item)` = `quoteOneLine(item.label || item.id)`. It is used in all four graph-dot messages: unknown key, `{t}` attachment, `{slope}` plot, and attachment resolution.
- **Stale comment** `timelineWaitCodegen.ts` (comment-only deviation from the plan's file list): it now says headers merge by whole top-level statements.

**Tests**
- `functionSeriesCodegen.test.ts`:
  - The pre-existing `replacement def hides non-first curves` asserted that `n1` is not hidden. That behaviour is exactly what finding 2 changes, so the test is rewritten as `…hides every curve until drawn`, which also asserts that scene-start, one-curve and accumulation series hide nothing.
  - New `_FSRevealCreate` sequential and cluster test (lead-in `Wait(1.5000)` comes before the reveal-Create; run times are unchanged).
  - The label-def test now covers the texts dict and the setter, with no TeX and no atlas in the setter.
  - Negative, zero and multi-digit TeX texts (12 entries for −1..10).
- `manimExporter.overlap.test.ts`:
  - Label z `10.500000` above the series' `10.000000`.
  - No dot helpers come with a label alone.
  - New clustered replacement test: `n1` hidden, then `Succession(Wait(1.0000), AnimationGroup(_FSRevealCreate(n1, run_time=0.500000), switch…), Wait(0.2500), AnimationGroup(_FSRevealTransform(…, 0.750000), switch…))` with `run_time=2.5000`, plus the helper class in the header.
- `axesCodegen.test.ts`: RIGHT/UP placement without a tip and DOWN/LEFT with one, and the reviewer's case (y tip off with numbers).
- `graphLiveValueCodegen.test.ts`: a name with a newline and quotes comes out as `Graph dot "P\n\"one\" # two": …` on the single error line, for three messages.
- `projectExporter.test.ts`: a series-only file has no dot helpers.

**Commands (from `manim-timeline/`, `PRACTICE_PROVIDER=disabled`)**
- `npx vitest run src/codegen`: 25 files, 350 tests pass.
- `npm run build`: pass.
- `npm run test`: 187 files pass, 1 skipped; 1681 tests pass.
- eslint on the changed `src/codegen` files: exit 0. `npm run lint`: the baseline 23 errors and 3 warnings, none in touched files.
- Sweep (repo root): **59 ok, 0 failed**; all 9 `SweepProof` rows ok (`pseries2` 14.800–18.400 is the clustered replacement series).
- No render was run here. Finding 2 (16.1 s), finding 4 and finding 5 should be re-checked in a fresh `ProofGraphCheck` export.

**Request for server-dev (preview parity for finding 3).**
- `measure_server.py` `_axes_preview_group` (about lines 875–882) still places the labels `DOWN` / `LEFT` of the axis end.
- The labels are part of the group that `grp.move_to(ORIGIN)` centres, and the editor positions the raster from that group's bounds. So for a custom axes whose labelled axis has no tip, the export's axes now sit slightly differently from the preview (by half the change in the group's bounding box) until the server matches.
- Requested change: only when per-axis options are applied, place the x label `next_to(ax.x_axis.get_end(), RIGHT, buff=0.25)` if `not x_tip`, and the y label `next_to(ax.y_axis.get_end(), UP, buff=0.25)` if `not y_tip`. Legacy requests stay byte-identical.
- Add a `test_preview_axes_*` case.

### server-dev, 2026-12-19 (axes preview parity: finding A and observation B)

Only `measure_server.py` and `test_preview_axes.py` were changed. Nothing under `src/` was edited.

**Finding A (label side).** `_axes_preview_group` now mirrors `generateAxesDef` / `generateCustomAxesDef`:
- It computes `custom` the way `resolveAxisDisplay(...).custom` does: visibility ≠ both, either axis's ticks off, or either axis's stored tip ≠ `include_tip`.
- When `custom`, the x label goes `RIGHT` of the end if the x axis has no tip (else `DOWN`), and the y label goes `UP` if the y axis has no tip (else `LEFT`), `buff=0.25`.
- Ordinary (legacy) requests keep `DOWN` / `LEFT` even with `include_tip=false`, as the legacy export does.
- The export's rule depends only on the tip, not on numbers, so the server's does too.

**Observation B (the 0.067 origin-x offset): server-side; fixed.**
- **Cause:** `AxesPreviewRequest.x_range` is `tuple[float, …]`, so `[-2, 2, 1]` reached Manim as `[-2.0, 2.0, 1.0]`. NumberLine takes the number of decimals from the step, so the server drew "−2.0", "1.0" while the video draws "−2", "1". The wider numbers grew the centred group.
- **Proof:** with Manim alone, the emitted axes-B code gives origin x 0.11744 with integer ranges and 0.18466 with float ranges. 0.18466 is the server's old 0.1847.
- **Fixes, each matching the emitted code:**
  - Range values go through `_js_number`: whole numbers become `int`, as JS prints them.
  - Lengths go through `_js_to_fixed2`, i.e. `toFixed(2)`, which rounds exact ties up.
  - `number_font_size` now goes to `axis_config["font_size"]`, as the export emits it. Before, the server put it in `decimal_number_config`.
- **Side effect:** these three also change *ordinary* axes previews (any whole-number range with numbers, any length that `toFixed(2)` rounds, any number size). The old previews were the ones that disagreed with the video.

**Version / cache.**
- The server now returns `metadata_version: 2`. The fields are unchanged, and there is a new module constant `AXES_PREVIEW_METADATA_VERSION = 2` in `measure_server.py`.
- The editor accepts anchors only when `metadata_version === AXES_PREVIEW_METADATA_VERSION` (`measureClient.ts:371`, `axesRasterPreview.ts:78`). That constant is also the prefix of `axesPreviewVisualKey`, so one bump invalidates every cached picture and rejects stale v1 servers.
- **TS change needed (editor-dev):** in `manim-timeline/src/lib/axesPreviewRequest.ts:4`, change `export const AXES_PREVIEW_METADATA_VERSION = 1;` → `= 2;`.
- Until that lands, an editor talking to this server falls back to vector axes, because it ignores v2 anchors. It does not show wrong positions.
- The same change may need `axesPreviewRequest.test.ts` or other tests that hard-code `1:` keys. I found none, because they all use the constant.

**Axes B, from the reviewer's body** (`buildAxesPreviewRequestBody`), live on my own instance at :8776:

| | origin_x | origin_y |
|---|---|---|
| server before | 0.1847 | −0.0016 |
| server after | **0.1174** | **−0.1946** |
| emitted export (Manim) | 0.11744 | −0.19460 |

The same body without the per-axis fields (the legacy path) now gives (0.1174, −0.0037), which matches the reviewer's `LEFT`-label figure.

**Tests** (`test_preview_axes.py`):
- The two "renders as before" tests are replaced by `test_preview_axes_matches_export_construction`, which has five cases written as the export prints them:
  - legacy with numbers and labels;
  - legacy with no tips, tick styling and number size 20;
  - axes B;
  - a tipless x with a 0.5 step;
  - a tipless x-rail.
- Each case asserts the origin and basis match the emitted code built with Manim (to 1e-9), and that the PNG is identical.
- Also added:
  - `test_preview_axes_axes_b_origin_moves_with_the_label_above`: the reviewer's numbers, with "y" above the end;
  - `test_preview_axes_numbers_print_like_the_export`;
  - `test_preview_axes_lengths_round_like_to_fixed`.
- Metadata assertions now use the constant.

**Gates** (repo root, `PYTHONUTF8=1`):
- `import measure_server` → `True`.
- `pytest test_parser.py test_script_alignment.py -q` → 72 passed.
- `pytest test_measure_wrap.py test_segment_order.py test_preview_axes.py test_tex_errors.py -q` → 93 passed (`test_preview_axes.py`: 32).
- Own uvicorn on :8776: `/health` → `{"status":"ok"}`, and axes B as in the table above (v2, `axis_options_applied: true`, PNG 600×362). The instance is stopped.

## Verification (verifier)

2026-12-19. npm commands run from `manim-timeline/` with `$env:PRACTICE_PROVIDER = 'disabled'` set per session; Python from the repo root. No render (manim-reviewer runs it in parallel). Nothing staged or committed.

| Gate | Command | Result |
|---|---|---|
| Targeted vitest (8 files) | plan's `npx vitest run src/codegen/axesCodegen.test.ts … src/codegen/timingSweep.test.ts` | **pass**: `Test Files 8 passed (8)`, `Tests 188 passed (188)` |
| All codegen | `npx vitest run src/codegen` | **pass**: `25 passed`, `346 passed` |
| Build | `npm run build` | **pass**: exit 0, `✓ built in 1.56s` |
| Full tests | `npm run test` | **pass**: `187 passed \| 1 skipped (188)` files, `1677 passed \| 1 skipped (1678)` tests |
| ESLint, 14 changed codegen files | `npx eslint <git diff --name-only src/codegen>` | **pass**: exit 0 |
| `npm run lint` (baseline) | `npx eslint . -f json` | 23 errors / 3 warnings in 9 files unchanged vs HEAD (`functionSeriesPreview.ts`'s old warning is gone after stage 5). No touched file |
| Timing sweep | `python manim-timeline/scripts/timing-sweep/run_sweep.py` | **pass**: `59 ok, 0 failed`, exit 0. All 9 `SweepProof` rows ok: `pseries` 7.600–13.800, `pseries2` 14.800–18.400 (cluster), `pexit` 18.900–19.500, `pfollow` 4.200–5.200, `pfield` 5.800–7.000 |
| Per-leaf duration table | diff review | **holds**: `groupPlaybackSpan.ts`, `leafConcurrentCodegen.ts` and `lib/time.ts` have no diff. The label setter calls are zero-time statements, and the cluster switch is `AnimationGroup(step, _fs_index_switch(…, rt))` with the step's own `rt`. Tests assert the hand-derived waits/run times (1/3 s `_wait_to`, cluster `run_time=2.5000`, field 1.2 s → `_wait_to(self, 2.0000)`, `{t}` chain 1/3/5) |
| Encoding, byte-wise vs HEAD | 14 files: strict UTF-8 decode, a regex for `U+00E2 U+20AC` / `U+00C3,U+00C2`+continuation / `U+FFFD` (self-test 1 hit), BOM, C0 controls. Non-ASCII multiset compared with `git show HEAD:` | **pass**: 0/0/0 in all 14, and nothing added or lost against HEAD. Each file uses one line-ending style, and `git diff --numstat` is identical with `--ignore-cr-at-eol` (no churn would be committed) |

**Scope.** Stage 6's diff is the 14 `src/codegen/` files. Neither stage 4 (`.py` server files) nor stage 5 (its `src/lib`, `panels`, `canvas`, `services`, `store`, `types`, `App.tsx` and `components/PreviewOfferBar.tsx`, including its declared `lib/textMeasure*` deviation) touches `codegen/`. The planning handoffs and ` M .gitignore` are expected. One file is outside this plan's Touched files: **`codegen/projectExporter.ts`**. It is listed only under Invariants, and it is the declared deviation judged below.

**Deviations judged**
1. **`_fs_index_switch` is a function, not a class: accepted.** `combineMultiScenePythonExports` splits each file at the first `\nclass\s+\w+` (`projectExporter.ts:21`), so a helper class would leave the shared header and be duplicated in each scene body. A module-level function stays in the header. Behaviour (setter at step begin, step's run time) is covered by the cluster tests and the sweep's `pseries2` row. Its rendered behaviour (no flash in the lead-in) is manim-reviewer's check.
2. **Multi-scene header merge rewrite: accepted, but the output is not byte-identical to HEAD.** I ran HEAD's line merge and the new block merge on the same real full-file exports: the kept sweep work dir (`run_sweep.py --keep`, deleted afterwards), merged in `node -e` with both algorithms copied verbatim.
   - **No new feature, same helper variants** (`SweepAudio` + `SweepConc`, both orders): **byte-identical**.
   - **Single snippet with `def` helpers** (`SweepSeq`, `SweepProof`): **only blank lines differ**. The new merge puts two blank lines around each `def`/`class` (SweepSeq 367 → 383 lines). The non-blank content is identical.
   - **Scenes with different helper variants** (`SweepAudio`/`SweepConc` first, then `SweepSeq`, which has the coordinate helpers): content differs, and **HEAD's output was wrong**. HEAD appended `if coord is not None: _graph_update_coordinate(…)` at the end of the header, where it landed inside `_graph_value_texts` after its `return`. It never ran, so the later scene's live readouts would not update. Both versions parse (`ast.parse`), but only the new one keeps the line inside `_graph_update_dot` (superset variant).
   - **Conclusion:** where no new feature is used and scenes share helper variants, the code content is unchanged and only blank-line layout differs. Where variants differ, the change is a bug fix. One more note: separately from the merge, every scene with a graph dot now gets helpers with an extra `param=None` argument (`_graph_update_dot`, `_graph_update_coordinate`, `_graph_value_texts`). Defaults keep them call-compatible, and non-`{t}` updater lambdas are unchanged.
3. **A scene-start replacement series shows its first index: accepted.** The exporter adds a scene-start replacement series with only its first curve visible, and the label is set by `staticSeriesIndex` in the def (`functionSeriesCodegen.ts:346-347`). The label therefore matches what the video draws. The preview's `functionSeriesIndexAt` (`lib/functionSeriesPreview.ts:346`) special-cases only scene-start accumulation, so preview/export parity for this rare case is an editor follow-up (stage 5's area), as the notes flag.

**Other requested checks**
- **`{t}` on a non-parametric dot stops the export:** `graphDotValueTextDef` throws when the template uses `{t}` and `attachment.kind` is not `'parametric'`. The message is one line, fixed text, actionable ("Attach it to a parametric curve, or use {x} instead of {t}…"). It goes through the existing `exportManimCode` catch (`manimExporter.ts:1714-1727`): `# EXPORT ERROR:` in a snippet, `ExportErrorScene` in a full file. Tests: `graphLiveValueCodegen.test.ts:96-97` (free and function attachments), and the unknown-key message now lists `{t}`. It only fires when the live label is on (inside the template def), so an inactive template does not block export. **Low, non-blocking:** the dot's name is interpolated as `item.label || item.id` without stage 2's `quoteOneLine`, the same as the pre-existing sibling messages, so a label containing a newline could split the comment. Suggest `quoteOneLine` in a later pass.
- **Axes and fields without the new options give byte-identical Python to HEAD**, by construction plus tests:
  - `generateAxesDef` returns early into `generateCustomAxesDef` only when `resolveAxisDisplay(item).custom`, which is `vis !== 'both' || !ticksX || !ticksY || tipX !== includeTip || tipY !== includeTip` (`axesPreviewRequest.ts:102-103`). Absent v49 fields, or values equal to the defaults, give `false`. The legacy body has no diff hunk. `axesCodegen.test.ts:58-64` asserts the legacy text and that explicit defaults are `toBe(legacy)`.
  - `generateGraphFieldDef` adds lines only under `fieldMode !== 'slope' && directionOnly === true`.
  - `manimExporter.ts` and `staticAddCodegen.ts` additions are all gated on `functionSeriesHasIndexLabel` / `anyFunctionSeriesIndexLabel`.
  - So an axes/field scene without the options emits the same Python (graph dots excepted, as noted above).

- Out-of-scope changes found in the diff (files not in "Touched files"): `codegen/projectExporter.ts`, declared and accepted (deviation 2). Nothing else.
- Claims in "Implementation notes" that could not be confirmed:
  - The implementer's `py_compile` and `manim --dry_run` of the three merged scenes in both orders. I checked parsing (`ast.parse`) of old and new merges of the sweep scenes instead, not a Manim dry run.
  - The stale "line by line" comment in `timelineWaitCodegen.ts`. Not checked, out of scope.
  - Visual behaviour (hidden rail, equal arrows, label inset and switch timing): manim-reviewer.

Verdict: **pass**. `status → reviewing` for manim-reviewer's `ProofGraphCheck`. For docs-keeper later:
- the merge now adds blank lines and picks the richer helper variant (a fix for mixed dot scenes);
- the dot helpers gained `param=None`;
- the preview/export index parity note for scene-start replacement series;
- the `quoteOneLine` suggestion for graph-dot error names.

### Re-verify, 2026-12-19 (codegen-dev review fixes)

Same conditions as above: `PRACTICE_PROVIDER=disabled` per session, no render (manim-reviewer re-renders in parallel), nothing staged or committed.

| Gate | Command | Result |
|---|---|---|
| Targeted vitest (8 files) | the plan's list | **pass**: `Test Files 8 passed (8)`, `Tests 192 passed (192)` (was 188) |
| All codegen | `npx vitest run src/codegen` | **pass**: `25 passed`, `350 passed` |
| Build | `npm run build` | **pass**: exit 0, `✓ built in 1.84s` |
| Full tests | `npm run test` | **pass**: `187 passed \| 1 skipped (188)`, `1681 passed \| 1 skipped (1682)` |
| ESLint, 15 changed codegen files | `npx eslint <git diff --name-only src/codegen>` | **pass**: exit 0 |
| `npm run lint` (baseline) | `npm run lint` | `26 problems (23 errors, 3 warnings)`, the same baseline as before; none in a touched file |
| Timing sweep | `python manim-timeline/scripts/timing-sweep/run_sweep.py` | **pass**: `59 ok, 0 failed`, exit 0. All 9 `SweepProof` rows have the same windows as the first verification (`pseries` 7.600–13.800, `pseries2` 14.800–18.400, `pexit` 18.900–19.500) |
| Encoding, byte-wise vs HEAD | same scan as above, 15 files | **pass**: moj/ctl/BOM 0 in all files, no non-ASCII added or lost against HEAD. Each file uses one line-ending style. numstat is identical with `--ignore-cr-at-eol` |

**Rewritten test: justified, not weakened.** HEAD's `replacement def hides non-first curves` asserted `not.toContain('…_n1.set_stroke(opacity=0)')`. Hiding n1 is exactly the behaviour finding 2 changes, so that assertion had to flip.
- The rewrite (`functionSeriesCodegen.test.ts:99-124`) keeps every other HEAD assertion: n2 and n3 are hidden, and there is no `.set_opacity(0)`.
- It adds three negative guards that HEAD did not have: a scene-start series keeps n1 visible (n2 still hidden), a one-curve replacement series hides nothing, and an accumulation series hides nothing.
- The new test at `:126-144` asserts what makes the hidden n1 reappear: sequential `self.play(_FSRevealCreate(n1), run_time=1.000000)`, a cluster branch with `Wait(1.5000)` before `_FSRevealCreate`, the class source ending `set_stroke(opacity=1)` then `super().begin()`, and no reveal for accumulation.
- The test is stricter than before, not looser. The neighbouring `play sources every transform from the FIRST curve` test still forbids `set_stroke(opacity=1)` in play code; the only such line is inside the helper class in the header.

**Nothing builds TeX at play time: confirmed.**
- In `functionSeriesIndexLabelDef` (`functionSeriesCodegen.ts:204-218`), the def builds `<lbl>_texts = {n: HebrewMathLine(...)}` once per index.
- `<lbl>_set(n)` only clears the old points, `remove`s, `copy()`s the prebuilt text (a deepcopy, no TeX), then `move_to`, `add` and `set_z_index`.
- `_fs_index_switch` only wraps `setter(n)` in an `Animation.begin`.
- An `rg` for `HebrewMathLine(` in `functionSeriesCodegen.ts` finds only line 208 (the def). The new axes labels (`graphCodegen.ts:287,292`) are also built at def time.
- A labelled series no longer pulls in the dot glyph atlas (`manimExporter.overlap.test.ts`, `projectExporter.test.ts`).

**Run times unchanged: confirmed.**
- `_FSRevealCreate` replaces `Create` with the same `run_time` argument in both paths (`firstCreate` in the sequential and concurrent emitters).
- The test asserts the three sequential `run_time=1.000000` values and the cluster `run_time=2.5000` with `Wait(1.0000)` and `Wait(0.2500)`.
- The z-index line and `_texts` dict are zero-time setup statements.
- The sweep windows are identical to the first run. `groupPlaybackSpan.ts`, `leafConcurrentCodegen.ts` and `lib/time.ts` still have no diff.

**Other fixes, checked in the diff:**
- Axis label: `display.x.tip ? 'DOWN' : 'RIGHT'` and `display.y.tip ? 'LEFT' : 'UP'`, only in `generateCustomAxesDef`. The legacy path (`graphCodegen.ts:186,191`) is unchanged, and `axesCodegen.test.ts` covers both placements and the reviewer's case.
- Label z-index: `zIndex + 0.5`, emitted next to the series' own `set_z_index`.
- Escaping: `graphDotErrorName = quoteOneLine(label || id)` is used in all four graph-dot messages, and a test covers a newline and quotes on one line.

**Scope.** One new file in stage 6's diff: `codegen/timelineWaitCodegen.ts`. It is a comment-only change (docstring comment lines 14-16, no emitted text) and is declared as a deviation. **Accepted.** `git status` shows nothing else outside the stage 4/5/6 file sets and handoffs.

- Out-of-scope changes: `codegen/timelineWaitCodegen.ts` (comment only, declared) and `codegen/projectExporter.ts` (accepted earlier). Nothing else.
- Claims that could not be confirmed here:
  - The visual results of findings 2, 4 and 5: no flash in the lead-in, the label above the curve, and a single font in "n = −1". These are for the manim-reviewer's re-render.
  - The server-side preview parity for finding 3 is an open request to server-dev and is not part of this stage. Until it lands, a custom axes with a tipless labelled axis sits slightly differently in the preview than in the export.

Verdict: **pass**. `status → reviewing`.

### Verify, 2026-12-19 (Orchestrator follow-ups (a) server-dev and (b) editor-dev)

Same conditions as above. Python from the repo root with `PYTHONUTF8=1`. I started my own server on **:8779** and stopped it afterwards; the user's :8765 was not touched and still answers `{"status":"ok"}`. No render (manim-reviewer checks origins in parallel). Nothing staged or committed.

| Gate | Command | Result |
|---|---|---|
| pytest (6 files) | `python -m pytest test_parser.py test_script_alignment.py test_measure_wrap.py test_segment_order.py test_preview_axes.py test_tex_errors.py -q` | **pass**: `165 passed, 1202 warnings` (Pillow `mode` deprecation), exit 0 |
| `/health`, own port | `uvicorn measure_server:app --port 8779`, `GET /health` | **pass**: `{"status":"ok"}` |
| Live `/api/preview_axes` (axes B from `test_preview_axes.py` `EXPORT_CASES`) | `POST` on :8779 | **pass**: `metadata_version 2`, `axis_options_applied True`, origin **(0.11744, −0.19460)**, PNG 600×362. This equals the emitted-Manim figures in server-dev's table. The same body without per-axis fields gives (0.11744, −0.00370), and with float ranges `[-2.0, 2.0, 1.0]` it gives the same (0.11744, −0.00370), so the "−2.0" number drift is gone |
| Build | `npm run build` | **pass**: exit 0, `✓ built in 1.24s` |
| Full tests | `npm run test` | **pass**: `189 passed \| 1 skipped (190)`, `1694 passed \| 1 skipped (1695)` |
| Targeted vitest | `npx vitest run src/codegen src/lib/graphMotion.test.ts src/lib/graphDotTrail* src/lib/axesRasterPreview.test.ts src/lib/axesPreviewRequest.test.ts src/services/measureClient.test.ts` | **pass**: `30 passed`, `396 passed` |
| ESLint, touched TS | `npx eslint graphMotion.ts graphDotTrail.ts graphMotion.test.ts axesPreviewRequest(.test).ts measureClient(.test).ts axesRasterPreview.test.ts axesCreatePlan.ts` | **pass**: exit 0. `npm run lint` still shows the baseline `26 problems (23 errors, 3 warnings)` |
| Encoding, byte-wise vs HEAD | same scan as above on the 10 (a)/(b) files | **pass**: moj/ctl/BOM 0 in all. The new non-ASCII characters are intended: `─` in a section comment in `test_preview_axes.py`, `→` in a `graphMotion.test.ts` comment, and the Hebrew test strings from stage 5 in `measureClient.test.ts`. numstat is identical with `--ignore-cr-at-eol` |

**Export is unchanged by (b): confirmed in two ways.**
- **Comparison:** I made a temp copy of `src/` and `scripts/` (with a junction to `node_modules`; all removed afterwards, and the repo's `node_modules` is intact). In the copy, `lib/graphMotion.ts` and `lib/graphDotTrail.ts` were reset to HEAD and the metadata constant set back to 1, so it was the working tree without (b).
- **Sweep exports:** `scripts/timing-sweep/export.ts` was run from the copy and from the tree. All 8 outputs (`SweepSeq`, `SweepConc`, `SweepAudio`, `SweepProof`, `.py` and `.expect.json`) are **byte-identical**. They include 7 `UpdateFromAlphaFunc` graph-follow plays with `rate_func=smooth` and 2 with `linear`, including chained follows.
- **Codegen tests:** `npx vitest run src/codegen` in the copy without (b) also passes `25 / 350`, the same as the tree.
- **Why it holds:** codegen only reads `resolveGraphDotPosition` at a clip's start and end (`targetAnimationCodegen.ts:454-455`), where progress is 0 or 1. `graphFollowEase` returns exactly 0 and 1 there; the tests assert `toBe(0)`, `toBe(1)`, and that `at(3).point` `toEqual({x: 2, y: 4})`. `graphProjectionGuides` and `effectiveTrace` do not use the easing.
- **Easing matches Manim:** `manimSmooth` is Manim's sigmoid formula. `manim.utils.rate_functions.smooth` gives `[0, 0.0701037, 0.5, 0.9298963, 1]` at 0, ¼, ½, ¾, 1, which are exactly the values `graphMotion.test.ts` asserts. The dot position and the trail both use the same `graphFollowEase`.

**Old servers and v1 cached pictures fall back to vector axes: confirmed.**
- **Old server:** `measureClient.ts:372` accepts anchors only when `metadata_version === AXES_PREVIEW_METADATA_VERSION` (now 2). `measureClient.test.ts:75-87` feeds v1, v3, missing and NaN anchors and asserts `bounds` null plus the "metadata version 2 … using vector axes" error. A custom axes from a server that did not apply the per-axis options is also rejected (`:89`).
- **Cached v1 picture:** `axesRasterPreview.ts:78` rejects `bounds.metadataVersion !== 2`, and the visual key's prefix changed to `2:`. The new `axesRasterPreview.test.ts:73-84` asserts both: a v1 picture with its v1 hash returns null and no longer matches the key (so it is re-requested), and a v1 picture whose hash somehow matched is still rejected.

**Server changes, checked in the diff:**
- **Label side:** labels go past the end only when `custom and not x_tip` / `custom and not y_tip`. `custom` mirrors `resolveAxisDisplay(...).custom`, and the legacy `DOWN`/`LEFT` placement stays.
- **Ranges and lengths:** ranges go through `_js_number` and lengths through `_js_to_fixed2`, as the export prints them (`graphCodegen.ts:123-124,245-246` use `toFixed(2)`).
- **Number size:** `number_font_size` goes to `axis_config["font_size"]`, as `graphCodegen.ts:85,227` emit it.
- **Version:** `AXES_PREVIEW_METADATA_VERSION = 2` on both sides.
- **Replaced tests:** the two old "renders as before" tests were replaced by a stronger one, `test_preview_axes_matches_export_construction`. It checks origin and basis to 1e-9 and an identical PNG against the emitted construction.

**Low, non-blocking:**
- **Mixed line endings:** in the working copy, `lib/axesPreviewRequest.ts` has LF lines 1–4 and 180–182 in an otherwise CRLF file, and `axesPreviewRequest.test.ts` has LF lines 3, 4, 42, 46 and 47. Git normalises them on commit (`core.autocrlf=true`, and numstat is unchanged under `--ignore-cr-at-eol`), so nothing would be committed wrongly.
- **Always-true flag:** `axis_options_applied` is `true` on every v2 response, including legacy bodies. The client only consults it when it sent per-axis options, so this is harmless.

**Scope.**
- (a) touched only `measure_server.py` and `test_preview_axes.py`.
- (b) touched only `lib/graphMotion.ts`, `lib/graphDotTrail.ts`, `lib/graphMotion.test.ts`, the version line and error text in `lib/axesPreviewRequest.ts` and `services/measureClient.ts`, their tests, and `lib/axesRasterPreview.test.ts`.
- **Not part of this handoff:** `git status` also shows a separate **box-selection feature** that no handoff mentions: `README.md` (a new `*Last updated:*` trailer, "Box selection on the stage"), `canvas/SceneCanvas.tsx`, `lib/shortcuts.ts`, and new `lib/marqueeSelect(.test).ts` and `store/addToSelection(.test).ts`. All were written at 12:10:52. I treat them as someone else's WIP and left them alone. They are in the tree the gates ran on, and their tests pass.

- Claims that could not be confirmed here:
  - That the editor origin matches the video on screen; that is for manim-reviewer.
  - I ran no separate Manim build of the emitted code; the 1e-9 parity rests on server-dev's tests, which pass.
  - editor-dev wrote no implementation-notes section for (b) in any handoff, so I checked the diff instead of a written claim.

Verdict: **pass**. `status` stays `reviewing` for manim-reviewer's origin check.

### Verify, 2026-12-19 (editor-dev "Preview easing")

Files: `lib/visualPlaybackPreview(.test).ts`, `lib/matrixPreview.ts`, `lib/graphMotion(.test).ts`, `lib/graphDotTrail.ts`. Run from `manim-timeline/` with `PRACTICE_PROVIDER=disabled`. No browser or render. Nothing staged or committed. I left the frontmatter (`status: docs`, set since my last entry) unchanged.

| Gate | Command | Result |
|---|---|---|
| Build | `npm run build` | **pass**: exit 0, `✓ built in 1.36s` |
| Full tests | `npm run test` | **pass**: `189 passed \| 1 skipped (190)`, `1707 passed \| 1 skipped (1708)`, the same as the notes |
| Targeted | `npx vitest run src/lib/visualPlaybackPreview.test.ts src/lib/graphMotion.test.ts src/lib/matrixPreview* src/lib/graphDotTrail* src/codegen …` | **pass**: `30 passed`, `408 passed` |
| ESLint, 6 touched files | `npx eslint …` | **pass**: exit 0. `npm run lint` shows the baseline `26 problems (23 errors, 3 warnings)`, none in these files |
| Encoding, byte-wise vs HEAD | same scan as above | **pass**: moj/ctl/BOM 0, nothing lost; the only new character is `→` in a `graphMotion.test.ts` comment. Each file uses one line-ending style; numstat is identical with `--ignore-cr-at-eol` |
| Export unchanged | temp copy of the tree with the 6 files reset to HEAD (junction to `node_modules`; removed afterwards, and the repo's `node_modules` is intact): `scripts/timing-sweep/export.ts` from the copy and from the tree | **pass**: all 8 outputs (4 `.py` + 4 `.expect.json`) are **byte-identical**. The sweep emits `Write(` ×16, `FadeIn(` ×15, `FadeOut(` ×7, `Create(` ×31, `Uncreate(` ×1, `ShrinkToCenter(` ×1, `Transform(` ×3, `.animate` ×6, `ApplyFunction(` ×3, `MoveAlongPath` ×1, `UpdateFromAlphaFunc(` ×7, `_CameraPoseAnimation` ×4. `npx vitest run src/codegen` plus the HEAD visual tests in that copy also pass (`26` files / `380` tests) |

**Each switch checked against the emitted Python and Manim 0.20.1** (`python -I` with `inspect` on the installed package, which reports version `0.20.1`):
- **The emitted Python sets no rate function on these animations.** The only `rate_func=` in non-test `src/codegen` are:
  - the graph-follow `UpdateFromAlphaFunc(… rate_func=${rate})` (`targetAnimationCodegen.ts:487,496`), whose explicit `smooth`/`linear` `graphFollowEase` mirrors;
  - two linear wrappers: `_DelayedPathGroup` (`targetAnimationCodegen.ts:117`) and `_CameraPoseAnimation` (`cameraCodegen.ts:49`).

  So every other switched animation (`FadeIn`, `Create`, `Transform`/`ReplacementTransform`, `.animate`, `ApplyFunction`, `MoveAlongPath`, `FadeOut`, `ShrinkToCenter`, `Uncreate`) runs with Manim's default: `Animation.__init__` `rate_func` default is **`smooth`**. Blink and the matrix colour/fade use no `Indicate`/`there_and_back`.
- **Write is linear.** `Write.__init__` `rate_func` default is **`linear`**. The exporter emits plain `Write(…, run_time=…)` (`lineCodegen.ts:472,520,529,543`), and `textIntroSegmentStates` now paces `write` linearly and `fade_in` with `smooth`.
- **Uncreate:** the signature is `(mobject, reverse_rate_function=True, remover=True, **kwargs)`, and `Animation.get_sub_alpha` returns `self.rate_func(1 - (value - lower))` when reversed. So the remaining fraction is `smooth(1 − α)`, which equals the new `uncreateLeft = manimSmooth(1 − progress)`. `progress` stays linear for `uncreateAsUndraw`, whose create frame applies `smooth` per member.
- **`_DelayedPathGroup`:** linear outside. Its `interpolate_mobject` calls an inner `AnimationGroup(MoveAlongPath…)`, whose children apply their own default `smooth`. `MoveAlongPath.__init__` takes no `rate_func`, so the `Animation` default applies. This matches the eased `u` in `targetAnimPreviewAccum`.
- **Blink:** `formatBlinkClipPlay` emits one `self.play` per half, each with `run_time = duration / (2·reps)`. `buildBlinkConcurrentSuccessionInner` emits forward/back steps in a `Succession`. Neither sets a rate function, so each half is `smooth`, which matches `blinkEnvelope` (`smooth(2u)` up, `1 − smooth(2u − 1)` back). `matrixPreview.ts` now uses the same `blinkEnvelope`.
- **Camera unchanged and correct:** `cameraCodegen.ts:70` emits `eased = progress * progress * (3.0 - 2.0 * progress)` inside the linear `_CameraPoseAnimation`. The preview's camera easing is `lib/camera.ts:72` `p * p * (3 - 2 * p)`, which is untouched (not in the diff), so the preview and the video still agree. `manimSmoothProgress`'s change does not reach the camera.
- **Formula:** `manimSmooth` (`lib/axesCreatePlan.ts:17-22`) is Manim's sigmoid formula. Manim's `smooth` gives `[0, 0.0701037, 0.5, 0.9298963, 1]` (checked in the previous entry).

**Changed test expectations: justified, not weakened.** Every removed assertion pinned the old smoothstep values (`0.15625`/`0.84375`) or Write being eased; each is replaced by the Manim value:
- **`textIntroSegmentStates`:** Write at ¼ is now `0.25` (to 12 places). A new FadeIn case asserts `0.0701037` for both progress and opacity, and the halfway `0.5` check is kept (on the fade item). The second segment is `0.25` (Write).
- **Intro opacities:** `graphDotIntroOpacity` and `imageIntroOpacity` at ¼ are `0.0701037`; the `< 0.25` check is kept.
- **`manimSmoothProgress`:** `0.0701037`/`0.9298963`, plus `toBe(manimSmooth(0.25))`. The earlier "fixed points" test (0, 0.5, 1) is untouched.
- **New tests:**
  - exit easing: fade opacity, shrink scale and uncreate remaining amount all `0.9298963` at ¼, with linear `progress`;
  - `blinkEnvelope` at 0, ⅛, ¼, ½, ⅝, ⅞, plus a blink scale of `1.0701037`.
- **Re-derivation:** the replacement values are the Manim numbers I reproduced from the installed package, not values copied from the implementation's output.

- Out-of-scope changes: none. The 7 files in the diff are exactly editor-dev's list, and there are no `src/codegen`, `lib/time.ts` or `src/agent` edits.
- Claims that could not be confirmed:
  - That the preview looks like the video on screen. No browser or render comparison was done, by me or by editor-dev.
  - The three follow-ups editor-dev lists as not done (Uncreate member order, `.animate.rotate` straight-line points, `MoveAlongPath` arc-length pacing) remain known preview/video differences.

Verdict: **pass**.

## Review notes (manim-reviewer / ui-reviewer — optional)

Findings in severity order, each with file:line and a concrete fix suggestion.

### manim-reviewer, 2026-12-19: `ProofGraphCheck` render

**Verdict: pass** for every stage-6 option. Two medium findings both existed before this stage (shown by the options-off control), and two low findings are new. None blocks this stage; owners decide.

**Setup.** Exported from the current working tree (stages 4–6 uncommitted) through a throwaway vitest harness outside the repo, to `%TEMP%\opencode\ProofGraphCheck.py` (`class ProofGraphCheck(Scene)`, no `EXPORT ERROR`). The same harness computed the editor values through `src/lib` (`resolveGraphDotPosition` + `liveValueParameter`, `functionSeriesIndexAt`, `functionSeriesIndexLabelAnchor`, `graphFieldArrowLength`).

The scene, on one home frame:
- Axes A (x −3..3, y −2..2) is an x-only rail with numbers.
- Axes B (x/y −2..2, `scaleY 0.5`) has x ticks off with tip, y ticks on without tip, and numbers.
- A parametric dot (`2.5cos t, 1.5sin t`) with `t = {t}`, still at t = 0.5, then follows 0.5→2.5 (smooth, 4.6–6.6) and 2.5→1.0 (constant speed, linear, 7.0–8.0).
- A direction-only field `(−y, x)` with one stream point, 8.4–9.6, exit 10.6.
- An accumulation series n = 1..3 with label at 11.4, exit 15.3.
- A replacement series n = −1..1 with label in a cluster (0.4 s lead-in behind a text line, 15.8), exit 20.3.

For control I exported the same items with every new option off (`pgc\ProofGraphCheck.off.py`). Rendered `-ql` on the user's 8765 in 31.8 s (20.933 s, i.e. the 20.9 s timeline rounded to frames). 26 frames at 1080p plus 3 control frames via `/api/render_frame`. Output is in `%TEMP%\opencode\ProofGraphCheck-output\` (`pgc-ql.mp4`, `hq\*.png`, `hq\zoom\*.png`).

| Check | Result | Evidence |
|---|---|---|
| Timing | **pass** | `run_time=`/`_wait_to(`/`wait(`/`Wait(` sequence identical with the options on and off (43 tokens). The index switch rides inside each step's `AnimationGroup` (positional run time equal to the step), adding no seconds. |
| Static rules | **pass** | Text only through `HebrewMathLine` (glyph atlas, `$t =$`, `$n =$`, labels, the text line). Both `Axes(...)` have explicit `x_range`/`y_range`. No TeX in updaters, setters or the switch. The `{t}` lambda binds the sample once. Index exit targets are `FadeOut(<curve>, <idx>)` only. No sound paths. |
| `{t}` still and moving | **pass** | Label shows 0.50 (4.2 s), 0.58 (5.0), 1.50 (5.6), 2.42 (6.2), 2.01 (7.3), 1.58 (7.6), 1.00 (8.2). Mapping each t through the curve and the measured rail (`x_px = 490 + 135x`, `y_px = 540 − 135y`) lands within 1 px of the measured dot centre at all five checked frames. The readout sits under the dot (DOWN, 0.15) above the curve (z 11 vs 10). It matches the editor exactly on the constant-speed move (2.01 / 1.58 / 1.00) but not on the smooth one (see finding 1). |
| One-axis display | **pass** | The hidden y has no line, ticks, numbers, tip or label (`hq\zoom\rail-A.png`). The rail ticks sit at x px 84.5, 219.5, 354.5, 624.5, 759.5, the same pixels as the two-axis control (which adds the y axis at 489.5). The rail stays at y 539–540 in both, so range and centring are kept. |
| Per-axis ticks and tips | **pass**, with finding 3 | B: x has numbers −2, −1, 1, no ticks, keeps its tip; y has ticks and numbers, no tip, so its top end is a tick at 2. |
| Equal-length arrows | **pass** | Measured without rendering, by building the emitted field block with Manim objects only: 81 grid arrows, **80 kept**, the 1 dropped is (0, 0); every length **0.164488** (spread 9e-16) = `graphFieldArrowLength(1, 0.5)`; direction error vs the axis-scaled field 1.5e-13°; start points unchanged; 80/80 keep the fitted colour, graded by true size (\|v\| 0.5 `#413C81` → 2.83 `#FDE725`). Visually the same colours as the control, no arrow at the origin, stream line unchanged. |
| Series `n = k` label | **pass**, with finding 4 | Colour (248, 250, 252) = `#f8fafc`. Digit ink height 20 px matches size 28. Top-right ink at (1710, 494) px against the true inset corner (1711.6, 493.2), computed from the emitted Axes with Manim (`c2p(2, 2)` = (5.7174, 0.4963)): within 1.6 px (0.012 units). Right edge stays at 1710 for `1`, `−1` and `0`. Switches: s1 `n = 1` at 11.4, still 1 at 12.65, 2 at 12.75, 3 at 14.5, held at 15.2; nothing at 15.75. s2: nothing at 16.1 (lead-in), −1 at 16.25 and 17.45, 0 at 17.55 and 18.0, 1 at 18.85 and 20.0; nothing at 20.9. Matches `functionSeriesIndexAt` at all sampled times. No ghost or early flash of the label. |

**Findings (severity order)**

1. **Preview and video disagree during smooth graph-follow (medium, existed before this stage; `{t}` makes it visible).**
   - **What you see:** at 6.2 s the video shows t = 2.42 and the dot at x = −1.87; the editor computes t = 2.29 and x = −1.65 (0.23 units apart). At 5.0 s: 0.58 vs 0.71.
   - **Cause:** the preview eases with smoothstep `p²(3−2p)` (`src/lib/graphMotion.ts:161`), while the export emits Manim's sigmoid `smooth` (`codegen/targetAnimationCodegen.ts:480`). The largest gap is about 6 % of the move. Linear and constant-speed runs match exactly.
   - **Fix (product decision):** either the preview implements Manim's `smooth` (rendered videos unchanged; editor-dev), or the export emits smoothstep, e.g. `rate_func=lambda a: a * a * (3 - 2 * a)` (codegen-dev; changes existing videos' feel, not timing). Recommend the preview side.
2. **A clustered replacement series shows its first curve during the lead-in (medium, existed before this stage).**
   - **What you see:** at 16.1 s (cluster from 15.8, step at 16.2) the n = −1 curve is fully drawn. It vanishes when its `Create` begins and is redrawn (16.25). The options-off control shows the same (`hq\zoom\leadin-off-vs-on.png`).
   - **Cause:** the outer `AnimationGroup` adds every child mobject at play start. The later curves are pre-hidden (`functionSeriesCodegen.ts:326`), but the first is not.
   - **Fix:** in the cluster branch, also hide the first curve's stroke (`set_stroke(opacity=0)`) and restore it when its step begins, e.g. with the same begin-wrapper pattern as `_fs_index_switch`, or hide it until the branch's `Create` starts. Sequential playback is unaffected.
3. **The y label sits on the top number when the y tip is off (low, new with per-axis tips).**
   - **What you see:** on B, "y" overlaps the "2" at the y axis end (`hq\zoom\axes-B.png`). With a tip (control) the end has no number, so there is no collision.
   - **Cause:** `graphCodegen.ts:290` always places the label `next_to(y_axis.get_end(), LEFT)`. The same applies to the x label (`DOWN` of the x end) when the x tip is off.
   - **Fix:** in `generateCustomAxesDef`, when an axis has no tip but shows numbers, put its label past the end instead: y → `UP`, x → `RIGHT`, `buff=0.25`. Mirror it in the server preview so stage 4/5 previews agree.
4. **The curve draws over the index label (low).**
   - **What you see:** at 20.0 s, `0.5 + sin x` near y = 1.5 runs through "n = 1" (`hq\zoom\idx.png`).
   - **Cause:** the label gets the series' own z (`graphCodegen.ts:704`), so they tie.
   - **Fix:** emit `z + 0.5` for `_idx`. A label inside the domain's top-right will still meet curves that reach ymax; that is the agreed placement.
5. **"n = −1" mixes fonts (cosmetic).** The digits and minus come from the Alef glyph atlas (the minus is the short hyphen) next to the TeX `n =`. If wanted, build the sign from a cached `$-$` glyph. Optional.

**Housekeeping.**
- No repo file other than this section was edited.
- A measuring step briefly wrote `media\Tex\c095855e4da939a2.{tex,svg}` (TeX run from the repo root); both are deleted.
- Each `/api/render_frame` call adds entries to the server's own gitignored `media\frame_tex\` cache (`measure_server.py:3014-3026`, 3,906 files since 2026-12-18). That is the server's by-design cache, so I left it.
- The temp harness cache `pgc\node_modules` (a real folder, not a link) is removed. The repo's `manim-timeline\node_modules` is intact.

### manim-reviewer, 2026-12-19 (round 2): findings 2–5 re-checked

**Verdict: the four fixes pass, but fix 3 introduced a preview/video mismatch (new finding A, medium).** I re-exported the same `ProofGraphCheck` items from the working tree with the same harness: no `EXPORT ERROR`.

The diff against round 1 is exactly the four fixes:
- `_FSRevealCreate` plus the first replacement curve pre-hidden.
- `axes_2_ylabel.next_to(..., UP, ...)`.
- `_idx` at z + 0.5 (12.5 / 13.5).
- Per-n `HebrewMathLine("$n = k$", ...)` built once at definition. No TeX during playback; the setter still re-applies the z-index after each swap.

Rendered `-ql` on 8765 in 39.5 s (20.933 s, as in round 1). Took the same 1080p frames plus 15.9 s via `/api/render_frame`. Round 1 output moved to `ProofGraphCheck-output\r1\`.

| Check | Result | Evidence |
|---|---|---|
| No first-curve flash at 16.1 | **pass** | Blue pixels in axes B over every `-ql` frame from 15.7 s: round 1 `[0, 463, 463, 464, 464, 464, 464, 0, 0, 8]`, round 2 `[0, 0, 0, 0, 0, 0, 0, 0, 0, 6]`. At 1080p, 15.75 / 15.9 / 16.1 have 0 blue pixels. At 16.25 the curve has just started drawing (4 px). |
| "y" clear of "2" | **pass** | "y" sits above the top tick and the "2" (`hq\zoom\axes-B.png`). But see finding A. |
| "n = 1" over the curve at 20.0 | **pass** | Inside the label's ink box, white glyph ink interrupts the curve in 25 of the 79 columns the curve crosses, so the label is drawn on top. |
| "n = −1" one font | **pass** | Whole TeX string: italic *n*, `=`, a true minus and CM digits for −1, 0, 1, 2, 3 (`hq\zoom\idx.png`). The top-right ink is at (1711, 519) px for every n, exactly on the 0.15 inset corner (1711.6, 519.0) of the moved axes. Colour and size are unchanged. |
| Timing | **pass** | `run_time=`/`_wait_to(`/`wait(`/`Wait(` sequence identical to round 1 and to the options-off control (43 tokens). Render length unchanged. |
| Regression scan | **pass** | `{t}`, rail, field and series switch frames look as in round 1, apart from axes B's position (finding A). |

**Finding A: a tipless y axis now sits 0.19 units lower in the video than in the editor (medium, new with fix 3).**
- **Cause:** the axis labels are submobjects of the `Axes` before `move_to`, so moving "y" above the axis end grows the group upward and recentring pushes the whole graph down. In the frames, axes B's x axis moved from row 607.5 to 633 (25.5 px = 0.19 units) between rounds. The y axis column is unchanged.
- **Editor side:** the editor maps graph points through the origin the server measures after recentring its own axes picture (`lib/axesRasterPreview.ts:75-93`). The server still places the y label `LEFT` of the end in every case (`measure_server.py:881`; x label `DOWN`, `:877`).
- **Measured:** `/api/preview_axes` for this axes (body from `buildAxesPreviewRequestBody`, `axis_options_applied: true`) returns origin y **−0.0016** relative to the item centre. The emitted construction, built with Manim objects, gives **−0.1946** (and −0.0037 with the old `LEFT` label). So whenever the y tip is off and numbers are on, every dot, curve and label in the editor sits 0.19 units above where the video puts it. The x-label rule (`RIGHT` for a tipless x with numbers) will shift x the same way.
- **Fix (server-dev):** mirror the exporter's rule in `measure_server.py`'s axes preview group: y label `UP` when the y axis has no tip and shows numbers, x label `RIGHT` likewise, same `buff=0.25`. Bump `AXES_PREVIEW_METADATA_VERSION` (`lib/axesPreviewRequest.ts:3`) or the visual key, so cached rasters made with the old placement are re-requested. Add a server test asserting the origin for both tipless cases.
- **Alternative (codegen-dev, not recommended):** keep labels out of the centring (`move_to` before adding them). That would change every existing axes' position.

**Observation B (pre-existing, unverified cause; for server-dev):** the server's origin x for this axes is **0.1847**, while the export and the video put it at **0.1174** / 0.1148 (round-1 y-axis column 1461.5 px). This is 0.067 units (9 px at 1080p), present in both label placements, so it is not caused by this round. It may come from how the server recentres (ink crop vs Manim bounding box) with numbers on and the x tip on. Worth one server test against `Axes.coords_to_point(0, 0)` after `move_to`.

**Housekeeping.**
- No repo file other than this section was edited.
- My local Manim measurements ran from `%TEMP%\opencode\pgc\mtex` (since deleted), so they wrote nothing to the repo's `media\`.
- The server writes two caches there by design, and I left both:
  - `media\frame_tex\` from `/api/render_frame`;
  - `media\Tex\`, the in-process Manim `tex_dir` used by `/measure` and `/api/preview_axes` (`measure_server.py:3018`).
- My single `/api/preview_axes` call added a few files to `media\Tex`. Most of the 312 new files there (11:40–12:05) came from other clients of 8765, and they were still arriving while I ran nothing.
- The temp `pgc\node_modules` and `pgc\mtex` folders are removed after checking they are not links. The repo's `manim-timeline\node_modules` is intact.

### manim-reviewer, 2026-12-19 (round 3): editor origin vs video (`/api/preview_axes` v2)

**Verdict: pass.** Finding A is fixed, and round-2 observation B (the 0.067 x offset) is gone too.

**Setup.**
- **Server:** my own instance from the current working tree on port 8777 (`python -m uvicorn measure_server:app --port 8777 --app-dir <repo>`). It ran from a temp folder with `MANIM_TIMELINE_DATA_DIR` in temp, so its caches stayed out of the repo. Stopped afterwards with its two child processes; port confirmed closed.
- **Export:** re-exported `ProofGraphCheck` with the same harness; byte-identical to round 2, so no re-render. Video evidence is round 2's `hq\02.30.png`.
- **Request bodies:** built by the editor's own `buildAxesPreviewRequestBody` (editor `AXES_PREVIEW_METADATA_VERSION` = 2) for:
  - A, the x-only rail;
  - B, with x ticks off and tip on, y ticks on and no tip, `scaleY 0.5`;
  - O, an ordinary control axes: x 0..6, y −1..3, step 1, numbers on, default ticks and tips, `scaleX 1.25`, exported separately.
- **Ground truth:** the exported `Axes(...)` block, labels and `move_to` for each axes, run with Manim objects (no render). Origin = `coords_to_point(0, 0)` minus the item position.

| Axes | Origin: server v2 | Origin: export | x / y unit (server = export) | Labels: server picture vs export (ink centre) |
|---|---|---|---|---|
| A (rail) | (0.1189, 0.0000) | (0.1189, 0.0000) | (1, 0) / (0, 1) | x: Δ (−0.0004, +0.0010); y hidden, none drawn |
| B | (0.1174, −0.1946) | (0.1174, −0.1946) | (1, 0) / (0, 0.5) | x: Δ (+0.0011, −0.0007); y (above the tipless end): Δ (−0.0026, −0.0020) |
| O (control) | (−3.4742, −1.0037) | (−3.4742, −1.0037) | (1.25, 0) / (0, 1) | x: Δ (+0.0001, −0.0027); y: Δ (−0.0018, 0.0000) |

- **Method:** label centres in the server picture were located as separate ink components and mapped through the editor's own placement (`left`/`top` × 135 px per unit, as `axesRasterCoordinateGeometry` does). All label differences are ≤ 0.003 units (< 0.4 px at 1080p). In each picture the drawn axis lines sit within one pixel of the reported origin (B x-axis row −0.1926 vs −0.1946; O row −1.0000 vs −1.0037, y-axis column −3.4778 vs −3.4742).
- **Video:** round-2 frame at 2.3 s:
  - B's y axis at column 1461.5 and x axis at row 633, i.e. origin (0.1148, −0.1889) relative to the item, against (0.1174, −0.1946): under 1 px.
  - B's "y" label ink centre (3.7148, 0.6852) against the export's (3.7174, 0.6872): 0.5 px.
  - A's rail (row 539.5; ticks ±1 at 354.5/624.5 px) gives origin (0.1148, 0.0037) against (0.1189, 0): under 1 px.
- **Before/after:**
  - Round 2's 8765 server gave B origin (0.1847, −0.0016), i.e. 0.19 units too high and 0.067 to the right. Both errors are gone.
  - The user's 8765 has since reloaded: it now reports v2 and returns the same O geometry as 8777.
- **Decimal fix (O):** the picture's numbers are whole (1–5 on x; −1, 1, 2 on y), with no ".0", and origin, units and labels match the export as above.

**Housekeeping.**
- No repo file other than this section was edited.
- Temp `pgc\node_modules`, `pgc\mtex` and the 8777 data folder are removed (none were links). The repo's `manim-timeline\node_modules` is intact.
- My 8765 call for O added no new files to the repo's `media\` (its TeX was already cached).
- Four `media\Tex` files created at 12:12:15–18 have hashes that match none of my requests, so they come from another client of 8765. I left them.

## Docs delta (docs-keeper)

- README sections touched, `*Last updated:*` trailer extended: yes. Scene items (axes display options, `{t}`, equal arrows, series index, export parity), Function series table (new "Index label" row), Export to Python (`{t}` error, graph-dot helpers' optional `param`, multi-scene merge keeps the fuller shared helper), "Rasterized axes" and Graph-axis preview alignment (metadata v2, labels past a tipless end, whole-number ranges, `toFixed(2)`), Preview bullet (editor-dev "Preview easing": Manim `smooth`, linear `Write`, camera unchanged, three known differences left: Uncreate member order, rotate path, MoveAlongPath arc length), Troubleshooting (restart the server for axes metadata v2); trailer. Per-leaf duration table unchanged (no emitted timing change; sweep 59 ok).
- ARCHITECTURE.md touched: no for this stage.
- idea.md item closed or updated: none.
- Known and documented: a scene-start replacement series with an index label shows its first n in the video but the preview may differ.
