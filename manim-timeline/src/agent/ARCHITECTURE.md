# AI Copilot — Architecture & Integration Guide

This document explains the AI Agent integration that lives under `src/agent/`. It is written for an engineer (or another AI assistant) who needs to understand, extend, or debug the Copilot without re-deriving it from code.

The Copilot is a **chat-style assistant** for the Manim Timeline scene. The user holds a multi-turn conversation with it; on each turn the assistant may reply with plain text (discussion, clarifying questions, explanations) and/or propose structural edits (CREATE / UPDATE / DELETE of `SceneItem`s). Every proposal is rendered as a **preview** on the canvas and timeline, and only mutates the real Zustand store after the user clicks **Approve** on that specific assistant message.

---

## 1. High-level flow

```
┌────────────────┐   user msg  ┌────────────────────┐   JSON reply   ┌────────────┐
│  AgentPanel UI │ ──────────► │ useAgentStore       │ ─────────────► │ Provider   │
│  (chat + input)│             │ .sendMessage        │                │ (OpenAI /  │
└────────────────┘             │ (history + payload) │                │ Anthropic/ │
        ▲                      └──────┬──────────────┘                │ Gemini /   │
        │  assistant msg              │                               │ custom)    │
        │  (reply, thinking?,         │ validate + normalize           └────────────┘
        │   actions, actionsStatus)   ▼
        │                      ┌─────────────────────┐
        │                      │ messages[]          │
        │                      │ activePreviewMsgId  │
        │                      └──────┬──────────────┘
        │                             │ one message's actions drive the preview
        │                             ▼
┌───────┴────────┐     reads   ┌──────────────┐
│ SceneCanvas    │ ◄────────── │ usePreview*  │ ──► Timeline
│ + Timeline     │  (opacity + │ selectors    │
│ (preview skin) │   dashed)   └──────────────┘
        │
        │ Approve on that message
        ▼
  commitActions() ──► useSceneStore CRUD  ──► zundo snapshot
```

Key ideas:

- The real scene state (`useSceneStore`) is **never mutated** until the user approves a specific assistant message. The preview is a *virtual* merge the canvas/timeline render through.
- **At most one** assistant message drives the preview at a time (`activePreviewMessageId`). When a newer assistant turn proposes fresh actions, any still-`pending` prior proposal is automatically demoted to `superseded` so the canvas stays coherent.
- Both the user-visible transcript and the persisted settings live in `useAgentStore`. History is sent to the LLM on every turn so the conversation actually feels like a conversation.

---

## 2. File map

All paths are relative to `src/agent/`.

| File | Role |
| --- | --- |
| `types.ts` | Data contract: `AgentContextPayload`, `AgentAction`, `AgentChatMessage`, `AgentChatResponse`, `AGENT_CHAT_RESPONSE_JSON_SCHEMA`, `AGENT_ALLOWED_KINDS`, `AGENT_UI_ONLY_FIELDS`. |
| `serialize.ts` | `buildContextPayload()` + `stripUiFields()` — produce the slim JSON the LLM sees. |
| `systemPrompt.ts` | `BASE_SYSTEM_PROMPT` + `buildSystemPrompt(customRules)`. |
| `validate.ts` | `validateAgentResponse()` — strict cross-action invariants, per-kind normalizers, and forgiving auto-repair. |
| `commit.ts` | `commitActions(actions)` — applies an approved action list to `useSceneStore`. |
| `previewSelectors.ts` | `usePreviewMergedItems()`, `usePreviewOps()`, `buildPreviewState(items, actions)`. |
| `cameraProposalSummary.ts` | Pure camera proposal summaries (destination, timing, returns, overrides) derived through `lib/camera.ts`; no UI-side schedule logic. |
| `useAgentStore.ts` | Zustand store: persisted provider settings + persisted chat log + ephemeral request state. |
| `AgentPanel.tsx` | The React chat UI (transcript, per-message Approve/Reject, collapsible Thinking, Settings, New chat). |
| `providers/types.ts` | `AgentProvider`, `ProviderConfig`, `ProviderId`, `AgentProviderError`, `ProviderGenerateInput` (with `history` + `includeThinking`). |
| `providers/openai.ts` | OpenAI Chat Completions + Structured Outputs (`response_format.json_schema`), with optional `reasoning_effort` for o-series / gpt-5. |
| `providers/anthropic.ts` | Anthropic Messages API with forced tool use (`emit_response` tool) + optional `thinking` blocks. |
| `providers/gemini.ts` | Google Gemini `generateContent` with forced function calling (`emit_response`), Gemini-tuned flat schema, optional `thinkingConfig.includeThoughts`. |
| `providers/index.ts` | `getProvider(cfg)` factory. |
| `validate.test.ts` / `serialize.test.ts` | Vitest coverage for the agent-side invariants. |

`AgentPanel` is mounted inside the right-hand dock (`panels/PropertyPanel.tsx`) while the `agentOpen` UI slice on `useSceneStore` is set; the header's Copilot button and the dock's Properties / Copilot switch both toggle that slice.

---

## 3. Data contract (`types.ts`)

### 3.1 Context sent to the LLM

```ts
interface AgentFrameInfo {
  id: ItemId;
  label?: string;
  col: number;
  row: number;
}

interface AgentContextPayload {
  projectDefaults: ProjectDefaults;    // constants from useSceneStore.defaults
  currentTimeSec: number;              // wall-clock position on the timeline
  existingItems: MinimalSceneItem[];   // UI-only fields stripped
  frames: AgentFrameInfo[];            // camera-grid catalog (id + label + cell)
  startFrameId: ItemId | null;
  activeFrameId: ItemId | null;        // frame new drawables belong to by default
}
```

`MinimalSceneItem = Omit<SceneItem, AgentUiOnlyField>`, where `AGENT_UI_ONLY_FIELDS` currently removes:

```
measure, previewDataUrl, measureError, segmentMeasures,
topLevelError, streamPlacementActive
```

These are runtime-only artefacts (glyph metrics, raster caches, error surfaces). They would blow the token budget and confuse the model. They must **never** appear in CREATE items or UPDATE patches either; the validator rejects responses that contain them.

### 3.2 Response the LLM must emit

```ts
interface AgentChatResponse {
  reply: string;              // conversational message, required, non-empty
  actions: AgentAction[];     // may be empty (pure chat)
  thinking?: string;          // reasoning summary, when provider exposes it
}

type AgentAction =
  | { action: 'CREATE'; item: SceneItem }
  | { action: 'UPDATE'; itemId: ItemId; updates: Partial<SceneItem> }
  | { action: 'DELETE'; itemId: ItemId };
```

`reply` is the text shown in the assistant's chat bubble. An empty `actions` array is explicitly allowed and means "I'm only chatting / asking / answering — no scene edits this turn." The validator tolerates a missing `actions` field (treats it as `[]`) and also accepts a legacy `rationale` key as a fallback for the new `reply` key, so old provider adapters or cached responses don't break hard.

### 3.2a Persisted chat log

```ts
interface AgentChatMessage {
  id: string;
  createdAt: number;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string;
  actions?: AgentAction[];
  actionsStatus?: 'pending' | 'approved' | 'rejected' | 'superseded';
  error?: string[];
}
```

The store keeps an ordered `messages: AgentChatMessage[]` log. On each turn the entire log is sent to the LLM as conversation history (see §6) alongside the current scene payload.

### 3.3 v1 kind whitelist

Only these `kind` values may appear in CREATE actions (see `AGENT_ALLOWED_KINDS` in `types.ts`):

```
textLine, axes, graphPlot, graphCurve, graphDot, graphFunctionSeries, graphPointSequence,
graphArea, graphField, shape, matrix, surroundingRect, exit_animation, blink_animation, target_animation, camera_move
```

**`matrix`**: `entries` (rows of LaTeX math, `$` unwrapped, short rows padded, 1-12 × 1-12; a LaTeX matrix string is read with `parseMatrixLatex`), `bracket` (common names such as `pmatrix` or `determinant` are accepted), `align`, `augmentCol` (1 to columns − 1), spacing, `cellColors` and `introStyle` (`write` / `fade_in` / `rows` / `columns` / `entries`, shared with the area enum in the flat Gemini schema). Blink rows, `color` target-animation rows and a single-target `surroundingRect` take `cells: [{ row, col }]`; the surrounding rect also takes `mark: "strike"`. `checkMatrixCells` rejects cells outside the matrix as it is at the clip's start (after any matrix steps), cells on another kind and cells on a non-colour clip. `measureKey` is UI-only like `measure`.

**Graph display options (project v49)**: `axes` takes `axisVisibility` (`both` / `x` / `y`), `xTicks`, `yTicks`, `xTip`, `yTip`; `graphField` takes `directionOnly` (vector mode only); `graphFunctionSeries` takes `showIndexLabel`; other kinds drop them with the usual "not a … field" warning. All are declared once in `GRAPH_DISPLAY_PROPERTIES` and `GRAPH_FIELD_PROPERTIES` (`schemaFragments.ts`) and spread on all four schema paths. The editor-only `measureConfig`, `includePreview`, `autoWrapped` and the preview offer are not model fields.

**Matrix steps** are `target_animation` clips with `mode: "matrix_step"` and one row `{ targetId, step: { op, row, otherRow, factor, entries? } }` (`op` aliases such as `swap` / `scale` / `add` are read; a row with `op` at the top level is read as the step). The result is worked out by `lib/matrixSteps.ts` unless `entries` is given (required for `edit`). `checkMatrixSteps` rejects rows outside the matrix before the step, a missing factor, an `edit` of the wrong size, a step before the matrix has appeared, and other clips on the same matrix that overlap the step. `inspect_scene` reports a step's `matrixStep: { before, after }` and a matrix's `steps`.

**Timeline edits** (`timelineEdits.ts`): a fourth action, `{ action: "TIMELINE", edit: { op: "insert" | "remove" | "scale", … } }`, runs the editor's planners in `lib/timelineSurgery.ts` (`applyTimelineEdit`, new `planScaleRange` / `scaledDurationPatch`). Actions apply in order: the draft scene and its narration (`DraftSession.audio()`) move, later actions see the moved times, and `checkTimelineEdits` reports a refused edit with the clips or narration in the way (validation gets the request-time audio through `ValidateOptions.audioItems`). Approve calls the store's `insertEmptyTimelineTime` / `closeTimelineRange` / new `scaleTimelineRange`; the approve preview moves clips but not the audio lanes.

**Narration** (`narration.ts`): the request payload carries `narration` (each audio track's text, window and words as `[word, scene start]`, at most `NARRATION_WORD_CAP` words). The tool loop adds `find_words({ text })`, which matches phrases within one track, ignores punctuation and niqqud and accepts Hebrew one-letter prefixes (נקודה finds בנקודה); inspect lists what is spoken during each item's clip window (`spoken`). Audio tracks are not scene items; the Copilot changes them only through TIMELINE and AUDIO actions.

**Narration edits** (`audioEdits.ts`): a fifth action, `{ action: "AUDIO", edit: { op: "cut" | "gain" | "anchor", … } }`. `cut` removes a scene range from the one narration clip it lies in (`lib/audioEdit.ts` `deleteClipRange`: the rest closes up, later unlinked narration and word-anchored clips move up); `gain` sets a clip's dB; `anchor` starts a clip on the word starting at `at` (±0.06 s) and sets `wordAnchor` so it follows that word. `applyAudioEdit` runs on copies for validation (`checkTimelineEdits` checks TIMELINE and AUDIO in one ordered pass), the draft (`virtualStateAfter`) and the approve preview (anchors move clips; audio lanes change after Approve); `commit.ts` calls the store (`deleteAudioRange`, `setAudioClipGain`, `moveItem` + `setWordAnchor`). Gemini's flat schema shares one `edit` object for TIMELINE and AUDIO (`ANY_EDIT_SCHEMA`). The loop tool `audio_report` (`lib/narrationReport.ts`) lists long pauses (with clip-edge silence), filler words, phrases said twice in a row and the loudness spread, each with a ready cut; recipe R24 uses it, R15 step 4 anchors cue clips.

**Frames** (`frameEdits.ts`): a sixth action, `{ action: "FRAME", edit: { op: "add", id, direction?, fromFrameId?, col?, row?, label? } | { op: "rename", frameId, label } }`. `planFrameEdits` walks the raw actions in order and resolves a direction (from `fromFrameId`, default the active frame; up = row − 1) to a free grid cell; a taken cell, reused id or unknown frame is an error naming the frame to use. The planned frame catalog is passed to `resolveCameraRequests` (draft `propose` and the one-shot path) and becomes the validator's `frameCtx`, so a `camera_move` or a drawable `frameId` in the same proposal may use the new id. `commit.ts` applies all FRAME actions first (`addFrame` / `updateFrame`), so their position in the list does not matter. The draft exposes `session.frames()` (inspect, review, check_export, render_manim_frame) and the canvas uses `usePreviewFrames()`. FRAME proposals carry the camera snapshot key, so Approve refuses them if the frame grid changed meanwhile. Gemini's flat `edit` uses `fromFrameId` because `from` is TIMELINE's number.

**Screen pins and markers**: a `textLine` CREATE or UPDATE may carry `pinnedToScreen` (boolean; `true` pins, `false` / `null` on UPDATE unpins; other kinds drop it, and a `surroundingRect` never carries one — it follows the camera only when all its targets are pinned, `lib/screenPins.ts`). `loop/inspect.ts` reports pinned lines and boxes at their camera-relative place (`pinned: true`) and measures overlaps there. The `TIMELINE` edit also accepts `{ op: "marker", at }` (finite seconds ≥ 0): it moves no clip or camera, is skipped by both surgery passes, preview and camera summary, is listed in the proposal as "marker at Xs", and `commit.ts` applies it in action order through the store's `addTimelineMarker` (same numbering and merging as the M key), inside the single undo step. Both schemas declare the same fields (`schemaFragments.ts`).

**Equation steps** (`textTransforms.ts`): `animStyle` is checked (`write` / `fade_in` / `transform`); `transformConfig` takes `pairs: [{ from, to }]` (source segment → this line's segment; stored as `segmentPairs`) and implies `animStyle: "transform"`. `checkTextTransforms` rejects a missing or exited source, a start before the source has appeared, indices the lines do not have and a source piece paired twice. Inspect lists each pair with its texts; a source line is off screen once it has morphed and never counts as overlapping its next step.

**`graphArea` / `graphField`** (`graphRegions.ts`): the model sends an area's geometry as `area` (stored as `mode`, which the flat Gemini schema uses for a string enum); boundaries are `{ plotId }` or `{ jsExpr, pyExpr }`. UPDATEs merge `area` over the stored geometry. `checkGraphRegions` rejects xMin ≥ xMax, a plot on other axes or an interval outside its domain, expressions with names other than x (areas) or x and y (fields), more than `MAX_FIELD_ARROWS` arrows and stream seeds off the axes. Inspect reports an area's value and label spot and where each stream line ends. `introStyle` (`fade_in` / `sweep_right` / `sweep_left` / `rise`) picks the area's entrance; the prompt tells the model never to fake a sweep with many small areas.

**`camera_move`** is a persisted snapshot clip. Providers may supply request-only `targetMode` (`frame | region | object`), exact `targetId`, or finite world-space `region`; `cameraRequests.ts` resolves and consumes those descriptors against request-time context before validation/preview/commit. Persisted items contain only ordinary camera fields (`targetFrameId`, absolute `targetWidth`, offsets, start and duration). Object fitting delegates to `lib/cameraBounds.ts`; unsupported bounds require clarification. Overlap is valid and schedule/return semantics remain owned by `lib/camera.ts`.

**`target_animation`** — Permanent timed effects on existing drawable items: `mode` is one of `scale`, `color`, `move`, `path`, `rotate`; each `targets[]` row references `targetId` and mode-specific fields (`scaleFactor`, `color`, `dx`/`dy`, `pathKind` + `pathPoints` or `parametricPath`, `angleDeg`, optional `segmentIndices` / `mathSubtargets` for refined text/math targeting). Cross-reference validation uses `canBeTargetAnimationTargetKind(mode, resolvedKind)` (see `validate.ts`). Normalization fills defaults and coerces path/parametric payloads (`normalizeTargetAnimation`).

For `graphFunctionSeries`, the normalizer in `validate.ts` upholds:

- `axesId` must point at an existing `axes` item (same rule as `graphPlot` / `graphDot`; the auto-link pass in §7.1 applies).
- Both `jsExpr` (canvas preview + validation) and `pyExpr` (Manim export) must be derivable — same alias chain as `graphPlot`, but **no silent default curve** if every dialect is absent.
- `nMin` / `nMax` must be integers; reversed ranges are swapped; `nMin === nMax` is widened by +1 so playback is non-empty (matches factory behaviour).
- Clip `duration`: preserved when the model supplies a finite `duration`; otherwise derived from `functionSeriesTotalDuration` (aligned with `createGraphFunctionSeries` in `store/factories.ts`).
- `mode: 'replacement'` has a **single-on-scene-mobject** invariant — the first curve `n_1` is morphed in place through every subsequent shape via the emitted `_FSRevealTransform` helper class; `n_2..n_last` exist only as transform *targets*. In particular, `exit_animation` clips that target a replacement-mode series resolve to `n_1` (not the parent `VGroup`, not `n_last`); the validator does not need to special-case this because the exit clip's `targetId` still points at the series id, but the agent should not propose edits that assume all `n_k` are independently on-scene (e.g. a `surroundingRect` over "just the last curve" would need to be expressed differently).
- `displayMode: 'partialSum'` has a poisoning semantics in validation: any `x` where a `f_n` is non-finite poisons every later partial sum at that `x`. `src/lib/functionSeriesValidation.ts` is the canonical implementation; agent-emitted series should not try to replicate it.

### 3.4 Envelope JSON Schema

`AGENT_CHAT_RESPONSE_JSON_SCHEMA` is a strict JSON Schema with `oneOf` for the three action variants and `const` discriminators for `action`. `required` is `['reply', 'actions']` where `actions` is always present but may be an empty array. The schema is used directly by OpenAI Structured Outputs and as the `input_schema` for Anthropic's `emit_response` tool.

**Gemini uses a different (flattened) schema** — see §6.3.

---

## 4. Request lifecycle (`useAgentStore.sendMessage`)

1. **Append user turn**: push a `{role:'user', content}` entry onto `messages`.
2. **Snapshot state**: read `items`, `currentTime`, `defaults`, `frames`, `startFrameId`, and `activeFrameId` from `useSceneStore`. Camera descriptors resolve against this frozen request context, not post-await navigation or edits.
3. **Serialize**: `buildContextPayload(...)` produces the slim payload (UI-only fields stripped, frame catalog included). The payload is attached only to the **current** user turn, never to historical turns.
4. **Build system prompt**: `buildSystemPrompt(customRules)` = `BASE_SYSTEM_PROMPT` + optional user rules.
5. **Pick provider**: `getProvider({ provider, apiKey, baseUrl, model })`.
6. **Call the provider** with `{ payload, systemPrompt, history, userPrompt, includeThinking, signal }`. `history` is every `messages` entry before the latest user turn, oldest-first.
7. **Validate**: `validateAgentResponse(raw, currentItems, frameCtx)` — strict invariants, per-kind normalizers, plus auto-repair passes (see §7) and `frameId` checks (see §7.5). Accepts empty `actions` as a valid pure-chat reply.
8. On success: append a new `{role:'assistant'}` message with `content=reply`, optional `thinking`, and — if actions are non-empty — `actions + actionsStatus:'pending'`. Any prior `pending` assistant message is demoted to `'superseded'` (see §5) and `activePreviewMessageId` is set to the new message.
9. On failure: append an assistant message with `error: [...]` attached; the UI renders it as a red bubble with a Retry button (which reuses the previous user turn via `regenerateLast()`).

An `AbortController` is created per request; `cancelRequest()` aborts the in-flight fetch. `newChat()` clears the log (keeping settings) and aborts any pending request. `regenerateLast()` drops trailing assistant messages and re-runs the last user turn.

---

## 5. Preview → Approve / Reject

### 5.1 Virtual merge

Exactly one assistant message can drive the canvas preview at a time. Its id is held in `activePreviewMessageId`. When a newer assistant turn arrives with actions, any still-`pending` assistant message transitions to `actionsStatus: 'superseded'` so the canvas never tries to merge two competing proposals.

`buildPreviewState(items, actions)` (in `previewSelectors.ts`) produces:

```ts
interface PreviewState {
  mergedItems: Map<ItemId, SceneItem>;  // as if actions were committed
  ops: Map<ItemId, PreviewOp>;          // 'create' | 'update' | 'delete'
}
```

`PreviewOp` is used by the renderer to apply distinctive styling:

- **create** — reduced opacity + dashed fuchsia border on the timeline clip.
- **update** — reduced opacity + dashed amber border.
- **delete** — faded red, listening disabled on the canvas so the user can't interact with something that's about to disappear.

`usePreviewMergedItems()` resolves the active assistant message by id and returns its merged item map when the message is still `pending`; otherwise it returns the raw store items. `SceneCanvas` and `Timeline` consume only these selectors; they are oblivious to the chat mechanism otherwise.

### 5.2 Commit

`approveMessage(id)` looks up the message, calls `commitActions(message.actions)` which iterates the actions in order and re-reads `useSceneStore.getState()` **fresh for each action** (critical — see §9.3):

- `CREATE` → `ensureTextLineSegments(item, defaults)` then `s.addItem(item)`
- `UPDATE` → re-read state, then `s.updateItem(id, updates)` if the id still exists. A `textLine` UPDATE that touches `raw` or `baseDir` goes through `s.setTextLineSource(id, raw, baseDir, updates.segments)` instead, the same path as the editor: old segments are matched to the new ones (settings follow their text, a `||` split gives every piece the old style) and segment references elsewhere in the scene are remapped; `updates.segments[i]` then sets style/timing on new segment `i` (never its text). Other fields in the patch go through `updateItem`.
- `DELETE` → re-read state, then `s.removeItem(id)` if the id still exists

**`ensureTextLineSegments`** (added in `commit.ts`): when a `textLine` arrives with `raw` set but `segments: []`, it calls `parseSegments(raw, baseDir)` (`src/lib/textSegments.ts`) and `createSegmentStyle(...)` to populate the segments array before the item reaches the store. This mirrors `LineEditor.onRawChange` so that segment styling can be applied in a subsequent turn immediately after approval, without the user having to touch the LaTeX source field manually. Text segments default to `color: "#ffffff"`; math segments default to `color: defaults.mathColor` (`"#00FFFF"` by default).

A pin survives this path: `commit.test.ts` (`commitActions — textLine screen pins`) runs `validateAgentResponse` → `commitActions` → the real store for a pinned CREATE (segments parsed, `pinnedToScreen: true`, a surrounding box inherits the pin without storing one), a raw edit that keeps the pin, an explicit unpin (`false` normalised to an explicit `undefined` key) with one undo restoring both, and a same-batch CREATE → UPDATE. During a loop the draft's text measurements are keyed by `textMeasureSourceKey` (`lib/textMeasure.ts`, stamped on results as `measureKey`): `loop/draft.ts` treats a line with a positive `textMeasureIssue` as unmeasured, a newly measured result replaces both box sets and drops the old preview, and `mergeTextLineUpdate` (`textDraft.ts`) clears stale geometry (via `withoutTextMeasure`) when the key changes, including a bold/italic-only edit, while position, timing, colour or an unchanged `raw` keep it. The base snapshot is never written to.

The message's `actionsStatus` flips to `'approved'` and `activePreviewMessageId` is cleared. `rejectMessage(id)` flips to `'rejected'` without committing. The whole batch is **one undo entry**: `commitActions` pauses zundo, applies every action, resumes, and pushes the pre-batch state once (nothing is pushed when the batch changed nothing).

---

## 6. Providers (`providers/`)

### 6.1 `AgentProvider` interface

```ts
interface AgentProvider {
  id: ProviderId;  // 'openai' | 'anthropic' | 'gemini' | 'customOpenAI'
  generate(input: ProviderGenerateInput): Promise<RawAgentResponse>;
}

interface ProviderGenerateInput {
  payload: AgentContextPayload;
  systemPrompt: string;
  history: AgentChatMessage[];    // prior turns, oldest-first, excluding current
  userPrompt: string;              // the current (latest) user message
  includeThinking: boolean;        // opt in to provider reasoning, when supported
  signal?: AbortSignal;
}
```

Each provider is responsible for turning `{payload, systemPrompt, history, userPrompt}` into a provider-specific API call and returning the raw parsed JSON the model emitted (including a `thinking` field if the provider exposed reasoning). The returned value is validated downstream — providers do not do schema checking themselves.

**History rules that apply to all providers:**

- The scene payload is attached only to the **current** user turn — historical turns never duplicate it. This keeps the context window focused on the latest state.
- Historical assistant turns are re-sent using each provider's structured format so the model stays anchored on the schema across turns.
- For any prior assistant message whose `actionsStatus` is `'rejected'` or `'superseded'`, the re-sent assistant turn strips `actions` down to `[]` and appends a short parenthetical note to the reply ("the user rejected the previous proposal; it was NOT applied"). Only `'approved'` proposals are re-sent with their action list intact. This keeps the model's mental model of the scene aligned with what was actually committed.

### 6.2 OpenAI & Anthropic

- **OpenAI** uses Chat Completions with `response_format: { type: 'json_schema', json_schema: { name, strict: true, schema: AGENT_CHAT_RESPONSE_JSON_SCHEMA } }`. The response body is a JSON string that parses directly into `AgentChatResponse`. Historical assistant turns are re-emitted as `{role:'assistant', content: JSON.stringify({reply, actions})}`. When `includeThinking` is true and the selected model matches the o-series / gpt-5 family (`supportsReasoning`), the adapter sets `reasoning_effort: 'medium'` and surfaces any `reasoning_content` / `reasoning.summary` returned by the endpoint as `thinking`.
- **Anthropic** uses the Messages API with a single tool (`emit_response`) whose `input_schema` is `AGENT_CHAT_RESPONSE_JSON_SCHEMA`. Without thinking it forces `tool_choice: { type: 'tool', name: 'emit_response' }`; with thinking it uses `tool_choice: auto` (the API rejects a forced tool together with extended thinking) and accepts a plain-text or fenced-JSON answer as a fallback. `thinkingModesFor(model)` tries `thinking: {type:'adaptive'}` on Claude 4.6+ / 5, then `enabled` with a 4000-token budget, then no thinking, moving on only when the API answers 400 about the thinking field. `max_tokens` is 16000 (plus the budget). We read `content[*].input` for the first matching `tool_use` block. Historical assistant turns are re-emitted as a `tool_use` block with the original envelope (filtered per §6.1); Anthropic requires a following `tool_result` block, so we synthesize a trivial `"ok"` result on the next user turn. When `includeThinking` is true and the model supports extended thinking (claude-3.7 / claude-4 family), the adapter enables `thinking: {type:'enabled', budget_tokens: 4000}` and concatenates any returned `thinking` content blocks into the `thinking` field.
- **customOpenAI** reuses the OpenAI adapter; the `baseUrl` setting lets you point at any OpenAI-compatible endpoint (vLLM, LM Studio, proxies, etc.).

Both providers accept the canonical schema verbatim (they understand `const`, `additionalProperties`, and `oneOf`).

### 6.3 Gemini — special handling

Gemini's function-calling subset is **much more restrictive** than OpenAI / Anthropic:

| JSON Schema feature | Gemini behavior |
| --- | --- |
| `additionalProperties` | Rejected (`Unknown name "additionalProperties"`). |
| `const` | Rejected (`Unknown name "const"`). |
| `$schema`, `title` | Rejected. |
| `oneOf` / `anyOf` | Syntactically accepted, but models **unreliably fill the discriminator**. |
| `if`/`then` | Not supported at all. |

Because of that, `providers/gemini.ts` defines its **own schema** (`GEMINI_RESPONSE_SCHEMA`) that is:

1. **Flat, not discriminated.** `actions[*]` is a single object shape where `action` is a required enum `['CREATE','UPDATE','DELETE']` and `item` / `itemId` / `updates` are all optional siblings. Our TypeScript validator still enforces the per-variant requirements, so no safety is lost.
2. **Enriched with property-level `description`s** to compensate for the loss of structural constraints — especially for `item.axesId`, `item.fn.jsExpr`, `item.fn.pyExpr`, and `item.xDomain`, which Gemini would otherwise omit.
3. **Only `reply` is `required`.** `actions` is optional at the schema level and defaults to `[]` inside the validator, so pure-chat replies are fine.

The HTTP request uses:

```
POST {baseUrl}/models/{model}:generateContent?key={apiKey}
{
  system_instruction: { parts: [{ text: systemPrompt }] },
  contents: [
    /* oldest-first history as alternating user / model turns,
       each historical model turn re-sent as a `functionCall` part for emit_response;
       synthesized `functionResponse` parts bridge adjacent model→user transitions */
    { role: 'user', parts: [{ text: "Current project state…\nUser message:\n…" }] }
  ],
  tools: [{ functionDeclarations: [{ name: 'emit_response', parameters: GEMINI_RESPONSE_SCHEMA }] }],
  toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['emit_response'] } },
  generationConfig: { thinkingConfig: { includeThoughts: true } }  /* only when includeThinking && Gemini 2.5+ */
}
```

We read `candidates[0].content.parts[*].functionCall.args` for the structured output, with a fallback to parsing inline JSON (with ```json fence stripping) if the deployment returned text instead of a function call. Parts with `thought === true` are concatenated into the `thinking` field.

Authentication is via the `key` query parameter (the standard Gemini REST convention) rather than an `Authorization` header.

### 6.4 Adding a new provider

1. Create `providers/<name>.ts` exporting `create<Name>Provider(cfg): AgentProvider`.
2. Inside `generate()`, transform `systemPrompt` + `history` + `payload` + `userPrompt` into your wire format, call the API, and return the parsed JSON body (optionally enriched with a `thinking` field).
3. Add `'<name>'` to the `ProviderId` union in `providers/types.ts`.
4. Register it in the `switch` inside `providers/index.ts#getProvider`.
5. Add a model default in `pickDefaultModel()` (inside `useAgentStore.ts`).
6. Add an option to the `PROVIDER_OPTIONS` array in `AgentPanel.tsx` and a matching key-placeholder branch.
7. If the provider has an unusual schema subset (à la Gemini), define a provider-local schema instead of using `AGENT_CHAT_RESPONSE_JSON_SCHEMA` verbatim.
8. If the provider exposes reasoning/thinking, gate it on `includeThinking` and a model-capability check, and populate the `thinking` field in the returned JSON.

---

## 7. Resilience & auto-repair in `validate.ts`

Real LLM responses are noisy. The validator has two responsibilities:

1. **Fail loudly** on anything genuinely wrong (bad ids, dangling `axesId`, UI-field leakage, disallowed kinds, `id`/`kind` mutations via UPDATE).
2. **Silently fix** common hallucinations that do not carry semantic ambiguity. These rescues are what turn `gemini-2.5-flash` and similarly flaky models into something usable.

### 7.0 Guard rails

- An unknown `target_animation.mode` (CREATE or UPDATE) is an error; only a missing mode defaults to `scale`.
- UPDATE is only allowed on kinds in `AGENT_ALLOWED_KINDS`; DELETE works on any kind.
- UPDATE keys that are neither on the stored item nor in the kind's known optional fields
  (`knownUpdateFields`) are dropped and reported as `warnings` on the ok result; the panel shows them
  under the reply.

### 7.0a Graph dots and Move along graph

- `graphDot.dot` accepts `attachment` (`function` / `parametric` / `free`), `showCoordinates`,
  `showProjectionGuides` and the label / coordinate styling fields; the same fields at the item top level
  are folded into `dot`. A dot UPDATE is merged over the stored dot, so the patch can be partial.
- `dot.valueTemplate` (with `showCoordinates`) replaces "(x, y)": `{x}`, `{y}`, `{slope}` and `{t}` are filled in
  (`lib/graphLiveValue.ts`); other `{names}` are rejected, `{slope}` needs the dot on (or following) one
  function plot, and `{t}` (the curve parameter, never x or scene time) needs a `parametric` attachment whose
  curve exists (`checkLiveValueSlopes`, on the final virtual scene and only for shown labels, matching the export).
  Inspect reports each dot's `liveLabel` text, with `{t}` taken from `liveValueParameter(motion)` through the
  canvas's own `buildGraphAnnotationLayout`.
- `graphField.directionOnly` is a flag only (`normalizeFieldFields` in `graphRegions.ts`; a flag-only UPDATE never
  changes the mode, P / Q, colours or seeds); `fieldFacts` reports it for vector fields. A series with
  `showIndexLabel` reports `index` on the rows where it is on screen (`functionSeriesIndexAt(item, time − start)`,
  the call `GraphNode.tsx` makes), next to `curves` / `showing`.
- `dot.trace` (`true` / `{ color?, width?, fadeSeconds? }` / `null`) leaves a trail; inspect reports the trail's
  `from` point and `graphLength` once the dot has moved (`lib/graphDotTrail.ts`).
- Practice set (`practice/cases.ts`, `practice/run.ts`; runner `manim-timeline/practice/practice.run.test.ts`):
  35 requests with starting scenes and checks that find items by kind, never by id (the last ten, `proof-beats`,
  `proof-pin`, `proof-tags`, `proof-split`, `proof-implies`, `proof-clock`, `proof-series`, `proof-collapse`,
  `proof-numbers` and `proof-clearance`, cover recipe R25 and use fixed local measure stubs; `proof-beats` checks a
  three-form in-place morph with explicit pairs; a case may carry `golden.reply`, which `goldenProvider` replays
  through `finish` with no `propose_changes`, as `proof-numbers` does for its permission question).
  `runPracticeCase` runs the
  same tool loop as the app (no snapshots, no measure server) and scores the checks; 32 cases have a golden
  answer that must pass every check, and doing nothing must fail every case (`practice.test.ts`). Each full run
  appends provider, model, a fingerprint of the prompt and tools, and the scores to the git-ignored
  `practice/history.jsonl`; the report names cases that got worse since the last run of that model.
- Pinned summary box in `inspect_scene` (`loop/inspect.ts`): for an on-screen `surroundingRect` whose targets are all pinned,
  whole-line, on one frame and measured, each time carries `bounds {left, right, bottom, top}`, `center`, `size`,
  `inCamera` / `outside`. They come from `surroundPreviewBBoxManim` (ink offsets and `buff` once) plus the first
  target's frame offset and the box's own move, then `screenPinMapping` for the sampled camera applied to both edges
  (zoom scales the padding), as in `SceneCanvas.tsx`. Mixed pins, partial highlights, before the box appears and after
  its exit give `pinned` only; unmeasured targets add a "not measured yet (ids)" note. A rectangle never goes through
  `getItemBBox`. A `next_to` that refers to an item starting later does not stop inspection (duration is
  placement-independent); `review_scene` reports it as `exportError`.
- `review_scene({ times? })` (`loop/review.ts`): findings with item ids and times — `offscreen` and `textOverlap`
  (via `inspectDraft` at each clip's entered / leaving times), `lowContrast` (WCAG 3:1 on black), `unwrappedText`
  (`findUnwrappedForeignRuns`), `backwardArrow` (`findBackwardArrows`: a right-pointing arrow alone in its
  `$…$` between right-to-left words), `splitFormula` and `digitComma` (`findRtlTextRisks` in `lib/textDirectionLint.ts`: a
  formula split into adjacent `$…$` pieces in Hebrew, or a digit followed by a comma in Hebrew prose; one finding per
  kind per line, with a count of further ones), `idleGap` (≥ 4 s with no clip animating and no narration), `exportError`. The
  panel's *Review* button sends `REVIEW_PROMPT`; recipe R23 fixes everything in one draft and reviews again.
- Style notes: the project's `copilotNotes` (`MultiSceneProjectFile`, `useProjectScenesStore`) go into the payload
  as `projectNotes` (rule 15). A reply may carry `styleNote` (both schemas; in the loop `finish({ reply,
  styleNote })`); the message shows Save / Dismiss and Save adds it to the project (`saveStyleNote`).
- Steps thumbnails: `snapshot_preview` / `render_manim_frame` outcomes carry `seen { time, source }`;
  `runAgentLoop` shrinks the picture with `env.thumbnail` (`loop/thumbnail.ts`, ~160 px JPEG) into the log
  entry's `image`. Only the last 10 saved messages keep them in localStorage (`withoutOldThumbnails`).
  The full picture stays in memory for the newest 40 (`rememberFullImage` / `fullImageFor`); clicking a
  thumbnail opens it large with a "Go to <time>" button (after a reload it shows the thumbnail).
- Geometry: `endpoints.ticks` (0–3) on connectors; `shape.angle: { vertex, from, to, radius?, mark? }` (shapeType
  `polyline` or omitted) is an angle mark resolved by `resolveAngleMark`; `checkConnectors` also resolves angle
  marks and syncs their static points; inspect reports `angleDegrees`, `rightAngle` and `labelAtWorld`.
- `graphArea` `area.areaKind: "riemann"` takes `curve`, `rule` (`left` / `middle` / `right`; `center` and
  `midpoint` map to `middle`) and `counts` (1–200 each); inspect reports each count's `sums`, the `integral`, and
  per time the count showing (`riemannN`).
- Camera `targetMode: "follow"` with `targetId` (a graph dot or object, possibly created earlier in the same
  proposal) resolves to a persisted `follow: { targetId }`, frame = the target's frame, width default 7.1;
  `validateCameraMove` refuses a follow that starts before its target appears.
- `target_animation` accepts `mode: "graphFollow"` with rows `{ targetId, targetX | targetT, graphPlotId?,
  easing?, speed? }` (`speed: "constant"` = steady on-screen speed along the curve); targets must be graph dots.
- `checkGraphMotion` runs `lib/graphMotion.ts` (the resolver the canvas and exporter use) on the scene the
  actions would produce: attached dots must resolve (their fallback `dx/dy` is synced to the resolved
  point), a clip must not start before its dot, and the end position must resolve (domain, continuity,
  overlapping position clips). A free dot's clip without `graphPlotId` takes the only plot on the dot's
  axes, with a warning.
- Shared schema pieces live in `schemaFragments.ts` and are used by both the canonical and Gemini schemas.

### 7.0b Connectors

- `shape` (line / arrow) accepts `endpoints: { start, end }` with anchors `graphDot`, `graphDotFoot` (alias
  `dotFoot`, axis `x` default), `graphPoint`, `object` (edge default `center`) and `point`; a CREATE with
  endpoints and no shapeType becomes a line, endpoints on other shape types are an error.
- `endpoints.extend` (≥ 0) lengthens the line past both ends (a secant). `endpoints.tangent: { length, plotId? }`
  needs a `graphDot` start; `end` may be omitted and is stored equal to `start`. The plot comes from
  `tangentSource` (explicit plotId, the dot's function attachment, or the one plot its graphFollow clips use);
  inspect reports the connector's `slope`.
- `checkConnectors` resolves each connector with `lib/shapeAnchors.ts` on the scene the actions produce and
  writes the geometry at its start time into `x/y/endX/endY` (used by bounding boxes and camera fitting).
- Only `color` target animations may target a connector (`canBeTargetAnimationTarget`).

### 7.1 Pre-pass auto-repairs

- **`autoLinkAxesIds(actions)`** — if exactly one `axes` CREATE exists in the response and one or more `graphPlot` / `graphDot` / `graphFunctionSeries` CREATEs are missing `axesId`, the axes' id is copied onto them. In ambiguous cases (0 or ≥2 axes CREATEs), this is a no-op and the "axesId is required" error still fires.

### 7.2 Per-action tolerances

- **Exact-duplicate CREATE dedup** — if two CREATEs share an `id` and have structurally-equal bodies (via `isDeepEqual`), the second is dropped silently. Different bodies with the same id still fail, with an error message ending `"…with different content."`.
- **UPDATE / DELETE may target planned CREATEs** — the previous version only checked `currentItems`; now we also accept items created earlier in the same `actions` array. This allows the model to do "create then tweak" in one response.

### 7.3 Per-kind normalizers

`normalizeCreateItem` dispatches on `item.kind` to a kind-specific normalizer (`normalizeTextLine`, `normalizeAxes`, `normalizeGraphPlot`, …) that:

- Fills `baseDefaults()` (id, label, layer, startTime, duration, x/y/scale, posSteps, audioTrackId) when the model omits them.
- Stamps the required `measure: null`, `previewDataUrl: null`, etc. so `useSceneStore.addItem` doesn't explode when it reaches a field that's typed `T | null`.
- Validates kind-specific requirements, e.g. `graphPlot.axesId` is mandatory **after** the auto-link pass.
- Axes display fields go through `normalizeAxesDisplay` (CREATE defaults `both` / ticks on / tips absent; UPDATE touches only the keys sent; `false` is kept, `null` resets, an invalid enum or boolean is an error, an `includeTip` change clears `xTip` / `yTip` as explicit `undefined` unless sent in the same patch; ranges and labels are never touched). `showIndexLabel` is validated alone, so toggling it leaves `perN`, `defaults` and duration alone.

**`normalizeTextLine` specifics:**

- `font` falls back to `DEFAULT_FONT` (`"Alef"`, from `src/lib/constants.ts`) — **not** `"Arial"`. This ensures that even if the model omits `font`, the rendered output uses the project's Hebrew font.
- `fontSize` falls back to `DEFAULT_FONT_SIZE` (`36`).
- `baseDir` keeps only `"ltr"` (anything else means the default right-to-left line); `englishFont` keeps a trimmed non-empty string. `normalizeUpdates` applies the same two rules to UPDATEs. Both fields are declared in the canonical and Gemini item and updates schemas (`providers/schema.test.ts`).
- **`rawFromSegments` recovery**: if `raw` is empty but `segments` is non-empty, the normalizer reconstructs `raw` from the segments array: text segments are concatenated as-is, math segments are wrapped in `$…$`. This rescues the common model error of putting text in `segments[0].text` instead of `raw`, which would otherwise leave the LaTeX Source field empty in the UI.
- The validation error for empty `raw` is only triggered when *both* `raw` **and** `segments` are empty, since the recovery pass may have already filled `raw` from segments.

### 7.4 `graphPlot.fn` expression resolution

`resolveFnExprs(raw)` in `validate.ts` is the single most defensively-written piece of the validator, because prior versions silently fell back to `Math.sin(x)` / `np.sin(x)` whenever the canonical shape was missing (a very common mistake). It now accepts:

- canonical: `fn.jsExpr` / `fn.pyExpr`
- aliases under `fn`: `expr`, `expression`, `formula`, `function`, `equation`
- bare string: `fn: "x^2"`
- misplaced one level up: `item.jsExpr`, `item.expr`, etc.

If only one dialect is present, the other is derived:

- `toPyExpr(js)` — `^` → `**`, `Math.X` → `np.X`
- `toJsExpr(py)` — `np.X` → `Math.X`, preserve `**`

And finally, `^` is always rewritten to `**` on both dialects because `^` means XOR (not power) in both JavaScript and Python and is virtually never intentional in a plot expression.

**`graphFunctionSeries`** uses `resolveGraphFunctionSeriesExprs` instead: top-level `jsExpr` / `pyExpr` (plus the same string aliases), optional single-dialect derivation via `toPyExpr` / `toJsExpr`, and **no default expression** — wholly missing expressions fail validation.

**Other expression contexts** (same `^` → `**` rescue and single-dialect derivation everywhere):

- **`graphCurve`** — `resolveParametricCoordinateExprs` reads `curve.jsXExpr` / `pyXExpr` / `jsYExpr` / `pyYExpr` (plus top-level and `exprX`/`xExpr` aliases); at least one dialect per coordinate is required, otherwise validation fails. Parameter is always `t`.
- **`graphPointSequence`** — `resolvePointSequenceCoordinateExprs` reads top-level `jsXExpr` / `pyXExpr` / `jsYExpr` / `pyYExpr` (plus `exprX`/`xExpr` aliases); same one-dialect-per-axis strictness. Variable is always `n`.
- **`target_animation` parametric paths** — `normalizeTargetAnimation` runs `repairParametricAxis` per axis (`^` → `**`, derive the missing dialect); axes missing both dialects keep the `'0'` default so path rows without expressions still validate.

**UPDATE parity** (`normalizeUpdates`): expression patches are repaired with the same rules — `graphPlot.fn` via `resolveFnExprs` (alias rescue included; color-only `fn` patches are left alone so no sine default is invented), `graphCurve.curve` via `resolveCurveAxisFromPatch` (top-level coordinate aliases are folded into `curve`), top-level `jsExpr`/`pyExpr` for `graphFunctionSeries`, per-axis pairs for `graphPointSequence`, and per-row `parametricPath` axes for `target_animation`. Unrelated nested fields always pass through, and `commit.ts` deep-merges `graphFunctionSeries` (`perN`, `defaults`), `graphPointSequence` (`perN`, `defaults`), `graphCurve` (`curve`), and `target_animation` (rows matched by `targetId`, `parametricPath` merged per row) so partial patches never wipe sibling state.

### 7.5 `frameId` validation

`validateAgentResponse(raw, currentItems, frameCtx)` takes an optional live frame context (`frameIds`, `activeFrameId`, `startFrameId` from `useSceneStore` at request time). When present:

- **Drawable CREATEs** (everything except `exit_animation` / `blink_animation` / `target_animation` / `camera_move` / `surroundingRect` — same predicate as `isFrameDrawable` in the store): an explicit `frameId` must be a known frame id or the turn fails loudly; a missing `frameId` is stamped with `activeFrameId ?? startFrameId`, mirroring `addItem`, so the preview already shows the clip in the right frame.
- **`frameId` on effect clips** (`exit_animation` / `blink_animation` / `target_animation`) is dropped silently on CREATE and UPDATE — those clips derive frame association from their targets (`associatedFrameId` in `lib/frameGrid`), so the field is meaningless there.
- **UPDATE** with an unknown `frameId` on a drawable fails loudly; `frameId: null` is dropped (association falls back the same way).

When `frameCtx` is absent (older callers, unit tests without frames), `frameId` handling is skipped and the store's own fallbacks apply at commit.

---

## 8. System prompt

`buildSystemPrompt(rules, mode)` = base prompt (JSON-envelope section in `single` mode, `LOOP_FORMAT_SECTION` in `loop` mode) + `RECIPES_SECTION` from `recipes.ts` (worked patterns R1–R6 and R8–R25 for multi-part requests: convergence stories, lesson slides, pointing at one term of a formula, camera beats, shaded areas, slope / vector fields, equation steps, timing to the narration, retiming, tangents and secants, Riemann sums, geometry, review, narration clean-up and, in R25, a scene built from a whole proof; the numbers are not in file order) + in loop mode `LOOP_RECIPE` (R7, check before finishing, with a check per recipe, R25's among them: beats go left with a marker each, summary lines pinned and in camera after every pan, measured clearance of the box (all pinned lines plus padding), tags, formula order and colours, morph pairs with the previous form hidden, exits, each moving point and clock against its formula at start, middle and end and just after each n, at most one or two real frame checks, and a statement of what was not checked). R25 has ten steps: plan and ask (numerical demonstrations need the user's consent, asked with no actions), beats, summary, clearance, calculation versus justification, worked chain, colour and Hebrew, clocks, impossible configurations, pace; R14 step 5 gives the morph pairs. `schemaFragments.ts` declares `layer` (layout fragment) and `refSegmentIndex` / `selfSegmentIndex` (position steps) in the canonical and Gemini schemas + the user's custom rules. Keep recipes to fields the validator accepts; `systemPrompt.test.ts` checks both modes.

`BASE_SYSTEM_PROMPT` in `systemPrompt.ts` is the single source of rules the model must obey. Any new invariant should be added there (and reinforced in a provider schema description if it lives under `item`).

Current rules:

1. Time in **seconds**, with `currentTimeSec` as the "now" anchor.
2. Prefer `posSteps` (`next_to` etc.) over raw `x` / `y`.
   - `kind: "absolute"` positions the item at screen centre — almost never the right choice. Use `to_edge` or `next_to` for any directional request (top/bottom/left/right/upper section etc.).
   - Hebrew phrasing for edges ("חלק עליון", "בחלק העליון") must map to `{kind:"to_edge", edge:"UP", buff:0.5}`, **not** `kind:"absolute"`.
3. Unique alphanumeric `id`s; no duplicate CREATE ids in one response.
4. `graphPlot` / `graphCurve` / `graphDot` / `graphFunctionSeries` / `graphPointSequence` / `graphArea` / `graphField` **MUST** have a valid `axesId`.
5. **textLine strict workflow** — all rules apply to CREATE:
   - Put the full LaTeX source in `raw`. Do **not** put Hebrew text in `\text{…}`.
   - Math fragments must be written in `$…$`.
   - English inside a Hebrew line goes in `\en{…}` (math may sit inside it). A mainly-English line sets `baseDir: "ltr"` and wraps Hebrew in `\he{…}`. `englishFont` only on request.
   - Omit `segments` (or emit `segments: []`) — the app derives them automatically from `raw`.
   - Copy `projectDefaults.font` into `font`. If `projectDefaults.font` is empty, default to `"Alef"`. Never use `"Arial"` or other non-Hebrew fonts.
   - **Two-step rule for CREATE only**: do not include segment styling (color/bold/italic) in the same response as the CREATE. Style in a later turn after the user approves. In loop mode (`validateAgentResponse(..., { allowStyleAfterCreate: true })`) a later UPDATE in the same draft may style the new line; a styled CREATE is still rejected.
   - Segment indices on blink / target-animation rows and surrounding rects must exist on the line after the draft (`checkSegmentIndices`); the error lists the line's segments.
    - 5a. `graphPlot` functions **MUST** use `fn.jsExpr` (JS) and `fn.pyExpr` (NumPy). Power is `**`, never `^`.
    - 5a2. `graphCurve` coordinates live under `curve` (`jsXExpr`/`pyXExpr`, `jsYExpr`/`pyYExpr`, parameter `t`) plus top-level `tDomain`; same `**` rule.
    - 5a3. Expression UPDATEs use the CREATE field shapes; the validator repairs `^` and derives missing dialects, and `commit.ts` preserves unrelated nested fields.
    - 8c. `graphPointSequence` coordinates live at the top level (`jsXExpr`/`pyXExpr`, `jsYExpr`/`pyYExpr`, variable `n`) plus integer `nMin`/`nMax` and `mode`.
    - 10b. `target_animation` CREATEs carry `mode` plus per-row mode fields; parametric paths use `parametricPath` (`jsXExpr`/`pyXExpr`, `jsYExpr`/`pyYExpr`, `tMin`/`tMax`) with the same `**` rule.
   - 5b. **Styling a word/phrase in an existing textLine** (UPDATE, one step):
     1. Insert `||` in `raw` around the target word: `"סדרות|| פונקציות..."` (the `||` is a segment boundary marker — invisible in the render). Math segments (`$…$`) are natural boundaries; no `||` needed around them.
     2. In the same UPDATE, include `segments` with the correct per-segment `color`/`bold`/`italic`. Preserve existing `text` and `isMath` values — only change style fields.
     3. **Never** change `segments[i].text` to a substring without a matching `||` in `raw`; that desynchronises the two fields and the split will be lost the next time the user edits `raw`.
6. No UI-only fields (`measure`, `previewDataUrl`, `segmentMeasures`, …).

User-defined rules are appended via `buildSystemPrompt(customRules)` with a separator line. They're persisted in `localStorage` as part of `AgentSettings`.

---

## 9. Pitfalls & design notes

### 9.1 Preview state is read-only

`SceneCanvas`, `Timeline`, and `TimelineClip` never write back to `useAgentStore` or `useSceneStore` from the preview code path. If you add interactive behavior inside the preview, gate it on `ops.get(id) === undefined` (i.e. untouched items) to avoid confusing the user about what's real vs. proposed.

### 9.2 Schema skew between providers

The envelope in `AGENT_CHAT_RESPONSE_JSON_SCHEMA` (canonical) and `GEMINI_RESPONSE_SCHEMA` (flat) must evolve together (the v49 graph options live in one shared fragment, `GRAPH_DISPLAY_PROPERTIES`, spread on `types.ts` CREATE / UPDATE and `gemini.ts` item / updates; `schema.test.ts` asserts all seven properties and the `{t}` wording are identical on the four paths). If you add a new optional field under `item`, it must:

- Still validate under the canonical schema (OpenAI / Anthropic).
- Be added to the Gemini schema under `item.properties` with a descriptive `description` — Gemini ignores undeclared properties when composing its output.
- Be normalized (or rejected) by the appropriate per-kind normalizer in `validate.ts`.

### 9.3 Never capture `getState()` across store-mutating actions

`commit.ts` re-reads `useSceneStore.getState()` **per action** because Zustand+immer produces a new `items` Map each write. An earlier version captured state once at the top of the loop and silently dropped UPDATEs whose target had been CREATEd in the same batch. If you refactor this, keep the re-read.

### 9.4 Abort semantics

`sendMessage` installs an `AbortController` in `state._abort`; subsequent `sendMessage`, `regenerateLast`, `newChat`, or `cancelRequest` calls abort the previous fetch. Providers must forward `signal` to `fetch` — adding a new provider that ignores the signal will leak in-flight requests when the user clicks Cancel.

### 9.5 `customRules` leaks into every request

The custom-rules textarea is appended to the system prompt on every request, so keep it terse. It's free-form, not validated.

---

## 10. Extending the feature

### 10.1 Allowing a new `kind`

1. Add the kind string to `AGENT_ALLOWED_KINDS` in `types.ts`.
2. Add a `case` in `normalizeCreateItem` and a matching `normalizeX(raw, errors, prefix)` helper in `validate.ts`. Fill in defaults for every field the `SceneItem` variant requires; reject on missing cross-references (like `axesId`).
3. Add a line to the "Graph Dependencies" or other relevant section of `BASE_SYSTEM_PROMPT` if the kind has invariants.
4. If Gemini users should be able to emit it, expand `GEMINI_RESPONSE_SCHEMA.properties.actions.items.properties.item.properties` with the new fields (at minimum: anything the kind requires but that the validator would reject if omitted).
5. Add a test in `validate.test.ts` covering the normalizer's defaults and required-field errors.

### 10.2 Surfacing a new UI-only field

Add it to `AGENT_UI_ONLY_FIELDS` in `types.ts`. Both the serializer and the validator pick this up automatically — the serializer strips it before sending, and the validator rejects it if it appears in a CREATE item or UPDATE patch.

### 10.3 Changing the persisted settings shape

`useAgentStore` uses Zustand's `persist` middleware keyed on `'manim-timeline.agent-settings'` in `localStorage` with `version: 2`. The persisted fields are the provider settings (`provider`, `apiKey`, `baseUrl`, `model`, `customRules`, `showThinking`) plus the chat log (`messages`, capped to the last 100 entries via `MAX_PERSISTED_MESSAGES`, and `activePreviewMessageId`).

The `migrate` function accepts v1 state (provider settings only) and seeds an empty chat log. If you add a field that needs a migration, bump the version and extend `migrate`.

---

## 11. Testing

- `vitest run src/agent` covers the serializer, the validator (happy path + 10+ failure modes + auto-repair modes), and will fail fast if you break any contract.
- There is **no e2e test that actually calls an LLM** — providers are covered only at the type level. If you want to run a smoke test against a real provider, use the AgentPanel in the running app with a live API key.
- `tsc --noEmit` from the `manim-timeline` directory is the canonical type-check gate.

---

## 12. textLine segment workflow — detailed reference

This section documents the end-to-end lifecycle of a `textLine` item, from agent creation to per-word styling.

### 12.1 Creation (first agent turn)

The agent emits a single CREATE action:
```json
{ "action": "CREATE", "item": { "kind": "textLine", "id": "t1",
  "raw": "סדרות פונקציות והתכנסות במידה שווה",
  "font": "Alef", "fontSize": 60,
  "posSteps": [{ "kind": "to_edge", "edge": "UP", "buff": 0.5 }],
  "segments": [] } }
```

`validate.ts / normalizeTextLine` fills in timing, scale, posSteps defaults.  
`commit.ts / ensureTextLineSegments` detects `raw` non-empty + `segments` empty → calls `parseSegments(raw)` + `createSegmentStyle(...)` → item enters the store with one TEXT segment `"סדרות פונקציות והתכנסות במידה שווה"` coloured `#ffffff`.

### 12.2 Styling a specific word (second agent turn, after approval)

To colour / bold / italic one word the agent MUST NOT set `segments[i].text` to a substring without also updating `raw`. The correct action:
```json
{ "action": "UPDATE", "itemId": "t1", "updates": {
  "raw": "סדרות|| פונקציות והתכנסות במידה שווה",
  "segments": [
    { "text": "סדרות",  "isMath": false, "color": "#0000FF", "bold": true,  "italic": false },
    { "text": " פונקציות והתכנסות במידה שווה", "isMath": false, "color": "#ffffff", "bold": false, "italic": false }
  ] } }
```

The `||` in `raw` is a text-segment separator consumed by `parseSegments` — it does **not** appear in the rendered output. Math segments (`$…$`) are natural boundaries and never need `||`.

Segment indices are in **parse order** (left to right in `raw`), even though Hebrew text renders RTL. After this UPDATE, `Segments (2)` appears in the Properties panel and the targeted word is styled.

### 12.3 Positioning conventions

| User intent | Correct posSteps |
|---|---|
| Top of page / upper section | `[{ kind:"to_edge", edge:"UP", buff:0.5 }]` |
| Right-aligned Hebrew line | `[{ kind:"to_edge", edge:"RIGHT", buff:0.3 }]` |
| Below another item | `[{ kind:"next_to", refKind:"line", refId:"<id>", dir:"DOWN", buff:0.3, alignedEdge:null, refSegmentIndex:null, selfSegmentIndex:null, bounds:null }]` |
| Horizontally centred | `[{ kind:"set_x", x:0 }]` (after a next_to that sets Y) |
| Absolute screen centre | `[{ kind:"absolute" }]` — almost never correct; only for deliberate screen-centre placement |

---

## 12b. Tool loop (agent mode)

On Anthropic, OpenAI and OpenAI-compatible providers (`getLoopProvider`), with **Check its own work**
on (`useToolLoop`, default), a user turn runs a bounded tool loop instead of one structured reply.

```
runTurn ─► runLoopTurn ─► DraftSession (request-time snapshot)
                        └► runAgentLoop: conversation.next() ─► tool calls ─► runLoopTool ─► results ─► next() …
```

- **`loop/draft.ts` — `DraftSession`.** Ordered raw actions plus their normalized form. `propose(actions)`
  validates *the whole draft* (`[...previous, ...new]`, camera descriptors resolved first) with
  `validateAgentResponse`; on failure the draft is unchanged and the errors (with an index offset note)
  go back to the model. `scene()` is the virtual item map: text lines as Approve will leave them (`textDraft.ts`: segments parsed from `raw`, UPDATEs merged like `setTextLineSource`), plus measures from `measureText(env.measureText)`, which measures draft lines without one through the measure server (cached by source and font).
- **`loop/tools.ts` — tools.** `propose_changes`, `reset_draft`, `inspect_scene`, `find_words`, `check_export`, `finish`,
  plus `snapshot_preview` / `render_manim_frame` when the host provides them (`loop/env.ts`,
  `LoopToolEnv`). `runLoopTool` never throws except on abort; failures are `isError` results.
- **`loop/inspect.ts` — `inspectDraft`.** Scene length (`computeSceneDurationSec`), camera pose per time,
  and per item its visible window and at each time: graph dots in graph and world coordinates
  (`resolveGraphDotPosition` + `axesGraphToWorld`), connectors as both ends, other drawables as centre +
  size (frame offset and move/path/scale target animations applied). Default times: request time and
  start / middle / end of every draft-touched item (max 8). Also: `inCamera` / `outside` for measured
  drawables, `textOverlaps` between measured text lines, each text line's `segments` (index, text, math,
  colour), each function series' `curves` (when each n draws) and per time `showing`, and each camera
  clip's `endsAt` (centre and width). `inspect_scene` measures new text first when the host provides
  `measureText` (draft results are keyed by `textMeasureSourceKey`; a stale or contradicted base measurement is
  measured again once, see §5.2). `review_scene` also reports `splitFormula` / `digitComma` (§7.0a), and the
  `inspect_scene` / `review_scene` tool descriptions mention the pinned-box bounds and the direction warnings.
  Recipes R3 (`"t = {t}"`), R8 step 6 (`showIndexLabel` on one of several parallel series, its check mentions `index`),
  R13 step 4 (`directionOnly`, toggled by a flag-only UPDATE) and R25 step 8 (a rail is axes with `axisVisibility "x"`;
  a curve's own `t = {t}` can replace a proxy clock; the index switches when n starts drawing, not when its text row
  appears) carry the v49 options; no new recipe. `lineStyle` in both schemas (`schemaFragments.ts`, one description) is top-level for `shape`, `graphPlot` and
  `graphCurve`; a `graphFunctionSeries` uses `defaults.lineStyle` or `perN[n].lineStyle`.
- **`loop/runAgentLoop.ts`.** At most `MAX_LOOP_STEPS` (10) model calls. Ends on `finish({reply})`, on a
  plain answer without tool calls, or at the limit (`stoppedEarly`, never auto-applied). Progress
  (`draftActions`, `loopLog`) goes to the store as tools run.
- **Providers.** `providers/anthropicLoop.ts`: Messages API, `tool_choice: auto`, thinking per
  `thinkingModesFor` (fallback only before the first answer); the assistant content is replayed
  unchanged (thinking blocks keep their signatures); tool results carry text and image blocks.
  `providers/openaiLoop.ts`: Chat Completions function calling; tool messages are text, images follow
  in one user message. History is sent as plain alternating turns (`loop/history.ts`): applied
  proposals as a short action list, others marked NOT applied.
- **Seeing.** `SceneCanvas` registers `LoopToolEnv` (`registerLoopToolEnv`) while mounted.
  `snapshot_preview(time)`: seek-free. The canvas draws `time` for one render (a local
  `snapshotRequest` overrides the store time), a layout effect crops the camera's view at that time
  from the Konva stage before the browser paints (`canvas/agentSnapshot.ts`: proposals at full
  opacity, deletions hidden, grid layer hidden, black background, ~960 px wide) and clears the
  override, so the playhead, playback and the visible canvas never move. `render_manim_frame(time)` (only when the measure server is enabled): export the draft
  (`loop/manimFrame.ts`, `services/realFrame.ts`) and call `POST /api/render_frame` (Manim draws only that frame).
  Anthropic gets the PNG as an image block inside the tool result; OpenAI as a user message after the
  tool messages.
- **ChatGPT subscription (`chatgpt`).** `providers/chatgptLoop.ts`: Responses-format conversation
  sent to the measure server (`/api/chatgpt/responses`), which adds the Codex instructions and
  forwards to the ChatGPT Codex backend (`chatgpt_auth.py`). Our system prompt is a `developer`
  message; output items (reasoning with encrypted content, function calls) are replayed without ids
  (`store: false`); tool results are `function_call_output` items, images a following user message.
  Tokens (`chatgptAuth` in the persisted settings) are refreshed 2 minutes before expiry and once
  more after a 401. Sign-in: `signInWithChatgpt` → `/api/chatgpt/login/start` (PKCE, listener on
  `localhost:1455`) → poll `/login/status`. In the desktop app the window cannot open other pages,
  so it passes `?open_browser=true` and the measure server opens the default browser; the panel
  always shows the link with a Copy button as a fallback. After sign-in the panel loads
  `GET /api/chatgpt/models` (the backend's `codex/models` list, sent with the latest Codex release
  as `client_version`) and switches to the first listed model if the current one is not offered;
  the backend refuses models the plan lacks with a 400 "not supported". This provider always runs the loop
  (`getProvider('chatgpt')` refuses single-shot). It relies on the Codex CLI's OAuth client and
  backend, which are undocumented and may change.
- **Prompt.** `buildSystemPrompt(rules, 'loop')` swaps the JSON-envelope section for
  `LOOP_FORMAT_SECTION`; the rules are shared.
- **Store / UI.** While the loop runs, `draftActions` drives the canvas preview (`previewSelectors`) and
  the panel lists `loopLog`. When it finishes: with **Apply finished changes right away** (`autoApply`,
  default) the draft is committed as one undo entry and the message is `approved` + `autoApplied`;
  otherwise it is `pending` like a single-shot proposal. The message keeps `log` (collapsible Steps).

## 13. Known limitations (v2 — chat)

- Only kinds listed in **§3.3** (`AGENT_ALLOWED_KINDS`) can be CREATEd — includes `target_animation` and graph kinds such as `graphCurve` / `graphPointSequence` / `graphArea` / `graphField`; images and audio remain UI-only.
- Frames: the Copilot sees the frame catalog and the active frame, and can add or rename frames with the `FRAME` action and move the camera to them in the same proposal (see **Frames** above). It cannot delete or move existing frames.
- Streaming: with the tool loop on Anthropic and OpenAI(-compatible), each model call streams (`stream: true`; `providers/sse.ts`, `readAnthropicStream` / `readOpenAIStream` rebuild the same blocks/message as the non-streamed path, so thinking signatures replay unchanged). `runAgentLoop`'s `onLiveText` shows the call's text, or the `finish` reply as it is written (`partialJsonStringField`), in the panel as `liveReply`. Settings: "Show the reply as it is written" (`streamReplies`, default on). Gemini, the one-shot JSON path and the ChatGPT subscription do not stream; thinking is shown after the turn.
- History is condensed (`historyCompaction.ts`, `compactHistory` in `runTurn`): typing `/compact` adds a divider message (`compactMarker`, never sent) and everything before it reaches the model as one deterministic summary (each request, a clipped reply, and the applied action lines); without a divider, re-sent history over `AUTO_COMPACT_CHARS` (24k) keeps the last `KEEP_RECENT_MESSAGES` (6) word for word and condenses the rest. No model call is spent on the summary; the scene JSON is always sent in full. `MAX_PERSISTED_MESSAGES` (100) still caps the stored log.
- When a prior proposal is rejected or superseded, the model only sees a short parenthetical note in the re-sent assistant turn rather than the full diff of what was proposed. If this causes the model to re-propose the same edit, consider expanding the note to include the action list.
- Gemini preview models (`gemini-3.1-pro-preview`, `gemini-2.5-flash`) are known to occasionally emit duplicate CREATEs, omit `axesId`, and pick non-canonical `fn` shapes — `validate.ts` includes auto-repair passes specifically for these cases. If a new class of hallucination becomes common, prefer adding a rescue in `validate.ts` over tightening the schema further; that way the failure mode is recoverable for *all* providers.
- Reasoning/thinking support is best-effort per provider. Non-reasoning models silently ignore the toggle; the UI hides the Thinking block when the field is empty.
- Camera snapshots are not live object dependencies. Pending camera proposals are rejected at approval if their frozen scene fingerprint changed; proposal UI summarizes destination width, transition timing, and schedule overrides. A stale proposal must be requested again against current context.
- The custom-rules field is free-form and can easily override the base rules if a user writes contradictory instructions. There's no guard against that.
