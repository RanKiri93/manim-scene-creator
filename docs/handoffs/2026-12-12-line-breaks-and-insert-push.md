---
slug: line-breaks-and-insert-push
created: 2026-12-12
status: done
owner_role: docs-keeper
next_tool: any
source: user request (stage-0 proof-to-scene trial, damped oscillator example 4.3.2)
---

## Plan (architect)

### Goal
Two frictions the user hit while fixing a generated scene by hand:

1. **Line breaks in a text line.** Pressing Enter in the LaTeX source field puts a newline in
   `raw`, but LaTeX reads it as a space, so the user had to know to type `\\` (they typed
   `|| \\` + Enter). Afterwards: a newline typed in the source (outside `$…$`) is a line break
   in the preview, measure and export. A newline that already follows `\\` is left alone (no
   empty line), and a newline inside math stays whitespace.
2. **Insert here and push.** Adding a heading before an existing clip and moving everything after
   it needed the Copilot. Afterwards: Shift+click on an Insert action (rail, flyout, canvas animate
   bar) or Shift+Enter in insert search adds the item at the playhead and pushes every clip that
   starts at or after the playhead later by the new item's length (all tracks and markers, like
   Shift ripple drag), as one undo step. **A plain click/Enter keeps today's behaviour: insert
   without pushing** (explicit user requirement).

### Non-goals
- Automatic line wrapping by width (belongs to the future storyboard layout manager).
- Alignment options for multi-line text (centre/right); `\\` keeps HebrewMathLine's current
  alignment.
- Push for actions that create their item later (image picker, shape draw-on-canvas, zoom region,
  record/upload audio, text-to-speech): they insert as today; the hint is not shown for them.
- Pulling clips back when the inserted item is later shortened.
- Copilot prompt or schema changes.

### Touched files
- `src/codegen/texUtils.ts` — `texLineBreaks(text)`: newline outside math → ` \\ ` unless the
  preceding non-space text already ends in `\\`; used by `buildExportParts` for non-math parts
  (covers export via `lineCodegen.ts` and measure via `services/measureClient.ts`).
- `src/lib/constants.ts` — `PROJECT_VERSION` 46 → 47.
- `src/lib/migrateProjectToV47.ts` (new) — older files: newlines in text-line `raw` (and the
  matching segment texts) that do not follow `\\` become a space, so old renders do not change.
- `src/lib/migrateLoadedItems.ts` — wire v47.
- `src/lib/rippleShift.ts` — `planInsertPush(existing spans, new spans, markers)` → `RipplePlan`
  (pivot = earliest new start, delta = new block length, scope `all`).
- `src/store/insertWithPush.ts` (new) — run an add action, detect the new top-level items, apply
  the plan with history paused so add + push undo together.
- `src/panels/useInsertActionState.ts` — `runInsert(id, push)` and `canPush(id)`.
- `src/panels/AddObjectToolbar.tsx`, `src/panels/InsertSearch.tsx`, `src/canvas/SelectionAnimateBar.tsx`
  — pass Shift through; tooltip / footer hint.
- `src/panels/LineEditor.tsx` — one-line hint under the source field: Enter = new line.
- Docs: README (text line row, Timeline, Project file format v47, trailer).

### Invariants at risk
- `PROJECT_VERSION` migration chain (idempotent, no gaps) — `migrateLoadedItems.ts`.
- Segment indices: newline → space must not change `parseSegments` output count/order, or
  segment styles would shift. Migration replaces text only.
- Measure/export parity: both go through `buildExportParts`; no separate path may emit `raw`.
- Undo: add + push = one step (`useSceneStore.temporal`), like ripple drag.
- No timing change in codegen: per-leaf duration table unaffected; timing sweep not required.

### Test plan
- `src/codegen/texUtils.test.ts` (extend or new): newline → `\\`; `\\`+newline unchanged;
  newline inside `$…$` untouched; CRLF handled.
- `src/codegen/lineCodegen.test.ts` or exporter test: emitted `HebrewMathLine` part contains `\\`.
- `src/lib/migrateProjectToV47.test.ts` (new): legacy newline → space in raw + segments; `\\`+newline
  kept; idempotent.
- `src/lib/rippleShift.test.ts`: `planInsertPush` pushes clips at/after pivot by block length,
  leaves earlier clips and clips running across the pivot, moves markers.
- `src/store/insertWithPush.test.ts` (new): add + push in the store; one undo restores the pre-insert
  state; no new item → no change.
- Gates: `npm run build`, `npm run test`, `npm run lint` (touched files) from `manim-timeline/`.
- Real check: measure server renders a two-line source as two lines.

### Open questions
None. Default = insert without push was decided by the user.

## Implementation notes (editor-dev)

- `src/lib/textSegments.ts`: `mapSourceNewlines(text, replacement, kept)` — the shared rule (a
  newline after a typed `\\` is kept, any other newline replaced). Lives in `lib/` because both the
  codegen and the migration use it.
- `src/codegen/texUtils.ts`: `texLineBreaks` = `mapSourceNewlines(text, ' \\\\ ')`, applied to text
  parts in `buildExportParts` (math untouched). Export (`lineCodegen.ts`) and measure
  (`services/measureClient.ts`) both build from these parts, so no other path changed.
- `src/lib/constants.ts` `PROJECT_VERSION` 47; `src/lib/migrateProjectToV47.ts` (new) wired in
  `migrateLoadedItems.ts`. Raw and segment texts get the same rule; the decisions agree because a
  `\\` directly before a newline (ignoring spaces) is always in the same segment.
- `src/lib/rippleShift.ts`: `planInsertPush` (pivot = earliest added start, delta = block length,
  scope `all` via `planRippleShift`).
- `src/store/insertWithPush.ts` (new): runs the add, diffs item ids, applies the plan with temporal
  history paused, so the add is the one recorded step and Undo takes back both.
- `src/panels/insertActions.ts`: `canInsertWithPush` (not image, shape, zoomRegion, audio dialogs),
  `INSERT_PUSH_HINT`. `useInsertActionState.ts`: `runInsert(id, push)`.
  `AddObjectToolbar.tsx` (ToolButton `onClick(push)`, rail + flyout, tooltip hint),
  `InsertSearch.tsx` (Shift+Enter / Shift+click, footer hint), `SelectionAnimateBar.tsx` (Shift+click).
  Plain click / Enter unchanged (no push), as the user required.
- `src/panels/LineEditor.tsx`: hint line under the source field.
- Deviation: none from the plan. Lines with several rows keep HebrewMathLine's alignment (centred).

## Verification (verifier)

Run by the same agent that implemented (no separate verifier session).

| Gate | Command | Result |
|---|---|---|
| Build | `npm run build` | pass (only the existing chunk-size warning) |
| Tests | `npm run test` | pass: 160 files, 1246 tests |
| Lint | `npx eslint` on the 18 touched files | pass, clean |
| New tests | `texUtils.test.ts` (line breaks), `lineCodegen.test.ts` (emitted `\\\\`), `migrateProjectToV47.test.ts`, `rippleShift.test.ts` (`planInsertPush`), `store/insertWithPush.test.ts` (push + one-step undo/redo) | pass |
| Real render | `manim -ql -s` of `HebrewMathLine` with `\\` in one part, across parts, and with `\Longleftarrow` | pass: each shows two centred lines |
| Measure server | `/measure` with a `\\` part | pass: height doubles (0.20 → 0.65) |
| Timing sweep | not run | no emitted timing changed |

- Out-of-scope changes in the diff: none.
- Not checked in a browser: the Shift+click path in the live UI (covered by store tests, not clicked).

Verdict: **pass**.

## Docs delta (docs-keeper)

- README: Scene items text-line row (line breaks), Timeline (Insert here and push), Project file
  format (Version 47), `*Last updated:*` trailer extended: yes.
- ARCHITECTURE.md touched: no (Copilot unchanged).
- idea.md: no matching item.
