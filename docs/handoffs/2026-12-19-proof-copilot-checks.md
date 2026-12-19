---
slug: proof-copilot-checks
created: 2026-12-19
status: done
owner_role: copilot-dev
next_tool: any
source: user request — proof-scene checks, Picard §d1/8, autonomous §d8 and 2026-12-18/19 Copilot follow-ups
---

<!--
Copy this file to docs/handoffs/<created>-<slug>.md.
Each role appends ONLY its own section. Never edit a section written by an earlier role;
add a dated note under your own section instead. Update the frontmatter `status`,
`owner_role`, and `next_tool` when you hand off.
-->

## Plan (architect)

### Goal
Prove that a pinned line survives Approve, report the padded edges of a measured pinned summary in `inspect_scene`, surface the editor's Hebrew warnings in `review_scene`, and tell both providers where `lineStyle` actually works. **3 of 3:** after `2026-12-19-proof-project-validation.md` and `2026-12-19-proof-export-fixes.md` are verified, use the settled shared helpers and placement-safe duration calculation read-only.

### Non-goals
- No live providers, keys, paid practice, renders, new actions, model-writable cache data, project format changes, new graph controls, layout collision policy, automatic source rewriting or R14/R25 changes. Do not rework Approve unless the new test demonstrates a failure; report that separately.
- No edits outside `src/agent/` by this implementer. Leave the external lessons and scenes read-only; never stage or edit the user's `.gitignore`. No commit.

### Touched files

Under `manim-timeline/src/agent/`. Load `copilot-add-kind`. Start with the missing store regression.

**Approval and schemas**
- `commit.test.ts` — exercise `validateAgentResponse` → `commitActions` → real `useSceneStore` for pinned CREATE, an edit preserving the pin and explicit unpin. The existing `validate.test.ts` cases end before the store write.
- `schemaFragments.ts` — correct the single `SHAPE_PROPERTIES.lineStyle` description: top-level for `shape`, `graphPlot`, `graphCurve`; for `graphFunctionSeries`, use `defaults.lineStyle` or `perN[n].lineStyle`, **not** a new top-level series field. Keep the enum/default and shared spreads.
- `providers/schema.test.ts` — assert the same description and enum on canonical and Gemini CREATE and UPDATE, retaining the flat-schema guard.

**Draft and inspection**
- `loop/draft.ts` — use stage 1's `textMeasureSourceKey` for the draft measure cache, and treat a positive `textMeasureIssue` as unmeasured in the virtual scene before checking the cache. Keep the base snapshot immutable. A newly measured draft result must replace both sets of boxes without an old preview.
- `textDraft.ts` — keep `mergeTextLineUpdate`'s source reconciliation and clear stale draft geometry when a typesetting change, including a bold/italic-only edit, invalidates it. Reuse the shared check/clearing logic; positioning, waits or colour alone must not discard good geometry.
- `loop/inspect.ts` — the `surroundingRect` branch currently sets only `pinned` and returns for lack of `posSteps`. For an active, all-pinned, same-frame whole-line summary with measured targets, add per-time `bounds: {left, right, bottom, top}`, `center`, `size`, `inCamera` and `outside` as appropriate. Use `surroundPreviewBBoxManim` over the full draft with no selection: union including scaled ink offsets and `buff` once. Mirror `SceneCanvas.tsx`: first target's home-frame offset plus the rectangle's own preview translation, then `screenPinMapping` for the sampled camera. Transform both edges so zoom scales padding too. Round only on output. Keep pin status but omit unverifiable bounds for missing/unmeasured/hidden targets, unsupported partial highlights or inactive windows; give a short note when measurement is missing. Do not pass a rectangle to ordinary `getItemBBox` (zero size).
- `loop/review.ts` — consume stage 1's `findRtlTextRisks` alongside `findBackwardArrows`, reporting `splitFormula` and `digitComma` with the affected line ID, advice and existing finding limits. Keep the geometry/overlap pass and export diagnostics intact.
- `loop/tools.ts` — briefly describe measured pinned-box bounds and direction warnings in the existing tool descriptions; keep the tools, inputs and limits unchanged.

**Tests**
- `loop/teachRecipes.test.ts` — extend the real draft/inspect fixtures for measured clearance, pan/zoom, cache refresh and honest missing-data behaviour.
- `loop/review.test.ts` — warnings through `review_scene` and a bad placement order reaching `exportError` rather than aborting review.

**Docs hand-back only** — after final verification, docs-keeper does **one** coordinated update for all three plans: `manim-timeline/README.md` (including AI Copilot and `*Last updated:*`) and `manim-timeline/src/agent/ARCHITECTURE.md` §§5.2, 7.0a, 12b as applicable. No parallel README writers.

### Invariants at risk
- `commit.ts` and `store/useSceneStore.ts`: fresh `getState()` per action, populated segments on CREATE, `setTextLineSource` on raw edits and one undo entry per approved batch. `validate.ts` normalizes false to an explicit `undefined` update; do not JSON-round-trip it away. Rectangles inherit pinning; no stored pin on the rectangle.
- `schemaFragments.ts`, `types.ts`, `providers/gemini.ts` and `validate.ts`: shared declarations, flat Gemini, unchanged validation and nested series defaults/overrides. `types.ts` / `serialize.ts` already exclude measurement data from the model.
- `loop/draft.ts`, `loop/inspect.ts`, `lib/surroundCanvasPreview.ts`, `lib/screenPins.ts` and `canvas/SceneCanvas.tsx`: no fabricated size from placeholders; `pinned` only if all targets qualify. Use the frame of the targets, not the current active tab or selected item. Do not double-apply camera movement. Keep visibility, morph hiding, measured `textOverlaps`, 8-time / 30-item limits and the existing outside tolerance.
- `loop/review.ts`, `loop/tools.ts` and `lib/textDirectionLint.ts`: review is read-only, advisory findings are not export failures, errors use the existing envelope, and no extra provider calls or render budget are needed.

### Test plan
- `commit.test.ts` → `commitActions — textLine screen pins`: validate and commit a pinned CREATE with empty segments; verify parsed text, `pinnedToScreen: true` and inherited box pin in fresh store state. Edit raw without changing pin, then commit a separately validated false UPDATE. Check unpin and one Undo restores the line's pin and inheritance. Cover same-batch CREATE → UPDATE as supported by loop validation. No mocked setter.
- `providers/schema.test.ts` → `graph motion provider schema parity`: compare `lineStyle` at all four paths, all three options, graph kinds and both nested series paths; preserve existing Gemini keyword checks.
- `loop/teachRecipes.test.ts` → `Whole proof (R25)`: use the existing 2- and 5-unit widths, 0.6 height and 0.22 padding. Assert returned right edge relative to camera ≈ −1.591 and bottom 1.88 after the pan, plus left/top, centre, size and camera status. Retain the independent target-edge calculation as an oracle. Request just the box, include nonzero ink offsets, half-width zoom, mixed pins, before appearance, after exit and an unavailable measure. Test a same-count keyed edit and a style-only edit remeasured once, a position-only edit reusing geometry, and no mutation of the real scene.
- `loop/review.test.ts` → `review_scene`: the Hebrew split inequality and digit-comma examples each produce an actionable finding on the right ID. Intact inequality, wrapped ordinary split factors and LTR formula produce none; existing backward-arrow and clean-scene assertions pass. A forward `next_to` reports an export problem while `inspect_scene` still returns the scene length.

From `manim-timeline/`, set the environment variable before **every** test session; `practice/practice.run.test.ts` otherwise auto-selects existing paid keys:

```powershell
$env:PRACTICE_PROVIDER = 'disabled'
npx vitest run src/agent/commit.test.ts src/agent/validate.test.ts src/agent/providers/schema.test.ts src/agent/loop/teachRecipes.test.ts src/agent/loop/review.test.ts src/agent/loop/runAgentLoop.test.ts src/agent/practice/practice.test.ts src/lib/screenPins.test.ts src/lib/surroundCanvasPreview.test.ts src/codegen/screenPinsCodegen.test.ts
npx vitest run src/agent
npm run build
npm run test
npm run lint
npx eslint src/agent/commit.test.ts src/agent/schemaFragments.ts src/agent/providers/schema.test.ts src/agent/loop/draft.ts src/agent/textDraft.ts src/agent/loop/inspect.ts src/agent/loop/review.ts src/agent/loop/tools.ts src/agent/loop/teachRecipes.test.ts src/agent/loop/review.test.ts
```

Verifier: record pre-existing lint separately; touched files clean. Offline only, no `npm run practice` or claims about live model output.

### Open questions

None blocking. Reporting measured edges does not decide when to flag collisions with the padded area.

## Implementation notes (<owner_role>)

- What changed, per file.
- Deviations from the plan and why.
- Commands run and their result (paste short excerpts, not full logs).
- Anything left undone and why.

### copilot-dev, 2026-12-19

Stage 3 of 3. I used stage 1's `findRtlTextRisks`, `textMeasureSourceKey`, `textMeasureIssue` and `withoutTextMeasure`, and stage 2's placement-independent duration, read-only. I edited only the ten planned `src/agent/` files. Nothing is staged or committed. ` M .gitignore` and the stage 1 and 2 files are untouched.

**Approve (`commit.test.ts`, new `commitActions — textLine screen pins`).** Three tests run the real path `validateAgentResponse` → `commitActions` → `useSceneStore`, with no mocked setter:
- A pinned CREATE with `segments: []` gives parsed segments, `pinnedToScreen: true`, and a box that inherits the pin without storing one itself.
- A raw edit keeps the pin. A separately validated `false` normalises to an explicit `pinnedToScreen: undefined` key, unpins the line and its box in one undo step, and one Undo restores both.
- A same-batch CREATE → UPDATE (`allowStyleAfterCreate`) keeps the pin and the colour, in one undo entry.

All three passed on the first run, so Approve needed no change and `commit.ts` is untouched.

**Schema.** `schemaFragments.ts` changes only the description of `SHAPE_PROPERTIES.lineStyle`: it is top-level for `"shape"` (outline), `"graphPlot"` and `"graphCurve"`. A graphFunctionSeries has no top-level field and uses `defaults.lineStyle` or `perN[n].lineStyle`. The enum, default and shared spreads are unchanged. `providers/schema.test.ts` → `graph motion provider schema parity` asserts:
- an identical declaration at all four paths (canonical and Gemini, CREATE and UPDATE), with the three options, the three kinds and both nested series paths;
- Gemini's nested `defaults.lineStyle` uses the same enum, and its `perN` description names `lineStyle`;
- the flat-keyword guard still holds.

The canonical schema declares no nested series `defaults`/`perN` (it uses `additionalProperties: true`), and I added none, since `types.ts` and `gemini.ts` are out of scope.

**Draft geometry**
- `textDraft.ts`: `mergeTextLineUpdate` keeps its reconciliation. It now decides staleness by comparing `textMeasureSourceKey` before and after the merge, and clears with `withoutTextMeasure`. A bold/italic-only change (or any change to source, direction, font or size) drops measure, boxes, preview and error. Position, timing, waits, colour, or re-sending the same `raw` keep the geometry. The old rule cleared whenever `raw` or `font` was merely present in the patch, and missed bold/italic.
- `loop/draft.ts`: the private `measureKey` is replaced by `textMeasureSourceKey`. In `scene()`, a line with a positive `textMeasureIssue` is treated as unmeasured, then the cache is checked. A draft result sets `measure` (stamped with its key), `segmentMeasures` and `mathChildMeasures` from that one result, and clears `previewDataUrl` and `measureError`. Only copies are made; the base snapshot is never written.

**Inspect (`loop/inspect.ts`).** A surroundingRect that is all-pinned, has whole-line text targets on one frame, and has no segment, cell or strike highlight now reports per time, while on screen:
- `bounds {left, right, bottom, top}`, `center`, `size`, and `inCamera`/`outside` (same 0.02 tolerance).

It mirrors `SceneCanvas.tsx`:
- `surroundPreviewBBoxManim(item, draftScene, time, new Set())` gives the union with ink offsets and `buff` once;
- plus the first target's frame centre and the box's own `targetAnimPreviewAccum`;
- then `screenPinMapping` for the sampled camera, applied to both edges so zoom scales the padding;
- rounding only on output.

`pinned` is still reported as before. Bounds are left out for mixed pins, partial highlights, before the box appears, after its exit, and for unmeasured targets. Unmeasured targets also get a facts-level note `not measured yet (<ids>): no bounds for the box`. I never pass a rectangle to `getItemBBox`.

**Review (`loop/review.ts`).** New finding kinds `splitFormula` and `digitComma` come from `findRtlTextRisks`, next to `findBackwardArrows`. There is one finding per kind per line, with the line ID and stage 1's advice, plus `(N more like it in this line)` when there are more. The existing `MAX_FINDINGS` cap applies. Geometry, overlap and the export pass are unchanged.

**Tools (`loop/tools.ts`).** Only two descriptions changed:
- `inspect_scene` now mentions the pinned box's bounds once its lines are measured;
- `review_scene` now lists the right-to-left warnings.

Names, inputs and limits are unchanged.

**Tests**
- `loop/review.test.ts`:
  - The Hebrew split inequality, the digit comma (`“1,”`) and a split inequality inside `\en{…}` each produce one actionable finding on the right ID. An intact inequality, wrapped ordinary split factors and an LTR formula line produce none.
  - A 0–2 s line placed `next_to` a 5–7 s line gives `exportError` naming both lines with "cycle", while `reviewScene`, `inspect_scene` (`sceneDurationSec` 7) and the `review_scene` tool all finish.
  - The existing backward-arrow and clean-scene tests are unchanged.
- `loop/teachRecipes.test.ts` → `Whole proof (R25)`:
  - **The post-pan test now also checks the box's own row**, against the independent target-edge oracle: right edge relative to the camera −1.591, bottom 1.88, left −7.031, top 3.52, centre, size, pinned and in camera.
  - **Pinned box bounds:**
    - Requesting just the box, with nonzero ink offsets on both lines and a half-width region zoom (k ≈ 0.5), matches the oracle built from the target rows plus k × ink offset and k × 0.22. In screen terms it lands at the home-frame position. The −0.2 ink offset pushes the padded box past the left edge, and the test asserts this is reported (`inCamera: false`, `outside: ['left']`).
    - Mixed pins give no pin and no bounds. Before the box appears and after its exit there are no bounds. An unmeasured target (measure returns null) gives the note, no bounds or size, and pin still true.
  - **Draft text geometry:**
    - A same-count source edit is measured once (a second inspect does not ask again), gets the new boxes and key, drops the old preview, and leaves the base item deep-equal and identical.
    - A position edit and a same-`raw` colour edit reuse the geometry and the preview with zero measure calls. A bold-only edit is measured exactly once.
    - A base line keyed for another source shows as "not measured" and is remeasured once.

**Gates** (from `manim-timeline/`, `$env:PRACTICE_PROVIDER = 'disabled'` before each session)

| Gate | Result |
|---|---|
| Plan's targeted vitest list (10 files) | 244 passed |
| `npx vitest run src/agent` | 34 files, 360 passed |
| `npm run build` | `✓ built` (only the existing chunk-size warning) |
| `npm run test` | 183 passed / 1 skipped files; 1585 passed / 1 skipped tests |
| `npx eslint` on the 10 touched files | exit 0 |
| `npm run lint` | 27 problems (23 errors, 4 warnings), the same baseline as before, none in touched files |

No `npm run practice`, live model, server or render.

**Encoding.** I did no PowerShell byte work. A Node scan with explicit UTF-8 (strict decode, compared with `git show HEAD:`) over all 10 touched files finds no mojibake, U+FFFD or BOM, and no lost non-ASCII characters. My import edit had left one bare LF in CRLF `inspect.ts`. I normalised it with a Node UTF-8 rewrite guarded by "content without CR is unchanged", and the file is now uniform CRLF. `git diff --numstat` is identical with and without `--ignore-cr-at-eol`, so no line-ending churn would be committed.

**Deviations / notes**
- None in scope. Approve did not need rework.
- A bold-only UPDATE without `raw` depends on the validator accepting a segments-only patch. The tests use the supported `raw` + `segments` form; the merge rule handles both.
- For docs-keeper, in the single coordinated pass: the README AI Copilot section and ARCHITECTURE §§5.2 (draft measure cache by source key), 7.0a (inspect pinned-box bounds) and 12b (review warnings).

## Verification (verifier)

2026-12-19. Run from `manim-timeline/` with `$env:PRACTICE_PROVIDER = 'disabled'` set at the start of every test session. Offline only: no practice run, provider, server or render. Nothing was staged or committed.

| Gate | Command | Result |
|---|---|---|
| Targeted vitest (10 files) | plan's `npx vitest run src/agent/commit.test.ts … src/codegen/screenPinsCodegen.test.ts` | **pass**: `Test Files 10 passed (10)`, `Tests 244 passed (244)` |
| Copilot suite | `npx vitest run src/agent` | **pass**: `Test Files 34 passed (34)`, `Tests 360 passed (360)` |
| Build | `npm run build` | **pass**: exit 0, `✓ built in 1.09s` |
| Full tests | `npm run test` | **pass**: `183 passed \| 1 skipped (184)` files, `1585 passed \| 1 skipped (1586)` tests |
| ESLint, 10 touched files | plan's `npx eslint src/agent/commit.test.ts … src/agent/loop/review.test.ts` | **pass**: exit 0 |
| `npm run lint` (baseline) | `npx eslint . -f json` | 23 errors / 4 warnings in the same 10 untouched files (`functionSeriesPreview`, `functionSeriesValidation`, `migrateProjectToV13/V19`, `time`, `MathSubobjectPicker`, `SegmentMapperModal`, `AudioClipEditPopup`, `BoundaryLabel`, `Timeline`). `git diff --name-only HEAD` on them plus `eslint.config.js` is empty |
| Encoding, byte-wise vs HEAD | Each of the 10 files: strict UTF-8 decode (throws on invalid), a regex for `U+00E2 U+20AC` / `U+00C3,U+00C2`+continuation / `U+FFFD` (self-test 1 hit), BOM, C0 controls. Non-ASCII multiset compared with `git show HEAD:…` | **pass**: 0 mojibake, 0 BOM, 0 controls. No file lost a non-ASCII character. Additions are only intended test text: Hebrew in `commit.test.ts` and `review.test.ts` (plus `“ ” ־` in the digit-comma/maqaf strings), and `−` (U+2212) in two `teachRecipes.test.ts` comments |
| Line endings | `git ls-files --eol`, `git diff --numstat` with and without `--ignore-cr-at-eol` | **pass**: all 10 are `i/lf` in HEAD, the numstat is identical either way (no line-ending churn would be committed), and each working copy is uniform (`draft`, `inspect`, `review`, `review.test`, `tools`, `schemaFragments`: CRLF; `commit.test`, `teachRecipes.test`, `schema.test`, `textDraft`: LF). `inspect.ts` has 437 CRLF and 0 bare LF, confirming the implementer's normalisation |

Checks requested by the Orchestrator:
- **Scope:** `git diff --stat -- manim-timeline/src/agent` lists exactly the 10 planned files (454+/34−). `commit.ts`, `types.ts`, `gemini.ts` and `validate.ts` are untouched. All other entries are stage 1/2's verified files, the planning handoffs and ` M .gitignore`. No out-of-scope file.
- **`lineStyle` parity:**
  - The only schema change is the description of the single `SHAPE_PROPERTIES.lineStyle`. Enum `['solid','dashed','dotted']` and the default are kept, and it is still spread into both providers.
  - `providers/schema.test.ts` › `declares lineStyle once, identically…` asserts `toEqual` across canonical CREATE/UPDATE and Gemini item/updates. It checks that the description names `"shape"`, `"graphPlot"` and `"graphCurve"`, says series have no top-level field, and points to `defaults.lineStyle` / `perN[n].lineStyle`. It also checks that Gemini's nested `defaults.lineStyle` enum is equal and that the flat-keyword guard still holds. It passes.
  - Canonical has no nested series declaration (`additionalProperties: true`), as noted. That is out of scope.
- **Pinned-box bounds match the canvas math:**
  - `inspect.ts` `pinnedSummaryBounds` does `surroundPreviewBBoxManim(item, scene, time, new Set())`, adds the first target's frame centre and `targetAnimPreviewAccum(item.id)`, then applies `screenPinMapping(fc, cameraPoseAtTime(...))` as `scale·p + d` to both edges.
  - The canvas does the same: `SceneCanvas.tsx:573-589` (`surroundPreviewBBoxManim` + `taSr` + `frameOffsetForItem(firstTarget)`), then `screenPinFor` `:336-341` (`screenPinMapping(frameOffsetForItem(first target), effectiveCameraPose)`), and `screenPins.ts:29-36` defines `p ↦ scale·p + (dx,dy)`.
  - Padding scales with zoom because both edges go through the mapping. Bounds are emitted only when all targets are pinned, whole-line and on one frame (no segment, cell or strike), the box is on screen and every target is measured. Otherwise `pinned` is kept and a `not measured yet (…)` note is given.
  - A rectangle never goes through `getItemBBox`. Tests cover the oracle (−1.591 / 1.88 / −7.031 / 3.52), a k≈0.5 zoom with ink offsets (`outside: ['left']`), mixed pins, before appearance, after exit and an unmeasured target. They pass.
- **The draft cache never mutates the real snapshot:**
  - `virtualStateAfter` starts from `new Map(currentItems)` (`validate.ts:2087`), and `mergeTextLineUpdate` returns spreads.
  - `withDraftMeasure` returns `item` unchanged or a new object (`withoutTextMeasure` copies, and the draft result is `{...line, measure: {...measure, measureKey}}`).
  - `scene.set` writes only into that copied Map, and there is no in-place assignment on items.
  - The test (`teachRecipes.test.ts:384-398`) compares `structuredClone(base)` before and after with `toEqual`, and checks that `s.base.items.get('L')` is the identical object. It passes.
- **`review_scene` uses stage 1's function, not a copy:**
  - `review.ts` imports `findRtlTextRisks` from `@/lib/textDirectionLint`. Per line it filters by `kind` and pushes `mine[0].message` verbatim, plus a count suffix. There is no regex or segmentation logic of its own.
  - The `MAX_FINDINGS` cap is unchanged, and geometry, overlap and export passes are untouched.
  - Tests cover the Hebrew split inequality, the digit comma, a wrapped inequality, no finding for intact / wrapped-factor / LTR lines, and a forward `next_to` that gives `exportError` while review and `inspect_scene` (duration 7) finish. They pass.
- **`textDraft.ts`:** staleness is now `textMeasureSourceKey(next) !== textMeasureSourceKey(existing)` → `withoutTextMeasure`. A bold/italic-only change drops the geometry; position, timing, colour and same-`raw` edits keep it (tested, with zero or one measure call as stated).

- Out-of-scope changes found in the diff (files not in "Touched files"): none.
- Claims in "Implementation notes" that could not be confirmed:
  - That the three `commit.test.ts` cases passed on their *first* run, so Approve needed no change. I see only the current passing state, plus the fact that `commit.ts` has no diff.
  - The implementer's own Node scan. I did my own byte-wise check instead (above).
- Observation (not blocking): for a first target **without** `frameId`, the canvas resolves `frameCenterById(frames, undefined)`, which gives `frames[0]`. Inspect uses `startFrameId`, consistent with its existing `placedBox` (`inspect.ts:75`). The two differ only if a project's start frame is not `frames[0]`.

Verdict: **pass**. `status → docs`. All three stages (`proof-project-validation`, `proof-export-fixes`, `proof-copilot-checks`) are now verified. docs-keeper can do the single coordinated README / ARCHITECTURE pass once manim-reviewer closes stage 2's `reviewing` re-check.

## Review notes (manim-reviewer / ui-reviewer — optional)

Findings in severity order, each with file:line and a concrete fix suggestion.

## Docs delta (docs-keeper)

- README sections touched, `*Last updated:*` trailer extended: yes. AI Copilot (new bullet "Approve, inspection and review checks"), trailer "Proof-scene fixes"; verified totals 360 agent tests, 1,585 app tests.
- ARCHITECTURE.md touched: yes. §5.2 (pin survives Approve, draft measure cache by source key), §7.0a (pinned-box bounds in `inspect_scene`, `splitFormula` / `digitComma` in `review_scene`), §12b (keyed measuring, tool descriptions, `lineStyle` placement).
- idea.md item closed or updated: none.
