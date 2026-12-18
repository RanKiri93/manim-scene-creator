---
slug: copilot-proof-scenes
created: 2026-12-18
status: done
owner_role: copilot-dev
next_tool: any
source: user request — proof-scene training round 1 (Proposition 4.4.2)
---

<!--
Copy this file to docs/handoffs/<created>-<slug>.md.
Each role appends ONLY its own section. Never edit a section written by an earlier role;
add a dated note under your own section instead. Update the frontmatter `status`,
`owner_role`, and `next_tool` when you hand off.
-->

## Plan (architect)

### Goal
Given a whole proof, the Copilot should propose one editable scene that preserves the argument and notation, leads the viewer left through the proof, and keeps a readable statement beside the work. Teach this with one revisable recipe in both prompt modes, a loop-only check and five small, offline-scored practice requests. Round 1 establishes defaults, not a fixed four-frame template.

### Non-goals
- Do not teach, test for or implement anything from “Open for thought” in `lessons.md`. No speculative use of empty space. Do not invent a proof, change its mathematics or generalize this example’s symbols, colours per symbol, beat count or timestamps.
- No model training, paid or live provider calls, keys, new loop tools, new scene kinds, project-format changes, editor UI, renderer, parser or narration changes. Do not import external files into the app/tests, copy projects or measurements into the repo, or touch the user's `.gitignore` WIP.

### Touched files

Paths below are under `manim-timeline/src/agent/` unless qualified. Work in this order, within `copilot-dev`.

**1. Copilot action contract and draft — only the prerequisites for executable examples.** The editor already has pins and markers, but `normalizeTextLine` currently drops `pinnedToScreen`, and `TIMELINE` only accepts insert/remove/scale. Prompt text alone cannot produce either result. Do not fake them with repeated lines, frame labels or pre-pinned fixtures.

- `schemaFragments.ts` — expose `pinnedToScreen` in the shared text properties for CREATE/UPDATE. Add the add-only `TIMELINE` edit `{op:"marker", at:<seconds>}` to `TIMELINE_EDIT_SCHEMA` and Gemini's `ANY_EDIT_SCHEMA`. Share declarations for proof fields used by the examples that the flat schema currently omits (notably `raw`, `font`, `label`, `posSteps`, style UPDATE `segments`, rectangle `targetIds`, `buff`, `runTime`).
- `types.ts`, `providers/gemini.ts` — wire the same fields into canonical and flat schemas, including drawable `frameId`; extend the agent's `TIMELINE` edit union only, not `lib/timelineSurgery.ts` or the six top-level actions. Keep descriptions specific to the relevant kind/operation.
- `validate.ts` — preserve boolean pins on text-line CREATE and UPDATE, including a first pin and explicit unpin; reject malformed values. Exclude marker edits from both virtual clip/camera surgery passes.
- `timelineEdits.ts` — normalize finite, nonnegative marker times (including zero), describe them for proposal/history, and skip surgery in `checkTimelineEdits`. A marker moves no clip.
- `previewSelectors.ts`, `cameraProposalSummary.ts` — keep marker edits out of `applyTimelineEdit`; marker requests appear in the proposal list, not as synthetic clips or camera changes.
- `commit.ts` — apply a marker in action order via the existing store `addTimelineMarker(at)` inside the batch. Reuse its numbering, sorting and duplicate handling; never replace the marker list.
- `loop/inspect.ts` — use `lib/screenPins.ts`'s `isPinnedToScreen` / `screenPinMapping` with home frame and sampled camera pose for both reported centres/sizes and measured text overlap checks. Otherwise the loop “fixes” a correctly pinned summary as off-camera after a pan.

**2. Prompt and practice**

- `systemPrompt.ts` — describe the supported pin and marker in the existing frame/timeline rules only. Do not change `buildSystemPrompt`: it already appends `RECIPES_SECTION` in both modes, then `LOOP_RECIPE` only in loop mode, then custom rules.
- `recipes.ts` — append **R25. Build a scene from a whole proof** (highest number is R24, despite R18 being last) and one `- R25:` check in R7's `LOOP_RECIPE`. Keep the guidance together and short; refer back to R9/R10/R14. Put provenance in a TypeScript comment **outside** the prompt strings: distinguish the four prior user corrections, B1–B4/D1–D7 confirmed in round 1, dimension-theorem house defaults and technical text safeguards. No example identifiers, review history or file paths in the prompt.
- `practice/cases.ts` — append the five cases below, each with a prompt, fresh base, named semantic checks with failure details, `exportOk` and `golden.actions` for `goldenProvider`. Share small fixture builders where it avoids repetition.
- `practice/scenes.ts` — add only the tiny starting statement and stacked chain needed below. Use the existing `textLine` helper for single segments; derive genuinely mixed lines with the real parser. The runner already supplies `home` at (0, 0); add frames through actions.

**3. Tests** — `loop/teachRecipes.test.ts`, `practice/practice.test.ts`, `validate.test.ts`, `providers/schema.test.ts`, `loop/exposeRetime.test.ts` — coverage specified below. No runner or hash-algorithm changes.

**4. Documentation, after verification (`docs-keeper`)**

- `.agents/skills/proof-scene-workflow/SKILL.md` — append a short **Training rounds** note: round 1 = Prop 4.4.2, confirmed lessons applied via this handoff (link it); next round collects several different proof shapes before revisiting the recipe and cases. The example's review iterations are not separate training rounds.
- `manim-timeline/src/agent/ARCHITECTURE.md` — update §3.3 pin/marker support, §7.0a practice totals (30 requests, 27 golden) and §8's stale recipe range and loop check.
- `manim-timeline/README.md` — update **AI Copilot** and the `*Last updated:*` trailer, including the stale “25 … one per recipe” description. Describe guidance and offline checks, not verified model quality.

### Round 1 evidence and recipe content

Read-only: under `%TEMP%\opencode\proof-scenes\round1\`, use `final\lessons.md` §(a) for decisions, `final\prop-4-4-2-root-multiplicity.json` for the approved shapes/timing and `build-notes.md` for failure modes. The final left tags supersede the early right-hand measurements. Compare `%USERPROFILE%\OneDrive - Technion\Desktop\Technion\Manim scenes\stage0-dimension-theorem\dimension-theorem.json` and the workflow skill §3 for house style. These are references, not runtime dependencies.

- **Plan the beats.** Preserve the supplied argument. Use statement → key idea if present → setup/substitution and worked steps → conclusion, grouping or splitting to fit the proof. Use the current frame, then one frame per beat to its left (chain `FRAME` adds from the preceding frame or reuse occupied cells). Give drawables their frame, use `camera_move` targeting that frame and mark each beat's first content, not the preceding camera move.
- **Statement and space.** Pinned title (about 44 pt) and full claim first. Fade away the long statement; before the first pan, condense it to two pinned 24–26 pt lines on the left: bold `טענה:` + hypothesis, then `\Longleftarrow` + conclusion with quantifiers explicit. One grey `surroundingRect` around both (`#9aa4b2`, buffer 0.22). Use frame-local `posSteps`, x ≈ −4.35 in 16:9, proof on the right, Hebrew right-aligned, 0.3 safe margin; adapt to `cameraFrame`, not fixed world coordinates. Headings 34, body 30, notes 24.
- **Explain the argument.** Use complete sentences with explicit subjects, break wide lines, distinguish a fixed value with a consistent subscript from a bound variable throughout. A clarifying line may make a verbal step visible; explicitly identify such additions in the reply. State the trick in one sentence and box its identity in `#F7D96F`. Only morph algebra when the rearrangement is the lesson: same y, explicit zero-based `pairs` from source to target, box the final form.
- **Worked chain.** State the assumption, then substitution, then stacked equalities that stay visible. Each justification is a separate short grey (`#94a3b8`) 22–24 pt line, starting with its row and centred vertically on it. Align the tags' **right edges** in one column a fixed gap (about 0.55) left of the entire chain's leftmost ink, not individually left of each row. Keep clear of the card and margin.
- **Hebrew and colour.** Hebrew implication uses `\Longleftarrow`. Ordinary math cyan (`#00FFFF`); isolate each recurring key symbol as a math segment and give it a distinct, consistent non-cyan colour everywhere. Wrap each multi-segment formula inside Hebrew in a single top-level `\en{…}`; do not group independent RTL terms like the implication and conclusion. Formula-only lines can use `baseDir:"ltr"`. Close all math delimiters. Never split a `\left(` / `\right)` pair across segments: keep it together or use `\big(` / `\big)`.
- **Pace and finish.** Without narration use about 15 visible characters/s, at least 0.8 s per line, gaps of 0.1 s, first pan 1.2 s, later pans 0.9 s. Give the reason in words, then a heading such as `התוצאה היא` before the yellow-boxed result. Blink the pinned summary and hold 2 s with a stationary final-frame camera clip, not another beat.
- **Loop check.** Inspect the relevant ids just after writes, transitions and the last blink, not mid-write. Check frame order/timing, persistent pins, formula order and mappings, chain/tag alignment and clearance. Use the existing snapshot when available and `check_export`; don't claim measured fit from placeholders.

### Invariants at risk

- `systemPrompt.ts`, `validate.ts`, `textDraft.ts`, `commit.ts` — full LaTeX `raw`, project font (fallback Alef), no UI measurements or styled segments on CREATE. Apply colour with matching `raw` + segment styles by parsed index on UPDATE, later in the same loop draft or after approval in single mode. `lib/textSegments.ts` supplies language and order; text-only `||` is not a math split.
- `lib/textSegments.ts`, `hebrew_math_line.py` — adjacent pieces simplify indexing; whitespace still occupies a segment slot but no longer inflates boxes since `64f9d20`. Do not turn the early workaround into a ban on spaces or redo that fix.
- `textTransforms.ts` and `loop/exposeTransforms.test.ts` — the saved example exits its sources by 10.35 s then references them at 10.45 s. The Copilot rightly rejects that sequence. Use whole-line transforms from **still visible, finished** claim lines, fading only unused statement lines, or write the summary anew after the fade. Never weaken validation. Finish the card and its box before panning.
- `frameEdits.ts`, `cameraRequests.ts`, `loop/draft.ts` and `lib/screenPins.ts` — real frames and valid targets, non-overlapping pans; no `frameId` on effects or pin flag on the rectangle. The rectangle follows only if **all** targets are pinned. Older work can intentionally be outside the new camera.
- `types.ts`, `schemaFragments.ts`, `providers/gemini.ts`, `loop/tools.ts` — canonical and flat schemas must agree; keep Gemini flat. Do not send saved-project fields as actions. `commit.ts` adds frames first, re-reads the store per action and records one undo. `store/useSceneStore.ts` and `lib/timelineMarkers.ts` own marker merging (within 0.05 s); no writes during preview.
- `practice/run.ts` — score validated results via `session.frames()`, `scene` and normalized `session.actions`, not generated ids or the golden objects. No measure server in practice; check position relationships or use fixed local measurement stubs in tests, not unmeasured placeholder widths. `promptFingerprint()` derives from the loop prompt and tool specs; no saved digest to update.

### Test plan

Add five cases in `practice/cases.ts`; each golden must pass through the real draft loop and an idle answer must fail. Keep proof-specific content here, not in R25.

| Case | Starting point and checks |
|---|---|
| `proof-beats` | Empty scene, a short supplied proof such as “the square of an even integer is even”. Check actual claim, argument and conclusion on successive leftward frames, matching full-frame pans and beat markers, heading before boxed result, summary blink then final hold. Distinguish the hold from a transition. |
| `proof-pin` | Unpinned statement on `home`. Check the claim gives way to two genuinely pinned summary lines with hypothesis and quantified conclusion, one inherited grey box targeting both, all ready before the first leftward move. |
| `proof-tags` | Short stacked chain of differing widths. Require distinct small grey tags, paired by time and y, sharing a right edge left of the widest extent (e.g. `next_to` LEFT of one common reference, then `set_y` per row). Check the earlier rows remain, with no replacement morph or premature exit. |
| `proof-split` | Hebrew sentence with an individually coloured factor. Check parsed `lang:"en"` math pieces in the intended order inside the wrapped formula, Hebrew outside, correct isolated colour, and balanced scalable delimiters per segment. |
| `proof-implies` | Hebrew premise and consequence. Require the intended order and exact `\Longleftarrow` math token, not a reversed arrow or an unrelated occurrence in a label. |

- `practice/practice.test.ts` → `practice set`: update both exact 25 counts and test name to 30; require all five goldens. Keep the parametrized golden/idle tests; add targeted wrong-answer checks (e.g. one missing pin, misaligned or late tag, unwrapped split, wrong arrow, rightward frame). Retain `practice history`'s eight-hex fingerprint and report tests.
- `loop/teachRecipes.test.ts` → `prompt` and `Whole proof (R25)`: assert one R25 in both modes, R25 check only in loop, literal TeX escapes, no provenance/example leakage, existing style rules unchanged. Exercise a pan with stub-measured text: fixed camera-relative pin, inherited box, overlap detection and unpinned control. Use unequal stub widths to verify tag edges rather than centres.
- `validate.test.ts` → `textLine screen pins` and `providers/schema.test.ts` → `text line provider schema parity`: check CREATE, UPDATE, false, absent, malformed pin and matching canonical/Gemini fields. Keep `loop/exposeTransforms.test.ts`'s exited-source rejection.
- `loop/exposeRetime.test.ts` → `schemas and prompt`, `Retime and make room (R16)` and `Approve applies a TIMELINE action through the store`: extend exact op/error lists, exercise marker at zero, invalid times, duplicate suppression, no clip/camera movement in draft/preview, and one undo restoring markers, frames and items together.

Run from `manim-timeline/` in a fresh PowerShell session. Explicitly disable the opt-in external runner even if provider keys are already set (`practice/practice.run.test.ts` otherwise auto-selects one). The in-tree tests replay goldens in memory without writing reports/history.

```powershell
$env:PRACTICE_PROVIDER = 'disabled'
npx vitest run src/agent/loop/teachRecipes.test.ts src/agent/systemPrompt.test.ts src/agent/practice/practice.test.ts src/agent/validate.test.ts src/agent/providers/schema.test.ts src/agent/loop/exposeRetime.test.ts src/agent/loop/exposeTransforms.test.ts src/agent/frameEdits.test.ts src/lib/screenPins.test.ts src/store/useSceneStore.history.test.ts
npx vitest run src/agent
npm run build
npm run test
npm run lint
```

Require clean touched files. No `npm run practice`, live chat, network or render. Report offline evidence only.

### Open questions

None.

## Implementation notes (copilot-dev)

All 18 changed files are within Touched files (paths under `manim-timeline/src/agent/`). I did not commit anything. I left the user's `.gitignore` WIP alone, made no live or paid model calls, did not run `npm run practice`, and opened the round-1 references read-only.

**1. Action contract**
- `timelineEdits.ts`: added the `AgentTimelineMarkerEdit` type (`{op:"marker", at}`), `AgentTimelineEdit` (= `TimelineEdit | marker`) and the `isMarkerEdit` function. `normalizeTimelineEdit` accepts a finite `at` ≥ 0, including 0, and rejects anything else with "marker needs at = a scene time in seconds (a finite number ≥ 0)". The bad-op message now lists "marker". `describeTimelineEdit` returns "marker at Xs", which the proposal list (`AgentPanel`), the loop log and the history show through their existing calls. `checkTimelineEdits` skips markers.
- `types.ts`: the `TIMELINE` action carries `AgentTimelineEdit`. `lib/timelineSurgery.ts` and the six top-level actions are unchanged. The canonical CREATE and UPDATE schemas now declare `frameId`, the layout fields, the text-line fields and the surroundingRect fields below.
- `schemaFragments.ts`: new shared declarations:
  - `LAYOUT_PROPERTIES` (`label` and `posSteps`, with a step schema whose `refKind` is limited to line, axes and shape, the values the validator accepts).
  - `FRAME_ID_SCHEMA`.
  - `TEXT_LINE_PROPERTIES` (`raw`, `font`, `pinnedToScreen`, and `segments` for style UPDATEs).
  - `SURROUNDING_RECT_PROPERTIES` (`targetIds`, `segmentIndices`, `buff`, `runTime`).
  - `marker` added to `TIMELINE_EDIT_SCHEMA` and `ANY_EDIT_SCHEMA`.
  - The existing shared `color` description now mentions surroundingRect, rather than adding a second `color` key.
- `providers/gemini.ts`: the flat item and the updates use the same fragments. The inline `frameId` is replaced by `FRAME_ID_SCHEMA`, and the action description mentions markers. The schema stays flat; a test asserts there is no `oneOf`, `anyOf`, `const` or `additionalProperties` in it.
- `validate.ts`:
  - On text-line CREATE, `pinnedToScreen: true` is kept. `false`, `null` or an absent value are left off. A non-boolean is an error.
  - On text-line UPDATE, `true` pins. `false` or `null` unpins, stored as `pinnedToScreen: undefined` like the editor's checkbox. A non-boolean is an error.
  - Pins on other kinds are still dropped. A rectangle never keeps a pin, because `normalizeSurroundingRect` does not copy the field.
  - Both virtual-surgery passes (the camera/third pass and `virtualStateAfter`) skip marker edits.
- `previewSelectors.ts` and `cameraProposalSummary.ts`: marker edits are skipped, so there are no synthetic clip moves or camera changes.
- `commit.ts`: a marker calls `s.addTimelineMarker(e.at)` in action order inside the existing paused-history batch. It still re-reads `getState()` per action, keeps frames first and records one undo step.
- `loop/inspect.ts`: a new `placedBox()` helper uses `isPinnedToScreen` and `screenPinMapping`, with the item's home frame and `cameraPoseAtTime`. Both the reported `center` and `size` and the measured `textOverlaps` go through it. Pinned rows report `pinned: true`.
  - **Deviation (small):** a surroundingRect has no `posSteps`, so inspect gives it no geometry. Its rows now report `pinned: true` when all its targets are pinned. The "inherited box" test and the R25 loop check need this.

**2. Prompt and practice**
- `systemPrompt.ts`: rule 11 gains one "Screen pins" bullet: textLine only, the rectangle follows when all its targets are pinned, never pin the rectangle, UPDATE false unpins. Rule 14 gains one `marker` bullet. `buildSystemPrompt` and the text-line rules are unchanged.
- `recipes.ts`: R25 is appended at the end of `RECIPES_SECTION`, after R18, with 7 short steps that refer back to R9, R10 and R14. The R7 loop recipe gets one `- R25:` check. The provenance is a TypeScript comment above the strings: the four earlier user corrections, round-1 B1–B4/D1–D7, house defaults and technical safeguards. No identifiers, history or paths reach the prompt, and a test checks this.
- `practice/scenes.ts`: new `parsedLine` (segments from the real `parseSegments`), `measuredStub` (a fixed local measure with no server), `proofStatement` (an unpinned mixed claim on `home`) and `proofChain` (three single-segment rows using the existing `textLine` helper, with stub widths 3.2, 1.8 and 2.4).
- `practice/cases.ts`: five cases appended: `proof-beats`, `proof-pin`, `proof-tags`, `proof-split` and `proof-implies`. Each has named checks with failure details, `exportOk` and a golden. Small shared builders: `proofLine`, `summaryActions`, `pan`, `box`, `marker`, `frameLeft`, plus `cameraStory`, which tells pans from the stationary hold.
  - Markers are scored from normalized `session.actions`, because the draft has no marker store.
  - Positions come from `inspectDraft`. Tag right edges are `centre + width / 2`, compared against the stub-measured rows.

**3. Tests**
- `practice/practice.test.ts`: counts and the test name now say 30, and all five proof goldens are required. A new describe block, "whole-proof practice cases catch wrong answers", covers:
  - `proof-pin`: one line unpinned; the box still drawing at the pan.
  - `proof-tags`: misaligned right edges; a late tag; a row exiting.
  - `proof-split`: an unwrapped split; a `\left(` / `\right)` pair split across pieces.
  - `proof-implies`: `\Longrightarrow`; the reversed order; the arrow only in a label.
  - `proof-beats`: a rightward frame; a marker on the pan; the hold missing.
  - The history and report tests, including the 8-hex fingerprint, are unchanged.
- `loop/teachRecipes.test.ts`: new `Whole proof (R25)` block.
  - A pan with stub-measured text: the pinned line keeps its camera-relative place and size and is `inCamera`. The unpinned control goes `outside: ['right']`. A box around only pinned lines reports pinned; a mixed box does not. The overlap is found where the pinned line is drawn after the pan.
  - Tags with unequal stub widths share a right edge 0.55 left of the chain while their centres differ.
  - `prompt` block: R25 appears once in both modes, its check only in the loop, TeX escapes are literal, there is no leakage, and the key text-line rules are still present.
- `validate.test.ts`: new `textLine screen pins` block: CREATE true, false and absent; UPDATE pin and unpin; malformed values on CREATE and UPDATE; pinning in the same loop draft; the pin dropped on a rectangle.
- `providers/schema.test.ts`: `text line provider schema parity` checks that 12 fields are present and identical (`toEqual`) across canonical and Gemini, for both CREATE and UPDATE.
- `loop/exposeRetime.test.ts`:
  - Exact op lists and error text.
  - A marker at 0 and inside a clip, with no clip or narration movement in the draft.
  - Invalid times (−0.5, `'3'`, null, undefined, Infinity).
  - Preview and camera summary unaffected; `describeTimelineEdit` for markers.
  - Commit: action order with an insert in between, near-duplicate suppression (2.01 → 2, 6.03 → 6), and one undo restoring markers, frames and items together.
- `loop/exposeTransforms.test.ts` (the exited-source rejection) is unchanged and passes.

**Other deviations**
- Practice fixtures carry synthetic `measureStub` widths. These are not copied measurements; the plan allows fixed local stubs.
- The `proof-pin` golden fades the statement and writes the summary fresh. It does not morph, per the textTransforms invariant.

**Commands** (fresh PowerShell, run from `manim-timeline/`, `$env:PRACTICE_PROVIDER='disabled'`)
- Targeted list from the test plan (10 files): `Test Files 10 passed (10) · Tests 218 passed (218)`
- `npx vitest run src/agent`: `Test Files 34 passed (34) · Tests 323 passed (323)`
- `npm run build`: `✓ built` (only the existing chunk-size warning)
- `npm run test`: `Test Files 175 passed | 1 skipped (176) · Tests 1408 passed | 1 skipped (1409)`
- `npm run lint`: `✖ 27 problems (23 errors, 4 warnings)`, the same as the HEAD baseline. `npx eslint` on the 18 touched files prints nothing (clean).

**Left undone**
- §4 documentation belongs to docs-keeper: the `proof-scene-workflow` "Training rounds" note, ARCHITECTURE §3.3/§7.0a/§8, the README AI Copilot section and its trailer.
- I have not checked model quality. Everything above is offline evidence: the goldens replay in memory and `exportOk` is the TS exporter, not a render.

## Verification (verifier)

Run 2026-12-18 by verifier from `manim-timeline/`, fresh PowerShell, `$env:PRACTICE_PROVIDER = 'disabled'`. No live model calls, no `npm run practice`, no render.

| Gate | Command | Result |
|---|---|---|
| Targeted list (10 files) | `npx vitest run src/agent/loop/teachRecipes.test.ts … src/store/useSceneStore.history.test.ts` | pass: `Test Files 10 passed (10) · Tests 218 passed (218)`, exit 0 |
| Copilot suite | `npx vitest run src/agent` | pass: `Test Files 34 passed (34) · Tests 323 passed (323)`, exit 0 |
| Build | `npm run build` | pass: exit 0, `✓ built in 1.55s`, no `error TS`; only the existing chunk-size warning |
| Full tests | `npm run test` | pass: `Test Files 175 passed \| 1 skipped (176) · Tests 1408 passed \| 1 skipped (1409)`, exit 0 |
| Lint | `npm run lint` | 27 problems (23 errors, 4 warnings), the known HEAD baseline. Every file listed is under `src/lib`, `src/panels` or `src/timeline`, none under `src/agent` |
| Lint, touched files | `npx eslint <the 18 touched files>` | pass: no output, exit 0 |
| Practice, verbose | `npx vitest run src/agent/practice/practice.test.ts --reporter=verbose` | pass: 70/70. Each of the 5 goldens passes every check, the idle answer fails all 5 cases, and the 9 wrong-answer tests pass |
| Codegen timing sweep | n/a | no `src/codegen` or `lib/time.ts` change |
| Schema migration | n/a | `types/scene.ts` is unchanged, so `PROJECT_VERSION` does not apply |

Specific checks (from reading the diff):
- **Schema parity (canonical vs Gemini):** pass. Both schemas spread the same fragments (`FRAME_ID_SCHEMA`, `LAYOUT_PROPERTIES`, `TEXT_LINE_PROPERTIES`, `SURROUNDING_RECT_PROPERTIES`) in CREATE and UPDATE, in the same order as the other spreads. `providers/schema.test.ts` uses `toEqual` on 12 fields across all four schemas and asserts Gemini has no `oneOf`/`anyOf`/`const`/`additionalProperties`. `marker` is in `TIMELINE_EDIT_SCHEMA` and `ANY_EDIT_SCHEMA`, and exact op enums are asserted in `exposeRetime.test.ts:191,194`. No key collisions with later spreads, apart from the shared `color` described below.
- **Marker moves no clips, one undo step:** pass. Every `applyTimelineEdit` call site is guarded with `isMarkerEdit`: `validate.ts:538`, `validate.ts:2104`, `timelineEdits.ts:111`, `previewSelectors.ts:93`, `cameraProposalSummary.ts:40`. `tsc` would reject an unguarded one, because `applyTimelineEdit` takes only `TimelineEdit`. `commit.ts:69` calls `addTimelineMarker` inside the paused-history batch. The tests confirm draft starts and narration are unchanged, preview `mergedItems` keep item identity with `ops.size 0`, the camera summary is unchanged, and `pastStates` has length 1 after commit, while one undo restores markers `[2]`, frames and items together.
- **Pins survive validate and commit:** validate is confirmed by the `textLine screen pins` tests (true/false/absent/malformed on CREATE and UPDATE, same-draft pin, rectangle drops it). Commit is confirmed **by code reading only**: `addItem` stores the validated item as is (`useSceneStore.ts:1023`), and a non-`raw` UPDATE goes to `updateItem`, which does `Object.assign` (`useSceneStore.ts:1069`), so `pinnedToScreen: undefined` clears the pin. No test commits a pinned line through the store. My throwaway probe test was blocked by edit permission.
- **R25 once per mode, loop check only in loop:** pass. `teachRecipes.test.ts › prompt` asserts one `R25. Build a scene…` in both modes, no `   - R25:` in single mode and exactly one in loop mode. `buildSystemPrompt` is unchanged.
- **No example leakage in prompt strings:** pass. Grepping the added lines of `recipes.ts`, `systemPrompt.ts`, `schemaFragments.ts`, `gemini.ts` and `types.ts` for `4.4.2|r_0|dimension|lessons|handoff|TEMP|.json|.md|round|multiplicity|B1–4|D1–7` finds matches only inside the TypeScript provenance comment, outside the strings. The R25 example `$x_0$` is generic. The test regex also guards the R25 text.
- **`textTransforms` not weakened:** pass. `git diff --quiet` on `textTransforms.ts`, `loop/exposeTransforms.test.ts`, `src/lib`, `src/store`, `loop/tools.ts` and `practice/run.ts` exits 0. The exited-source rejection test is untouched and passes.

Implementer deviations — all acceptable:
1. *`inspect` reports `pinned: true` on a surroundingRect whose targets are all pinned:* acceptable. It uses `lib/screenPins.isPinnedToScreen`, the same rule as the canvas and export, invents no geometry, and stays within `loop/inspect.ts`.
2. *Synthetic `measureStub` widths in practice fixtures:* acceptable. The plan's `practice/run.ts` invariant explicitly allows fixed local stubs, and the values (3.2/1.8/2.4) are round synthetic numbers, not copied measurements.
3. *`proof-pin` golden fades the claim and writes the summary fresh (no morph):* acceptable. The plan's textTransforms invariant lists this as an allowed option, and the `proof-pin` check accepts either exit or morph.
4. *Markers scored from normalized `session.actions`:* acceptable. The plan names normalized `session.actions` as a valid scoring source, the draft has no marker store, and `run.ts` is unchanged.
5. *Shared `color` description extended rather than adding a second `color` key:* acceptable. A second key would be overridden by the later `MATRIX_PROPERTIES` spread anyway. This also explains why `posSteps.refKind` is limited to `line | axes | shape`, which matches `validate.ts:1370`.

- Out-of-scope changes found in the diff (files not in "Touched files"): none. All 18 modified files are listed. ` M .gitignore` is the user's pre-existing WIP and was left alone, and the handoff file itself is untracked as expected.
- Claims in "Implementation notes" that could not be confirmed: the claim that the pin survives **commit** is unconfirmed by test (it holds on code reading, see above). Everything else was reproduced. Model quality is untested by design (offline evidence only).

Verdict: **pass**. Suggested follow-up (non-blocking, for a later copilot-dev touch): add a `commit.test.ts` case that commits a pinned CREATE and an unpinning UPDATE through the store.

## Review notes (manim-reviewer / ui-reviewer — optional)

Findings in severity order, each with file:line and a concrete fix suggestion.

## Docs delta (docs-keeper)

- README sections touched, `*Last updated:*` trailer extended: yes — AI Copilot (new "Whole proofs and pins" bullet); the stale "25 … one per recipe" practice-set wording in the oldest trailer now says 30 (five proof cases); new top `*Last updated:*` entry. Guidance and offline checks only, no model-quality claim.
- ARCHITECTURE.md touched: yes — §3.3 new "Screen pins and markers" paragraph; §7.0a practice set is 30 requests, 27 with a golden (counted in `practice/cases.ts`: 30 ids, 3 without a golden: highlight-term, equation-steps, taylor); §8 recipe range now R1–R6 and R8–R25 and the R25 loop check.
- Also touched: `.agents/skills/proof-scene-workflow/SKILL.md` — new "Training rounds" note (round 1 = Prop 4.4.2, links this handoff; next round collects several proof shapes before revisiting R25 and the cases; review iterations r1–r3 were not rounds).
- idea.md item closed or updated: none (not a backlog item).
