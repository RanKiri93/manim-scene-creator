import { FRAME_ID_SCHEMA, GRAPH_AREA_PROPERTIES, GRAPH_DISPLAY_PROPERTIES, GRAPH_DOT_SCHEMA, GRAPH_FIELD_PROPERTIES, GRAPH_FOLLOW_ROW_PROPERTIES, LAYOUT_PROPERTIES, MATRIX_CELLS_SCHEMA, MATRIX_PROPERTIES, MATRIX_STEP_SCHEMA, SHAPE_ANGLE_SCHEMA, SHAPE_ENDPOINTS_SCHEMA, SHAPE_PROPERTIES, STYLE_NOTE_SCHEMA, SURROUNDING_RECT_PROPERTIES, TEXT_ANIM_PROPERTIES, TEXT_LINE_PROPERTIES, TIMELINE_EDIT_SCHEMA, AUDIO_EDIT_SCHEMA, FRAME_EDIT_SCHEMA } from './schemaFragments';
import type {
  ItemId,
  SceneDefaults,
  SceneItem,
  VideoFormat,
} from '@/types/scene';
import type { AgentTimelineEdit } from './timelineEdits';
import type { AgentAudioEdit } from './audioEdits';
import type { AgentFrameEdit } from './frameEdits';

/**
 * Whitelist of SceneItem kinds the agent is allowed to produce (images and audio are created
 * in the UI).
 */
export const AGENT_ALLOWED_KINDS = [
  'textLine',
  'axes',
  'graphPlot',
  'graphCurve',
  'graphDot',
  'graphFunctionSeries',
  'graphPointSequence',
  'graphArea',
  'graphField',
  'shape',
  'matrix',
  'surroundingRect',
  'exit_animation',
  'blink_animation',
  'target_animation',
  'camera_move',
] as const;

export type AgentAllowedKind = (typeof AGENT_ALLOWED_KINDS)[number];

export function isAgentAllowedKind(
  kind: unknown,
): kind is AgentAllowedKind {
  return (
    typeof kind === 'string' &&
    (AGENT_ALLOWED_KINDS as readonly string[]).includes(kind)
  );
}

/** Fields that only exist on the client and must never be sent to / received from the LLM. */
export const AGENT_UI_ONLY_FIELDS = [
  'measure',
  'previewDataUrl',
  'segmentMeasures',
  'mathChildMeasures',
  'measureError',
  'perNErrors',
  'topLevelError',
  'streamPlacementActive',
  'axisPreviewDataUrl',
  'axisPreviewError',
  'axisPreviewHash',
  'axisPreviewBounds',
  'measureKey',
] as const;

export type AgentUiOnlyField = (typeof AGENT_UI_ONLY_FIELDS)[number];

/**
 * A `SceneItem` with UI-only transient fields stripped. The agent sees these
 * in the context payload and must not emit them in its response.
 */
export type MinimalSceneItem = Omit<SceneItem, AgentUiOnlyField>;

/** Slim frame-catalog entry so the agent can reference frames by id. */
export interface AgentFrameInfo {
  id: ItemId;
  label?: string;
  col: number;
  row: number;
}

/** Payload shape the agent receives in every request. */
export interface AgentContextPayload {
  projectDefaults: SceneDefaults;
  /** Playhead position in seconds; use as `startTime` when the user asks to add "now". */
  currentTimeSec: number;
  existingItems: MinimalSceneItem[];
  /** Camera-grid frames (id + label + grid cell) the model may reference. */
  frames: AgentFrameInfo[];
  startFrameId: ItemId | null;
  /** Frame new drawable items belong to unless the model picks another valid frame. */
  activeFrameId: ItemId | null;
  /** Narration tracks with their words in scene time (omitted when the scene has no audio). */
  narration?: AgentNarrationTrack[];
  /** The project's style notes (omitted when there are none); follow them for new items. */
  projectNotes?: string[];
  /** Camera frame size in scene units for the project's video format (14.22 × 8 for 16:9). */
  cameraFrame: { width: number; height: number; format: VideoFormat };
}

/** One audio track as the Copilot sees it: its text, window and words as [word, scene start]. */
export interface AgentNarrationTrack {
  id: string;
  text: string;
  startTime: number;
  endTime: number;
  words: [string, number][];
  /** Words left out to keep the request small. */
  wordsCut?: number;
}

export type AgentAction =
  | { action: 'CREATE'; item: SceneItem }
  | { action: 'UPDATE'; itemId: ItemId; updates: Partial<SceneItem> }
  | { action: 'DELETE'; itemId: ItemId }
  /** Insert empty time, remove an empty range, scale a range (moves clips and narration), or add a marker. */
  | { action: 'TIMELINE'; edit: AgentTimelineEdit }
  /** Narration edit: cut a range, set a clip's gain, or anchor a clip to a spoken word. */
  | { action: 'AUDIO'; edit: AgentAudioEdit }
  /** Add a camera-grid frame (at a cell, or next to another frame) or rename one. */
  | { action: 'FRAME'; edit: AgentFrameEdit };

/** The item an action creates or changes (null for timeline edits, which move many). */
export function actionItemId(a: AgentAction): ItemId | null {
  if (a.action === 'CREATE') return a.item.id;
  if (a.action === 'TIMELINE' || a.action === 'FRAME') return null;
  if (a.action === 'AUDIO') return a.edit.op === 'anchor' ? a.edit.itemId : null;
  return a.itemId;
}

/**
 * Validated envelope emitted by the LLM on every turn.
 * `reply` is the conversational message shown in the chat bubble.
 * `actions` may be empty when the model is only discussing or asking a question.
 * `thinking` is the provider's reasoning/thought summary, when available.
 */
export interface AgentChatResponse {
  reply: string;
  actions: AgentAction[];
  thinking?: string;
  /** A style note the Copilot suggests remembering for this project (the user approves it). */
  styleNote?: string;
}

export type AgentMessageStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'superseded';

/** One entry in the persisted chat log. */
export interface AgentChatMessage {
  id: string;
  createdAt: number;
  role: 'user' | 'assistant';
  /** User prompt text, or assistant reply text. Never empty. */
  content: string;
  /** Assistant only: provider reasoning/thought summary. */
  thinking?: string;
  /** Assistant only: proposed CREATE/UPDATE/DELETE actions. `[]` or omitted = pure chat. */
  actions?: AgentAction[];
  /** Assistant only, set when `actions` is non-empty. */
  actionsStatus?: AgentMessageStatus;
  /** Attached to an assistant turn that failed validation or a provider error. */
  error?: string[];
  /** Non-fatal repairs the validator made (e.g. ignored unknown fields). */
  warnings?: string[];
  /** Tool loop: the steps the Copilot took this turn. */
  log?: { tool: string; summary: string; isError?: boolean; image?: { src: string; time: number; source: 'preview' | 'manim' } }[];
  /** Tool loop: the proposal was applied right away (auto-apply), as one undo step. */
  autoApplied?: boolean;
  /** Frozen camera-relevant request fingerprint, used only to gate approval. */
  cameraSnapshotKey?: string;
  /** Assistant only: a style note proposed for the project, and what the user did with it. */
  styleNote?: string;
  styleNoteStatus?: 'pending' | 'saved' | 'dismissed';
  /** A `/compact` divider: messages before it reach the model only as a condensed summary. Not sent itself. */
  compactMarker?: true;
}

/**
 * JSON Schema passed to OpenAI Structured Outputs (`response_format`, with
 * `strict: false`) and Anthropic tool `input_schema`. We use `anyOf` — NOT
 * `oneOf` — because OpenAI's Structured Outputs subset rejects `oneOf` outright
 * (even in non-strict mode recent model snapshots are picky). Anthropic accepts
 * either. Individual SceneItem fields are validated in TypeScript via
 * `validateAgentResponse` — keeping the schema flexible (via
 * `additionalProperties: true` on the `item` / `updates` sub-objects) avoids
 * brittleness across the ~10 SceneItem variants.
 */
export const AGENT_CHAT_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'actions'],
  properties: {
    reply: {
      type: 'string',
      description:
        'The conversational message shown to the user. Required and non-empty. ' +
        'Use this to explain changes, ask clarifying questions, or discuss the scene. ' +
        'When you are only talking (not proposing edits), set `actions` to an empty array.',
    },
    styleNote: STYLE_NOTE_SCHEMA,
    actions: {
      type: 'array',
      description:
        'Ordered list of structural edits. Empty array means a pure chat reply with no scene changes.',
      items: {
        anyOf: [
          {
            type: 'object',
            additionalProperties: false,
            required: ['action', 'item'],
            properties: {
              action: { type: 'string', enum: ['CREATE'] },
              item: {
                type: 'object',
                additionalProperties: true,
                required: ['id', 'kind'],
                properties: {
                  id: { type: 'string', minLength: 1 },
                  kind: {
                    type: 'string',
                    enum: [...AGENT_ALLOWED_KINDS],
                    description: 'For camera_move use targetMode (frame, region, or object), targetFrameId, targetId or region bounds as appropriate. Request-only descriptors are resolved and stripped before persistence.',
                  },
                  targetMode: { type: 'string', enum: ['frame', 'region', 'object', 'follow'], description: 'Request-only camera target mode; resolved and removed before persistence. "follow" keeps the moving targetId centred for the whole clip (targetWidth = zoom width, default 7.1).' },
                  targetId: { type: 'string', description: 'Request-only exact existing object id for snapshot fitting.' },
                  region: { type: 'object', description: 'Request-only finite world-space rectangle.', properties: { left: { type: 'number' }, right: { type: 'number' }, bottom: { type: 'number' }, top: { type: 'number' } } },
                  targetFrameId: { type: 'string', description: 'Existing camera destination frame id.' },
                  targetWidth: { type: 'number', description: 'Positive absolute camera width in Manim units.' },
                  offsetX: { type: 'number' }, offsetY: { type: 'number' },
                  baseDir: { type: 'string', enum: ['rtl', 'ltr'], description: "textLine: 'ltr' for an English-base line (plain text is English, Hebrew is marked \\he{...}). Omit for the default right-to-left Hebrew line (English is marked \\en{...})." },
                  englishFont: { type: 'string', description: "textLine: font for English text. Omit to use the Hebrew font; 'Latin Modern Roman' = LaTeX default." },
                  startTime: { type: 'number' }, duration: { type: 'number' },
                  frameId: FRAME_ID_SCHEMA,
                  ...LAYOUT_PROPERTIES,
                  ...TEXT_LINE_PROPERTIES,
                  ...SURROUNDING_RECT_PROPERTIES,
                  dot: GRAPH_DOT_SCHEMA,
                  endpoints: SHAPE_ENDPOINTS_SCHEMA,
                  angle: SHAPE_ANGLE_SCHEMA,
                  ...SHAPE_PROPERTIES,
                  ...GRAPH_FIELD_PROPERTIES,
                  ...GRAPH_DISPLAY_PROPERTIES,
                  ...GRAPH_AREA_PROPERTIES,
                  ...TEXT_ANIM_PROPERTIES,
                  ...MATRIX_PROPERTIES,
                  targets: { type: 'array', description: 'Effect clip rows. For target_animation mode "graphFollow" (Move along graph) each row is { targetId: <graphDot id>, targetX | targetT, graphPlotId?, easing?, speed? }. On a matrix target, blink and color rows may set cells to act on chosen entries. Mode "matrix_step": one row { targetId: <matrix id>, step }.', items: { type: 'object', additionalProperties: true, properties: { targetId: { type: 'string' }, ...GRAPH_FOLLOW_ROW_PROPERTIES, cells: MATRIX_CELLS_SCHEMA, step: MATRIX_STEP_SCHEMA } } },
                },
            },
          },
          },
          {
            type: 'object',
            additionalProperties: false,
            required: ['action', 'itemId', 'updates'],
            properties: {
              action: { type: 'string', enum: ['UPDATE'] },
              itemId: { type: 'string', minLength: 1 },
              updates: {
                type: 'object',
                additionalProperties: true,
                properties: {
                  targetMode: { type: 'string', enum: ['frame', 'region', 'object', 'follow'], description: 'camera_move UPDATE request-only target descriptor; resolved before persistence.' },
                  targetId: { type: 'string', description: 'camera_move UPDATE request-only exact existing object id for snapshot fitting.' },
                  region: { type: 'object', description: 'camera_move UPDATE request-only finite world-space target rectangle.', properties: { left: { type: 'number' }, right: { type: 'number' }, bottom: { type: 'number' }, top: { type: 'number' } } },
                  targetFrameId: { type: 'string', description: 'camera_move UPDATE: existing destination frame id.' },
                  targetWidth: { type: 'number', description: 'camera_move UPDATE: positive absolute camera width.' },
                  offsetX: { type: 'number', description: 'camera_move UPDATE: finite horizontal offset.' },
                  offsetY: { type: 'number', description: 'camera_move UPDATE: finite vertical offset.' },
                  baseDir: { type: 'string', enum: ['rtl', 'ltr'], description: "textLine: 'ltr' for an English-base line (plain text is English, Hebrew is marked \\he{...}). Omit for the default right-to-left Hebrew line (English is marked \\en{...})." },
                  englishFont: { type: 'string', description: "textLine: font for English text. Omit to use the Hebrew font; 'Latin Modern Roman' = LaTeX default." },
                  startTime: { type: 'number', description: 'camera_move UPDATE: finite start time in seconds.' },
                  duration: { type: 'number', description: 'camera_move UPDATE: duration at least 0.05 seconds.' },
                  frameId: FRAME_ID_SCHEMA,
                  ...LAYOUT_PROPERTIES,
                  ...TEXT_LINE_PROPERTIES,
                  ...SURROUNDING_RECT_PROPERTIES,
                  dot: GRAPH_DOT_SCHEMA,
                  endpoints: SHAPE_ENDPOINTS_SCHEMA,
                  angle: SHAPE_ANGLE_SCHEMA,
                  ...SHAPE_PROPERTIES,
                  ...GRAPH_FIELD_PROPERTIES,
                  ...GRAPH_DISPLAY_PROPERTIES,
                  ...GRAPH_AREA_PROPERTIES,
                  ...TEXT_ANIM_PROPERTIES,
                  ...MATRIX_PROPERTIES,
                  targets: { type: 'array', description: 'Effect clip rows. For target_animation mode "graphFollow" (Move along graph) each row is { targetId: <graphDot id>, targetX | targetT, graphPlotId?, easing?, speed? }. On a matrix target, blink and color rows may set cells to act on chosen entries. Mode "matrix_step": one row { targetId: <matrix id>, step }.', items: { type: 'object', additionalProperties: true, properties: { targetId: { type: 'string' }, ...GRAPH_FOLLOW_ROW_PROPERTIES, cells: MATRIX_CELLS_SCHEMA, step: MATRIX_STEP_SCHEMA } } },
                },
              },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            required: ['action', 'itemId'],
            properties: {
              action: { type: 'string', enum: ['DELETE'] },
              itemId: { type: 'string', minLength: 1 },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            required: ['action', 'edit'],
            properties: {
              action: { type: 'string', enum: ['TIMELINE'] },
              edit: TIMELINE_EDIT_SCHEMA,
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            required: ['action', 'edit'],
            properties: {
              action: { type: 'string', enum: ['AUDIO'] },
              edit: AUDIO_EDIT_SCHEMA,
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            required: ['action', 'edit'],
            properties: {
              action: { type: 'string', enum: ['FRAME'] },
              edit: FRAME_EDIT_SCHEMA,
            },
          },
        ],
      },
    },
  },
} as const;
