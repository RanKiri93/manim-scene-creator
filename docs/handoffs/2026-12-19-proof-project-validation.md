---
slug: proof-project-validation
created: 2026-12-19
status: done
owner_role: editor-dev
next_tool: any
source: user request — proof-scene app fixes, autonomous §d6/8 and Picard §d7–9/11–12
---

<!--
Copy this file to docs/handoffs/<created>-<slug>.md.
Each role appends ONLY its own section. Never edit a section written by an earlier role;
add a dated note under your own section instead. Update the frontmatter `status`,
`owner_role`, and `next_tool` when you hand off.
-->

## Plan (architect)

### Goal
Reject ambiguous item IDs before opening a project or importing a fragment, discard demonstrably stale text measurements before they affect layout, and warn when Hebrew text can reverse a split formula or move a comma. **1 of 3:** establish and verify the shared checks here first; then `2026-12-19-proof-export-fixes.md` (codegen-dev), then `2026-12-19-proof-copilot-checks.md` (copilot-dev). Hand back the actual exported names and tests before consumers start.

### Non-goals
- No exporter, `lib/time.ts`, Copilot, Python, renderer, audio or asset-format changes. No guessed ID repairs, segment rewrites, auto-flipping maths, or lint based on line height. No new controls. Do not infer where a file came from, enable network requests or override an explicit `measureConfig` opt-out.
- Keep the missing-preview fix from `e34d7f3`. Leave all external scenes and lessons read-only; use synthetic fixtures. Do not edit or stage the user's `.gitignore`. No commit.

**Batch triage, not additional work.** A = `round2-autonomous/final/lessons.md` §d; P = `round2-picard/final/lessons.md` §d. Round 1 has no friction list; its spare-left-column note is storytelling, not a defect. This plan covers A6/8 and P7–9/11–12; the exporter covers A1/2/6/7 and P7/9/12; Copilot covers P1 (reporting), A8/P8 and the approval/schema follow-ups. P9 and P12 are the same stale-cache defect as A6.

**Dropped from the batch:**
- P5: no `t` dependency is required by `validateGraphCurveExport`, scalar `ParametricFunction` generation or `lib/graphMotion.ts`. No evidence that a constant x needs a compensating term.
- P10: one connection reset/refusal without logs or reproduction. `measure_server.py` serializes frame jobs and runs Manim in a subprocess with timeout and cleanup. No identified server fault; capture server exit/logs and a minimal sequence if it recurs.
- P11 (missing PNG with previews on): `e34d7f3` and `services/measureHooks.test.ts` already cover this. Explicitly disabled settings are a different case.
- P13: segment morphs work as mapped. R14 and `agent/loop/teachRecipes.test.ts` already separate the equals sign and fade the unmapped limit.
- P4 (static fill only): `graphArea` already supports `betweenCurves`. P6/14 (rendering): translucent layers normally mix with lower layers and black; z-order is not an opacity override.

### Touched files

Paths under `manim-timeline/src/`. Load `project-schema-migration` and `ui-design-system`.

**Types and project format**
- `types/scene.ts` — add optional nullable `measureKey` inside the text-only `MeasureResult`, not a model-editable field. Null/absent means unknown provenance. A new line still has `measure: null`.
- `lib/constants.ts` — bump `PROJECT_VERSION` from 47 to 48, not the bundle version.
- `lib/migrateProjectToV48.ts` (new) — idempotently mark old text measurements without a key as unverified (`null`); never mint a matching key from the current source for an old result. Preserve good offline previews.
- `lib/migrateLoadedItems.ts` — guard incoming IDs before any migration/remap, wire v48 after v47, then invalidate known-bad text caches **for every file version**, including current files, fragments and inactive scenes.

**Shared validation and I/O**
- `lib/sceneItemIds.ts` (new) — `assertUniqueSceneItemIds(items, context?)` throws a typed `DuplicateItemIdError` naming the duplicate and both positions. Provide the small per-document wrapper for multi-scene, single and fragment input. Check all `SceneItem.id` values within each scene independently, including effects; not references, nested graph data, audio or other scenes. Quote IDs on one line, safe in an export comment.
- `lib/projectIO.ts` — validate recognised JSON before returning it; preserve the typed error through the fallback file input, which currently treats all non-bundle failures as cancellation.
- `lib/mtprojBundle.ts` — apply the same check to decoded `state.json` after manifest verification but before creating any blob URLs. Include the offending tab name/ID for multi-scene files.
- `lib/textMeasure.ts` (new) — pure `textMeasureSourceKey(line)`, `textMeasureIssue(line): string | null` and cache clearing. Key the actual typesetting inputs: `raw`, effective direction, fonts, size and bold/italic by parsed index; not IDs, timing, placement, preview mode or colour. Inspect both `line.segmentMeasures` and `line.measure.segmentMeasures` against `parseSegments(raw, baseDir)` for count and supplied math flags. A different non-null key **or** contradictory boxes is stale. Absent boxes, missing PNG and unkeyed legacy results alone are not mismatches. Do not equate style-array length or math-child count with segment count.
- `lib/textDirectionLint.ts` — export `findRtlTextRisks(raw, baseDir)` returning advisory findings with `kind` (`splitFormula` or `digitComma`) and `message` for both consumers. Follow the parser's language runs and balanced delimiters. Warn once per run of adjacent maths in Hebrew, including a relation split from its operands; allow horizontal whitespace, not intervening prose/breaks. Recommend one segment, especially for inequalities. Preserve R10's single English wrapper for ordinary split expressions and LTR formula lines; in an RTL line give R25's one-segment advice for a split inequality even inside that wrapper, not a claim that every wrapped formula reverses. Flag a digit immediately followed by a punctuation comma in Hebrew prose, not math, an English run or a numeric separator.

**Measurement and store**
- `services/measureClient.ts` — attach the source key captured at request time to successful `measureLine` results. This covers normal, inactive find/replace and draft requests without changing `/measure` or sending the key to Python.
- `services/measureHooks.ts` — factor the geometry key into the existing request key, retaining colours and `includePreview` for PNG refresh. Do not let first-sight trust or an earlier scene's `seen` entry suppress a stale line. Scope deduplication to the current document/request, retaining the debounce, concurrency limit, late-response check and no TeX-error retry loop.
- `store/useSceneStore.ts` — invalidate `measure`, `previewDataUrl`, both local box arrays and obsolete error together on a typesetting change through `setTextLineSource` or `updateItem`, before the next measurement. Keep placement/timing edits cheap. Validate direct document loads before resetting history; fragment validation must precede `remapFragmentItemsInPlace`.
- `store/useProjectScenesStore.ts` — preflight every tab at the direct `loadFromNormalizedMulti` boundary before changing config, URLs, tabs or history. Normal disk/recovery paths already pass every scene through `migrateItemsToCurrentVersion`; do not duplicate migration logic here.

**UI**
- `App.tsx` — surface the typed duplicate error alongside bundle errors in `handleLoad`; cancellation remains quiet and the current project/file handle remains intact.
- `panels/LineEditor.tsx` — show the shared nonblocking hints beside the existing backward-arrow hint, with Chalkboard warning text and no auto-fix. If a nonempty line lacks a preview and the file explicitly disabled measurement or PNGs, say which setting prevents display instead of implying a pending request.

**Tests**
- `lib/projectIO.test.ts` (new), `lib/mtprojBundle.test.ts` — JSON and ZIP rejection before import/rehydration.
- `lib/multisceneNormalize.test.ts`, `store/useProjectScenesStore.test.ts` — per-scene scope, direct loads, fragment handling and atomicity.
- `lib/migrateProjectToV48.test.ts` (new), `lib/textMeasure.test.ts` (new) — migration chain, cache provenance and legacy checks.
- `services/measureClient.test.ts`, `services/measureHooks.test.ts`, `store/useSceneStore.textSource.test.ts` — request, deduplication and edit regressions.
- `lib/textDirectionLint.test.ts` — RTL warning positives and controls.

**Docs hand-back only** — after all three verifications, one docs-keeper pass over `manim-timeline/README.md` (Project file format v48, Text line, Measure server, Troubleshooting and trailer). Explain that external files need both flags on for automatic PNGs; old matching counts cannot prove an unkeyed same-count edit. No shared docs edits by implementers.

### Invariants at risk
- `lib/multisceneNormalize.ts`, `store/useSceneStore.ts` (`runLoadSceneDraft`, `importFragment`) and `lib/projectFragment.ts`: `Map.set` and the remap table discard duplicate identity. Reject before either, without banning collisions with the destination (intentionally remapped) or IDs reused in different tabs. Do not change Copilot's separate CREATE deduplication.
- `lib/migrateLoadedItems.ts`, `lib/textSegments.ts`, `codegen/texUtils.ts`: migrate in order, copy on change, use typed parse order including whitespace segments. Never delete or reorder authored styles, waits or segment references to fix a derived cache.
- `services/measureHooks.ts`, `store/useSceneStore.ts`, `store/findReplace.ts`: no geometry from the previous edit while waiting, no stale async overwrite, no repeated request for the same failure, no extra undo step. Keep missing-preview recovery conditional on previews being wanted. `lib/projectContentKey.ts` ignores derived data; `lib/sceneFingerprint.ts` ignores `measureKey` but retains measured geometry.
- `lib/textDirectionLint.ts` and `panels/LineEditor.tsx`: preserve existing arrow and foreign-run actions and typed source; do not change export or segment indices on a lint finding.

### Test plan
- `lib/projectIO.test.ts` → `duplicate scene item IDs`, `lib/mtprojBundle.test.ts` → `parseMtprojFromUint8Array`: duplicate lines, line/effect and identical duplicates in a JSON scene, fragment and ZIP (including a bad inactive tab). Assert ID, positions and scene context, no blob creation on failure. Preserve cancellation and corrupt-manifest precedence.
- `lib/multisceneNormalize.test.ts` → `multisceneNormalize`, `store/useProjectScenesStore.test.ts` → `useProjectScenesStore`: duplicates rejected on direct normalization/load/import without changing open items, tabs, selection, settings or undo. The same ID in two tabs succeeds; a valid fragment colliding only with the destination imports with references remapped.
- `lib/migrateProjectToV48.test.ts` → `migrateItemsToV48`, `lib/textMeasure.test.ts` → `textMeasureIssue`: v46 → v47 → v48, v47 and v48 round trips, double migration, no input mutation, non-text unchanged. Test five boxes for three parsed segments in each cache location, matching counts with changed flags, key mismatch after same-count edit or changed font, and valid legacy/no-box/zero-ink cases. Clean stale data from active and idle tabs even when measurement is disabled.
- `services/measureClient.test.ts` → `measureLine` (mock fetch), `services/measureHooks.test.ts` → `staleTextLines` / `setMeasureResult`, `store/useSceneStore.textSource.test.ts` → `setTextLineSource`: keyed success, no wire change, one refresh despite an old PNG, no cross-tab same-ID suppression, late results ignored, edit/undo, colour-only PNG refresh, legitimate disabled previews and existing missing-preview/error regressions.
- `lib/textDirectionLint.test.ts` → `findRtlTextRisks`: Hebrew d ≤ ½d in three adjacent math segments versus one, split factors, wrapped inequality versus wrapped factors, LTR chain, Hebrew sub-run, `סעיף 1,`, numeric grouping, math punctuation, intervening words, escaped/unclosed delimiters, no duplicate arrow advice.

From `manim-timeline/`, set the environment variable before **every** test session to keep practice offline:

```powershell
$env:PRACTICE_PROVIDER = 'disabled'
npx vitest run src/lib/projectIO.test.ts src/lib/mtprojBundle.test.ts src/lib/multisceneNormalize.test.ts src/lib/projectFragment.test.ts src/store/useProjectScenesStore.test.ts
npx vitest run src/lib/migrateProjectToV47.test.ts src/lib/migrateProjectToV48.test.ts src/lib/textMeasure.test.ts src/services/measureClient.test.ts src/services/measureHooks.test.ts src/store/useSceneStore.textSource.test.ts src/store/findReplace.test.ts src/store/projectContentKey.store.test.ts src/lib/textDirectionLint.test.ts src/lib/textSegments.test.ts
npm run build
npm run test
npm run lint
npx eslint src/types/scene.ts src/lib/constants.ts src/lib/migrateProjectToV48.ts src/lib/migrateProjectToV48.test.ts src/lib/migrateLoadedItems.ts src/lib/sceneItemIds.ts src/lib/projectIO.ts src/lib/projectIO.test.ts src/lib/mtprojBundle.ts src/lib/mtprojBundle.test.ts src/lib/multisceneNormalize.test.ts src/lib/textMeasure.ts src/lib/textMeasure.test.ts src/lib/textDirectionLint.ts src/lib/textDirectionLint.test.ts src/services/measureClient.ts src/services/measureClient.test.ts src/services/measureHooks.ts src/services/measureHooks.test.ts src/store/useSceneStore.ts src/store/useSceneStore.textSource.test.ts src/store/useProjectScenesStore.ts src/store/useProjectScenesStore.test.ts src/App.tsx src/panels/LineEditor.tsx
npm run dev
```

Verifier plus ui-reviewer: open a synthetic bad file and import a bad fragment over a populated project; check one specific error and no data loss. Check the inspector with Hebrew text, axes and a plot, previews on and off, including after fixing the source. Report lint baseline separately; touched files must be clean.

### Open questions

None blocking. **Needs the user — separate product choices, not authorized or planned in these three handoffs:**

| Source | Choice | Recommendation |
|---|---|---|
| A3 | Live parameter label for a parametric dot | **Do** — display actual t without a fake clock axis. |
| A4 | Dedicated time offset or invisible source curve | **Skip** — different initial `t` and `targetT` already allow shifts along a shared path. |
| A5/12 | Single-axis clock rail with independent ticks/tips | **Do** — hiding the unused axis also addresses the remaining mark at zero. |
| A9 | Warn when TeX silently wraps a wide line | **Do** only with reliable line-break evidence; tall fractions and matrices defeat a height threshold. |
| A10 | Equal-length vector-field arrows | **Do** — direction-only fields currently need handwritten normalization. |
| A11 | Dash count or spacing | **Skip** for now — an isolated styling request, not a broken line style. |
| P1 | Automatic collision warnings for pinned boxes | **Skip** initially — evaluate the new measured bounds before flagging intentional overlaps. |
| P2 | Centre axes by plot domain rather than labelled bounds | **Skip** changing the default — `axesCodegen.test.ts` deliberately matches the raster placement. |
| P3 | Live series index label | **Do** — avoids hand-timing text for every n. |
| P4 | Animated band following a series | **Skip** until repeated use justifies another animated object. |
| P6/14 | Fill colour guidance or lighter palette | **Do** a hint; **skip** changes to blending or existing colours. |
| P11 | Offer to turn previews on for a file saved with them off | **Do** by explicit opt-in only, never silently enable a server. |

## Implementation notes (editor-dev)

### Shared API for stages 2 and 3 (exact exports)

- `lib/sceneItemIds.ts`
  - `assertUniqueSceneItemIds(items: readonly unknown[], context?: ItemIdContext): void`. Throws on the first repeated string `id`. Items without a string ID are skipped.
  - `class DuplicateItemIdError extends Error` has the fields `itemId`, `firstIndex`, `secondIndex` (0-based), `sceneName | null`, `sceneId | null` and `source: 'scene' | 'fragment'`. The message is one line, for example: ``Duplicate item ID "x" in scene "Two" (id "s2"): items[0] and items[2] share it. Give one of them a different ID; nothing was loaded.`` It has no CR/LF/NEL/U+2028/U+2029, so it is safe in a Python comment.
  - `interface ItemIdContext { sceneName?; sceneId?; source?: 'scene' | 'fragment' }`, `assertUniqueDocumentItemIds(doc: AnyDiskProjectFile | ProjectFragmentFile)` (the per-document wrapper) and `quoteOneLine(value)`.
  - `DuplicateItemIdError` is also re-exported from `lib/projectIO.ts`.
- `lib/textMeasure.ts`
  - `textMeasureSourceKey(line: TextMeasureSource): string` takes `Pick<TextLineItem, 'raw'|'baseDir'|'font'|'englishFont'|'fontSize'|'segments'>`.
  - `textMeasureIssue(line): string | null` takes the same fields plus `measure` and `segmentMeasures`. It returns a one-line reason **without** the line ID, so stage 2 should prefix the ID. Examples: `the measured line has 5 segment boxes but the source parses into 3 segments` and `measured for a different source, font, size or bold/italic than the line has now`.
  - Cache helpers: `clearTextMeasureInPlace(line)`, `withoutTextMeasure(line)` and `dropStaleTextMeasures(items)`.
- `lib/textDirectionLint.ts`
  - `findRtlTextRisks(raw: string, baseDir: TextBaseDir = 'rtl'): RtlTextRisk[]`.
  - `RtlTextRisk = { kind: 'splitFormula' | 'digitComma'; message: string; start: number; end: number }`. Messages are one line. `start`/`end` are offsets in `raw` and are an addition to the plan.
- `MeasureResult.measureKey?: string | null` is set by `measureLine` (`services/measureClient.ts`). The stage 3 draft cache gets the key automatically through `measureLine`.

### Per file
- `types/scene.ts`: optional nullable `measureKey` on `MeasureResult`, documented as client-side provenance.
- `lib/constants.ts`: `PROJECT_VERSION` 47 → 48. The bundle format version is unchanged.
- `lib/migrateProjectToV48.ts` (new): text lines whose `measure` has no `measureKey` get `measureKey: null`. It never computes a key. It copies only lines it changes, does not mutate its input, and is idempotent.
- `lib/migrateLoadedItems.ts`:
  - `migrateItemsToCurrentVersion(items, fileVersion, context?)` now calls `assertUniqueSceneItemIds` before any migration.
  - It wires v48 after v47.
  - It ends with `dropStaleTextMeasures` for **every** file version. All load, fragment, idle-scene and tab-switch paths go through it.
- `lib/sceneItemIds.ts` (new): see above.
- `lib/projectIO.ts`: a recognised JSON project or fragment is checked before it is returned (`parseCheckedJsonPayload`). The fallback `<input>` now rejects `DuplicateItemIdError` the same way as `MtprojUnpackError`. Any other failure still reads as "nothing opened".
- `lib/mtprojBundle.ts`: the decoded `state.json` is checked after manifest verification and JSON parse, and before any rehydrate/`createObjectURL`. A multi-scene error names the tab name and ID.
- `lib/textMeasure.ts` (new):
  - The key covers `raw`, effective direction, trimmed font and English font, size, and bold/italic by parse index.
  - The issue check compares both box arrays with `parseSegments` for count and for any boolean `isMath` that is supplied.
  - An empty box array is treated as absent.
  - It never uses the style-array length or the math-child count.
- `lib/textDirectionLint.ts`: `findRtlTextRisks` plus private helpers.
  - Language runs mirror `splitLanguageRuns`, with offsets. `$…$` pieces mirror `parseChunk`: `\$` is escaped, and scanning stops at an unclosed `$`.
  - Pieces count as adjacent when only spaces, tabs or `||` sit between them. Words, a newline or `\\` break the run.
  - A piece that holds only an arrow ends the group, so the backward-arrow hint is not duplicated.
  - In a Hebrew run, each group of 2 or more adjacent pieces gives one finding. The message adds the inequality note when it applies.
  - In `\en{…}` of an RTL line, only a split inequality gets one-segment advice, with no claim that it reverses. Base runs of an LTR line are never flagged.
  - `digitComma` matches `/[0-9],(?![0-9])/` in the prose of Hebrew runs only.
- `services/measureClient.ts`: `measureLine` takes `textMeasureSourceKey(item)` before the fetch and adds it to a successful result. The `/measure` request body is unchanged and the key is not sent, so the server contract in `measure_server.py` is unchanged (asserted in a test).
- `services/measureHooks.ts`:
  - `textLineMeasureKey` = `[textMeasureSourceKey, colours, includePreview]`.
  - `staleTextLines(items, seen, includePreview, inFlight = seen)`. A line whose `seen` key matches is skipped only while its request is pending, or once it holds its answer (a non-stale measure, or an error). An entry left by another scene's line with the same ID no longer hides a line that was never measured.
  - First-sight trust now also requires `textMeasureIssue === null`.
  - The hook keeps an `inFlight` map that is cleared in `finally`.
  - The debounce, concurrency of 3, the late-response key check, the RETRY marker and the rule of not retrying TeX errors are unchanged.
- `store/useSceneStore.ts`:
  - `setTextLineSource` and `updateItem` clear `measure`, `previewDataUrl`, both box arrays and `measureError` in the same draft, so there is one undo step. This happens only when `textMeasureSourceKey` changes.
  - `updateItem` computes the key only when the patch touches typesetting fields. It leaves alone a patch that writes measure fields itself.
  - `loadProjectFile` and `loadSceneDocument` check IDs before pausing or clearing history.
  - `importFragment` checks before `set`, which means before `remapFragmentItemsInPlace`. Its body moved into a block, with no other change.
- `store/useProjectScenesStore.ts`: `loadFromNormalizedMulti` checks every tab before changing config, URLs, tabs or history. `loadFromAnyDiskProject` and `loadFromLegacyProjectFile` check before normalizing, so the error names the tab.
- `App.tsx`: `handleLoad` alerts on `DuplicateItemIdError` as it does on `MtprojUnpackError`. Cancellation stays quiet, and the file handle is untouched because the error is thrown before any load.
- `panels/LineEditor.tsx`:
  - `splitFormula` hints, one per finding, and one `digitComma` hint with a count, all `text-meta text-warn`, `dir="ltr"`, with no auto-fix. They are placed below the backward-arrow hint.
  - For a nonempty line with no preview and no error, a `text-chalk-faint` note names `measureConfig.enabled` or `measureConfig.includePreview` when the project turned it off.

### Deviations
- `lib/multisceneNormalize.ts` was not edited, because it is not in Touched files. Its scenes are checked inside `migrateItemsToCurrentVersion` without a tab name. The store entry points check first with the tab name.
- `RtlTextRisk` also has `start`/`end`.
- Within `\en{…}`, only inequalities (`< > \le \ge \ne \ll \gg` …) trigger the warning. `=` alone does not count, because the plan says "split inequality".
- The settings note names the `measureConfig` field, because the app has no settings control for `includePreview`.
- Unknown files that appeared during the session and are not mine were left alone: `docs/handoffs/2026-12-19-proof-feature-{copilot,editor,export,measurement}.md`. `.gitignore` was not touched.

### Commands (from `manim-timeline/`, `$env:PRACTICE_PROVIDER='disabled'`)
- First plan vitest set (projectIO, mtprojBundle, multisceneNormalize, projectFragment, useProjectScenesStore): **5 files, 52 tests passed**.
- Second plan vitest set (v47, v48, textMeasure, measureClient, measureHooks, textSource, findReplace, projectContentKey, textDirectionLint, textSegments): **10 files, 110 tests passed**. The first run had 1 failure in my own new test: `toBe` on an item that `migrateSceneItems` always copies. I changed it to `toEqual`.
- `npm run build`: passed. Only the usual chunk-size warning.
- `npm run test`: **183 files passed, 1 skipped; 1522 tests passed, 1 skipped**.
- `npx eslint <25 touched files>`: clean, no output.
- `npm run lint`: 27 problems (23 errors, 4 warnings). All are in untouched files: functionSeriesPreview, functionSeriesValidation, migrateProjectToV13/V19, time.ts, MathSubobjectPicker, SegmentMapperModal, AudioClipEditPopup, BoundaryLabel and Timeline. This is the pre-existing baseline.
- `rg "slate-|blue-[0-9]|text-\[1[01]px\]|uppercase"` on LineEditor/App: no matches.

### Not done
- `npm run dev` and the in-browser check were not run by me. The plan assigns that check to the verifier and ui-reviewer: a bad file, a bad fragment over a populated project, and Hebrew/axes/plot with previews on and off.
- No README edits. The docs hand-back is for docs-keeper after all three stages.

### Note 2026-12-19: ui-reviewer wording findings and the verifier's font observation

All four ui-reviewer findings are applied. No behaviour, signature or field changed.

1. **Preview-off note** (`panels/LineEditor.tsx`): uses the reviewer's wording.
   - `"enabled": true under "measureConfig"` for the measure server.
   - `"includePreview": true under "measureConfig"` for preview pictures.
   - Each says to edit the file and open it again.
2. **Duplicate-ID message** (`lib/sceneItemIds.ts`). The shared message is still one line and Python-comment safe. It no longer says what happens next, because stage 2 embeds it in an export.
   - New wording: `Two items in scene "Two" (id "s2") have the ID "x" (items[0] and items[2], counting from 0). Rename one of them, and check which one other items (exits, transforms, morphs) refer to by that ID.`
   - For a fragment: `Two items in the imported fragment have …`.
   - Positions stay 0-based and are labelled "counting from 0".
   - The "Can't open this file: … Nothing was opened." frame is in `App.tsx` `handleLoad`. A fragment gets "Can't import this file: … Nothing was imported.". The `MtprojUnpackError` alert is unchanged.
   - Stage 2 note: the text changed, but `DuplicateItemIdError`'s fields and signature did not.
3. **digitComma** (`lib/textDirectionLint.ts`): now `Put the number in math, as $1$, or reword …`. LineEditor lists every spot, e.g. `This happens in 3 places in this line: “1,”, “2,”, “3,”.`
4. **splitFormula, Hebrew run** (`lib/textDirectionLint.ts`): now `“…” is split into N $…$ pieces. In a Hebrew line the pieces are placed right to left, so the formula comes out backwards (an inequality's sides swap). Write it as one $…$.` The bracket appears only for an inequality. The `\en{…}` inequality message is unchanged. Copilot (stage 3) gets the new strings through `findRtlTextRisks`.

Tests: `lib/projectIO.test.ts` now asserts the full scene message and the fragment message, including "counting from 0". `lib/textDirectionLint.test.ts` asserts the full split-formula message and the new digit-comma wording.

**Font observation: no change.**
- `TextLineItem.font` is a required `string`. `createTextLine` copies `defaults.font` into it once, when the line is created.
- Nothing reads the project default for a line afterwards. `rg "defaults\.font"` finds only `store/factories.ts:63`.
- Measuring sends `hebrew_font: font.trim() || null`, export emits `hebrew_font=<font>`, and an empty value falls back to the TeX template's fixed default inside `hebrew_math_line.py`, not to the project's font.
- So a project-wide font change cannot change how an existing line is typeset, and `textMeasureSourceKey` already keys what actually typesets.
- Side note, out of scope: for an empty `font`, measuring sends `null` while export emits `hebrew_font=""`. Whether `""` and `None` typeset alike in `hebrew_tex_template` was not checked.

Commands (from `manim-timeline/`, `$env:PRACTICE_PROVIDER='disabled'`):
- Vitest set 1: 5 files, 52 tests passed.
- Vitest set 2: 10 files, 110 tests passed.
- `npm run build`: passed.
- `npm run test`: 183 files passed, 1 skipped; 1522 tests passed, 1 skipped.
- `npx eslint` on the 6 files touched in this pass (sceneItemIds, textDirectionLint, LineEditor, App, projectIO.test, textDirectionLint.test): clean.
- The Chalkboard `rg` check on LineEditor/App: no matches.

## Verification (verifier)

2026-12-19. Run from `manim-timeline/`, with `$env:PRACTICE_PROVIDER = 'disabled'` set at the start of every test session. Nothing was committed or staged.

| Gate | Command | Result |
|---|---|---|
| Vitest set 1 | `npx vitest run src/lib/projectIO.test.ts src/lib/mtprojBundle.test.ts src/lib/multisceneNormalize.test.ts src/lib/projectFragment.test.ts src/store/useProjectScenesStore.test.ts` | **pass**: `Test Files 5 passed (5)`, `Tests 52 passed (52)` |
| Vitest set 2 (migrations, cache, lint) | `npx vitest run src/lib/migrateProjectToV47.test.ts src/lib/migrateProjectToV48.test.ts src/lib/textMeasure.test.ts src/services/measureClient.test.ts src/services/measureHooks.test.ts src/store/useSceneStore.textSource.test.ts src/store/findReplace.test.ts src/store/projectContentKey.store.test.ts src/lib/textDirectionLint.test.ts src/lib/textSegments.test.ts` | **pass**: `Test Files 10 passed (10)`, `Tests 110 passed (110)` |
| Build | `npm run build` | **pass**: exit 0, `✓ built in 1.15s` (no `TS` errors) |
| Full tests | `npm run test` | **pass**: `183 passed \| 1 skipped (184)` files, `1522 passed \| 1 skipped (1523)` tests (the skipped file is the offline-disabled practice runner) |
| ESLint, 25 touched files | `npx eslint <plan's 25 files>` | **pass**: exit 0, no output |
| `npm run lint` (baseline, reported separately) | `npx eslint . -f json` | Same 27 problems (23 errors, 4 warnings) in the same 10 untouched files as the 2026-12-18 and 2026-12-19 baselines. `git diff --name-only HEAD` on those files plus `eslint.config.js` is empty |
| v46 → v47 → v48 | `migrateProjectToV48.test.ts` › `runs v46 → v47 → v48 in order` | **pass**: a v46 line `'א\nב'` comes out `'א ב'` (v47) with `measure.measureKey === null` (v48), and the preview is kept |
| Round trips | `… › leaves v47 and v48 files with good caches as they were` | **pass**: a keyed v48 line is `toEqual` the input. v47 → current gives `measureKey: null`, and re-migrating that at 48 is `toEqual` |
| Idempotence / no mutation | `migrateItemsToV48 › does not mutate its input, is idempotent…`, `keeps an existing key` | **pass**: the input's `measureKey` stays `undefined`, a second pass returns the same object (`toBe`), and non-text and unmeasured items are the same objects. The source (`migrateProjectToV48.ts`) copies only lines it changes and never computes a key |
| Version bump | `git diff src/lib/constants.ts` | `PROJECT_VERSION` 47 → 48. `migrateLoadedItems.ts` wires `fileVersion < 48` after v47, then `dropStaleTextMeasures` for every version (`drops a stale text cache in a current file too` passes, input not mutated) |

Checks against the diff:
- **Scope:** every changed or new file under `manim-timeline/src/` is in "Touched files": 19 modified plus 6 new (`migrateProjectToV48{,.test}.ts`, `sceneItemIds.ts`, `projectIO.test.ts`, `textMeasure{,.test}.ts`). The other entries in `git status` are expected: the user's ` M .gitignore` (unstaged), this handoff, the stage-2/3 handoffs and the four `2026-12-19-proof-feature-*.md` architect planning files. `README.md` and other docs are untouched.
- **Deviation: `multisceneNormalize.ts` not edited.** Confirmed: there is no diff. Its scenes are still guarded, because `migrateItemsToCurrentVersion` (called at `multisceneNormalize.ts:34,42`) asserts first, and `multisceneNormalize.test.ts › rejects duplicate item IDs within one scene…, not across scenes` passes. The store entry points `loadFromAnyDiskProject` / `loadFromLegacyProjectFile` check with the tab name **before** normalization. That matters because the normalizer assigns `sc.items` in place. This is consistent with the plan, which lists only the test file.
- **Deviation: `\en` inequality-only.** This matches the plan ("give R25's one-segment advice for a split inequality even inside that wrapper, not a claim that every wrapped formula reverses"). In the test, `\en{$(x-1)$ $(x+1)$}` gives `[]`, and `\en{$a$ $<$ $b$}` gives one `splitFormula` that matches `/one \$…\$/` and not `/reverse/`. Unwrapped Hebrew factors still warn, without the inequality note.
- **Deviation: the settings note names `measureConfig.enabled` / `.includePreview`.** `LineEditor.tsx` shows it only for a nonempty line with no preview and no error, and only when the project turned the flag off. Otherwise it shows nothing, so a pending request is not misreported. That is acceptable because the app has no `includePreview` control. The wording and placement are for ui-reviewer.
- **Duplicate-ID rejection leaves the open project untouched:**
  - Every load path throws before state changes. `loadProjectFile` / `loadSceneDocument` assert before `temporal.pause()`. `importFragment` asserts before `set` and so before `remapFragmentItemsInPlace`. `loadFromNormalizedMulti` asserts before config, blob URLs, tabs or history. `parseMtprojFromUint8Array` asserts after manifest checks and before `createObjectURL`. JSON goes through `parseCheckedJsonPayload` on all three open paths (`projectIO.ts:302,325,363` → `parseLoadedFromFile`).
  - In `App.handleLoad`, the throw happens before `setActiveProjectFile` / `markSaved`, so the file handle and saved key stay as they were, and the error is alerted.
  - Tests: `useProjectScenesStore.test.ts › duplicate item IDs` snapshots the items (same `Map` identity), selection, inspected id, `measureConfig`, defaults, undo depth, scene ids, tab names, idle scenes and active tab. It shows them unchanged after a bad inactive tab (direct and `loadFromAnyDiskProject`, error names `Tab2`), a bad scene document and a bad fragment. The same ID in two tabs loads, and a fragment colliding only with the open scene imports with the exit's target remapped. `mtprojBundle.test.ts` shows no `createObjectURL` call, the error fields `['x','Hidden tab','tab-2',0,1]`, and a corrupt asset still reported first. All pass.
- **Signatures for stages 2 and 3** match the plan and the consumers' handoffs:
  - `assertUniqueSceneItemIds(items: readonly unknown[], context?)`. Stage 2 calls it on all input items.
  - `DuplicateItemIdError` has `itemId`, `firstIndex`, `secondIndex`, `sceneName`, `sceneId` and `source`, with a one-line message. `quoteOneLine` escapes NEL/U+2028/U+2029, which a test asserts.
  - `textMeasureSourceKey(line: Pick<…'raw'|'baseDir'|'font'|'englishFont'|'fontSize'|'segments'>): string` and `textMeasureIssue(line): string | null`, which stage 2 prefixes with the line ID and stage 3's `loop/draft.ts` uses.
  - `findRtlTextRisks(raw, baseDir = 'rtl'): RtlTextRisk[]` with `kind: 'splitFormula' | 'digitComma'` and `message`, as stage 3's `loop/review.ts` needs. The extra `start`/`end` are additive.
  - `MeasureResult.measureKey?: string | null` is set only in `measureLine`, and the request body is unchanged (asserted in `measureClient.test.ts`).

- Out-of-scope changes found in the diff (files not in "Touched files"): none.
- Claims in "Implementation notes" that could not be confirmed:
  - `npm run dev` and the in-browser check: opening a synthetic bad file, importing a bad fragment over a populated project, and the inspector hints with previews on and off. I did not run them. Per the Orchestrator these go to the parallel ui-reviewer. My evidence for "one specific error, no data loss" is the store/IO tests above plus reading `App.handleLoad`, not a browser session.
  - The implementer's first-run `toBe` → `toEqual` fix in their own test. I see only the final state. The round-trip assertion uses `toEqual`, with a comment that the shared normalizer copies items, which is correct for `migrateSceneItems`.
- Observation (not a failure, outside this plan's checks): `textMeasureSourceKey` keys `line.font`, not the project default font. A line with an empty `font` that relies on `projectDefaults.font` would not have its cache invalidated by a project-wide font change. If lines are always created with an explicit font, this is moot; docs-keeper or a follow-up may want to state it.

Verdict: **pass**. Stage 1 is verified. Stage 2 (`2026-12-19-proof-export-fixes.md`, codegen-dev) and stage 3 (`2026-12-19-proof-copilot-checks.md`, copilot-dev) may consume the exports above. Per the plan, the single docs-keeper pass waits until all three stages are verified.

- **Re-check 2026-12-19 (after editor-dev's ui-reviewer wording note): pass.**
  - Gates (`PRACTICE_PROVIDER=disabled` per session): vitest set 1 `5 passed / 52 passed`; set 2 `10 passed / 110 passed`; `npm run build` exit 0 (`✓ built in 1.13s`); `npm run test` `183 passed | 1 skipped` files, `1522 passed | 1 skipped` tests; eslint on the 25 touched files exit 0.
  - `DuplicateItemIdError` (`lib/sceneItemIds.ts:47-72`):
    - The fields `itemId`, `firstIndex`, `secondIndex`, `sceneName`, `sceneId` and `source`, and the constructor `(itemId, firstIndex, secondIndex, context?)`, are unchanged.
    - `assertUniqueSceneItemIds(items: readonly unknown[], context?)` and `assertUniqueDocumentItemIds(doc)` are unchanged.
    - The message is still one line: the template has no line breaks, the only interpolations are numbers or go through `quoteOneLine` (JSON-escaped, NEL/U+2028/U+2029 escaped), and `projectIO.test.ts › keeps the message on one line` (CR/LF/NEL/U+2028 in the id and scene name) passes. The exact scene and fragment messages are asserted in `projectIO.test.ts:65-68,83`.
    - The "Can't open/import this file: … Nothing was opened/imported." wrapper is only in `App.tsx:413-417`, so stage 2 gets the bare message.
  - Scope: `git status` lists the same 19 modified and 6 new `src/` files as before, all in Touched files, plus the expected `.gitignore`, this handoff, the stage-2/3 handoffs and the four planning files. Nothing new is outside the list.
  - The wording itself is for ui-reviewer, not re-judged here.
  - The font observation is answered by editor-dev's note (`font` is copied at creation and is what typesets), so I withdraw it.

## Review notes (manim-reviewer / ui-reviewer — optional)

Findings in severity order, each with file:line and a concrete fix suggestion.

### ui-reviewer (2026-12-19)

Scope: `git diff` of `panels/LineEditor.tsx` and `App.tsx`, plus the wording sources they display (`lib/textDirectionLint.ts` `findRtlTextRisks`, `lib/sceneItemIds.ts` `DuplicateItemIdError`) and the error path in `lib/projectIO.ts`. I read the code only. I did not run `npm run dev` or check in the browser; the verifier still owns that check. No blocking findings. All four are wording issues.

1. **Medium: the "preview is off" note names config fields and gives no way to fix it.** `panels/LineEditor.tsx:159` and `:161` show `measureConfig.enabled is false` / `measureConfig.includePreview is false`. No control in the app changes these (`setMeasureConfig` has no UI caller), so the only fix is to edit the file. The note does not say so. It also says "measuring turned off", while the stage's Real frame button says "Needs the measure server (turned off)" (`canvas/SceneCanvas.tsx:901`). Suggested wording, keeping `text-meta text-chalk-faint`:
   - enabled off: `No preview: this project file turns the measure server off, so text is not typeset here. To turn it on, set "enabled": true under "measureConfig" in the file and open it again.`
   - previews off: `No preview picture: this project file turns preview pictures off. To see them, set "includePreview": true under "measureConfig" in the file and open it again.`

2. **Low-medium: the duplicate-ID alert is written for developers.** `lib/sceneItemIds.ts:56-57` is shown as-is by `App.tsx:414`. Three problems:
   - `items[0] and items[2]` does not say it counts from 0.
   - The alert does not start with "could not open".
   - "Give one of them a different ID" leaves out that exit targets, transforms and morphs refer to items by ID, so renaming the wrong one silently re-points them.

   Suggested fix, kept on one line (stage 2 puts it in a Python comment): `Can't open this file: two items in scene "Two" (id "s2") have the ID "x" (items[0] and items[2], counting from 0). Rename one of them in the file and check which one other items refer to. Nothing was opened.` For a fragment, use "imported" for "opened". If the shared message has to stay unchanged for stage 2, put the "Can't open this file:" prefix in `App.tsx:414` instead.

3. **Low: the digit-comma hint is awkward.**
   - `panels/LineEditor.tsx:283` adds `(3 places in this line.)` after an instruction. It reads like a footnote and only shows the first spot. Either list every snippet, for example ``…: “1,”, “2,”, “3,”``, or write `This happens in 3 places in this line.`
   - `lib/textDirectionLint.ts:367-368` writes `(… in math ($1$,) or reword …)`. The brackets around `$1$,` make it hard to read. Use `Put the number in math, as $1$, or reword …`.

4. **Low: the split-formula message mixes certainty levels.** At `lib/textDirectionLint.ts:399-401`, "can come out in reverse order" and "whose sides would swap" disagree, and "is one formula" claims to know what the author meant. Suggested: `“$a$ $\le$ $b$” is split into 3 $…$ pieces. In a Hebrew line the pieces are placed right to left, so the formula comes out backwards (an inequality's sides swap). Write it as one $…$.` Copilot gets the same string, so update `textDirectionLint.test.ts` too if it checks the text.

**Checked and fine**
- **Reuse:** the new hints sit right after the foreign-run and backward-arrow hints (`LineEditor.tsx:252-274`) in the same `text-meta text-warn` paragraph style. No auto-fix button, as the plan says. The lint logic lives in `lib/`; the component only filters by `kind` and reads two `measureConfig` flags. No layout or measuring maths in the component.
- **RTL:** the warnings use `dir="ltr"`, which is right for English sentences quoting typed `$…$`. The quoted snippet contains only maths pieces and `||`, so it appears in typed order, the same as the source field shows it. A comma finding quotes only digits and the comma. The source textarea's `dir` handling is unchanged (`auto` / `ltr`). The rules are right for each language run: `\he{…}` inside an LTR line is checked, an LTR line's own English is never flagged, and inside `\en{…}` of an RTL line only inequalities are flagged. Arrow-only pieces end a group, so the backward-arrow advice is not repeated. React keys `split-${start}` are unique because groups never overlap.
- **Chalkboard:** only `text-warn`, `text-chalk-faint` and `text-meta` are used. No `slate-`, `blue-`, raw hex, sub-11px sizes or uppercase. Nothing new is interactive, so no focus ring is needed. "Preview off" is an explanation, not a warning, so `chalk-faint` is right. The existing error box is unchanged and still takes precedence: the note is hidden when `measureError` is set or a preview exists.
- **Load error path:**
  - **Parsing:** a duplicate-ID file is rejected while it is parsed (`parseCheckedJsonPayload`, ZIP after the manifest check), so this happens before the unsaved-changes prompt and the fragment time-mode prompt. The open project and its file handle are left alone.
  - **Fallback file input:** it now reports the error instead of treating it as a cancel (`projectIO.ts:371`).
  - **Other paths:** recovery restore surfaces it through RecoveryBanner's existing alert, and the Tauri picker uses the same `handleLoad` catch.
  - **Cancel:** cancelling is still silent.
- **Undo and shortcuts:** the change adds no edit actions, so nothing new needs an undo step or keyboard handling.

## Docs delta (docs-keeper)

- README sections touched, `*Last updated:*` trailer extended: yes. Project file format (Version 48 line), Scene items → Text line (RTL warnings, preview-off note, `measureKey` staleness), Measure server (key stamp, external files need both flags), Export to Python (error line), Troubleshooting (duplicate ID, stale measurement, no preview); trailer "Proof-scene fixes" added (single combined pass for all three handoffs; 1,585 app and 360 agent tests).
- ARCHITECTURE.md touched: yes (combined pass; §5.2 and §7.0a/§12b mention the shared `measureKey`, `findRtlTextRisks`).
- idea.md item closed or updated: none.
- Not documented: verifier/ui-reviewer browser checks were not run; nothing claimed about them.
