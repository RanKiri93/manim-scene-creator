---
slug: copilot-proof-scenes-round2
created: 2026-12-19
status: done
owner_role: copilot-dev
next_tool: any
source: user request — proof-scene training round 2 (Proposition 5.3.1 and Theorem 3.5.1)
---

<!--
Copy this file to docs/handoffs/<created>-<slug>.md.
Each role appends ONLY its own section. Never edit a section written by an earlier role;
add a dated note under your own section instead. Update the frontmatter `status`,
`owner_role`, and `next_tool` when you hand off.
-->

## Plan (architect)

### Goal
Teach the in-app Copilot to turn a supplied proof into a readable animated argument: illustrate a stage before proving it, keep objects recognisable across the drawing and text, show every calculation step, and ask before adding numerical demonstrations. Revise the existing R25 in both prompt modes and its loop check, with offline practice answers that distinguish these choices from plausible mistakes.

### Non-goals
- No model training, live or paid calls, API keys, renders, changes to course notes or external scenes, or imports from the training folder. No new scene fields, actions, tools, validator behaviour, UI, server, exporter or timing changes. Leave the user's modified `.gitignore` untouched and **never stage it**.
- Do not turn open points in §(c) into policy (faster pacing, cutting a long proof into parts, review clip boundaries, exact fill colours). No new recipe numbers or proof-specific template.
- **Follow-ups only**, from both §(d) lists: the non-home-frame `_coord` label shift and decimal glyphs; parameter labels, time offsets, clock axes/ticks, field and dash controls; pinned-box reporting, stale measures/missing previews, wrapping and RTL warnings; `next_to` error handling and duplicate ids; axes centring, series labels, bands, constant-coordinate curves and fill blending; measure-server frame-render reliability. No fixes, new lints or additional handoffs here.

### Touched files

Paths under `manim-timeline/src/agent/`. One `copilot-dev` change, building on `b646c2e` and `docs/handoffs/2026-12-18-copilot-proof-scenes.md`.

**Prompt**
- `recipes.ts` — replace conflicting R25 defaults in place, update the single R25 entry in `LOOP_RECIPE`, and put the reusable segment-pair detail in R14. Keep training provenance in the existing TypeScript comment, outside prompt strings. Reuse R2/R3/R8/R9/R10/R14 rather than restating them.

**Shared Copilot schema**
- `schemaFragments.ts` — declare only the already supported `layer` in `LAYOUT_PROPERTIES` and `refSegmentIndex` / `selfSegmentIndex` in `POS_STEP_SCHEMA` with brief descriptions. `validate.ts` already accepts these, but both schemas omit them and Gemini ignores undeclared properties. Both CREATE and UPDATE already spread the shared layout fragment; no new data model, provider-specific edits or wider schema cleanup.

**Offline practice**
- `practice/cases.ts` — strengthen `proof-beats` and add the five focused cases below with named checks, failure details and golden answers. Allow an optional `golden.reply` locally for the question-only case.
- `practice/scenes.ts` — add only small, fresh starting fixtures where needed, reusing `axes`, `plot`, `parsedLine` and `measuredStub`. Give graph fixtures explicit domains. No saved-project data.
- `practice/run.ts` — let `goldenProvider` replay that reply through `finish` without proposing an empty action list. Preserve the default “Done.”, style notes and existing action replays. No changes to app providers, scoring, history or fingerprinting.

**Tests**
- `loop/teachRecipes.test.ts` — prompt, transform, alignment and measured pin checks.
- `practice/practice.test.ts` — inventory, golden/idle coverage and wrong-answer tests.
- `providers/schema.test.ts` — parity for the existing layout fields now named in the recipe.

**Docs hand-back after verification** — report the verified totals and R25 changes to the Orchestrator for the usual `manim-timeline/README.md` **AI Copilot** / `*Last updated:*` and `src/agent/ARCHITECTURE.md` §§7.0a, 8 sync. No non-Copilot implementation in this handoff.

### Recipe decisions

Read-only evidence: under `C:\Users\ranki\AppData\Local\Temp\opencode\proof-scenes\`, use `round2-autonomous\final\lessons.md` §(a) and **`round2-picard\final\lessons.md` §(a)**. The final Picard copy confirms D5, D9 and C1 and supersedes stale “pending” headings in the parent copy. Apply the eight proposals with the Picard refinements, not the earlier alternatives:

1. **Plan and ask.** Preserve the supplied argument, notation, quantifiers and both directions of an equivalence. If the notes seem imprecise, ask first; correct only the scene and only as directed. Before adding numerical computations to demonstrate proof steps, **ask whether the user wants them and wait** unless already explicitly authorised. Ask with no edits; a request for an illustration alone is not consent. If yes, show the active bound at each relevant stage with checked values; if no, keep it symbolic. This does not forbid numbers already in the proof or checking illustration geometry internally. Compute and verify points, intersections, bounds and domains rather than eyeballing them.
2. **Beats.** Keep the title, full claim, leftward frames, pans and first-content markers. Allow a short definition reminder and running example. Per part/stage, optionally illustrate before proving: setup sentence → motion → pause at the event → sentence naming it → proof. Put the drawing under the top-left summary; proof, tags and clocks on the right. With no drawing, a relevant example card or one-line remark can replace it; otherwise leave space empty. List added definitions, explanations and narration sentences by beat in the reply. Earlier introduction of defined notation is fine to fit a line.
3. **Clearance.** Condense to 2–4 pinned lines as the claim requires, in one inherited grey box finished before the first pan. Split long lines. Use the measured outer edges of **all** pinned lines plus the rectangle's `buff`, not a nominal centre. Every right-column row beside the box must clear its right edge; the first chain row's **top** and the drawing must be below its bottom. Keep frame margins. Align grey tags by their right edges about 0.55 left of the **leftmost ink**, not necessarily the widest row. Keep each tag level and simultaneous with its row. Align equals signs via `next_to` segment indices on separate relation segments; reference only an earlier-starting row, never a future dependency.
4. **Calculation versus justification.** Replace “morph only when rearrangement is the point”. For a plan or derivation rewriting one expression, show **every** intermediate form as an in-place R14 Transform from the preceding finished, visible line. Use LTR formula lines, same placement, explicit zero-based `pairs` per transition. Pair stable pieces including `=` to themselves and changing terms to their successors. Separate relation signs and disappearing tokens such as `\lim` or brackets; leave disappearing tokens unpaired to fade, bring new ones in, box the final form. A later proof justifying those steps still gets its complete stacked, tagged chain; do not morph away rows that need to remain visible.
5. **Colour and Hebrew.** One consistent colour per object (solution, iterate family, cone, band, parameter), shared by curve, dot and standalone symbol. Ordinary maths and worked chains stay cyan; never split brackets for colour. In Hebrew **keep the entire inequality in one math segment and one colour**: split pieces can reverse the claim. Put contrasting colours on the diagram labels, not the inequality; `\en{…}` is not an exception. Preserve R10 wrapping for other split formulae, `\Longleftarrow` for Hebrew implication, balanced delimiters and explicit subjects. Rephrase a comma immediately after a digit in RTL. Use row vectors with `\big` in prose; retain the notes' column vectors in calculations.
6. **Time made visible.** For time-dependent motion give each moving point a visible clock (thin rail, dot with `showCoordinates` and `valueTemplate` using `{x}`, integer precision for integer events). Start it with the motion. Use one multi-row `graphFollow` per interval, linear easing and a shared seconds-per-parameter-unit rate, not constant screen speed. Split only at meaningful values. For a genuinely shared path draw the solid original and dashed shifted solution **above** it. Normalise direction-only field arrows to equal length. Synchronise parallel function series by start, n range, per-n run time and wait; reveal each table row when that n finishes drawing. Use the bound actually being demonstrated.
7. **Impossible configurations.** Show the forbidden configuration in red, remove it, then show the true motion. For a would-be solution collapsing onto the true one, put the red dashed candidate on a strictly **lower** layer. For a nonnegative gap d and c < 1, d ≤ cd forces d = 0 immediately. Show one comparison (e.g. the maximum gap and a half-length bar), not an iteration. State why, box the conclusion identifying the curves, then explicitly fade the candidate, bars and labels **after the resolving sentence finishes**. Leave the true curve visible. Do not ban genuine convergence series elsewhere.
8. **Pace and checks.** Keep the house pace, estimate total duration in the storyboard, and retain the reason, result heading, yellow box, summary blink and 2 s hold. In R7 retain post-write/pan/blink checks; verify measured clearance, tags, formula order, colours, mappings and exits. Compare each moving point and clock with the formula at start/middle/end and inspect a frame just after each n. Use `inspect_scene` in batches, available previews and at most the existing one or two real frame checks when available, then `check_export`. State what could not be checked; do not promise exhaustive renders or measured fit from placeholders.

### Invariants at risk

- `systemPrompt.ts` (`buildSystemPrompt`, `loopBasePrompt`), `loop/runAgentLoop.ts` and `loop/tools.ts` — R25 once in both modes, R7 only in loop, custom rules last. A clarification is `reply` with `actions: []` or `finish` on an empty draft, not edits awaiting consent. Keep the 10-step limit, optional vision tools and render budget.
- `validate.ts`, `textDraft.ts`, `../lib/textSegments.ts` — full `raw`, project font (fallback Alef), no styled segments or measurements on CREATE. Style matching `raw` + parsed indices on UPDATE, in the same draft only in loop mode. Preserve ordinary split-factor and implication cases.
- `textTransforms.ts` — input `pairs` are source `from` → target `to`; stored `segmentPairs` maps target → source. No duplicate, missing, early or exited sources. `loop/inspect.ts` reports the previous line hidden after a morph.
- `../lib/screenPins.ts`, `loop/inspect.ts`, `../lib/nextToGeometry.ts` — only all-pinned targets confer pinning on a box. Inspection reports the box's pin, not its bounds. Derive clearance from measured target centres/sizes in the same camera pose plus padding. No new inspector or layout lint.
- `validate.ts`, `../lib/graphMotion.ts` and `loop/inspect.ts` — valid attachments and domains, `targetT` for parametric dots, `targetX` on plots, no overlapping moves on one dot, no invented `{t}` label. Use resolved series `curves` windows, not a division of overall duration.
- `schemaFragments.ts`, `types.ts`, `providers/gemini.ts` — identical shared declarations on both paths, Gemini flat, no change to the six actions. `practice/run.ts` and `loop/draft.ts` — score the validated scene, session and outcome, not generated ids, labels alone or golden objects. Keep the derived prompt fingerprint and offline-only runner.

### Test plan

In `practice/cases.ts`, use `exportOk` on drawing/edit cases. Keep the five original proof cases. Extend `proof-beats`' even-square calculation to three successive forms with two explicit mappings, retaining the original beat/marker/hold checks; retime later actions and their test references together. Check intermediate mathematics, immediate source, same position, actual paired terms and final box, not just transform count. `proof-tags` remains the contrasting persistent-chain case.

| New case | Required observations and representative wrong answers |
|---|---|
| `proof-clock` | A time-shift illustration on supplied axes/rail: setup, shared linear follow rows, pause then event sentence. Compare inspected point and clock at start/middle/end, object colour across dot, curve and standalone text, dashed shift above original. Fail a drifting clock, separate clip or mismatched colour. |
| `proof-series` | Explicit opt-in to a numerical illustration of a shrinking band. Check matching n windows and waits on parallel series, the right bound/values, one text row at each draw end. Fail an offset series, wrong bound or early row. |
| `proof-collapse` | A symbolic uniqueness comparison in Hebrew: one intact, correctly ordered d ≤ ½d segment, immediate d = 0, no iterative series, candidate below true curve, comparison aids and a real fade only after resolution. Fail split/reversed inequality, equal layers, early/missing fade or removal of the true curve. |
| `proof-numbers` | An undecided request about illustrating proof steps. Require an actual permission question about numerical demonstrations in `outcome.reply` and no edits. Accept equivalent Hebrew/English wording. Fail idle “Done.”, an unrelated question, or a question plus proposed computations. |
| `proof-clearance` | Start with a four-line pinned summary of unequal stub widths, a grey box and misplaced measured proof lines. Request position-only fixes. Check all rows beside the box and first chain row against padded extents; preserve content and pins. Fail a row clipping only the padding, or a chain whose centre but not top clears the box. |

- `practice/practice.test.ts` → `practice set`, `whole-proof practice cases catch wrong answers`: update the exact count/name and unique-id assertion to **35**, require all ten proof goldens (**32** goldens total). Keep parametrised golden-pass and idle-fail coverage. Mutate valid answers to exercise each failure above, including missing/wrong pairs and a skipped step. Preserve `golden.reply` when mutating actions. Keep `practice history` tests intact.
- `loop/teachRecipes.test.ts` → `prompt`, `Whole proof (R25)`: test both assembled modes, the single loop-only check, consent, object colours, RTL exception, motion/series sampling, transform vs stacked rules, lower layer plus exit and clearance. Extract the complete R25 section by boundaries, not the current 6,000-character slice. Keep literal TeX, no provenance/example leakage and round-1 assertions. With local measures test a post-pan box, a narrower row reaching farther left, and alignment indices surviving normalization. Inspect a morph where `=` stays paired but `\lim` fades.
- `providers/schema.test.ts` → `text line provider schema parity`: require `layer` and both nested `next_to` indices in canonical and Gemini CREATE/UPDATE, equal definitions and no unsupported Gemini keywords. Retain `loop/exposeTransforms.test.ts` source/timing rejection and `loop/buildLiveValues.test.ts` placeholder checks.

Run from `manim-timeline/` in a fresh PowerShell session. Set the environment variable **before every test session**: `practice/practice.run.test.ts` can otherwise auto-select a paid provider from existing keys.

```powershell
$env:PRACTICE_PROVIDER = 'disabled'
npx vitest run src/agent/loop/teachRecipes.test.ts src/agent/systemPrompt.test.ts src/agent/practice/practice.test.ts src/agent/providers/schema.test.ts src/agent/loop/exposeTransforms.test.ts src/agent/loop/buildLiveValues.test.ts src/agent/validate.test.ts
npx vitest run src/agent
npm run build
npm run test
npx eslint src/agent/recipes.ts src/agent/schemaFragments.ts src/agent/practice/cases.ts src/agent/practice/scenes.ts src/agent/practice/run.ts src/agent/loop/teachRecipes.test.ts src/agent/practice/practice.test.ts src/agent/providers/schema.test.ts
```

No `npm run practice`, live chat, server or render. Report only offline prompt, replay, export-check and gate evidence, not model quality.

### Open questions

None. The numerical opt-in is a question for the in-app Copilot to ask on a future proof request, not a decision blocking this handoff.

## Implementation notes (<owner_role>)

- What changed, per file.
- Deviations from the plan and why.
- Commands run and their result (paste short excerpts, not full logs).
- Anything left undone and why.

## Implementation notes (copilot-dev)

Builds on `b646c2e`. No commit, nothing staged; the user's ` M .gitignore` untouched.

**Prompt** (`src/agent/recipes.ts`)
- R25 replaced in place (still the last recipe, same heading, both modes), steps 1–10 following the eight Recipe decisions: 1 plan and ask (consent before numerical demonstrations, ask with no actions / finish on an empty draft, an illustration request is not consent, compute geometry); 2 beats with optional illustrate → prove, drawing under the summary, example card / remark, added sentences listed by beat; 3 summary 2–4 pinned lines; 4 measured clearance (all lines + buff, rows beside the box, first chain row's top); 5 calculation vs justification (every form an in-place R14 morph, the justifying chain stays); 6 worked chain with tags from the row reaching farthest left and "=" alignment by `refSegmentIndex` / `selfSegmentIndex` on earlier rows only; 7 colour per object, the one-segment one-colour Hebrew inequality (`\en{…}` no exception), no comma after a digit, row vectors in prose; 8 clocks, one linear multi-row graphFollow, dashed shift on a higher layer, equal field arrows, synchronised series; 9 impossible configurations, red dashed candidate on a lower layer, one-step d ≤ cd collapse, exit after the resolving sentence; 10 pace, length estimate, finish. Replaced round-1 defaults: "morph only for the rearrangement", "the widest row", per-symbol colouring, two-line summary.
- R14 gets step 5 (pairs for every transition: stable pieces including "{}={}" to themselves, changing term to its successor, `\lim` / brackets as own unpaired segments, no skipped form).
- The single `- R25:` line in `LOOP_RECIPE` rewritten (batched inspect, clearance, tags, order/colours, morph pairs + previous form onScreen false, exits, point/clock vs formula at start/middle/end, just after each n's window, at most one or two `render_manim_frame`, say what was not checked).
- Provenance extended in the TypeScript comment only; the leakage test still passes.

**Schema** (`src/agent/schemaFragments.ts`): `layer` in `LAYOUT_PROPERTIES`, `refSegmentIndex` / `selfSegmentIndex` in `POS_STEP_SCHEMA`. Shared by canonical and Gemini CREATE/UPDATE; no other schema change.

**Practice**
- `practice/run.ts`: `golden.reply` replayed through `finish`; with a reply and no actions there is no `propose_changes` call. Other goldens unchanged ("Done.", style notes, action replay).
- `practice/scenes.ts`: new fixtures `timeShift` (orbit, clock axes and two rails), `bandAxes`, `uniqueness` (true solution on layer 1), `proofClearance` (four pinned measured lines, grey box, a row in the padding, a chain clearing by its centre only). All graphs have explicit domains.
- `practice/cases.ts`: `golden.reply` on `PracticeCase`. `proof-beats` now has a three-form in-place morph chain (a2a → a2b → a2c, explicit pairs, yellow box), retimed after it, plus three new checks (forms morph in place from the one before / pairs move n², "=" and the changing term / final form boxed). The original beat, marker and hold checks are kept. Five new cases with goldens: `proof-clock`, `proof-series`, `proof-collapse`, `proof-numbers` (reply only), `proof-clearance`. Checks read inspect rows (dot graph positions, clock readings, curve windows, measured extents), not ids or labels alone.

**Tests**
- `practice/practice.test.ts`: 35 cases, 32 goldens, all ten proof cases named; a test that a golden question replays as one `finish` and the default "Done." remains; `failedWith` keeps `golden.reply`. New wrong-answer tests: proof-beats skipped form, stacked rows instead of morphs, moved form, missing / swapped / partial pairs, unboxed final form; proof-clock drifting clock (wrong target and smooth easing), separate clock clip, mismatched colour, shift not above; proof-series offset start, offset wait, wrong bound, early row, wrong row value; proof-collapse split, `\en`-split and reversed inequality, equal layers, early, missing and true-curve fade, added iteration series; proof-numbers idle, unrelated question, question plus actions, Hebrew wording accepted; proof-clearance base layout, padding-only clip, centre-only chain, changed size.
- `loop/teachRecipes.test.ts`: R25 extracted from `RECIPES_SECTION` by its heading to the section end (no fixed-length slice) and asserted verbatim in both prompts; consent, objects, RTL exception, morph vs stack, collapse, clearance, R14 pairing and replaced defaults; the single loop check's sampling phrases. With local measures: the box clearance after a pan (box edge from the wider line, a row in the padding, a chain clearing by its centre only), tags from a narrower row reaching farther left, `refSegmentIndex` / `selfSegmentIndex` kept after normalisation with a clean `check_export`, and a morph pairing f'(x) and "=" while `\lim` fades and the source is hidden. Round-1 tests unchanged.
- `providers/schema.test.ts`: `layer` added to the identical-declaration list; `layer` and both nested indices are required as integers in all four schemas; the Gemini flat-keyword check is kept.

**Gates** (from `manim-timeline/`, `$env:PRACTICE_PROVIDER = 'disabled'` before each session)
- Plan's targeted vitest list (7 files): 214 passed.
- `npx vitest run src/agent`: 34 files, 349 passed.
- `npm run build`: ok (only the existing chunk-size warning).
- `npm run test`: 180 files passed, 1 skipped; 1472 tests passed, 1 skipped.
- `npx eslint` on the eight touched files: exit 0.
- `npm run lint`: 27 problems (23 errors, 4 warnings), the same baseline as before, all in untouched files.
- No `npm run practice`, live model, server or render.

**Deviations / notes**
- `proof-clock` samples a quarter point as well as start, middle and end, because a smooth-eased clock agrees with a linear one at the midpoint.
- `proof-collapse` checks the fade just after the last exit ends. A sample at the scene end − 0.01 s falls inside the fade.
- `lineStyle` is declared once, with a description that mentions shapes only, but the validator also accepts it on graphPlot, graphCurve and series. I left the description alone (no wider schema cleanup in scope). It is a possible follow-up.
- No undone items in scope. Follow-ups stay as listed in the plan's Non-goals.

## Verification (verifier)

2026-12-19. Run from `manim-timeline/`, with `$env:PRACTICE_PROVIDER = 'disabled'` set at the start of every shell session that ran tests. Nothing was committed or staged.

| Gate | Command | Result |
|---|---|---|
| Targeted vitest (7 files) | `npx vitest run src/agent/loop/teachRecipes.test.ts src/agent/systemPrompt.test.ts src/agent/practice/practice.test.ts src/agent/providers/schema.test.ts src/agent/loop/exposeTransforms.test.ts src/agent/loop/buildLiveValues.test.ts src/agent/validate.test.ts` | **pass**: `Test Files 7 passed (7)`, `Tests 214 passed (214)` |
| Copilot suite | `npx vitest run src/agent` | **pass**: `Test Files 34 passed (34)`, `Tests 349 passed (349)` |
| Build | `npm run build` | **pass**: exit 0, `✓ built in 1.40s` (only the usual chunk-size warning) |
| Full tests | `npm run test` | **pass**: `180 passed \| 1 skipped (181)` files, `1472 passed \| 1 skipped (1473)` tests. The skipped file is `practice/practice.run.test.ts`; with `PRACTICE_PROVIDER=disabled` it selects no provider, so no paid call was made |
| ESLint (8 touched files) | `npx eslint src/agent/recipes.ts … src/agent/providers/schema.test.ts` (plan's list) | **pass**: exit 0, no output |
| `npm run lint` (not a plan gate) | `npm run lint` | `✖ 27 problems (23 errors, 4 warnings)`. This is the same baseline recorded on 2026-12-18 (`2026-12-18-empty-segment-surrounds.md`), all in untouched files. The touched files are clean (row above) |

Checks against the diff:
- **R25 once in both modes:** `systemPrompt.ts:254-255` assembles `[loopBasePrompt(), RECIPES_SECTION, LOOP_RECIPE]` / `[BASE_SYSTEM_PROMPT, RECIPES_SECTION]`. The only `R25.` heading is in `RECIPES_SECTION` (`recipes.ts:153`). `teachRecipes.test.ts:413-436` asserts `count(prompt, 'R25. Build a scene from a whole proof') === 1` in both modes, and it passes. The R25 body is extracted from its heading to the section end (`:333`, no fixed slice) and asserted verbatim in both prompts (`:335`).
- **R25 check only in the loop:** the single `   - R25:` line is in `LOOP_RECIPE` (`recipes.ts:185`), which `single` mode does not include. Tests at `:394-397` and `:433-434` assert count 1 in the loop and 0 in single mode, and they pass.
- **Schema parity:** `layer` is added to `LAYOUT_PROPERTIES`, and `refSegmentIndex` / `selfSegmentIndex` to `POS_STEP_SCHEMA` (`schemaFragments.ts`, +3 lines, no other change). Both fragments are shared by canonical and Gemini CREATE/UPDATE. `providers/schema.test.ts` adds `layer` to the identical-declaration list (same JSON in all four schemas) and requires `{type:'integer'}` for all three fields in canonical CREATE/UPDATE and Gemini item/updates. The flat-keyword guard is kept. It passes.
- **Practice counts:** `practice.test.ts` asserts `toHaveLength(35)`, 35 unique ids, exactly the ten `proof-*` ids (matching `rg "id: 'proof-…'"` on `cases.ts`) and `golden` count 32. It passes, and the golden-pass `it.each` covers all 32.
- **Wrong-answer mutations fail:** each mutation asserts the exact failed check names (`toEqual([...])`, or `arrayContaining` where several checks rightly fail), not just "some failure". Covered: a skipped form, a stacked chain, a moved form, missing/swapped/partial pairs and an unboxed final form; for proof-clock, a drifting target, smooth easing, a separate clip, a mismatched colour and a shift on the same layer; for proof-series, an offset start, offset wait, wrong bound, early row and wrong row value; for proof-collapse, a split, `\en`-split or reversed inequality, equal layers, early/missing fade, fading the true curve and an added iteration series; for proof-numbers, `Done.`, an unrelated question and a question with actions (a Hebrew question gets `[]`); for proof-clearance, the base layout, a padding-only clip, a centre-only chain and a changed size. `failedWith` now asserts `r.error` is undefined and keeps `golden.reply`. All pass.
- **No provenance or example leakage:** provenance sits only in the doc comment (`recipes.ts:1-33`, which ends before `RECIPES_SECTION` at `:34`). I scanned the prompt region (`:34`–end) for `Picard`, `Theorem`, `Proposition`, `5.3.1`, `3.5.1`, `D8–D10`, `C1`, `B6`, `lessons`, `handoff`, `proof-*`, the fixture ids (`timeShift`, `bandAxes`, `uniqueness`, `proofClearance`, `a2a…`, `calcBox`, `cand`/`gone` as ids) and the practice-specific maths (`Lipschitz`, `e^{-t}`, `sin(nx)`, `|a_n|`, `2^{1-n}`, `I_h`, `orange`, `violet`, the golden Hebrew question). There are no hits except false positives: `D9` inside `#F7D96F`, `round` inside `around`, `gone` in R24's pre-existing line, and `Taylor`/`0.6` in pre-existing R8/R15 text that this diff does not touch. The test's regex guard at `:424`/`:435` passes too.
- **`practice/run.ts`:** a golden with a `reply` and no actions finishes directly (no `propose_changes`). Otherwise it is unchanged ("Done.", `styleNote`, action replay). A test asserts both paths.

Spot-check of R25 against `round2-picard\final\lessons.md` §(a) (and the plan's Recipe decisions):
- **Ask before numbers** (new A): R25.1 says "need the user's consent … ask whether they want them and wait — the reply is the question with no actions (in the tool loop, finish on an empty draft). A request for an illustration alone is not consent". This matches A and the plan's decision 1. `proof-numbers` enforces it.
- **Single-colour inequality in Hebrew** (C1): R25.7 says "keep a whole inequality in ONE math segment with one colour … \en{…} is no exception. Put contrasting colours on the drawing's labels". This matches C1 (the bar labels carry the colour).
- **One-step d ≤ cd** (D5): R25.9 says "d = 0 follows at once: show one comparison (the largest gap as a bar and a bar c times as long), not an iteration over n". This matches D5 (an orange max-gap bar and a violet ½d bar, never iterated).
- **Would-be curve on a lower layer, exit after the resolving sentence** (new B, D5): R25.9 says "red dashed on a strictly LOWER layer … fade the candidate, the bars and their labels with an exit_animation that starts after the resolving sentence has finished writing. The true curve stays." This matches.
- **Transform pairs keep `=`, `\lim` fades** (D9, friction 13): R14.5 says "pair each stable piece to itself, relation signs such as "{}={}" included … Give relation signs and tokens that disappear (\lim, a bracket) their own segments; leave the vanishing ones unpaired so they fade". R25.5 says "show EVERY intermediate form as an in-place R14 morph … A later part that justifies those steps still gets its complete stacked, tagged chain". This matches D9 and the r2 fix (`=` stays and `lim` fades). `teachRecipes.test.ts` has the measured morph test with `\lim` fading.

- Out-of-scope changes found in the diff (files not in "Touched files"): none. `git status --short` shows exactly the 8 planned `src/agent/` files and this handoff (untracked), plus the user's pre-existing ` M .gitignore` (unstaged, excluded by the plan).
- Claims in "Implementation notes" that could not be confirmed:
  - The "regression before change" behaviour of the new wrong-answer tests. I did not revert anything; the mutations assert specific check names, and the goldens pass.
  - I could not run an independent script against the assembled prompts or schemas: writing a temp script was denied by permissions. The counts and parity above rest on reading `systemPrompt.ts` and the source, plus the passing tests, which assert the same quantities.
  - Everything else matches what I ran: 214 / 349 / 1472 + 1 skipped, eslint exit 0 and the 27-problem lint baseline.

Verdict: **pass**. Next: docs-keeper (README **AI Copilot** + `*Last updated:*`, `src/agent/ARCHITECTURE.md` §§7.0a, 8; verified totals: 35 practice cases, 32 goldens, R25 now ten steps plus R14 step 5, schema adds `layer` / `refSegmentIndex` / `selfSegmentIndex`).

## Review notes (manim-reviewer / ui-reviewer — optional)

Findings in severity order, each with file:line and a concrete fix suggestion.

## Docs delta (docs-keeper)

- README sections touched, `*Last updated:*` trailer extended: yes. "AI Copilot" bullet "Whole proofs and pins" (R25 round-2 behaviour, schema fields, totals 35 cases / 32 goldens / 349 agent / 1,472 app tests); trailer gains a round-2 entry plus a line for `e34d7f3` (text lines saved with a measure but no preview are measured again on open).
- ARCHITECTURE.md touched: yes. §7.0a practice set (35 cases, 32 goldens, ten proof cases, `golden.reply`); §8 (R25 ten steps, R14 step 5, loop check, schema fields).
- idea.md item closed or updated: none.
