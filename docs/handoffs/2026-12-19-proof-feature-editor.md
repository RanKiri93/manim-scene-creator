---
slug: proof-feature-editor
created: 2026-12-19
status: done
owner_role: editor-dev
next_tool: any
source: user request — seven approved proof features, shared v49 model, preview and controls
---

<!--
Copy this file to docs/handoffs/<created>-<slug>.md.
Each role appends ONLY its own section. Never edit a section written by an earlier role;
add a dated note under your own section instead. Update the frontmatter `status`,
`owner_role`, and `next_tool` when you hand off.
-->

## Plan (architect)

### Goal
Let authors show a dot's actual curve parameter, draw a one-axis clock rail, choose equal-length vector arrows and show the current function-series index. Explain translucent fills, warn only on confirmed automatic wrapping and offer to restore disabled previews on Open. **Stage 5 of 7.** Wait for verification of `2026-12-19-proof-project-validation.md` (v48) → `2026-12-19-proof-export-fixes.md` → `2026-12-19-proof-copilot-checks.md` → `2026-12-19-proof-feature-measurement.md`. Then verify this stage and hand the actual exported helper names, v49 examples and fixtures to `2026-12-19-proof-feature-export.md` → `2026-12-19-proof-feature-copilot.md`. Do not release graph controls without exporter parity.

### Non-goals
- No changes to `src/codegen`, `src/lib/time.ts`, `src/agent`, Python, ZIP format, external proof files or earlier handoffs. Build on the verified fixes, not their in-progress diffs. Never edit or stage `.gitignore`. No commit.
- No hidden curve or time offset, dash control, plot-only centring, band animation, point-sequence label, automatic layout or collision lint, palette change, wrapping heuristic or automatic edits. No new clock item or extra timeline clips. No inference about who wrote a file, silent enabling, global consent or model-controlled settings.

### Touched files

Paths under `manim-timeline/src/`. Load `project-schema-migration` and `ui-design-system`.

**Types, migration and store**
- `types/scene.ts` — one backward-readable set of optional fields. `AxesItem.axisVisibility: 'both' | 'x' | 'y'`, `xTicks`/`yTicks` booleans (default on), `xTip`/`yTip` booleans (absence inherits `includeTip`). `GraphFieldItem.directionOnly` and `GraphFunctionSeriesItem.showIndexLabel` default false. Document `{t}` on the existing `dot.valueTemplate` string. `MeasureResult.autoWrapped?: boolean | null` is derived evidence, not editable content; absent/null means unknown.
- `lib/constants.ts`, `lib/migrateProjectToV49.ts` (new), `lib/migrateLoadedItems.ts` — **one** bump 48 → 49. Wire idempotent, copy-on-change `migrateItemsToV49` after v48 and before final cache checks. Backfill both axes visible and both ticks on; preserve `includeTip` inheritance, authored overrides and dormant labels. Backfill the two false toggles. Do not stamp old measures as unwrapped, discard a valid legacy PNG, or rewrite templates. If the base version changed, reconcile with the Orchestrator before editing.
- `store/factories.ts` — match migration defaults for axes, vector fields and function series. Use existing item updates and `setMeasureConfig`; no consent field or new store.
- `lib/sceneFingerprint.ts` — ignore `autoWrapped` like `measureKey` but not geometry or graph choices. `lib/projectContentKey.ts` already skips `measure` and includes `measureConfig`.

**Shared graph logic**
- `lib/axesPreviewRequest.ts` — export `resolveAxisDisplay(axes)` returning effective x/y visibility, ticks, tip, numbers and label. Hidden masks all decorations without destroying settings. Serialize the stage-4 `axis_visibility`, `x_ticks`, `y_ticks`, `x_tip`, `y_tip` when a custom display is needed. Keep ordinary requests and v1 keys stable. The visual key must distinguish different output.
- `lib/axesCreatePlan.ts`, `lib/graphCreatePreview.ts` — match stage 4's verified Manim family order, including any invisible shaft slot. Omit hidden ink and its label, use each tip for endpoint rules and shaft length. Keep numeric anchor positions when ticks are off; number placement currently indexes drawn tick segments. Do not change the full graph domain/overlay mapping.
- `lib/graphLiveValue.ts`, `lib/graphAnnotationLayout.ts`, `lib/graphCreatePreview.ts` — add `t` to the existing parser/formatter, shared `templateUsesParameter` and optional `t` argument. Use `GraphMotionResult.parameter` **only** for successful `parameterKind === 't'`; missing value displays `?`, never x or elapsed seconds. Retain precision, TeX-brace exclusions, slope rules and default coordinates.
- `lib/textSearch.ts` — protect `{t}` including supported surrounding whitespace like the other live placeholders in find/replace.
- `lib/graphFieldDisplay.ts` (new), `canvas/layers/graphFieldPreview.ts` — put shared arrow-length math in `lib` rather than importing canvas code into export. For direction-only vectors normalize the **displayed** direction after scaling x/y; one scene length per axes, using the existing unit-vector length `manimArrowLengthScene(1)` times the smaller axis unit scale. Export that length policy and a common near-zero cutoff. Skip undefined and zero vectors. Preserve raw magnitude for colour and raw P/Q for stream integration, untouched slope, none and default vector modes.
- `lib/functionSeriesPreview.ts` — expose `functionSeriesIndexAt(item, localSeconds)` and shared label style/anchor constants. Use the existing phase calculation (`functionSeriesIndices`, `functionSeriesChildStartOffset`), not a second timer. Latest begun n, including the destination from the start of a replacement morph; hold across waits and after the final curve until exit. Static accumulation shows the last index from time zero. No index before start, for invalid/disabled or empty series. One `n = k` label just inside the axes-domain top right, anchored by its top-right ink edge, fixed inset in scene units, consistent size and contrast; no layout controls.

**Services and file-open path**
- `services/measureClient.ts` — map strict boolean `auto_wrapped` on successful `/measure` to `autoWrapped`, otherwise unknown. Keep v48's request-time source key. For custom axes require stage 4's `axis_options_applied: true` in addition to finite v1 metadata before accepting the PNG; old servers must fall back to the correct vector rail, not show both axes.
- `lib/previewOffer.ts` (new) — extract stage 1's `LineEditor.previewOffReason` config check and explanation into one helper. Reuse it for Open and the inspector. Determine eligibility from successful explicit **full project** Open and a saved `enabled === false` or `includePreview === false`, not filename, missing pictures, JSON shape guesses, recovery or scene switches. Only affirmative consent returns a patch enabling both flags.
- `App.tsx` — offer once in `handleLoad` after validation, replacement confirmation, load and `markSaved`, for JSON and `.mtproj` via all pickers. Reuse the shared explanation. Say enabling sends project content for typesetting; show the configured destination clearly, without embedding credentials. Give **Enable previews** and **Keep off** actions; dismissal/Escape, cancel, failed load and fragments never enable anything. Scope to this open only; discard stale prompts on replacement. On explicit acceptance use `setMeasureConfig` once, preserve URL and other settings. Do not auto-save; let normal dirty tracking apply.
- `services/measureHooks.ts` — reuse `staleTextLines` for the opt-in refresh, not another measurement queue. Guard responses against the **current** config and request key so a slower pre-consent geometry-only response cannot overwrite a fresh PNG. Preserve debounce, per-document deduplication and error handling; no extra fetch just to discover wrapping or prepare the offer.

**Canvas and inspector**
- `canvas/layers/GraphNode.tsx` — thread the resolved parameter through `buildGraphDotPreviewSpec`, apply the vector display helper only to arrows, and render the single index in its series' existing playback/exit wrapper using `toLocal`. Respect non-home frames, camera transforms, raster offsets, layer and visibility; no extra listening targets.
- `panels/AxesEditor.tsx` — both/x-only/y-only selector and independent ticks and tips. Retain shared appearance controls and `includeTip` as fallback; an explicit change to both tips clears axis overrides. Keep hidden-axis ranges editable and disable its decoration controls without wiping values.
- `panels/GraphDotEditor.tsx`, `panels/GraphFieldEditor.tsx`, `panels/FunctionSeriesEditor.tsx` — advertise `{t}` for parametric attachments with a useful error otherwise; add vector-only **Equal-length arrows** and function-series **Show index** toggles. No formula rewrites or duration changes.
- `panels/GraphAreaEditor.tsx` — beside fill colour/opacity, a brief hint: transparent fills mix with what is underneath and look darker on black; pick a lighter colour for a lighter tint. No default or blending changes.
- `panels/LineEditor.tsx` — keep stage 1's existing per-line conditions (nonempty, no picture, no error) and render the shared disabled reason, not another offer. Separately show a nonblocking “TeX wrapped this line. Shorten it or insert a line break.” only for a current keyed measurement with positive evidence and no error or `textMeasureIssue`. No source change, error state or export block.

**Tests**
- `lib/migrateProjectToV49.test.ts` (new), `lib/multisceneNormalize.test.ts`, `store/projectContentKey.store.test.ts` — defaults, upgrades, round trips, fingerprint and dirty state.
- `lib/axesPreviewRequest.test.ts`, `lib/axesCreatePlan.test.ts`, `lib/graphCreatePreview.test.ts` — per-axis semantics, family order and vector geometry.
- `lib/graphLiveValue.test.ts`, `lib/graphAnnotationLayout.test.ts`, `lib/textSearch.test.ts` — parameter semantics and protected placeholders.
- `lib/graphFieldDisplay.test.ts`, `lib/functionSeriesPreview.test.ts`, `lib/previewOffer.test.ts` (all new) — arrow math, index schedule and consent.
- `services/measureClient.test.ts`, `services/measureHooks.test.ts` — real response shapes via mocks, missing capability and preview races.

**Docs hand-back only** — give docs-keeper the v49 fields, UI copy and defaults for the coordinated post-stage-7 pass.

### Invariants at risk
- `lib/migrateLoadedItems.ts`, `lib/multisceneNormalize.ts`, `store/useSceneStore.ts`: do not bypass v48 ID preflight/cache cleanup for active or idle tabs or fragments. Existing projects look and play as before. No extra version for metadata, label syntax or consent.
- `App.tsx`, `store/useProjectScenesStore.ts`, `lib/projectContentKey.ts`, `services/measureHooks.ts`: Open applies the file's actual settings and establishes its clean baseline first. Declining neither changes settings nor starts a new class of requests; already enabled measurement without PNG stays as saved. Never switch servers silently.
- `lib/textMeasure.ts`, `services/measureClient.ts`: evidence belongs to the measured source and disappears with stale geometry. Unknown is not a warning. `lib/axesRasterPreview.ts` keeps graph anchors independent from crop bounds.
- `lib/graphMotion.ts`, `types/scene.ts`, `lib/functionSeriesPreview.ts`, `canvas/layers/graphFieldPreview.ts`: use the resolved eased or arc-mapped t, true per-n timing and unmodified streamlines. Maintain matching render and preview units; no timing or axis-domain edits.

### Test plan
- `lib/migrateProjectToV49.test.ts` → `migrateItemsToV49`, `lib/multisceneNormalize.test.ts` → `multisceneNormalize`: v47 → v48 → v49, v48 with `includeTip` true/false, partial overrides, idempotence, immutable input, existing cached measurements and unrelated items. Reopen v49 multi-scene JSON and `.mtproj`; import a fragment; graph references and non-default choices survive.
- `lib/axesPreviewRequest.test.ts` → `axesPreviewRequest`, `lib/axesCreatePlan.test.ts` → `axesCreatePlan`, `lib/graphCreatePreview.test.ts` → `buildAxesCreatePreviewSpec`: x/y rails, tips opposite, ticks off but numbers on, no residual at zero, labelled/nonuniform domains, stable legacy key, independent option changes. `services/measureClient.test.ts` → `previewAxes anchor contract`: old-server custom raster rejected, ordinary v1 accepted.
- `lib/graphLiveValue.test.ts` → `live value templates` / `TeX braces are not values`, `lib/graphAnnotationLayout.test.ts` → `graph annotation layout`, `lib/graphCreatePreview.test.ts` → `buildGraphDotPreviewSpec`, `lib/textSearch.test.ts` → `findMatches`: t distinct from x, y and scene time, repeated tokens, precision and negative zero, free/function invalidity, reversing/chained motion, hold, arc speed and protected template tokens.
- `lib/graphFieldDisplay.test.ts` → `direction-only arrows`: unequal axis scales, collinear vectors of unlike magnitude, perpendicular directions, zero/nonfinite vectors, unchanged colours and RK4 inputs. `lib/functionSeriesPreview.test.ts` → `functionSeriesIndexAt`: negative n through zero, both modes and display modes, nonzero start, overridden waits, exact boundaries, static accumulation and disabled series.
- `lib/previewOffer.test.ts` → `preview opt-in on Open`, `store/projectContentKey.store.test.ts` → `currentProjectContentKey`: both disabled flags independently and together, both on, accept/decline/dismiss, subsequent open, no offer on fragments or recovery. Only consent changes config and dirty state. Verify advisory metadata alone changes neither dirty nor video key, but rendering choices do.
- `services/measureClient.test.ts` → `measureLine`, `services/measureHooks.test.ts` → `staleTextLines`: true/false/null/absent/malformed evidence, stale edit and error, enable with cached geometry but no PNG, one refresh, stale response after opt-in, disabled settings respected. Never poll for missing evidence.

From `manim-timeline/`, set the variable before every test session:

```powershell
$env:PRACTICE_PROVIDER = 'disabled'
npx vitest run src/lib/migrateProjectToV48.test.ts src/lib/migrateProjectToV49.test.ts src/lib/multisceneNormalize.test.ts src/lib/projectFragment.test.ts src/lib/mtprojBundle.test.ts src/store/projectContentKey.store.test.ts src/store/useProjectScenesStore.test.ts
npx vitest run src/lib/axesPreviewRequest.test.ts src/lib/axesCreatePlan.test.ts src/lib/axesRasterPreview.test.ts src/lib/graphCreatePreview.test.ts src/lib/graphLiveValue.test.ts src/lib/graphAnnotationLayout.test.ts src/lib/graphMotion.test.ts src/lib/textSearch.test.ts src/lib/graphFieldDisplay.test.ts src/lib/functionSeriesPreview.test.ts src/lib/functionSeriesValidation.test.ts
npx vitest run src/lib/previewOffer.test.ts src/lib/textMeasure.test.ts src/services/measureClient.test.ts src/services/measureHooks.test.ts src/lib/theme.test.ts
npm run build
npm run test
npm run lint
npm run dev
```

Verifier plus ui-reviewer: report baseline lint separately; touched files clean. With stage 4 running locally, check the inspector with text, axes and plot, keyboard-only consent/dismissal and network activity before/after consent. Check real wrap vs intentional breaks and tall math, the fill hint, both rail orientations through Create → raster and offline fallback, moving labels and anisotropic arrows. Compare these same fixtures against stage 6 before release.

### Open questions

None blocking. There is no trustworthy file-origin marker: explicit project Open is the boundary, and an offer is never consent.

## Implementation notes (editor-dev)

All paths under `manim-timeline/src/`. Nothing outside the Touched files except the listed tests; no edits to `codegen/`, `lib/time.ts`, `agent/`, Python, `.gitignore`. No commit.

**Types, migration, store**
- `types/scene.ts`: `AxisVisibility = 'both' | 'x' | 'y'`; optional `AxesItem.axisVisibility`, `xTicks`, `yTicks`, `xTip`, `yTip`; `GraphFieldItem.directionOnly`; `GraphFunctionSeriesItem.showIndexLabel`; `MeasureResult.autoWrapped?: boolean | null`; `{t}` documented on `GraphDot.valueTemplate`.
- `lib/constants.ts`: `PROJECT_VERSION = 49` (one bump from 48).
- `lib/migrateProjectToV49.ts` (new) `migrateItemsToV49`: axes get `axisVisibility:'both'`, `xTicks/yTicks:true`; `xTip/yTip` stay absent (inherit `includeTip`); field `directionOnly:false`; series `showIndexLabel:false`. Copy-on-change, idempotent, text measures untouched (no `autoWrapped` stamped, previews kept). Wired in `lib/migrateLoadedItems.ts` after v48, before `dropStaleTextMeasures`.
- `store/factories.ts`: same defaults for new axes, fields, series.
- `lib/sceneFingerprint.ts`: `autoWrapped` added to `NOT_IN_VIDEO`. `projectContentKey` already skips `measure`.

**Shared graph logic (stage 6/7 consume these)**
- `lib/axesPreviewRequest.ts`: `resolveAxisDisplay(axes) → { x: AxisDisplay, y: AxisDisplay, custom }` with `AxisDisplay = { visible, ticks, tip, numbers, label }`. Hidden axis masks ticks/tip/numbers/label (stored values untouched); tip = `visible && (xTip ?? includeTip)`. `buildAxesPreviewRequestBody` adds `axis_visibility`, `x_ticks`, `y_ticks`, `x_tip`, `y_tip` **only when `custom`**, so ordinary bodies and visual keys are unchanged; `axesPreviewNeedsAxisOptions(body)`.
- `lib/axesCreatePlan.ts`: plan carries `display`; per axis: line slot (kept for a hidden axis = stage 4's invisible shaft), tip if that axis has one, ticks only if drawn, numbers at `manimAxisTickValues(range, thatAxisTip)` even with ticks off; hidden axis has no ticks/numbers/label slots.
- `lib/graphCreatePreview.ts`: hidden line not drawn; each axis's shaft length uses its own tip; number anchors from tick segments that exist whether or not ticks are drawn. Domain/overlay mapping unchanged. `buildGraphDotPreviewSpec` takes optional `parameter`.
- `lib/graphLiveValue.ts`: `LIVE_VALUE_KEYS` gains `'t'`; `LiveValues` type; `templateUsesParameter(template)`; `liveValueParameter(motion)` returns `GraphMotionResult.parameter` only for error-free `parameterKind === 't'`, else null (`?`).
- `lib/graphAnnotationLayout.ts`: optional `parameter` → `{t}`.
- `lib/textSearch.ts`: `LIVE_PLACEHOLDER` protects `{x}`, `{y}`, `{slope}`, `{t}` with inner spaces, not TeX arguments (`x^{t}`).
- `lib/graphFieldDisplay.ts` (new): `sigmoid`, `MANIM_ARROW_LENGTH_SCALE`, `manimArrowLengthScene` (moved from canvas, re-exported there), `GRAPH_FIELD_ZERO_VECTOR = 1e-9`, `graphFieldArrowLength(scaleX, scaleY) = manimArrowLengthScene(1) × min(scale)`, `graphFieldArrowDelta(field, v, scaleX, scaleY) → {dx, dy} | null` in scene units (y up). Direction-only normalizes the **displayed** direction (after scales); zero/nonfinite → null (skipped). Default vector and slope modes give the old numbers.
- `lib/functionSeriesPreview.ts`: `functionSeriesIndexAt(item, localSeconds)`, `functionSeriesIndexLabelText(n)` (`"n = k"`), `functionSeriesIndexLabelAnchor(axes)` (= `(xRange[1], yRange[1])`), constants `FUNCTION_SERIES_INDEX_LABEL_FONT_SIZE = 28`, `FUNCTION_SERIES_INDEX_LABEL_COLOR = '#f8fafc'`, `FUNCTION_SERIES_INDEX_LABEL_INSET = 0.15` (scene units, top-right ink edge inset). Uses `functionSeriesChildStartOffset`; static accumulation → last n from 0; null before start, with errors, bad expression or empty range. Also removed an unused eslint-disable in `compileFn`.

**Services and Open**
- `services/measureClient.ts`: `/measure` strict boolean `auto_wrapped` → `autoWrapped`, else null; request-time `measureKey` kept. `previewAxes`: when the body is custom, a PNG without `axis_options_applied === true` is rejected (`dataUrl`/`bounds` null, error "does not support per-axis display; using vector axes") so the correct vector rail draws. Contract checked against `measure_server.py` (lines 217, 296–328, 763).
- `lib/previewOffer.ts` (new): `previewOffKind`, `previewOffExplanation`, `previewOffReason(config, line)` (inspector), `measureDestinationLabel(url)` (no user/password/query/fragment), `previewOfferForOpen(loaded)` (only `kind === 'project'` with saved `enabled === false` or `includePreview === false`), `previewOfferPatch(offer, 'enable' | 'keepOff' | 'dismiss')` (only `enable` → `{enabled:true, includePreview:true}`, URL untouched).
- `App.tsx`: `handleLoad` clears any earlier offer, and after load + `markSaved` sets an offer (not for fragments, cancel or failed loads). `PreviewOfferBar` (inline, recovery-banner style, focus moves to it): **Enable previews**, **Keep off**, close button and Escape (= keep off). Shown only while the same file handle / Tauri path is open. Accept calls `setMeasureConfig` once; no auto-save, dirty tracking applies.
- `services/measureHooks.ts`: `measureResponseIsCurrent(current, key, requestUrl, config)` checks the **current** store config (enabled, same URL, key under current `includePreview`), so a slow pre-consent geometry-only answer cannot overwrite; refresh still via `staleTextLines` (no new queue).

**Canvas and inspector**
- `canvas/layers/GraphNode.tsx`: dot passes `parameter: liveValueParameter(motion)`; field arrows use `graphFieldArrowDelta` (colour from raw magnitude, streamlines untouched); one `n = k` `Text` inside the series' existing `GraphPlaybackWrap`, placed by `toLocal` at the anchor, `listening={false}`.
- `panels/AxesEditor.tsx`: "Axes shown" Segmented (Both / x axis only / y axis only) with a note; hidden axis's label, ticks and tip controls disabled but values kept; x/y ticks and x/y tip checkboxes; the shared **Tips** switch clears `xTip`/`yTip`; tip-shape controls show when any tip is drawn.
- `panels/GraphDotEditor.tsx`: hint lists `{t}` for parametric attachments; warning when `{t}` is used on a non-parametric dot (shows `?`).
- `panels/GraphFieldEditor.tsx`: vector-only **Equal-length arrows**. `panels/FunctionSeriesEditor.tsx`: **Show index**. `panels/GraphAreaEditor.tsx`: fill hint.
- `panels/LineEditor.tsx`: uses shared `previewOffReason`; "TeX wrapped this line. Shorten it or insert a line break." only when `autoWrapped === true`, no error, `measureKey === textMeasureSourceKey(item)` and `textMeasureIssue(item) === null`.

**Deviations**
- Free dots cannot follow parametric curves (graphMotion rejects it), so the editor's `{t}` check is simply `attachment.kind === 'parametric'`.
- Offer UI is a non-modal bar inside `App.tsx` (no dialog primitive exists; no new component file outside scope).
- Index label colour/size are my choice (near-white `#f8fafc`, font_size 28, inset 0.15); stage 6 should emit the same constants.

**Tests added/extended**: `migrateProjectToV49.test.ts`, `graphFieldDisplay.test.ts`, `functionSeriesPreview.test.ts`, `previewOffer.test.ts` (new); `axesPreviewRequest`, `axesCreatePlan`, `graphCreatePreview`, `graphLiveValue`, `graphAnnotationLayout`, `textSearch`, `measureClient`, `measureHooks`, `multisceneNormalize`, `projectContentKey.store`.

**Commands** (from `manim-timeline/`, `$env:PRACTICE_PROVIDER='disabled'`)
- Plan's three vitest sets (23 files together): `Test Files 23 passed (23)`, `Tests 213 passed (213)`.
- `npm run build`: tsc clean, `✓ built` (chunk-size warning only).
- `npm run test`: `Test Files 187 passed | 1 skipped (188)`, `Tests 1644 passed | 1 skipped (1645)`.
- `npm run lint`: `✖ 26 problems (23 errors, 3 warnings)`, all in untouched files (baseline 27; the removed one was in `functionSeriesPreview.ts`). `npx eslint` on every touched file: clean.

**Not done / for the verifier and ui-reviewer**
- `npm run dev` browser check not done: keyboard consent/dismissal, network before/after consent, rails through Create → raster with stage 4 running, offline fallback, fill hint, anisotropic arrows.
- No change to `useProjectScenesStore.ts` was needed.

**Hand-off to stage 6 (export) and stage 7 (Copilot)**
- Fields: `AxesItem.axisVisibility`, `xTicks`, `yTicks`, `xTip`, `yTip`; `GraphFieldItem.directionOnly`; `GraphFunctionSeriesItem.showIndexLabel`; `{t}` in `GraphDot.valueTemplate`; `MeasureResult.autoWrapped` (advisory only).
- Helpers: `resolveAxisDisplay`, `axesCreatePlan(...).display`, `graphFieldArrowLength`, `graphFieldArrowDelta`, `GRAPH_FIELD_ZERO_VECTOR`, `functionSeriesIndexAt`, `functionSeriesIndexLabelText`, `functionSeriesIndexLabelAnchor`, `FUNCTION_SERIES_INDEX_LABEL_*`, `templateUsesParameter`, `liveValueParameter`, `LIVE_VALUE_KEYS`.
- **Exporter gap (stage 6 must close before release):** the shared parser now accepts `{t}`, so `codegen/graphCodegen.ts:801` no longer rejects it, but the emitted `_graph_value_texts` (line ~955) only fills `x`, `y`, `slope`: a `{t}` template exports and then fails at render with `KeyError: 't'`. The error text at line 803 still says "use {x}, {y} or {slope}". The exporter also still uses `includeTip` only and ignores `axisVisibility`/ticks, `directionOnly` and `showIndexLabel`, so those choices show in the preview but not yet in the video. Out of my scope (`src/codegen` is codegen-dev only).
- `src/agent/validate.ts` keeps the new fields optional and does not emit them (stage 7).

### 2026-12-19 — ui-reviewer findings 1–9 applied (editor-dev)

1. **Offer tied to its load** (also the verifier's null-handle note): the offer now stores a `PreviewOfferSession` snapshot (`lib/previewOffer.ts`: `previewOfferSessionOf`, `previewOfferOutlived`) taken right after load + `markSaved`. `App.tsx` subscribes to `useProjectFileStore` and drops the offer when the handle or desktop path changes, or on a recovery restore (`markRecovered` sets `recoveredName`/empty saved key). This works when both handles are null too. Consent re-checks the session at click time. A successful project load (fallback picker included) clears any earlier offer explicitly. Tests: `previewOffer.test.ts` → `preview offer belongs to its load` (null-handle restore with and without a file name, saving keeps it, other handle/path ends it).
2. **Focus:** the bar remembers the previously focused element and gives focus back after any answer (only if focus was inside the bar), else to the header's Open button (`data-open-project`).
3. **Inspector advice:** "… To turn previews on, save first, then open the file again and choose Enable previews."
4. **Both tips:** the shared control is labelled "Both tips", checked when both stored tips are on, `indeterminate` (via ref) when they differ; click still sets `includeTip` and clears both overrides in one patch.
5. **Bar wording:** title "Previews are off in this file"; message "It turns the measure server off, so text has no preview. Enable previews sends the project's text and graphs to <address> to be typeset. Keep off leaves the file's settings as they are." (pictures-off variant: "It turns preview pictures off, so text has no preview picture. …").
6. **Focus ring:** `focus-visible:outline-2 focus-visible:outline-highlight focus-visible:-outline-offset-2`.
7. **Reuse:** the bar moved to `components/PreviewOfferBar.tsx` (**new file, deviation**: not in Touched files; requested by the review, sits next to RecoveryBanner/RemovedSceneBar). No shared notice-bar shell extracted (optional, would touch RecoveryBanner). **Cancelled Open:** the offer is now cleared only after an actual project load or fragment import, so cancelling the unsaved-changes confirm, the fragment prompt, or a failed load keeps it.
8. **Layering:** `lib/textMeasure.ts` → `textMeasureAutoWrapped(line)` (**deviation**: file was in the plan's invariants/test plan but not Touched files), used by `LineEditor`; stage 7 can reuse it. `lib/axesPreviewRequest.ts` → `axisVisibilityOf(axes)` and `storedAxisTip(axes, 'x' | 'y')`, used by `resolveAxisDisplay`, the request body and `AxesEditor`. Tests in `textMeasure.test.ts` (`textMeasureAutoWrapped`) and `axesPreviewRequest.test.ts`.
9. **Wording:** wrap warning "TeX broke this line because it is too wide. Shorten it, or press Enter where the break should go."; fill note only when `fillOpacity < 1`; "Colours still follow the true length".

Commands (from `manim-timeline/`, `PRACTICE_PROVIDER=disabled`):
- Plan's three vitest sets together: `Test Files 23 passed (23)`, `Tests 219 passed (219)`.
- `npm run build`: `✓ built` (tsc clean after removing an unused `useRef` import).
- `npm run test`: `Test Files 187 passed | 1 skipped (188)`, `Tests 1649 passed | 1 skipped (1650)`.
- `npm run lint`: `✖ 26 problems (23 errors, 3 warnings)`, unchanged, none in touched files; `npx eslint` on all touched/new files: exit 0.
- Still no browser run (`npm run dev`): keyboard path through the bar, focus return and the indeterminate checkbox are unverified in a real browser.

## Verification (verifier)

Run 2026-12-19 from `manim-timeline/`, `$env:PRACTICE_PROVIDER = 'disabled'` set in the same PowerShell command each time.

| Gate | Command | Result |
|---|---|---|
| Migration / project set | `npx vitest run src/lib/migrateProjectToV48.test.ts src/lib/migrateProjectToV49.test.ts src/lib/multisceneNormalize.test.ts src/lib/projectFragment.test.ts src/lib/mtprojBundle.test.ts src/store/projectContentKey.store.test.ts src/store/useProjectScenesStore.test.ts` | pass: `Test Files 7 passed (7)`, `Tests 67 passed (67)` |
| Graph logic set | `npx vitest run src/lib/axesPreviewRequest.test.ts … src/lib/functionSeriesValidation.test.ts` (11 files, as in Test plan) | pass: `Test Files 11 passed (11)`, `Tests 102 passed (102)` |
| Preview / measure set | `npx vitest run src/lib/previewOffer.test.ts src/lib/textMeasure.test.ts src/services/measureClient.test.ts src/services/measureHooks.test.ts src/lib/theme.test.ts` | pass: `Test Files 5 passed (5)`, `Tests 45 passed (45)` (sets total 23 files / 214 tests; notes said 213, immaterial) |
| Build | `npm run build` | pass: exit 0, `✓ built in 1.34s`; only the >500 kB chunk warning |
| Full suite | `npm run test` | pass: `Test Files 187 passed \| 1 skipped (188)`, `Tests 1644 passed \| 1 skipped (1645)` |
| Lint (repo) | `npm run lint` | exit 1 as baseline: `✖ 26 problems (23 errors, 3 warnings)`, none in touched files. Baseline 27 confirmed: `git show HEAD:…/functionSeriesPreview.ts \| npx eslint --stdin` → `1 problem … Unused eslint-disable directive` (line 43), now removed |
| Lint (touched) | `npx eslint <all 40 touched/new src files>` | pass: exit 0, no output |
| Forbidden areas | `git diff --stat HEAD -- manim-timeline/src/codegen manim-timeline/src/lib/time.ts manim-timeline/src/agent` | pass: empty |
| Timing sweep | n/a | not required: no codegen change |
| `npm run dev` browser check | not run | not done by the implementer or by me; left to ui-reviewer (see below) |

**Scope diff** (`git status --short`, `git diff --stat`): every changed or new file under `manim-timeline/src/` is in Touched files, or is a test listed there. The others are stage 4's verified server work (`measure_server.py`, `hebrew_math_line.py`, `hebrew_math_parser.py`, `test_parser.py`, `test_preview_axes.py`, `test_measure_wrap.py`), `.gitignore` (someone else's WIP) and the orchestrator's `docs/handoffs/2026-12-19-proof-feature-*.md`. All excluded as instructed.

- Out-of-scope changes found in the diff (files not in "Touched files"): **none**.

**Claims checked against the diff**
- v49 wiring: `constants.ts` `PROJECT_VERSION = 49` (one bump). `migrateLoadedItems.ts` adds `if (fileVersion < 49) migrated = migrateItemsToV49(migrated)` after v48 and before `dropStaleTextMeasures`. Fragments (`useSceneStore.ts:1890`) and multi-scene (`multisceneNormalize.ts:34,42`) go through the same `migrateItemsToCurrentVersion`. `migrateItemsToV49` is copy-on-change: axes return `it` when all three fields are set, and field/series return `it` when their toggle is set. `xTip`/`yTip` stay absent and measures are untouched. Covered by `migrateProjectToV49.test.ts` ("does not mutate input, is idempotent, copies only changed items", "never stamps a cached measurement as unwrapped…", "upgrades v47 and v48 items…"). **Confirmed.**
- `buildAxesPreviewRequestBody` unchanged for ordinary axes: `perAxis` is `{}` unless `resolveAxisDisplay(item).custom`. `custom` is false for both axes, ticks on and tips equal to `includeTip`, including a v48 file with `includeTip: false`. Test: "ordinary axes send no per-axis fields, so their key stays as before v49". **Confirmed.**
- `previewAxes` rejects a custom raster without `axis_options_applied === true` (`dataUrl`/`bounds` null, explanatory error), and an ordinary request doesn't need it. Tests: "rejects a custom-axes raster from a server that did not apply…", "accepts … with axis_options_applied, and an ordinary one without it". **Confirmed.**
- `measureResponseIsCurrent` checks the current store config: enabled, same URL as the request, and the key under the current `includePreview`. It now replaces the hook's captured `includePreview` in `save`. Tests: "drops a slow pre-consent (no picture) answer once previews are on", "drops answers for an edited or deleted line, another server, or disabled settings". **Confirmed.**
- Preview offer: `handleLoad` (the only open path in `App.tsx`; `openProjectFromDisk` serves JSON and `.mtproj`) clears any earlier offer once an outcome exists. It builds an offer only after load + `markSaved`, and only for `kind === 'project'` with saved `enabled === false` or `includePreview === false`. Fragments return before that, and failed loads throw before it. Only the `'enable'` answer yields a patch (`{enabled:true, includePreview:true}`, URL untouched), applied once with `setMeasureConfig`. `measureDestinationLabel` strips credentials, query and fragment. Tests in `previewOffer.test.ts` and `projectContentKey.store.test.ts` ("only consent … changes the settings"). **Confirmed.**
- `autoWrapped` only from a strict boolean; `NOT_IN_VIDEO` includes it; content key and fingerprint test present. **Confirmed.**
- Exporter gap: **described accurately.** `LIVE_VALUE_KEYS` now includes `'t'`, so `parseLiveValueTemplate` no longer reports `{t}` as unknown, and `codegen/graphCodegen.ts:802-803` no longer throws. Its message still says "use {x}, {y} or {slope}". The emitted helper at `graphCodegen.ts:954-957` builds `values = {"x": x, "y": y}` (+ `slope`) and indexes `values[part]`, so a `{t}` part raises `KeyError: 't'` at render. `includeTip` is still the only axes input to codegen (`graphCodegen.ts:100,120,148`). There are no references to `axisVisibility`, `directionOnly` or `showIndexLabel` under `src/codegen`.
- **The notes miss one effect, for stage 7.** `src/agent/validate.ts:2012-2014` uses the same shared parser, so the Copilot now silently accepts a `{t}` template. That template then hits the export `KeyError` above. The error text there still says "only {x}, {y} and {slope} are filled in". This is not a stage-5 defect (stage 5 may not touch `src/agent`). Stage 6 must close the codegen side and stage 7 the validator side before release.

**Not checked (for ui-reviewer)**
- `npm run dev` browser checks were not run: keyboard consent and dismissal, network before and after consent, x/y rails through Create → raster with stage 4 running, offline fallback, the fill hint, moving `{t}` labels, anisotropic arrows, and real wrap versus intentional breaks.
- An edge to look at: the offer bar is hidden by comparing the stored `handle`/`tauriPath` with the active ones. A project opened through a picker with no handle (`null`/`null`) keeps the bar visible after an action that leaves both `null`, such as a recovery restore. Consent is still explicit, so this is low risk, but it doesn't fully meet "only while the same file is open" (`App.tsx:570-573`).

- Claims in "Implementation notes" that could not be confirmed: the browser and keyboard behaviour of `PreviewOfferBar` and the inspector controls (no dev-server run). The vitest total in the notes was 213 tests, and I counted 214. Everything else was confirmed.

Verdict: **pass**. All named gates are green, touched files are lint-clean, there is no scope creep, and the forbidden areas are untouched. Status set to `reviewing` because the plan requests ui-reviewer. The `{t}` export/Copilot gap is a recorded release blocker for stages 6 and 7. It is not a stage-5 failure.

### 2026-12-19 — round 2: ui-reviewer findings 1–9 (verifier)

Same environment and exclusions as above (stage 4 server files, `.gitignore`, orchestrator handoffs).

| Gate | Command | Result |
|---|---|---|
| Migration / project set | same 7 files | pass: `Test Files 7 passed (7)`, `Tests 67 passed (67)` |
| Graph logic set | same 11 files | pass: `Test Files 11 passed (11)`, `Tests 103 passed (103)` |
| Preview / measure set | same 5 files | pass: `Test Files 5 passed (5)`, `Tests 49 passed (49)` (sets total 219, matching the note) |
| Build | `npm run build` | pass: exit 0, `✓ built in 1.33s`, no `error` lines |
| Full suite | `npm run test` | pass: `Test Files 187 passed \| 1 skipped (188)`, `Tests 1649 passed \| 1 skipped (1650)` |
| Lint (repo) | `npm run lint` | `✖ 26 problems (23 errors, 3 warnings)`, equal to baseline. Files reported: `functionSeriesValidation.ts`, `migrateProjectToV13.ts`, `migrateProjectToV19.ts`, `time.ts`, `MathSubobjectPicker.tsx`, `SegmentMapperModal.tsx`, `AudioClipEditPopup.tsx`, `BoundaryLabel.tsx`, `Timeline.tsx`. None is touched |
| Lint (touched) | `npx eslint` on all 43 changed/new `.ts`/`.tsx` under `src/` (from `git status --short -- src`) | pass: exit 0 |
| Forbidden areas | `git diff --stat HEAD -- src/codegen src/lib/time.ts src/agent` | pass: empty |

**Scope:** compared with round 1, the new files are `components/PreviewOfferBar.tsx` (new), `lib/textMeasure.ts` and `lib/textMeasure.test.ts`. Both deviations are declared in the editor-dev note (items 7 and 8) and were asked for by the ui-reviewer. `textMeasure.test.ts` is already in the plan's Test plan. I accept both. There is no other out-of-scope file.

**Offer session** (`lib/previewOffer.ts`, `App.tsx`):
- **Snapshot:** `previewOfferSessionOf` records handle, Tauri path, `recoveredName` and `savedContentKey`. App takes it right after `markSaved`, which sets `recoveredName: null` (`useProjectFileStore.ts:46`).
- **What ends the offer:** `previewOfferOutlived` is true when the handle or path differs, when `recoveredName` differs, or when the saved key becomes `''` from a non-empty value. `markRecovered` (`useProjectFileStore.ts:49-57`) sets handle and path to null, `savedContentKey: ''` and `recoveredName: fileName`. So a restore ends the offer even when both handles were null and `fileName` is null, through the `''` key rule. Saving to the same file only changes the key to another non-empty value, so the offer stays.
- **Subscription:** the App subscription (`useEffect` with `[]`, which returns the unsubscribe) uses a functional `setPreviewOffer`, so it never sees a stale offer.
- **Consent-time re-check:** `onAnswer` clears the offer, re-reads the store, and returns without a patch if the session has been outlived. Only after that does it apply `previewOfferPatch`.
- **Clearing:** the offer is cleared only after `importFragment(...)` or after `loadFromAnyDiskProject(...)`. A cancelled picker, a cancelled fragment prompt, a declined replacement confirm or a thrown load all leave it alone.
- **Tests:** `previewOffer.test.ts` → `preview offer belongs to its load` ("without file handles (fallback picker), a recovery restore ends the offer", "another file handle or desktop path ends the offer"). **Confirmed.**

**Focus** (`components/PreviewOfferBar.tsx`):
- On mount and on each new offer, it stores the previously focused element (not `body`, not inside the bar) and focuses the bar.
- `answer()` reads `hadFocus` before `onAnswer`. Only when focus was inside the bar does it refocus the stored element, if still connected, or else `fallbackFocus()`.
- `fallbackFocus` finds `[data-open-project]`. `Button` spreads `...rest` onto the DOM (`components/ui/Button.tsx:61,68`), so the attribute exists.
- Escape stops propagation and goes through the same `answer('dismiss')`.
- **Confirmed in code.** It hasn't been run in a browser.

**Axes helpers:**
- `axisVisibilityOf` and `storedAxisTip` produce exactly the values the round-1 inline expressions did.
- `perAxis` is still `{}` unless `resolveAxisDisplay(item).custom`, so ordinary request bodies and visual keys are unchanged.
- Tests: "ordinary axes send no per-axis fields, so their key stays as before v49" and the new "storedAxisTip: own setting, else includeTip, regardless of visibility". **Confirmed.**

**Findings 1–9:**

| # | Status | Evidence |
|---|---|---|
| 1 | addressed | Offer session above; it also covers my round-1 null-handle note |
| 2 | addressed | Focus above |
| 3 | addressed | `previewOffReason` now ends "To turn previews on, save first, then open the file again and choose Enable previews." |
| 4 | addressed | `AxesEditor`: "Both tips", `checked={xTipOn && yTipOn}`, `indeterminate` set through a ref in an effect on `bothTipsMixed`; one `set({ includeTip, xTip: undefined, yTip: undefined })` |
| 5 | addressed | Title "Previews are off in this file"; message "It turns … Enable previews sends the project's text and graphs to <addr> to be typeset. Keep off leaves the file's settings as they are." |
| 6 | addressed | `focus-visible:outline-2 focus-visible:outline-highlight focus-visible:-outline-offset-2` (`outline-none` removed) |
| 7 | addressed | Bar moved to `components/PreviewOfferBar.tsx`; clearing only after a real load or import. The optional shared notice-bar shell was not extracted, as stated |
| 8 | addressed | `textMeasureAutoWrapped` in `lib/textMeasure.ts` (key match, no error, no `textMeasureIssue`; tests in `describe('textMeasureAutoWrapped')`), used by `LineEditor`. `storedAxisTip`/`axisVisibilityOf` are used by `AxesEditor`, `resolveAxisDisplay` and the request body |
| 9 | addressed | Wrap text "TeX broke this line because it is too wide. Shorten it, or press Enter where the break should go."; fill note gated on `item.fillOpacity < 1`; "Colours still follow the true length" |

- Out-of-scope changes: none beyond the two declared, accepted deviations.
- Not confirmed: `npm run dev` was not run, so the browser keyboard path, focus return, the indeterminate checkbox, network before and after consent, and the axes rasters with stage 4 are still not checked live. The `{t}` export/Copilot release blocker from round 1 is unchanged, and correctly left to stages 6 and 7.

Verdict (round 2): **pass**. Status set to `reviewing`, because the plan requests ui-reviewer. A short re-review of the fixes is optional, ideally with a browser for the outstanding live checks. Otherwise the Orchestrator can advance.

## Review notes (manim-reviewer / ui-reviewer — optional)

Findings in severity order, each with file:line and a concrete fix suggestion.

### ui-reviewer (2026-12-19)

Scope: `git diff` of `App.tsx` and `panels/{AxesEditor,FunctionSeriesEditor,GraphAreaEditor,GraphDotEditor,GraphFieldEditor,LineEditor}.tsx`, plus `lib/previewOffer.ts`, which supplies the bar and inspector wording. I compared the bar with `components/RecoveryBanner.tsx` and `components/RemovedSceneBar.tsx`. **No browser check.** This session has no browser tool, so I did not start `npm run dev` or a measure server. The keyboard pass on the bar, network activity before and after consent, and the one-axis rails through Create → raster are still open for the verifier or someone with a browser.

**Release gate (not a defect in this diff):** the handoff says the exporter does not support the new choices yet. Axis visibility, ticks, per-axis tips, equal-length arrows and Show index appear in the preview but not in the video. A `{t}` label exports and then fails at render. Per the plan ("Do not release graph controls without exporter parity"), do not commit or release these controls before `2026-12-19-proof-feature-export.md` is verified.

1. **Medium: in browsers without the File System Access API, the offer can outlive its project.** `App.tsx:572` shows the bar while `previewOffer.handle === activeFileHandle && previewOffer.tauriPath === activeTauriPath`. Opening through the fallback `<input>` stores `null`/`null`, and so does a recovery restore (`markRecovered` clears both). In Firefox or Safari, if you open a previews-off file and then use **Restore** in the recovery banner, the bar stays up. **Enable previews** then sends a different project's content to the server. That is consent the user did not give for this project. **Fix:** tie the offer to the load itself rather than the file handle. For example, keep a load counter (or the `currentProjectContentKey()` taken right after `markSaved`) and hide the bar once it no longer matches. Or clear `previewOffer` when `restoreCopy` succeeds. Add a test for the null-handle case.

2. **Medium-low: focus is lost when the bar closes.** `App.tsx:133` moves focus to the bar, which is good. But every answer unmounts the bar while it holds focus, so focus drops to `<body>`, and a keyboard user has to tab in again from the top. RecoveryBanner has the same gap, but it never takes focus in the first place. **Fix:** remember `document.activeElement` before focusing the bar, and give focus back to it after `onAnswer`. If it is gone, use the header's Open button.

3. **Medium-low: the inspector note's fix can lose work.** `lib/previewOffer.ts:41` says "To turn previews on, open the project file again and choose Enable previews." After edits, reopening asks "drops them". After a recovery restore, the file on disk is not the project on screen. **Fix:** `Save first, then open the file again and choose Enable previews.` Or say both: `…open the file again (save your changes first) and choose Enable previews.`

4. **Low-medium: the shared Tips checkbox can disagree with what is drawn.** At `panels/AxesEditor.tsx:312`, after "x tip" is turned on with Tips off, Tips stays unchecked while a tip is drawn and the tip-shape controls show. **Fix:** label it `Both tips` and check it when `xTipOn && yTipOn`. Set `indeterminate` through a ref when the two differ. The click behaviour stays the same: set both and clear the overrides, which is still one undo step.

5. **Low: the bar's wording repeats itself and ends oddly.** `lib/previewOffer.ts:90-94` plus the title gives "Previews are off in this project. This project turns the measure server off… Keep them off to open the project as saved." The project is already open, and "this project" appears twice. Suggested:
   - **Title:** `Previews are off in this file`
   - **Message:** `It turns the measure server off, so text has no preview. Enable previews sends the project's text and graphs to <address> to be typeset. Keep off leaves the file's settings as they are.`

   The previews-off variant follows the same pattern.

6. **Low: the bar's focus ring does not match the system.** `App.tsx:147` uses `outline-none focus-visible:ring-1 focus-visible:ring-highlight`. The skill asks for `focus-visible:outline-2 focus-visible:outline-highlight focus-visible:outline-offset-1`. Use those; `-outline-offset-2` keeps the ring inside the bar's edge.

7. **Low: reuse.**
   - `PreviewOfferBar` (`App.tsx:117-164`) copies RecoveryBanner's markup inline, and a third bar now repeats the same classes. Move it to `components/PreviewOfferBar.tsx` next to the other two. Optionally pull out one shared notice-bar shell (dot, text, actions, close button).
   - `App.tsx:447` clears an earlier offer before the unsaved-changes confirm and the fragment time-mode prompt. Cancelling either one drops a still-valid offer for the project that stays open. Clear it only once a replacement load or fragment import has actually happened.

8. **Low: layering.**
   - `panels/LineEditor.tsx:162-166` decides "wrapped and current" in the component. Move it to `lib/textMeasure.ts` as `textMeasureAutoWrapped(line)`, so stage 7's Copilot check can use the same rule.
   - `panels/AxesEditor.tsx:66-69` repeats the visibility and tip fallback that `resolveAxisDisplay` already applies. Have the lib return the stored per-axis tip, or export a `storedAxisTip(axes, 'x')` helper.

9. **Low: wording.**
   - `panels/LineEditor.tsx:298`: "insert a line break" does not say how, though the field's own hint says Enter starts a new line. Suggested: `TeX broke this line because it is too wide. Shorten it, or press Enter where the break should go.`
   - `panels/GraphAreaEditor.tsx:367-370`: the fill note always shows, even at opacity 1, where it does not apply. Show it only when `fillOpacity < 1`.
   - `panels/GraphFieldEditor.tsx:142`: "Colours still follow the true size" would read better as "true length".

**Checked and fine**
- **Reuse:** the bar uses `Button`, `IconButton` and `CloseIcon` in the same order and variants as RecoveryBanner. **Enable previews** is a `line` button, not a second primary, and the close button's label says it keeps previews off. The visibility selector reuses `Segmented` with an `aria-label`. The new checkboxes follow each file's local style (`accent-highlight` in Axes and Field, `rounded-ctl border-rule` in FunctionSeries), which the skill allows for codemod-converted editors.
- **Chalkboard:** only tokens are used: `bg-raised`, `border-rule`, `bg-warn` dot, `text-chalk-dim`/`text-chalk-faint` for hints, `text-warn` for warnings. No `slate-`/`blue-`, raw hex, sizes under 11px or uppercase. Disabled per-axis controls dim (`text-chalk-faint`, `disabled:opacity-50`) and keep their values.
- **Bar keyboard:** focus moves in with `tabIndex={-1}` and `role="region"` plus an `aria-label`. Escape from anywhere inside it, buttons included, means dismiss, which `previewOfferPatch` treats as keep off, and it stops propagation. No window capture handler in App reacts to Escape. Only **Enable previews** returns a patch, applied once through `setMeasureConfig` with the URL kept. The address shown has no user name, password, query or fragment.
- **Undo:** each new toggle (axes shown, x/y ticks, x/y tips, Equal-length arrows, Show index) is a single `updateItem`, so one undo step. The shared Tips switch writes `includeTip` and clears `xTip`/`yTip` in one patch. `measureConfig` is not in `historySnapshot`, so consent is not undoable content, and the offer bar's state is outside the store. Enabling makes the project dirty through `projectContentKey`, as the plan intends.
- **Hebrew/RTL:** the `{t}` hint and warning in `GraphDotEditor.tsx:235-243` sit in the Labels panel's `dir="rtl"` container, match its existing Hebrew wording, and lay out correctly (the leading `{t}` goes right, `f(x) = {y}` stays an LTR run). The template input stays `dir="ltr"`. The bar's English text is `dir="ltr"`.
- **Layering:**
  - **Bar and inspector:** eligibility, wording, patch and address cleaning live in `lib/previewOffer.ts`, and both the bar and the inspector use them.
  - **Axes:** visibility comes from `resolveAxisDisplay`, and the `{t}` check uses `templateUsesParameter`.
  - **Canvas:** arrow and index maths stay in `lib/`.
- **Wording that is fine as is:** the hidden-axis note (range still places plots; settings kept), the ticks tooltip (numbers stay at the tick places), the Show index note (no timing change) and the Equal-length note (colours and stream lines unchanged, zero vectors left out) are plain and accurate.

## Docs delta (docs-keeper)

- README sections touched, `*Last updated:*` trailer extended: yes. Project file format (Version 49), Scene items (axes display options, dot `{t}`, equal-length arrows, series index, fill hint), Measure server (preview opt-in bar, wrap warning), Preview bullet (easing now matches Manim; three differences listed), Troubleshooting; trailer.
- ARCHITECTURE.md touched: no for this stage (Copilot changes are in the stage 7 handoff).
- idea.md item closed or updated: none.
- Not documented as verified: the browser checks (keyboard path through the offer bar, focus return, network before/after consent, rails through Create) were never run.
