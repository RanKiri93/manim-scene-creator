---
slug: proof-export-fixes
created: 2026-12-19
status: done
owner_role: codegen-dev
next_tool: any
source: user request — proof-scene exporter fixes, autonomous §d1/2/6/7 and Picard §d7/9/12
---

<!--
Copy this file to docs/handoffs/<created>-<slug>.md.
Each role appends ONLY its own section. Never edit a section written by an earlier role;
add a dated note under your own section instead. Update the frontmatter `status`,
`owner_role`, and `next_tool` when you hand off.
-->

## Plan (architect)

### Goal
Show live values and projection guides with their dot from the first visible frame, with decimal points on the digit baseline. Explain duplicate IDs and stale text measurements to direct exporter callers. A bad placement order must still fail export but must not crash scene-length calculation. **2 of 3:** after verification of `2026-12-19-proof-project-validation.md`, consume its shared checks read-only. Verify this handoff before `2026-12-19-proof-copilot-checks.md`.

### Non-goals
- No new graph controls, placeholders, axis centring changes, curve rewriting, trail redesign, server or persisted schema changes. No moving clip starts to hide the bug, relaxing placement dependencies, changing playback or accepting bad exports. No new automatic render on load.
- Do not edit `src/lib`, store, UI, Copilot, the external proof scenes or the user's `.gitignore`. Never stage `.gitignore` or commit.

### Touched files

Under `manim-timeline/src/codegen/`. Load `codegen-invariants`.

**Exporter**
- `manimExporter.ts` — in the `graphDot` branch of frame-variable collection, include `_coord` iff `showCoordinates` (both default coordinates and templates) and `_guide_v` / `_guide_h` iff `showProjectionGuides`, once in the **parent axes'** frame alongside the dot and optional `_lbl`. `generateGraphDotSnapToAxes` positions all three before the shift; without it only a later `_update` fixes them. Leave self-tracking trails alone. No separate label play, added updater, or second translation.
- `graphCodegen.ts` — in `_graph_coordinate_glyphs`, align the period's bottom to the scaled cached digit baseline, e.g. derive it from a centred `0`'s ink height and the copied period's bottom, not a fixed scene-unit offset. Keep the horizontal ink cursor, sign/digit centring and final group centring. Both label paths already call this helper. If factoring the conditional companion names out of `graphDotExitCompanions`, keep the exit-only trace separate.
- `flattenExport.ts` — extract the existing drawable-leaf selection (same top-level and kind filters) from `flattenExportLeaves` so duration can use it **without** the placement sort. Keep `reorderExportLeavesForPlacementDeps` for real export. If a `next_to` reference starts strictly later than its dependent beyond `TIMELINE_ORDER_EPS`, identify both IDs in the cycle diagnostic with the remedy. Keep same-time topological ordering and general cycle detection.
- `manimExporter.ts` — at the start of `exportManimCodeInner`, before flattening or `itemsToMap`, call stage 1's `assertUniqueSceneItemIds` on **all** input items, then `textMeasureIssue` on text lines. Report proven mismatches with line ID, reason (e.g. five measured versus three parsed) and advice to remeasure. Use the existing caught-error path for both modes, not a silent fallback to guessed ink. Keep diagnostics single-line and safe in Python comments. `computeSceneDurationSec` should use the placement-independent selection; do not call export validation there or catch arbitrary errors and return zero.

**Tests**
- `graphLiveValueCodegen.test.ts` — assert emitted frame groups, glyph alignment and guards for optional companions.
- `flattenExport.test.ts` — distinguish a later reference from a real same-time cycle without weakening the existing cycle test.
- `manimExporter.overlap.test.ts` — assert duration independently of placement, unchanged graph-dot timing, and direct full/partial export diagnostics.

**Docs hand-back only** — send verified fixes to docs-keeper for the single final `manim-timeline/README.md` pass (Dot labels and coordinates, Export to Python, Troubleshooting, trailer). Confirm the existing per-leaf table still holds.

### Invariants at risk
- `graphCodegen.ts` (`generateGraphDotDef`, `generateGraphDotSnapToAxes`, `graphDotIntroParts`), `manimExporter.ts` (frame `Set`s) and `targetAnimationCodegen.ts`: only defined mobjects are shifted. Frame centre `(0, 0)` requires no shift. Later graph-follow updates recompute positions from the shifted axes; do not apply a second offset. Keep `graphDotExitCompanions` behaviour.
- `graphCodegen.ts`, `lib/graphLiveValue.ts`, `projectExporter.ts`: `HebrewMathLine` only, no per-frame TeX, no mutation of cached originals, unchanged rounding, precision, glyph retirement, helper ordering and mixed-scene header merging. Keep explicit axis ranges.
- `groupPlaybackSpan.ts` (`sequentialAnimSecondsForLeaf`), `leafConcurrentCodegen.ts`, `manimExporter.ts` and `lib/time.ts`: one dot intro consumes exactly its existing duration or bound audio window. No change to `_wait_to`, waits, clusters or audio tails. Duration takes the maximum of the same holds, enabled effects, surrounds, authored camera ends and audio, with the 0.01 s floor.
- `flattenExport.ts` and `manimExporter.ts` (`validateNextToExportOrder`, `exportManimCode`): preserve different-frame, missing-reference and segment-index errors. Only duration skips ordering. `agent/loop/tools.ts` and `agent/loop/review.ts` parse `# EXPORT ERROR:`; retain the full-file `ExportErrorScene` and snippet convention.

### Test plan
- `graphLiveValueCodegen.test.ts` → `live value labels in export`: full file and snippet, left/right nonzero frame and home control, plain and templated coordinates, fixed label, guides alone, flags off, trail on. Check exact membership of the axes' `VGroup(...).shift(...)` after the initial `_update` and before playback, not merely occurrence of `_coord` somewhere. Assert emitted period-specific, scale-aware alignment using cached glyph geometry, with no TeX calls in the updater.
- `manimExporter.overlap.test.ts` → `exportManimCode concurrent overlap (composable leaves)`: offset-frame static axes, dot from 0 to 0.4, next clip at 0.8: one intro `run_time=0.4` and `_wait_to(self, 0.8000)`; retain existing delayed/concurrent graph-follow checks.
- `flattenExport.test.ts` → `reorderExportLeavesForPlacementDeps`, `manimExporter.overlap.test.ts` → `export diagnostics and duration`: a 0–2 s line referring to a 5–7 s line returns 7 s without throwing but still exports a cycle error naming the pair. Cover same-time cycle, legal tied order, a later audio/effect tail and empty input. For duplicates with and without dependencies (including a non-leaf), require the offending ID and **no** spurious cycle. Test five-vs-three boxes and same-count wrong key with a right-aligned text line. Assert both export modes reject before emitting a wrong `move_to`; good keyed, compatible legacy, missing-preview-only and never-measured inputs retain existing behaviour. No input mutation.

From `manim-timeline/`, set the environment variable before every test session:

```powershell
$env:PRACTICE_PROVIDER = 'disabled'
npx vitest run src/codegen/graphLiveValueCodegen.test.ts src/codegen/graphDotTrailCodegen.test.ts src/codegen/targetAnimationCodegen.test.ts src/codegen/flattenExport.test.ts src/codegen/manimExporter.overlap.test.ts src/codegen/lineCodegen.test.ts src/codegen/projectExporter.test.ts src/lib/graphLiveValue.test.ts
npm run build
npm run test
npm run lint
npx eslint src/codegen/manimExporter.ts src/codegen/graphCodegen.ts src/codegen/flattenExport.ts src/codegen/graphLiveValueCodegen.test.ts src/codegen/flattenExport.test.ts src/codegen/manimExporter.overlap.test.ts
```

Record existing repo lint separately; touched files clean. No emitted timing change intended. If timing changes, reconcile `groupPlaybackSpan.ts` and timing fixtures with the Orchestrator before widening scope, add exact wait/runtime assertions and require this gate from the repo root:

```powershell
python manim-timeline/scripts/timing-sweep/run_sweep.py
```

Verifier plus **manim-reviewer** (`manim-render-check`): static review, then use a short synthetic export in the approved temp folder, not a full proof. Show two dots on an offset frame, default and templated decimal labels at two font sizes, a fixed label and guides; hold before graph-follow, move through a decimal change, then exit. Inspect after intro **before motion**, during motion and after exit for clipping, floating periods, jumps, ghosts and left-behind guides. From repo root with the reviewer's exported `DotFrameCheck`:

```powershell
$env:PYTHONUTF8 = '1'
python -m manim render "C:\Users\ranki\AppData\Local\Temp\opencode\DotFrameCheck.py" DotFrameCheck -ql --format=mp4 --media_dir "C:\Users\ranki\AppData\Local\Temp\opencode\DotFrameCheck-output"
```

### Open questions

None. Report a blocked render separately from passing static checks.

## Implementation notes (<owner_role>)

- What changed, per file.
- Deviations from the plan and why.
- Commands run and their result (paste short excerpts, not full logs).
- Anything left undone and why.

### codegen-dev, 2026-12-19

**What changed**
- `codegen/graphCodegen.ts`
  - New exported `graphDotAnnotationVars(dVar, dot)` returns `_coord` iff `showCoordinates` (plain and templated) and `_guide_v`/`_guide_h` iff `showProjectionGuides`. `graphDotExitCompanions` now uses it and keeps `_trace` as a separate exit-only addition, so exit output is unchanged.
  - In `_graph_coordinate_glyphs`, a `"."` glyph now gets `dy = -_graph_glyphs["0"].height * scale / 2.0 - glyph.get_bottom()[1]`. This puts the period's bottom on the bottom of a centred, scaled cached `0`. Every other glyph keeps `dy = -glyph.get_center()[1]`. The ink cursor, `0.012 * scale` spacing and final `group.move_to(ORIGIN)` are unchanged. No new TeX: only the cached atlas is read.
- `codegen/manimExporter.ts`
  - Frame-variable collection: the `graphDot` branch adds `graphDotAnnotationVars(...)` in the parent axes' frame, after the dot and optional `_lbl`. The one existing `VGroup(...).shift(...)` therefore moves everything that `_update` positioned. No new play, updater or second translation. The trail is not added.
  - `exportManimCodeInner` now begins with `assertUniqueSceneItemIds(items)` on all input items, then the new `validateTextMeasures(items)`, before `flattenExportLeaves` or `itemsToMap`. `validateTextMeasures` throws for the first `textLine` with a `textMeasureIssue`. Its message is: `Text line "<label>" (id "<id>") has an out-of-date measurement: <issue>. Measure it again (open the project in the editor with the measure server running, or edit the line) and export again.` The label is omitted when it is empty or equals the ID. Quoting uses stage 1's `quoteOneLine`, so the message stays on one line. Both errors go through the existing `exportManimCode` catch, so a full file becomes `ExportErrorScene` and a snippet becomes a single `# EXPORT ERROR:` line.
  - `computeSceneDurationSec` uses `selectExportLeaves` (no placement sort). It does not call export validation and has no catch.
- `codegen/flattenExport.ts`
  - New `selectExportLeaves(items)` (the same top-level and kind filter as before), with `flattenExportLeaves = reorder(selectExportLeaves(items))`. `reorderExportLeavesForPlacementDeps` is unchanged except for the error text.
  - On a cycle, the new `laterReferenceMessage` names the first leaf placed `next_to` a reference that starts more than `TIMELINE_ORDER_EPS` later. The message keeps the "…form a cycle." prefix, then gives both IDs and labels, both start times and the remedy. Other cycles, such as two same-time clips that refer to each other, keep the old generic message. It imports `quoteOneLine` from `lib/sceneItemIds` read-only.

**Tests added**
- `graphLiveValueCodegen.test.ts`
  - `live value labels in export: frame shift`: 28 cases (full file and snippet × right and left frame × plain coords, templated coords, fixed label, guides alone, all three, flags off, trail on). Each asserts the exact sorted membership and the vector of the single `VGroup(...).shift(...)`. It also checks the order `_update((1.5, 2.25))` < shift < first `self.play(`, that `_trace` is not shifted, and that optional names appear only when defined.
  - A home-frame control asserts there is no shift.
  - The `live value labels in export` block gains a period-alignment test (the exact emitted `dy` branch, cursor and centring kept, and no `HebrewMathLine(`/`MathTex(`/`Tex(`/`Text(` inside `_graph_coordinate_glyphs`, `_graph_update_coordinate` or `_graph_update_dot`).
- `flattenExport.test.ts`: tests for the later-reference message naming both IDs (either input order, one line), label quoting, the general message kept for a same-time mutual cycle, a legal tied order within EPS, and `selectExportLeaves` (no throw, timeline order, empty input). The existing `/cycle/i` test is unchanged.
- `manimExporter.overlap.test.ts`
  - In `concurrent overlap`: an offset-frame static axes test. The dot runs 0–0.4 with label, coords and guides, and a line starts at 0.8. It expects exactly one intro `self.play(AnimationGroup(...), run_time=0.4)` followed directly by `_wait_to(self, 0.8000)`, with the full shift line asserted.
  - New `export diagnostics and duration` block:
    - A 0–2 s line placed next to a 5–7 s line: duration is 7. Both modes return the exact error file with both IDs named.
    - Exit to 8.5 gives 8.5; adding audio to 9 gives 9.
    - A same-time mutual cycle gives duration 3 and the generic message.
    - A legal tied order exports.
    - Empty input gives 0.01.
    - Duplicates, with and without a `next_to` dependent and with an exit sharing a line's ID: the error names the ID, does not mention "cycle", and duration does not throw.
    - Stale measurements on a right-aligned (`to_edge RIGHT`, ink) line: five boxes against three segments in either cache location, a same-count wrong key, and a stale line that is not the first item. Both modes reject with no `move_to(`, and the input is not mutated.
    - Good keyed, compatible legacy and missing-preview lines produce identical code with `line_1.move_to([5.311111, 0.000000, 0])` (worked out by hand: 7.111111 − 0.3 − 1.5). A never-measured line still exports.
- Mutation check: I temporarily removed the frame-var line and the two validation calls, ran the tests, then restored the file. 26 tests failed (20 live-value, 6 exporter). Separately, reverting duration to `flattenExportLeaves` failed 3 duration tests. The file was restored exactly.

**Deviations from the plan:** none. `staticAddCodegen.ts` has its own copy of the companion list (`_lbl`/`_coord`/guides). It is outside Touched files, so I left it as is; its behaviour is unchanged and correct.

**Commands** (from `manim-timeline/`, with `$env:PRACTICE_PROVIDER='disabled'`)
- Targeted vitest (the 8 files in the plan): `Test Files 8 passed (8)`, `Tests 159 passed (159)`.
- `npm run build`: `✓ built` (only the existing chunk-size warning).
- `npm run test`: `Test Files 183 passed | 1 skipped (184)`, `Tests 1570 passed | 1 skipped (1571)`.
- `npx eslint` on the 6 touched files: exit 0, no output.
- `npm run lint`: 27 problems (23 errors, 4 warnings), all already in the repo and none in touched files. They are in `lib/functionSeriesPreview.ts`, `lib/functionSeriesValidation.ts`, `lib/migrateProjectToV13.ts`, `lib/migrateProjectToV19.ts`, `lib/time.ts`, `panels/MathSubobjectPicker.tsx`, `panels/SegmentMapperModal.tsx`, `timeline/AudioClipEditPopup.tsx`, `timeline/BoundaryLabel.tsx` and `timeline/Timeline.tsx`.
- Timing: no emitted `run_time`, `Wait`, `_wait_to`, cluster or audio-tail value changed, so `groupPlaybackSpan.ts` is untouched and the README per-leaf duration table still holds. I ran the sweep anyway from the repo root: `python manim-timeline/scripts/timing-sweep/run_sweep.py` gave `50 ok, 0 failed`, exit 0.

**Shape change: manim-reviewer requested.** The emitted Python changed shape in two places: the frame `VGroup(...).shift` now includes `_coord`/`_guide_v`/`_guide_h`, and `_graph_coordinate_glyphs` has the period branch. Please run the `DotFrameCheck` render in the Test plan. I did not render.

**Left for others:** no render or visual check (manim-reviewer). The README pass (Dot labels and coordinates, Export to Python, Troubleshooting for the two new error messages, trailer) is for docs-keeper. Nothing staged or committed; `.gitignore` and stage 1 files untouched.

### codegen-dev, 2026-12-19 (round 2): encoding fix and reviewer readout fixes

**Cause of the encoding damage.** During my mutation check I read `manimExporter.ts` with Windows PowerShell `Get-Content -Raw`. That read is ANSI, not UTF-8, and I wrote the "original" back with `[IO.File]::WriteAllText`, which turned the 7 dashes into mojibake. I also found that this session's edit and write tools turn `\uXXXX` escapes in their input into literal characters. From now on, all byte-level work used Node scripts with explicit UTF-8, and every `\u` escape was rebuilt at runtime from `String.fromCharCode(92)`.

**Encoding fix (`manimExporter.ts`)**
- Restored U+2014 ×6 and U+2013 ×1 with the edit tool. The non-ASCII set now equals HEAD exactly (`—`×6, `–`×1).
- Line endings are back to LF, as at HEAD. `git diff -U0` on the file now shows only the intended changes (36 lines, down from 50).
- `manimExporter.overlap.test.ts` had mixed endings (its original lines CRLF, my added lines LF), so I made it uniformly CRLF. The other four files were already uniform; I left them as they were (`flattenExport.ts`/`.test.ts` CRLF, `graphCodegen.ts`/`graphLiveValueCodegen.test.ts` LF). With `core.autocrlf=true`, git normalises all of them on commit.
- All 6 touched files checked against HEAD with a Node UTF-8 scan. None has mojibake, U+FFFD or stray control characters. Each one's non-ASCII set is HEAD's plus only the intended Hebrew `א ם ז` in the stale-measure test string.
- **Guard, `manimExporter.overlap.test.ts` → `exporter text encoding`:**
  - (a) Every `src/codegen/*.ts` file is read as raw UTF-8 via Vite `import.meta.glob(..., { query: '?raw' })` (no `node:fs`, because the app tsconfig has only `vite/client` types). The test asserts no line matches `MOJIBAKE` (U+00E2 U+20AC, U+00C3/U+00C2 + Latin-1 continuation, U+FFFD). The pattern is written with escapes; Vite's glob skips the importing file anyway.
  - (b) A function series with `topLevelError` exports, in both modes, `has validation errors — fix the formula …` and nothing matching `MOJIBAKE`.
  - Mutation check: a Node script injected U+00E2 U+20AC U+201D for the first em dash. Both tests failed, and (a) named `./manimExporter.ts:521`. Restored from a byte copy, and the file hash matched.

**Reviewer readout fixes (`graphCodegen.ts`; in Touched files, so no deviation)**
1. **Comma:** a new `elif char == ","` branch with `dy = (-_graph_glyphs["0"].height / 2.0 + _graph_glyphs["."].height) * scale - glyph.get_top()[1]`. This is the reviewer's formula: the comma's top is level with the period's top, so the comma drops about 0.052 × scale. It uses only the cached atlas.
2. **Draw order:** `generateGraphOverlayZIndexLines` (graphDot) now emits `_coord.set_z_index(z)` (the dot's z) and `_guide_v`/`_guide_h.set_z_index(z - 0.5)` (under the dot and readout, above the plot, like the trail), via `graphDotAnnotationVars`.
   - **Addition beyond the note:** `_graph_update_coordinate` replaces `_coord`'s glyph submobjects whenever the text changes, and new glyphs start at z 0. A one-time z-index would therefore have dropped the readout back under the curve as soon as the dot moved. Both label paths now call `coord.set_z_index(coord.z_index)` right after `coord.add(...)`. That reads a cached attribute only, with no TeX.
3. **Comma gap:** the space advance changed from `0.24 * scale` to `0.12 * scale`. Only the "(x, y)" text has a space.

**Tests (`graphLiveValueCodegen.test.ts`)**
- The period test now asserts the whole contiguous `if "." / elif "," / else` block, the `0.12 * scale` space (and no `0.24 * scale`), and that the atlas has `"0123456789-.(),"`.
- New `draws the readout with the dot, above the curve and the guides`, for plain and templated readouts: `_lbl` and `_coord` z equal the dot's; guides and trail are z − 0.5; the plot is lower than that. The z-index is set after the first `_update`, and the updater re-applies it after both `coord.add(...)` calls.
- New `sets no z-index on companions that are off`.

**Timing: unchanged.** The only added lines are `set_z_index` lines and helper-body lines; there is no `run_time`, `Wait`, `_wait_to` or `self.wait` in the `graphCodegen.ts` diff. `groupPlaybackSpan.ts`, `leafConcurrentCodegen.ts` and `lib/time.ts` are untouched. The sweep was re-run for evidence: `50 ok, 0 failed`, exit 0.

**Gates** (from `manim-timeline/`, `$env:PRACTICE_PROVIDER='disabled'`)

| Gate | Result |
|---|---|
| Targeted vitest (8 files) | `8 passed`, `163 passed` |
| `npm run test` | `183 passed \| 1 skipped` files, `1574 passed \| 1 skipped` tests |
| `npm run build` | `✓ built` |
| `npx eslint` on the 6 touched files | exit 0 |

The emitted Python changed shape again (comma branch, z-index lines, z-index re-apply in the updater), so a short manim-reviewer re-check of the readout at the comma and over the curve while the dot moves would be useful. I did not render. Nothing is staged or committed; `.gitignore` and the stage 1 files are untouched.

## Verification (verifier)

2026-12-19. npm commands run from `manim-timeline/` with `$env:PRACTICE_PROVIDER = 'disabled'` set per session; the sweep was run from the repo root. Nothing rendered, staged or committed.

| Gate | Command | Result |
|---|---|---|
| Targeted vitest (8 files) | plan's `npx vitest run src/codegen/graphLiveValueCodegen.test.ts … src/lib/graphLiveValue.test.ts` | **pass**: `Test Files 8 passed (8)`, `Tests 159 passed (159)` |
| Build | `npm run build` | **pass**: exit 0, `✓ built in 1.54s` |
| Full tests | `npm run test` | **pass**: `183 passed \| 1 skipped (184)` files, `1570 passed \| 1 skipped (1571)` tests |
| ESLint, 6 touched files | `npx eslint src/codegen/manimExporter.ts … src/codegen/manimExporter.overlap.test.ts` | **pass**: exit 0 |
| `npm run lint` (baseline) | `npx eslint . -f json` | 23 errors / 4 warnings in the same 10 untouched files as before; `git diff --name-only HEAD` on them plus `eslint.config.js` is empty |
| Timing sweep | `python manim-timeline/scripts/timing-sweep/run_sweep.py` (repo root) | **pass**: `50 ok, 0 failed`, exit 0 |
| Per-leaf duration table | diff review | **holds**: `groupPlaybackSpan.ts`, `lib/time.ts` and `leafConcurrentCodegen.ts` are untouched. The new offset-frame test asserts one intro `run_time=0.4` directly followed by `_wait_to(self, 0.8000)`. No `run_time`/`Wait`/`_wait_to` emitter changed. |
| **Encoding of `manimExporter.ts`** | byte-level comparison with `git show HEAD:…` (UTF-8 decode of both) | **FAIL**: HEAD has U+2014 ×6 and U+2013 ×1. The working copy has **none**, and 7 mojibake sequences (`U+00E2 U+20AC U+201D/U+201C`, i.e. `â€”` / `â€“`) at lines 521, 530, 671, 1349, 1441, 1442 and 1499. The file was also rewritten LF → CRLF in full (1714 CRLF now, 0 at HEAD); `core.autocrlf=true` normalises that on commit, so the line endings are only a note. |

Why the encoding is a blocking finding:
- It is an unintended content change, not shown in the implementation notes.
- Two of the garbled strings are **emitted into the user's exported Python**:
  - `manimExporter.ts:1349` `# Note: mergeable concurrent cluster(s) … in one time group â€” verify timing …`
  - `:1499` `# Note: scene clock after this group … â€” verify timing.`
- Two are **user-facing export errors**, which also reach `# EXPORT ERROR:` and the Copilot loop's parsing of it:
  - `:521` `Function series "…" has validation errors â€” fix the formula …`
  - `:530` `Point sequence "…" has validation errors â€” fix expressions …`
- The rest are TypeScript comments (`:671`, `:1441-1442`).
- No test asserts these strings, so every gate stays green. The other five touched files are clean: `graphCodegen.ts` and `manimExporter.overlap.test.ts` keep real U+2014, and none has mojibake.

Checks requested by the Orchestrator (all pass apart from the encoding):
- **`_coord` / guides use the single existing shift:** `manimExporter.ts` (frame-var collection, `graphDot` branch) only adds `graphDotAnnotationVars(dVar, it.dot)` to the same `addFrameVar(fid, …)` set as the dot and `_lbl`, so they join the one existing `VGroup(...).shift(...)`. No `self.play`, `wait`, updater or second translation is added.
  - `graphDotAnnotationVars` returns `_coord` iff `showCoordinates`, and the guides iff `showProjectionGuides`. `_trace` stays exit-only in `graphDotExitCompanions`.
  - Tests assert exact sorted shift membership plus the vector, `_update` < shift < first `self.play(`, that `_trace` is not shifted, and no shift on the home frame (28 + 1 cases). They pass.
- **Decimal baseline runs no TeX at play time:** the new branch reads only the cached atlas: `dy = -_graph_glyphs["0"].height * scale / 2.0 - glyph.get_bottom()[1]` on a `.copy().scale(scale)` glyph. `_graph_glyphs` is built once at helper definition (`graphCodegen.ts:894`, `"0123456789-.(),"`, so `"0"` and `"."` are cached).
  - The ink cursor, the `0.012 * scale` spacing and the final centring are unchanged.
  - The test asserts no `HebrewMathLine(`/`MathTex(`/`Tex(`/`Text(` inside `_graph_coordinate_glyphs`, `_graph_update_coordinate` or `_graph_update_dot`, and it passes.
- **Duplicate-ID / stale-measure errors are one line and stop before any `move_to`:** `exportManimCodeInner` calls `assertUniqueSceneItemIds(items)` and `validateTextMeasures(items)` first, before `flattenExportLeaves`/`itemsToMap`, so nothing is emitted.
  - The messages are built from fixed text, `quoteOneLine` names and stage 1's one-line `textMeasureIssue`.
  - Errors use the existing catch: `ExportErrorScene` for a full file, one `# EXPORT ERROR:` line for a snippet.
  - Tests: duplicates (with and without a `next_to` dependent, and an exit sharing an ID) name the ID with no "cycle" mention. Stale caches (five vs three boxes in either location, a same-count wrong key, not the first item) reject in both modes with no `move_to(`, and the input is not mutated. Good keyed, legacy and missing-preview lines keep `line_1.move_to([5.311111, 0.000000, 0])`. All pass.
- **Duration independent of placement:** `computeSceneDurationSec` uses `selectExportLeaves` (same filter, no reorder) with no validation and no catch. The tests (7 s / 8.5 / 9 / same-time cycle 3 / empty 0.01) pass. The cycle message names both IDs and times for a later reference, and keeps the generic text for a same-time cycle.

- Out-of-scope changes found in the diff (files not in "Touched files"): none by file. The six stage-2 files are exactly the planned `codegen/` files. Everything else in `git status` is stage 1's verified set, the planning handoffs or ` M .gitignore`. The only unplanned change is the in-file encoding damage above.
- Claims in "Implementation notes" that could not be confirmed:
  - The mutation check (26 and 3 failures when the change is reverted). I did not revert anything.
  - The notes say the stage-1 files and other emitted strings were untouched. True for the files, but not for these seven strings in `manimExporter.ts`.

Verdict: **fail**. `status → implementing`, `owner_role: codegen-dev`.

Fix required:
- Restore the seven characters in `manim-timeline/src/codegen/manimExporter.ts`: U+2014 `—` at lines 521, 530, 671, 1349, 1441 and 1499, and U+2013 `–` at 1442 (`0–4s`), as in HEAD. Save the file as UTF-8 without BOM. Make no other change.
- Recommended: a small assertion that an exported scene with a non-mergeable cluster contains `— verify timing` (or a test that no codegen source contains U+00E2 U+20AC), so this cannot pass silently again.
- Afterwards, re-run the targeted vitest set and `npm run test`. The timing sweep need not be repeated, because only comments and messages change.

### Re-verification 2026-12-19 (after codegen-dev round 2)

| Gate | Command | Result |
|---|---|---|
| Targeted vitest (8 files) | plan's list, `PRACTICE_PROVIDER=disabled` | **pass**: `Test Files 8 passed (8)`, `Tests 163 passed (163)` |
| Encoding guard | `npx vitest run src/codegen/manimExporter.overlap.test.ts -t "encoding"` | **pass**: `2 passed`. The test is not vacuous: it requires `./manimExporter.ts` in the `import.meta.glob('./*.ts', ?raw)` set, scans every line, and asserts the real `—` in both export modes |
| Build | `npm run build` | **pass**: exit 0, `✓ built in 1.49s` |
| Full tests | `npm run test` | **pass**: `183 passed \| 1 skipped (184)` files, `1574 passed \| 1 skipped (1575)` tests |
| ESLint, 6 touched files | `npx eslint src/codegen/manimExporter.ts … manimExporter.overlap.test.ts` | **pass**: exit 0 |
| `npm run lint` (baseline) | `npm run lint` | `✖ 27 problems (23 errors, 4 warnings)`, the unchanged baseline in untouched files |
| Timing sweep | `python manim-timeline/scripts/timing-sweep/run_sweep.py` (repo root) | **pass**: `50 ok, 0 failed`, exit 0 |
| Encoding, byte-wise vs HEAD | Every modified or new file under `manim-timeline/src/` (26 modified + 6 new): strict UTF-8 decode (throws on invalid bytes), then a regex for `U+00E2 U+20AC`, `U+00C3/U+00C2`+continuation, `U+FFFD`, BOM and C0 controls (self-tested on `â€”` → 1 hit). Non-ASCII character multiset compared with `git show HEAD:…` | **pass**: 0 mojibake, 0 BOM, 0 control characters in all 32. `manimExporter.ts` is back to HEAD's `U+2014×6`, `U+2013×1`, with nothing added or lost. No touched file loses a non-ASCII character. The only additions are intended test/UI strings: Hebrew `א ם ז` in the codegen and stage-1 tests; `“ ” … ־` and Hebrew in stage 1's `textDirectionLint{,.test}.ts` |
| Line endings | `git ls-files --eol`, `git diff --numstat` with and without `--ignore-cr-at-eol` | **pass**: all six codegen files are `i/lf` in HEAD. The numstat is identical with and without `--ignore-cr-at-eol` (`62/0, 53/6, 34/5, 179/2, 240/1, 34/2`), so there is no line-ending churn in what would be committed. Working copies are each uniform: `manimExporter.ts`, `graphCodegen.ts` and `graphLiveValueCodegen.test.ts` are LF (`manimExporter.ts` 1714 LF, 0 CRLF, as before the round-1 damage); `manimExporter.overlap.test.ts` (1552 CRLF, 0 bare LF), `flattenExport.ts` and `flattenExport.test.ts` are CRLF |

- **Is the CRLF test file consistent with HEAD?** Yes, for everything git will commit. HEAD stores it as LF. With `core.autocrlf=true`, a uniform-CRLF working copy normalises back to LF on add, and the identical numstat shows no line differs by line ending alone. A fresh checkout of HEAD with this config would itself give CRLF, and the repo's working tree already mixes the two (codegen: 28 LF / 22 CRLF / 1 mixed). Uniform CRLF replaces round 1's mixed state, which was the one real inconsistency. I cannot prove from git what that file's working-tree endings were before stage 2, only that the committed form equals HEAD's style.
- **The z-index re-application adds no play or wait.** The `graphCodegen.ts` diff adds:
  - in `generateGraphOverlayZIndexLines`, `<v>.set_z_index(z)` for `_coord` and `set_z_index(z − 0.5)` for the guides, emitted with the existing static `set_z_index` lines;
  - inside the `_graph_update_coordinate` helper, `coord.set_z_index(coord.z_index)` right after each `coord.add(...)`, which runs inside the existing updater and reads a cached attribute.

  There is no `self.play`, `self.wait`, `Wait(`, `_wait_to` or `run_time` anywhere in the diff, and the sweep and the overlap timing assertions are unchanged.
- **The other readout fixes read the cached atlas only:** the comma branch uses `_graph_glyphs["0"]` / `_graph_glyphs["."]` and the space advance is `0.12 * scale`. There is no TeX inside the helpers (the existing test asserts this).
- **Scope:** the same six planned `codegen/` files. All other entries are stage 1's verified set, the planning handoffs and ` M .gitignore`.
- Not confirmed: codegen-dev's injected-mojibake mutation run. I did not modify files; the guard's non-vacuity was checked by reading it instead.

Verdict: **pass**. `status → reviewing` (manim-reviewer is re-checking the comma, the z-order while moving and the gap in parallel). Then docs-keeper, after stage 3, per the plan.

## Review notes (manim-reviewer / ui-reviewer — optional)

Findings in severity order, each with file:line and a concrete fix suggestion.

### manim-reviewer, 2026-12-19: `DotFrameCheck` render

**Verdict: pass** for the two shape changes this handoff asked me to check. The verifier's encoding fail above stands separately. The rendered export contains none of the seven damaged strings (it has no cluster note and no series/sequence error), so it does not affect this result.

**Setup.** Exported with the working-tree exporter (stage 1 + 2 uncommitted) through a throwaway vitest harness outside the repo. The scene used home + side frame (col 1), a camera pan 0–0.5, axes `x_range=[-2, 2, 1]`/`y_range=[-1, 4, 1]` on the side frame (0.6), plot `x**2` (1.6) and two dots with intro 2.6–3.0:
- P: fixed label, `(x, y)` at font 18, precision 1, guides.
- Q: fixed label, template `f(x) = {y}` at font 28, precision 2, guides.

Then a hold, graph-follow 4.5–6.5 (P −1.5→−0.4, Q 0.5→1.45, through several decimal changes), exit 7.5–8.0 and a text line at 8.5. As a control I exported the same items with the HEAD exporter (`git archive` copy). Both were rendered at `-ql` through `/api/render` on the user's 8765 (24 s / 26 s), plus 1080p single frames via `/api/render_frame` at 3.5 and 6.4. Files are in `%TEMP%\opencode\DotFrameCheck.py` and `%TEMP%\opencode\DotFrameCheck-output\` (`new-ql.mp4`, `head-ql.mp4`, `frames\sheet-*.png`, `frames\hq-*.png`).

**Requested checks**

| Check | Result | Evidence |
|---|---|---|
| Readout and guides beside the dot from their first frame on a non-home frame | **pass** | New: both readouts and all four guides fade in with the dots at 2.67–3.0 s and sit beside them through the 3.0–4.5 hold. HEAD control: none visible for the whole hold; they pop in at 4.5 s when motion starts (`sheet-head.png` 3.0/3.5/4.4 vs 4.8). No jump at 4.5 in the new render. |
| Decimal point on the digit baseline | **pass** | 1080p ink boxes (y px): P `1.5` → `1` 482–494, `.` 493–494; `2.3` → `2` 482–494, `.` 493–494. Q `0.25` (font 28) → `0` 758–778, `.` 775–778. Q `2.10` at 6.4 → `2` 510–529, `.` 526–529. HEAD at 6.4: `.` 518–521, i.e. at mid-height (`2·10`). Correct at both font sizes and in both label paths. |
| Timing unchanged | **pass** | HEAD and new export give identical `run_time=`/`_wait_to(`/`wait(` sequences (38 tokens). Both renders are 9.066 s (136 frames at 15 fps). The only Python diff is the shift line (`DotFrameCheck.py:183`) and the period branch (`:38-42`). |
| After exit | **pass** | 7.9 s and 8.1 s: dots, labels, readouts and guides are all gone; nothing doubled or left behind. No ghost glyphs during the motion (old digits are retired). |

**Static rules check: pass.** Only `HebrewMathLine` (`_graph_glyphs`, labels, the `f(x) =` piece, the end line). `Axes` has explicit `x_range` and `y_range`. No TeX in `_graph_coordinate_glyphs`/`_graph_update_coordinate`/`_graph_update_dot`. One shift of the frame group after both `_update` calls and before the first `self.play`. The exit `FadeOut` includes `_coord` and both guides. No sound paths.

**Findings (none block this handoff; all are outside its Touched-files scope)**

1. **Comma floats at mid-height (low, existing behaviour, same flaw the period had).** In `(−1.5, 2.3)` at font 18 / 1080p, the comma's ink is y 486–490: centred on the digits (482–494, centre 488), its bottom 4 px *above* the baseline (494).
   - **Drop needed:** about **7 px at 1080p font 18 = 0.052 units × scale (≈0.54 × digit ink height)**. That puts the comma's top on the period's top (493) and its tail about 3 px (≈0.02 units × scale) below the baseline.
   - Source: `graphCodegen.ts:913-916`, emitted as `DotFrameCheck.py:38-41`.
   - **Fix:** add a branch that aligns the comma's top with a period's top, from the cached atlas only:
     ```python
     elif char == ",":
         dy = (-_graph_glyphs["0"].height / 2.0 + _graph_glyphs["."].height) * scale - glyph.get_top()[1]
     ```
     Extend the period test in `graphLiveValueCodegen.test.ts` ("sits the period on the digit baseline…") to assert the comma branch.
2. **Curve and guides draw over the readout (low, existing).** `graphCodegen.ts:559-566` gives the dot and `_lbl` the dot's z-index but not `_coord` or the guides, so they stay at z 0 under the plot (z 10). In `hq-new-3.5.png` the blue curve and P's vertical guide cross `(−1.5, 2.3)`.
   - **Fix:** emit `${dVar}_coord.set_z_index(z)` when `showCoordinates`. Optionally give the guides `z − 0.5`, so they stay under the dot but above the plot. Reusing `graphDotAnnotationVars` here keeps the list in one place.
3. **Wide gap after the comma (cosmetic).** The space is `0.24 * scale` (`graphCodegen.ts:905`). At font 18 that is a 35 px gap between `,` and `2` at 1080p, about 2.7 digit widths, so `(−1.5,   2.3)` reads as two labels.
   - **Suggestion:** about `0.12 * scale`.
4. **Test-scene layout, not an exporter issue.** Q at y = 0.25 puts its downward readout on the x-axis line. A scene author should set `coordinateDir` (e.g. `RIGHT`) for dots near an axis.

Temporary HEAD copy removed after the review. No repo file other than this section was edited, and nothing was written to the repo's `media/`.

### manim-reviewer, 2026-12-19 (round 2): readout fixes re-checked

**Verdict: pass.** I re-exported the same `DotFrameCheck` items from the current working tree, using the same harness outside the repo. Then I rendered `-ql` on 8765 (24.3 s) and 1080p frames via `/api/render_frame` at 3.5, 5.3 (mid-motion) and 6.4. The export has no `EXPORT ERROR` and no mojibake.

The Python diff against round 1 is exactly the three fixes:
- `0.12 * scale` space (`DotFrameCheck.py:32`).
- The comma branch (`:40-41`).
- `coord.set_z_index(coord.z_index)` after each glyph swap in both readout paths (`:98`, `:107`).
- `_coord` at the dot's z and guides half a step below: P 11 / 10.5, Q 12 / 11.5 (`:183-185`, `:188-190`; plot is 10).

| Check | Result | Evidence (1080p ink, y px) |
|---|---|---|
| Comma top level with the period's top, tail a little below the baseline | **pass** | 3.5 s `(−1.5, 2.3)`: digits 482–494, `.` 493–494, `,` **493–497**. 5.3 s `(−1.2, 1.5)`: digits 589–601, `.` 599–601, `,` **599–604**. The top matches the period exactly; the tail is 3 px below the baseline (round 1: `,` 486–490, floating). |
| Gap after the comma | **pass** | The ink gap `,`→`2` is 18 px (round 1: 35 px), about two digit widths. The label now reads as one `(x, y)` pair (`z-new35-P.png`, `z-new53-P.png`). A typographic word space would be about 7 px (≈`0.05 * scale`). That is optional polish, not a defect. |
| Readout stays above the curve while the dot moves | **pass** | At 5.3 s (after several glyph swaps) the curve runs through the `1` of `1.5`. Sampling the curve's path through rows 586–605 gives `BBBBBBBBBBBBWWWWBBBB`: glyph ink replaces the curve where they cross, so the readout is on top, and the re-applied z-index holds after swaps. At 6.4 s the vertical guide passes through Q's `=` and the `=` stays on top. In the round-1 export the same moment had no crossing (wider label), so the proof is the new frame itself. |
| Timing unchanged | **pass** | `run_time=`/`_wait_to(`/`wait(` sequence identical to round 1 and HEAD (38 tokens). Render length 9.066 s, the same as both earlier renders. |
| Exit / leftovers | **pass** | 7.9 s shows only the tail of the 7.5–8.0 fade, and 8.1 s is empty: no ghost glyphs or guides. |

**Note (no action needed):** z-bands are per dot, so Q's guides (11.5) draw above P (11). This was not visible in this scene. Two dots whose guides cross the other dot's readout would show it.

Files are in `%TEMP%\opencode\DotFrameCheck-output\`: `new-ql.mp4`, `frames\hq-new-{3.5,5.3,6.4}.png` and the zoom crops. Round 1 is in `r1\`. No repo file other than this section was edited, and nothing was written to the repo's `media/`.

## Docs delta (docs-keeper)

- README sections touched, `*Last updated:*` trailer extended: yes. Scene items → Dot labels and coordinates (readout and guides in the frame shift from the first frame, decimal point and comma on the baseline, draw order), Export to Python (new "Export errors" bullet: duplicate ID, stale measurement, later `next_to`; duration still computed), Troubleshooting rows; trailer "Proof-scene fixes". Per-leaf duration table unchanged (no timing change; sweep 50 ok).
- ARCHITECTURE.md touched: no for this stage (Copilot changes are in the stage 3 handoff).
- idea.md item closed or updated: none.
