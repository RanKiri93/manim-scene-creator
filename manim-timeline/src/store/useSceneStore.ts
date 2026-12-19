import { angleMarkStaticGeometry, boundShapeReferencedIds, connectorReferencedIds, connectorStaticGeometry } from '@/lib/shapeAnchors';
import { isTransformSourceHiddenAt } from '@/lib/clipWindows';
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { enableMapSet } from 'immer';
import type { WritableDraft } from 'immer';
import { temporal } from 'zundo';
import type {
  ItemId,
  SceneItem,
  TextLineItem,
  AxesItem,
  SceneDefaults,
  VideoFormat,
  FrameDef,
  MeasureConfig,
  MeasureResult,
  MatrixMeasure,
  ProjectFile,
  ProjectFragmentFile,
  TransformMapping,
  AudioTrackItem,
  WordBoundary,
  AudioProcessingMeta,
  AudioBed,
  AudioBedKind,
  GraphFunctionSeriesItem,
  GraphPointSequenceItem,
  CameraMoveItem,
  SegmentStyle,
  TextBaseDir,
} from '@/types/scene';
import {
  boundaryTimeToSeconds,
  functionSeriesTotalDuration,
  pointSequenceTotalDuration,
} from '@/types/scene';
import { validateFunctionSeries } from '@/lib/functionSeriesValidation';
import { validatePointSequence } from '@/lib/pointSequenceValidation';
import { graphMotionConflicts, resolveAttachedGraphDot, resolveGraphDotPosition } from '@/lib/graphMotion';
import { graphFollowExportBlock } from '@/lib/exportReadiness';
import {
  generateAudio,
  matchEq,
  normalizeAudio,
  processAudio,
  uploadRecordedAudio,
  generateBedNoise,
} from '@/services/measureClient';
import {
  isTopLevelItem,
  isActiveAtTime,
  segmentWaitTotal,
  timelineSpanEnd,
  minExitStartTimeForClip,
  effectiveStart,
  minBlinkStartTimeForClip,
  minTargetAnimationStartTimeForClip,
} from '@/lib/time';
import { scaleSegmentAnimForLineDuration } from '@/lib/segmentAnimDurations';
import { anchoredStartShifts, withWordIds } from '@/lib/wordAnchors';
import { getAudioBoundaries } from '@/types/scene';
import {
  MIN_CLIP_SEC,
  clipLanguage,
  deleteClipRange,
  pasteClips,
  punchInClip,
  splitClip,
  trimClipEnd,
  trimClipStart,
  type PasteMode,
} from '@/lib/audioEdit';
import {
  isAudioBindingNone,
  explicitVisualOwnerForAudioTrack,
} from '@/lib/audioBinding';
import {
  collectSurgerySpans,
  mapCloseRangePlayhead,
  mapInsertPlayhead,
  mapScaleRangePlayhead,
  planCloseRange,
  planInsertTime,
  planScaleRange,
  scaledDurationPatch,
} from '@/lib/timelineSurgery';
import type { RipplePlan } from '@/lib/rippleShift';
import {
  deriveAudioAssetRelPath,
  measureServerRelativeAudioPath,
} from '@/lib/audioAssetPath';
import {
  computeChainedStartsForSortedUnlinked,
  computeStartAfterPrevious,
} from '@/lib/audioGapPresets';

function clampAllExitStarts(items: Map<ItemId, SceneItem>): void {
  for (const it of items.values()) {
    if (it.kind !== 'exit_animation') continue;
    const minT = minExitStartTimeForClip(it, items);
    if (minT != null && it.startTime < minT) it.startTime = minT;
  }
}

function clampAllBlinkStarts(items: Map<ItemId, SceneItem>): void {
  for (const it of items.values()) {
    if (it.kind !== 'blink_animation') continue;
    const minT = minBlinkStartTimeForClip(it, items);
    if (minT != null && it.startTime < minT) it.startTime = minT;
  }
}

function clampAllTargetAnimationStarts(items: Map<ItemId, SceneItem>): void {
  for (const it of items.values()) {
    if (it.kind !== 'target_animation') continue;
    const minT = minTargetAnimationStartTimeForClip(it, items);
    if (minT != null && it.startTime < minT) it.startTime = minT;
  }
}

function clampEffectClipStarts(items: Map<ItemId, SceneItem>): void {
  clampAllExitStarts(items);
  clampAllBlinkStarts(items);
  clampAllTargetAnimationStarts(items);
}

/**
 * Recompute derived fields on a function series (total duration + validation).
 * Called after any mutation that affects range / timings / expression / xDomain.
 */
function syncFunctionSeriesDerived(
  item: GraphFunctionSeriesItem,
  itemsMap: Map<ItemId, SceneItem>,
): void {
  item.duration = Math.max(0.01, functionSeriesTotalDuration(item));
  const v = validateFunctionSeries(item, itemsMap);
  item.topLevelError = v.topLevelError;
  item.perNErrors = v.perNErrors;
}

function syncPointSequenceDerived(
  item: GraphPointSequenceItem,
  itemsMap: Map<ItemId, SceneItem>,
): void {
  item.duration = Math.max(0.01, pointSequenceTotalDuration(item));
  const v = validatePointSequence(item, itemsMap);
  item.topLevelError = v.topLevelError;
  item.perNErrors = v.perNErrors;
}
import {
  MEASURE_SERVER_DEFAULT_URL,
  PROJECT_VERSION,
} from '@/lib/constants';
import { createSegmentStyle, defaultFrames, defaultSceneDefaults } from './factories';
import { parseSegments } from '@/lib/textSegments';
import { reconcileSegmentStyles } from '@/lib/segmentReconcile';
import { remapSegmentRefsInPlace } from '@/lib/remapSegmentRefs';
import {
  ensureFrameConfig,
  normalizeItemFrameIdsInPlace,
} from '@/lib/frameGrid';
import { migrateItemsToCurrentVersion } from '@/lib/migrateLoadedItems';
import { migrateSceneDefaultsToV39 } from '@/lib/migrateProjectToV39';
import { nanoid } from 'nanoid';
import { addTake, removeTake, takeFromTrack, swapToTake, processingToMatch, type MatchingProcessing } from '@/lib/audioTakes';
import { isMissingAudioSourceError, originalAudioAssetPath, trimOnProcessedFile } from '@/lib/audioReprocess';
import { migrateSceneDefaultsToV45 } from '@/lib/migrateProjectToV45';
import { migrateSceneDefaultsToV46 } from '@/lib/migrateProjectToV46';
import { frameWidthFor, setActiveVideoFormat } from '@/lib/constants';
import { remapMarkers, withMarkerAt } from '@/lib/timelineMarkers';
import { validateCameraMove } from '@/lib/camera';
import { normalizeTransformMapping } from '@/lib/transformMapping';
import {
  applyTimeShiftToFragment,
  collectReservedIdsFromMap,
  fragmentEarliestStart,
  remapFragmentItemsInPlace,
  type FragmentTimeMode,
} from '@/lib/projectFragment';
import { assertUniqueSceneItemIds } from '@/lib/sceneItemIds';
import { clearTextMeasureInPlace, textMeasureSourceKey } from '@/lib/textMeasure';

enableMapSet();

/**
 * Run a processing step on the clip's raw recording `original` when it differs from the current
 * file (see audioReprocess.ts); `runCurrent` processes the current file instead. Falls back to the
 * current file when the original is no longer on the measure server (e.g. a project opened on
 * another computer). `fromOriginal` is false only for that fallback.
 */
async function processFromOriginal<T>(
  original: string | null,
  current: string | null,
  runOnPath: (sourcePath: string) => Promise<T>,
  runCurrent: () => Promise<T>,
): Promise<{ result: T; fromOriginal: boolean; input: string | null }> {
  if (original && original !== current) {
    try {
      return { result: await runOnPath(original), fromOriginal: true, input: original };
    } catch (err) {
      if (!isMissingAudioSourceError(err)) throw err;
      console.warn('Original recording is not on the measure server; processing the current file:', original);
    }
    return { result: await runCurrent(), fromOriginal: false, input: current };
  }
  return { result: await runCurrent(), fromOriginal: true, input: current };
}

const INITIAL_FRAME_CONFIG = defaultFrames();

function dedupeExclusiveAudioOwner(
  items: Map<ItemId, SceneItem>,
  ownerId: ItemId,
  audioTrackId: string | null | undefined,
): void {
  if (!audioTrackId || isAudioBindingNone(audioTrackId)) return;
  for (const other of items.values()) {
    if (other.id === ownerId) continue;
    if (!('audioTrackId' in other)) continue;
    if (other.audioTrackId === audioTrackId) {
      other.audioTrackId = null;
    }
  }
}

function syncAllExplicitAudioBindingsInDraft(
  items: Map<ItemId, SceneItem>,
  audioItems: AudioTrackItem[],
): void {
  for (const item of items.values()) {
    if (!('audioTrackId' in item)) continue;
    const aid = item.audioTrackId;
    if (!aid || isAudioBindingNone(aid)) continue;
    const track = audioItems.find((a) => a.id === aid);
    if (!track) continue;
    track.startTime = Math.max(0, effectiveStart(item, items));
  }
}

/**
 * Clips anchored to a word move by as much as the word moved between `before` and the draft's
 * audio (`lib/wordAnchors.ts`). `skip`: clips the user is placing in this same action.
 */
function followWordAnchorsInDraft(
  s: { items: Map<ItemId, SceneItem>; audioItems: AudioTrackItem[] },
  before: readonly AudioTrackItem[],
  skip?: ReadonlySet<string>,
): void {
  const shifts = anchoredStartShifts(s.items.values(), before, s.audioItems).filter(
    (u) => !skip?.has(u.id),
  );
  if (shifts.length === 0) return;
  for (const { id, startTime } of shifts) {
    const it = s.items.get(id);
    if (it) it.startTime = startTime;
  }
  clampEffectClipStarts(s.items);
  syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
}

/** Duplicated scene items drop audio linkage so explicit binding stays exclusive. */
function stripExclusiveAudioClone(c: SceneItem): void {
  if ('audioTrackId' in c) {
    (c as { audioTrackId?: string | null }).audioTrackId = null;
  }
}

function isFrameDrawable(item: SceneItem): boolean {
  return !(
    item.kind === 'exit_animation' ||
    item.kind === 'blink_animation' ||
    item.kind === 'target_animation' ||
    item.kind === 'camera_move' ||
    item.kind === 'surroundingRect'
  );
}

function cloneAudioBed(bed: AudioBed | null): AudioBed | undefined {
  if (!bed) return undefined;
  return {
    audioUrl: bed.audioUrl,
    assetRelPath: bed.assetRelPath,
    gainDb: bed.gainDb,
    kind: bed.kind,
  };
}

function applyServerBedAsset(
  s: WritableDraft<SceneStore>,
  baseUrl: string,
  file_path: string,
  kind: AudioBedKind,
  gainDb: number,
): void {
  const root = baseUrl.replace(/\/$/, '');
  const audioUrl =
    file_path.startsWith('http://') || file_path.startsWith('https://')
      ? file_path
      : `${root}${file_path.startsWith('/') ? '' : '/'}${file_path}`;
  const isServerAsset =
    !file_path.startsWith('http://') &&
    !file_path.startsWith('https://') &&
    file_path.replace(/\\/g, '/').startsWith('assets/audio/');
  s.audioBed = {
    audioUrl,
    assetRelPath: isServerAsset ? file_path : undefined,
    gainDb,
    kind,
  };
}

/** Text-line fields that decide its typesetting (see `textMeasureSourceKey`). */
const TYPESETTING_FIELDS = ['raw', 'baseDir', 'font', 'englishFont', 'fontSize', 'segments'] as const;
/** Fields that set the measured data itself; a patch that writes them is left as it is. */
const MEASURE_FIELDS = ['measure', 'previewDataUrl', 'segmentMeasures', 'mathChildMeasures'] as const;

/** Whether an `updateItem` patch may change a text line's typesetting (placement/timing does not). */
function patchTouchesTypesetting(patch: unknown): boolean {
  if (!patch || typeof patch !== 'object') return false;
  if (MEASURE_FIELDS.some((k) => k in patch)) return false;
  return TYPESETTING_FIELDS.some((k) => k in patch);
}

/** Serializable scene slice loaded into the editor from disk or sibling scene tabs. */
export interface SceneDiskPayload {
  defaults: SceneDefaults;
  frames: FrameDef[];
  startFrameId: ItemId;
  items: SceneItem[];
  audioItems?: AudioTrackItem[];
  audioBed?: AudioBed;
}

function runLoadSceneDraft(
  s: WritableDraft<SceneStore>,
  payload: SceneDiskPayload,
  fileVersion: number,
): void {
  // The outgoing scene's `blob:` sounds and pictures stay alive: it may only be moving to a
  // background tab. `loadFromNormalizedMulti` releases them when the whole project is replaced.
  s.items = new Map();
  const migrated = migrateItemsToCurrentVersion(
    payload.items as SceneItem[],
    fileVersion,
  );
  const frameConfig = ensureFrameConfig(payload.frames, payload.startFrameId);
  s.frames = frameConfig.frames;
  s.startFrameId = frameConfig.startFrameId;
  s.activeFrameId = frameConfig.startFrameId;
  normalizeItemFrameIdsInPlace(migrated, s.frames, s.startFrameId);
  for (const item of migrated) {
    s.items.set(item.id, item);
  }
  for (const it of s.items.values()) {
    if (it.kind === 'graphFunctionSeries') {
      syncFunctionSeriesDerived(it as GraphFunctionSeriesItem, s.items);
    }
    if (it.kind === 'graphPointSequence') {
      syncPointSequenceDerived(it as GraphPointSequenceItem, s.items);
    }
  }
  s.defaults = migrateSceneDefaultsToV46(migrateSceneDefaultsToV45(migrateSceneDefaultsToV39({
    ...s.defaults,
    ...payload.defaults,
  })));
  setActiveVideoFormat(s.defaults.videoFormat);
  if (!s.defaults.sceneName?.trim()) {
    s.defaults.sceneName = 'Scene1';
  }
  s.audioItems = payload.audioItems?.length
    ? payload.audioItems.map((a) => ({ ...a }))
    : [];
  s.audioBed = payload.audioBed ? { ...payload.audioBed } : null;
  s.currentTime = 0;
  s.isPlaying = false;
  s.selectedIds = new Set();
  s.inspectedId = null;
  s.polylinePointCaptureId = null;
  s.targetAnimationPathCapture = null;
  syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
  clampEffectClipStarts(s.items);
}

// ── Playback slice ──

interface PlaybackSlice {
  currentTime: number;
  isPlaying: boolean;
  togglePlayback: () => void;
  setCurrentTime: (time: number) => void;
  viewRange: [number, number];
}

// ── Selection slice ──

interface SelectionSlice {
  selectedIds: Set<ItemId>;
  inspectedId: ItemId | null;
  /** Audio clip chosen as the tonal reference for "Match EQ" (transient; not exported). */
  audioReferenceId: ItemId | null;
}

export type AudioPanelMode = 'tts' | 'record' | 'upload';

/** Progress for a running batch audio operation (normalize-all / match-all). Transient UI state. */
export interface AudioBatchProgress {
  kind: 'normalize' | 'match';
  total: number;
  done: number;
  failed: number;
}

export interface TargetAnimationPathCapture {
  clipId: ItemId;
  rowIndex: number;
}

interface UiSlice {
  exportOpen: boolean;
  audioMode: AudioPanelMode | null;
  agentOpen: boolean;
  /** Editor-only frame used as the default for newly-created drawable items. */
  activeFrameId: ItemId | null;
  /** When set, the next plain-canvas clicks append local points to that polyline shape. */
  polylinePointCaptureId: ItemId | null;
  /** When set, plain-canvas clicks append relative offsets to a target_animation path row. */
  targetAnimationPathCapture: TargetAnimationPathCapture | null;
  cameraObjectFitPadding: number;
  /** A time range picked by dragging on the timeline ruler, for the time-edit dialog to open with. */
  timelineRangeRequest: { from: number; to: number } | null;
  requestTimelineRange: (range: { from: number; to: number } | null) => void;
  setExportOpen: (open: boolean) => void;
  setAudioMode: (mode: AudioPanelMode | null) => void;
  setAgentOpen: (open: boolean) => void;
  setActiveFrameId: (id: ItemId | null) => void;
  setPolylinePointCaptureId: (id: ItemId | null) => void;
  setTargetAnimationPathCapture: (capture: TargetAnimationPathCapture | null) => void;
  setCameraObjectFitPadding: (padding: number) => void;
}

// ── Scene data slice ──

interface SceneDataSlice {
  items: Map<ItemId, SceneItem>;
  frames: FrameDef[];
  startFrameId: ItemId;
  defaults: SceneDefaults;
  measureConfig: MeasureConfig;
  audioItems: AudioTrackItem[];
  /** Optional background bed (music or room tone) mixed at export. */
  audioBed: AudioBed | null;
  /** Progress of an in-flight batch audio op (null when idle). Drives the timeline batch toolbar. */
  audioBatch: AudioBatchProgress | null;
}

// ── Combined store ──

export interface SceneStore extends SceneDataSlice, PlaybackSlice, SelectionSlice, UiSlice {
  // Playhead
  play: () => void;
  pause: () => void;
  setViewRange: (range: [number, number]) => void;

  // Selection
  select: (id: ItemId, additive?: boolean) => void;
  deselect: (id: ItemId) => void;
  clearSelection: () => void;
  inspect: (id: ItemId | null) => void;

  // CRUD
  addFrame: (frame: FrameDef) => void;
  updateFrame: (id: ItemId, patch: Partial<Omit<FrameDef, 'id'>>) => void;
  removeFrame: (id: ItemId) => void;
  setStartFrame: (id: ItemId) => void;
  addItem: (item: SceneItem) => void;
  /** Read-only graph-follow validation diagnostics for one graph dot. */
  graphMotionDiagnostics: (dotId: ItemId, time?: number) => string[];
  /** Stage capability check for the currently active scene's Manim export. */
  graphFollowExportBlock: () => string | null;
  addCameraMoveClip: (item: CameraMoveItem) => void;
  updateItem: <K extends SceneItem['kind']>(
    id: ItemId,
    patch: Partial<Extract<SceneItem, { kind: K }>>,
  ) => void;
  setItemAudioBinding: (itemId: ItemId, audioTrackId: string | null) => void;
  removeItem: (id: ItemId) => void;
  duplicateItem: (id: ItemId) => void;
  /** Add ready-made items (pasted copies) as one undo step and select them. */
  addPastedItems: (items: readonly SceneItem[]) => void;
  // Timeline mutations
  moveItem: (id: ItemId, newStartTime: number) => void;
  moveAudioItem: (id: string, newStartTime: number) => void;
  /** Remove a timeline audio track (clears matching `audioTrackId` on clips). */
  removeAudioItem: (id: string) => void;
  /**
   * Remove empty timeline time [rangeStart, rangeEnd): shift every top-level clip and
   * unlinked audio track with startTime >= rangeEnd left by (rangeEnd - rangeStart).
   * Linked audio follows its visual owner via binding sync. Returns false (no state
   * change) when the range is invalid or any clip overlaps it.
   */
  closeTimelineRange: (rangeStart: number, rangeEnd: number) => boolean;
  /** Add a free marker at `time` (none within 0.05 s already). False when not added. */
  addTimelineMarker: (time: number) => boolean;
  removeTimelineMarker: (id: string) => void;
  /**
   * Insert `durationSec` empty seconds at `at`: shift every top-level clip and unlinked
   * audio track with startTime >= `at` right by `durationSec`. Returns false (no state
   * change) when invalid or when a clip spans the insertion point.
   */
  insertEmptyTimelineTime: (at: number, durationSec: number) => boolean;
  /**
   * Stretch (factor > 1) or squeeze [rangeStart, rangeEnd): clips starting inside move and
   * scale their durations, later clips and unlinked audio shift. Returns false (no state
   * change) when invalid, when a clip crosses an edge or when narration plays inside.
   */
  scaleTimelineRange: (rangeStart: number, rangeEnd: number, factor: number) => boolean;
  /** Move many scene clips in one undo step; reclamps exit_animation starts. */
  setSceneItemStartTimes: (updates: { id: ItemId; startTime: number }[]) => void;
  /** Move many audio clips in one undo step. */
  setAudioItemStartTimes: (updates: { id: string; startTime: number }[]) => void;
  /**
   * Apply a ripple-drag plan (`planRippleShift`): absolute starts for the moved visual clips and
   * narration, and the moved markers. Linked narration follows its visual owner; clips anchored to
   * a moved word follow it unless they were moved themselves.
   */
  applyRippleShift: (plan: RipplePlan) => void;
  updateAudioBoundary: (
    id: string,
    index: number,
    patch: Partial<Pick<WordBoundary, 'word' | 'start' | 'end'>>,
  ) => void;
  resizeItem: (id: ItemId, newDuration: number) => void;
  setItemLayer: (id: ItemId, layer: number) => void;

  // Spatial mutations
  setItemPosition: (id: ItemId, x: number, y: number) => void;
  setItemScale: (id: ItemId, scale: number) => void;

  // Measurement
  /** Store a text line's measured geometry and preview. Kept out of undo history: measuring is not an edit. */
  setMeasureResult: (
    id: ItemId,
    result: MeasureResult | null,
    error?: string | null,
  ) => void;
  /**
   * Store a matrix's measured geometry and preview, made from the fields whose
   * `matrixMeasureKey` is `key`. Kept out of undo history: measuring is not an edit.
   */
  setMatrixMeasure: (
    id: ItemId,
    key: string,
    result: { measure: MatrixMeasure; previewDataUrl: string | null } | null,
    error: string | null,
  ) => void;

  /** Like {@link setMatrixMeasure}, for the result of a matrix step clip (outside undo history). */
  setMatrixStepMeasure: (
    clipId: ItemId,
    key: string,
    result: { measure: MatrixMeasure; previewDataUrl: string | null } | null,
    error: string | null,
  ) => void;

  /**
   * Change a text line's source (and optionally its base direction) in one undo step. Old
   * segments are matched to the new ones so colour, bold, italic, anim time and waits follow
   * their text, and every segment reference in the scene (blink, target animation, surround,
   * next_to, transform pairs) is remapped; references to removed segments fall back to the whole
   * line. `segmentPatches[i]` is merged into new segment `i` afterwards (Copilot styling).
   */
  setTextLineSource: (
    id: ItemId,
    raw: string,
    baseDir?: TextBaseDir,
    segmentPatches?: readonly Partial<SegmentStyle>[],
  ) => void;

  /** Set or clear visual segment transform mapping for a text line. */
  setLineTransformConfig: (
    id: ItemId,
    transformConfig: TransformMapping | null,
  ) => void;

  // Defaults
  setDefaults: (patch: Partial<SceneDefaults>) => void;
  /**
   * Change this scene's video format. Camera moves keep their framing (their widths scale with the
   * frame); object positions stay. One undo step. Use `setProjectVideoFormat` for every scene.
   */
  setVideoFormat: (format: VideoFormat) => void;
  setMeasureConfig: (patch: Partial<MeasureConfig>) => void;

  // Queries
  getVisibleItems: (time: number) => SceneItem[];
  getTimelineOrder: () => SceneItem[];
  getSceneDuration: () => number;
  getItem: (id: ItemId) => SceneItem | undefined;

  // Serialization
  toProjectFile: () => ProjectFile;
  /** Snapshot current editor scene (defaults + clips + timeline audio) — no wrapper kind. */
  toSceneDiskPayload: () => SceneDiskPayload;
  loadProjectFile: (file: ProjectFile) => void;
  /** Load only scene-local data from disk; preserves `measureConfig`. Clears undo history. */
  loadSceneDocument: (payload: SceneDiskPayload, fileVersion: number) => void;
  clearUndoHistory: () => void;
  /** Merge a portable fragment into the current scene (new ids; optional time shift). */
  importFragment: (
    fragment: ProjectFragmentFile,
    opts: { timeMode: FragmentTimeMode },
  ) => void;

  /** TTS + Whisper: append an audio track at the current playhead. */
  addAudioItem: (text: string, lang: string) => Promise<void>;

  /** Upload mic or file recording; optional script label and multipart filename for the server. */
  addRecordedAudioTrack: (
    blob: Blob,
    options?: {
      displayText?: string;
      filename?: string;
      /** Used when displayText is empty after trim (e.g. "Uploaded audio"). */
      emptyLabel?: string;
      /** When true, displayText is sent as the guided transcription script. */
      useScriptForTranscription?: boolean;
      /** Whisper / ASR language hint for the measure server (`iw` | `en`). */
      transcriptionLang?: string;
      /**
       * Processing to apply on import (default raw). Takes and punch-ins pass the clip's own
       * (`processingToMatch`) so the new recording plays at the same level as the clip.
       */
      processing?: MatchingProcessing;
      /** Timeline start for the clip (default: the playhead when the upload finishes). */
      startTime?: number;
    },
  ) => Promise<void>;

  /** Upload and process a recording like `addRecordedAudioTrack`, but return the clip without adding it. */
  prepareRecordedTrack: (
    blob: Blob,
    options?: Parameters<SceneStore['addRecordedAudioTrack']>[1],
  ) => Promise<AudioTrackItem>;

  /**
   * Punch-in: replace clip-local `[from, to)` of clip `clipId` with a new recording (uploaded,
   * cleaned and transcribed like a mic take). Later unlinked narration and anchored clips move by
   * the length difference. One undo step. False when the range or clip is invalid.
   */
  punchInAudio: (clipId: string, from: number, to: number, blob: Blob, filename: string) => Promise<boolean>;

  /**
   * Takes: record another take of a clip (uploaded, cleaned, transcribed against the clip's text)
   * and use it; the current sound is kept as a take. One undo step.
   */
  recordAudioTake: (clipId: string, blob: Blob, filename: string) => Promise<boolean>;
  /** Use a kept take of a clip (the current sound is kept). Later unlinked narration moves by the length difference. */
  switchAudioTake: (clipId: string, takeId: string) => boolean;
  removeAudioTake: (clipId: string, takeId: string) => void;
  /** Guided transcription that missed the script: replace the clip's words with Whisper's own. */
  revertToWhisperWords: (clipId: string) => void;

  /**
   * Loudness-normalize an existing timeline audio clip (server ffmpeg loudnorm).
   * Replaces the audio file URL; keeps timing start, word boundaries, and bindings.
   */
  normalizeAudioTrack: (
    id: string,
    options?: { targetLufs?: number; truePeak?: number; lra?: number },
  ) => Promise<void>;

  /**
   * Run the full deterministic voice cleanup chain (high-pass + denoise + compress + loudnorm)
   * on an existing timeline audio clip via the measure server. Replaces the audio file URL; keeps
   * timing start, word boundaries, and bindings. This is what makes separate takes sound uniform.
   */
  processAudioTrack: (
    id: string,
    options?: {
      targetLufs?: number;
      truePeak?: number;
      lra?: number;
      highpassHz?: number;
      denoise?: boolean;
      compress?: boolean;
    },
  ) => Promise<void>;

  /** Choose / clear the audio clip used as the tonal reference for "Match EQ" (null clears). */
  setAudioReferenceId: (id: string | null) => void;

  /**
   * Tonally match an audio clip to the current reference clip (`audioReferenceId`) via the measure
   * server: corrective multiband EQ from the two clips' spectra, then loudnorm. Replaces the audio
   * file URL; keeps timing start, word boundaries, and bindings.
   */
  matchAudioTrackEq: (
    id: string,
    options?: {
      referenceId?: string;
      targetLufs?: number;
      truePeak?: number;
      lra?: number;
      maxGainDb?: number;
    },
  ) => Promise<void>;

  /**
   * Loudness-normalize every audio clip in the current scene, sequentially. Idempotent (each clip is
   * measured then gained), so it is safe to re-run. Reports progress via `audioBatch`; one failing
   * clip does not abort the rest.
   */
  normalizeAllAudioTracks: (options?: {
    targetLufs?: number;
    truePeak?: number;
    lra?: number;
  }) => Promise<void>;

  /**
   * Tonally match every non-reference audio clip in the current scene to the reference
   * (`audioReferenceId`), sequentially. Each pass moves a clip toward the reference, so re-running is
   * safe (convergent). Reports progress via `audioBatch`; one failing clip does not abort the rest.
   */
  matchAllAudioTracksToReference: (options?: {
    referenceId?: string;
    targetLufs?: number;
    truePeak?: number;
    lra?: number;
    maxGainDb?: number;
  }) => Promise<void>;

  /**
   * Move one unlinked audio clip to start `gapSec` after the latest preceding audio ends.
   */
  placeAudioAfterPrevious: (id: string, gapSec: number) => void;

  /**
   * Chain selected unlinked audio clips in timeline order with `gapSec` between end and next start.
   * Requires at least two movable (unlinked) selected audio tracks.
   */
  spaceSelectedAudioItems: (gapSec: number) => void;

  /** Upload and set the scene background bed (music or recorded room tone). */
  uploadAudioBed: (
    blob: Blob,
    options: { kind: AudioBedKind; filename?: string; gainDb?: number },
  ) => Promise<void>;

  generateAudioBedNoise: (options: {
    color?: 'pink' | 'brown' | 'white';
    durationSec?: number;
    levelDb?: number;
    gainDb?: number;
  }) => Promise<void>;

  removeAudioBed: () => void;

  setAudioBedGain: (gainDb: number) => void;

  setAudioClipFades: (
    id: string,
    fades: { fadeInMs?: number; fadeOutMs?: number },
  ) => void;

  setCutFadeDefault: (ms: number) => void;

  // ── Non-destructive narration edits (`lib/audioEdit.ts`) ──
  /**
   * Split narration at timeline time `t`: the selected clips under `t`, or every clip under `t`
   * when no audio is selected. The left piece keeps the id (and any visual binding).
   * Returns how many clips were split.
   */
  splitAudioAt: (t: number) => number;
  /**
   * Move one edge of a clip to timeline time `t` (start trims are refused on linked clips).
   * `base` is the clip as it was when a drag began, so words trimmed away come back when the
   * edge is dragged back out.
   */
  trimAudioClip: (id: string, edge: 'start' | 'end', t: number, base?: AudioTrackItem) => void;
  /**
   * Delete clip-local `[from, to)` of a clip: the rest closes up and unlinked audio after the cut
   * moves left with it. Returns false when nothing was removed.
   */
  deleteAudioRange: (id: string, from: number, to: number) => boolean;
  /** Paste clipboard pieces (startTimes relative to 0) at `at`, on top or inserted. */
  pasteAudioClips: (pieces: AudioTrackItem[], at: number, mode: PasteMode) => void;
  /** Clip gain in dB; undefined clears it. */
  setAudioClipGain: (id: string, gainDb: number | undefined) => void;
  /**
   * End of a live audio drag that paused undo history at pointer-down: records the change from
   * `before` to the current audio as one undo step and resumes history.
   */
  commitAudioDrag: (before: AudioTrackItem[]) => void;
  /**
   * Anchor a clip's start to word `wordIndex` of a narration clip (gives the words ids), or
   * clear the anchor with null. Refused when the clip owns that narration.
   */
  setWordAnchor: (itemId: ItemId, anchor: { trackId: string; wordIndex: number } | null) => void;
}

/**
 * What undo / redo records: the scene's content only. Playhead, playback, selection, panels, capture
 * modes, server settings and audio batch progress are left out, so Undo after playing or scrubbing
 * undoes the last edit instead of the playback.
 */
export function historySnapshot(s: SceneStore) {
  return {
    items: s.items,
    frames: s.frames,
    startFrameId: s.startFrameId,
    defaults: s.defaults,
    audioItems: s.audioItems,
    audioBed: s.audioBed,
  };
}
export type HistorySnapshot = ReturnType<typeof historySnapshot>;

/** A change is recorded only when a recorded field changed (immer gives changed fields new references). */
function sameHistorySnapshot(a: HistorySnapshot, b: HistorySnapshot): boolean {
  return (
    a.items === b.items &&
    a.frames === b.frames &&
    a.startFrameId === b.startFrameId &&
    a.defaults === b.defaults &&
    a.audioItems === b.audioItems &&
    a.audioBed === b.audioBed
  );
}

export const useSceneStore = create<SceneStore>()(
  temporal(
    immer<SceneStore>((set, get) => ({
      // ── Initial state ──
      items: new Map(),
      frames: INITIAL_FRAME_CONFIG.frames,
      startFrameId: INITIAL_FRAME_CONFIG.startFrameId,
      defaults: defaultSceneDefaults(),
      measureConfig: {
        url: MEASURE_SERVER_DEFAULT_URL,
        enabled: true,
        includePreview: true,
      },
      audioItems: [],
      audioBed: null,
      audioBatch: null,
      currentTime: 0,
      isPlaying: false,
      viewRange: [0, 30],
      selectedIds: new Set(),
      inspectedId: null,
      audioReferenceId: null,
      exportOpen: false,
      audioMode: null,
      agentOpen: false,
      activeFrameId: INITIAL_FRAME_CONFIG.startFrameId,
      polylinePointCaptureId: null,
      targetAnimationPathCapture: null,
      cameraObjectFitPadding: 0.3,
      timelineRangeRequest: null,
      setExportOpen: (open) => set((s) => { s.exportOpen = open; }),
      setAudioMode: (mode) => set((s) => { s.audioMode = mode; }),
      setAgentOpen: (open) => set((s) => { s.agentOpen = open; }),
      setActiveFrameId: (id) =>
        set((s) => {
          s.activeFrameId = id && s.frames.some((f) => f.id === id) ? id : s.startFrameId;
        }),
      setPolylinePointCaptureId: (id) =>
        set((s) => {
          s.polylinePointCaptureId = id;
          if (id != null) s.targetAnimationPathCapture = null;
        }),
      setTargetAnimationPathCapture: (capture) =>
        set((s) => {
          s.targetAnimationPathCapture = capture;
          if (capture != null) s.polylinePointCaptureId = null;
        }),
      requestTimelineRange: (range) =>
        set((s) => {
          s.timelineRangeRequest = range;
        }),
      setCameraObjectFitPadding: (padding) =>
        set((s) => {
          s.cameraObjectFitPadding = Number.isFinite(padding)
            ? Math.max(0, padding)
            : 0.3;
        }),

      // ── Playhead ──
      setCurrentTime: (time) => set((s) => { s.currentTime = Math.max(0, time); }),
      play: () => set((s) => { s.isPlaying = true; }),
      pause: () => set((s) => { s.isPlaying = false; }),
      togglePlayback: () => set((s) => { s.isPlaying = !s.isPlaying; }),
      setViewRange: (range) => set((s) => { s.viewRange = range; }),

      // ── Selection ──
      select: (id, additive = false) => set((s) => {
        if (!additive) {
          if (
            s.polylinePointCaptureId != null &&
            s.polylinePointCaptureId !== id
          ) {
            s.polylinePointCaptureId = null;
          }
          if (
            s.targetAnimationPathCapture != null &&
            s.targetAnimationPathCapture.clipId !== id
          ) {
            s.targetAnimationPathCapture = null;
          }
          s.selectedIds = new Set();
        }
        s.selectedIds.add(id);
        s.inspectedId = id;
      }),
      deselect: (id) => set((s) => {
        s.selectedIds.delete(id);
        if (s.inspectedId === id) s.inspectedId = null;
      }),
      clearSelection: () => set((s) => {
        s.selectedIds = new Set();
        s.inspectedId = null;
        s.polylinePointCaptureId = null;
        s.targetAnimationPathCapture = null;
      }),
      inspect: (id) => set((s) => { s.inspectedId = id; }),

      // ── CRUD ──
      addFrame: (frame) =>
        set((s) => {
          if (s.frames.some((f) => f.id === frame.id)) return;
          s.frames.push({ ...frame });
          s.activeFrameId = frame.id;
        }),

      updateFrame: (id, patch) =>
        set((s) => {
          const frame = s.frames.find((f) => f.id === id);
          if (!frame) return;
          if (typeof patch.col === 'number' && Number.isFinite(patch.col)) {
            frame.col = Math.trunc(patch.col);
          }
          if (typeof patch.row === 'number' && Number.isFinite(patch.row)) {
            frame.row = Math.trunc(patch.row);
          }
          if ('label' in patch) frame.label = patch.label;
        }),

      removeFrame: (id) =>
        set((s) => {
          if (s.frames.length <= 1) return;
          const idx = s.frames.findIndex((f) => f.id === id);
          if (idx < 0) return;
          s.frames.splice(idx, 1);
          const fallback = s.frames[0]!.id;
          if (s.startFrameId === id) s.startFrameId = fallback;
          if (s.activeFrameId === id) s.activeFrameId = s.startFrameId;
          const removedItemIds = new Set<ItemId>();
          for (const [itemId, item] of [...s.items.entries()]) {
            if (item.kind === 'camera_move' && item.targetFrameId === id) {
              s.items.delete(itemId);
              s.selectedIds.delete(itemId);
              if (s.inspectedId === itemId) s.inspectedId = null;
              continue;
            }
            if (isFrameDrawable(item) && 'frameId' in item && item.frameId === id) {
              s.items.delete(itemId);
              removedItemIds.add(itemId);
              s.selectedIds.delete(itemId);
              if (s.inspectedId === itemId) s.inspectedId = null;
            }
          }
          for (const [itemId, item] of [...s.items.entries()]) {
            if (
              item.kind === 'exit_animation' &&
              item.targets.some((t) => removedItemIds.has(t.targetId))
            ) {
              s.items.delete(itemId);
            } else if (
              item.kind === 'blink_animation' &&
              item.targets.some((t) => removedItemIds.has(t.targetId))
            ) {
              s.items.delete(itemId);
            } else if (
              item.kind === 'target_animation' &&
              item.targets.some((t) => removedItemIds.has(t.targetId))
            ) {
              s.items.delete(itemId);
            } else if (item.kind === 'surroundingRect') {
              const next = item.targetIds.filter((tid) => !removedItemIds.has(tid));
              if (next.length === 0) {
                s.items.delete(itemId);
              } else {
                item.targetIds = next;
              }
            }
            if (!s.items.has(itemId)) {
              s.selectedIds.delete(itemId);
              if (s.inspectedId === itemId) s.inspectedId = null;
            }
          }
        }),

      setStartFrame: (id) =>
        set((s) => {
          if (!s.frames.some((f) => f.id === id)) return;
          s.startFrameId = id;
          s.activeFrameId = id;
        }),

      graphMotionDiagnostics: (dotId, time) => {
        const state = get();
        const items = [...state.items.values()];
        const dot = state.items.get(dotId);
        const related = items.filter((it) => it.kind === 'target_animation' && it.mode === 'graphFollow' && it.targets.some((row) => row.targetId === dotId));
        if (dot?.kind !== 'graphDot') return related.map((clip) => `Graph-follow clip ${clip.id} references a missing graph dot.`);
        const attachment = resolveAttachedGraphDot(dot, items);
        const diagnostics = attachment.error ? [attachment.error] : [];
        if (related.length === 0) return diagnostics;
        diagnostics.push(...graphMotionConflicts(dotId, items));
        const resolved = resolveGraphDotPosition({ dot, items, time: time ?? state.currentTime });
        if (resolved.error) diagnostics.push(resolved.error);
        return [...new Set(diagnostics)];
      },

      graphFollowExportBlock: () => graphFollowExportBlock([...get().items.values()]),

      addItem: (item) => set((s) => {
        if (item.kind === 'camera_move' && validateCameraMove(item, s.frames).length > 0) return;
        if (isFrameDrawable(item)) {
          const frameOwned = item as SceneItem & { frameId?: ItemId };
          frameOwned.frameId =
            frameOwned.frameId && s.frames.some((f) => f.id === frameOwned.frameId)
              ? frameOwned.frameId
              : (s.activeFrameId ?? s.startFrameId);
        }
        s.items.set(item.id, item as SceneItem);
        if (item.kind === 'graphFunctionSeries') {
          const fs = s.items.get(item.id) as GraphFunctionSeriesItem;
          syncFunctionSeriesDerived(fs, s.items);
        }
        if (item.kind === 'graphPointSequence') {
          const ps = s.items.get(item.id) as GraphPointSequenceItem;
          syncPointSequenceDerived(ps, s.items);
        }
        clampEffectClipStarts(s.items);
        syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
      }),

      addCameraMoveClip: (item) => set((s) => {
        if (validateCameraMove(item, s.frames).length > 0) return;
        s.items.set(item.id, item);
        s.selectedIds = new Set([item.id]);
        s.inspectedId = item.id;
        s.polylinePointCaptureId = null;
        s.targetAnimationPathCapture = null;
        clampEffectClipStarts(s.items);
        syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
      }),

      updateItem: (id, patch) => set((s) => {
        const item = s.items.get(id);
        if (!item) return;
        if (item.kind === 'camera_move') {
          const candidate = { ...item, ...patch } as CameraMoveItem;
          if (validateCameraMove(candidate, s.frames).length > 0) return;
        }
        if (
          item.kind === 'shape' &&
          patch &&
          typeof patch === 'object' &&
          'shapeType' in patch &&
          patch.shapeType !== 'polyline' &&
          patch.shapeType !== 'polygon' &&
          s.polylinePointCaptureId === id
        ) {
          s.polylinePointCaptureId = null;
        }
        const audioPatch =
          patch &&
          typeof patch === 'object' &&
          'audioTrackId' in patch;
        // A typesetting change makes the measured geometry and preview belong to the old text.
        const sourceKeyBefore =
          item.kind === 'textLine' && patchTouchesTypesetting(patch) ? textMeasureSourceKey(item) : null;
        Object.assign(item, patch);
        if (
          sourceKeyBefore !== null &&
          item.kind === 'textLine' &&
          textMeasureSourceKey(item) !== sourceKeyBefore
        ) {
          clearTextMeasureInPlace(item);
        }
        if (audioPatch && 'audioTrackId' in item) {
          dedupeExclusiveAudioOwner(s.items, id, item.audioTrackId);
        }
        if (item.kind === 'graphFunctionSeries') {
          syncFunctionSeriesDerived(item as GraphFunctionSeriesItem, s.items);
        }
        if (item.kind === 'graphPointSequence') {
          syncPointSequenceDerived(item as GraphPointSequenceItem, s.items);
        }
        clampEffectClipStarts(s.items);
        syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
      }),

      setItemAudioBinding: (itemId, audioTrackId) => set((s) => {
        const item = s.items.get(itemId);
        if (!item || !('audioTrackId' in item)) return;
        if (audioTrackId && !isAudioBindingNone(audioTrackId)) {
          dedupeExclusiveAudioOwner(s.items, itemId, audioTrackId);
        }
        (item as { audioTrackId?: string | null }).audioTrackId =
          audioTrackId;
        syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
      }),

      removeItem: (id) => set((s) => {
        for (const [eid, ex] of [...s.items.entries()]) {
          if (
            ex.kind === 'exit_animation' &&
            ex.targets.some((t) => t.targetId === id)
          ) {
            s.items.delete(eid);
            s.selectedIds.delete(eid);
            if (s.inspectedId === eid) s.inspectedId = null;
          }
        }
        for (const [bid, bl] of [...s.items.entries()]) {
          if (
            bl.kind === 'blink_animation' &&
            bl.targets.some((t) => t.targetId === id)
          ) {
            s.items.delete(bid);
            s.selectedIds.delete(bid);
            if (s.inspectedId === bid) s.inspectedId = null;
          }
        }
        for (const [taid, ta] of [...s.items.entries()]) {
          if (
            ta.kind === 'target_animation' &&
            ta.targets.some((t) => t.targetId === id)
          ) {
            s.items.delete(taid);
            s.selectedIds.delete(taid);
            if (s.inspectedId === taid) s.inspectedId = null;
          }
        }
        for (const [rid, sr] of [...s.items.entries()]) {
          if (sr.kind !== 'surroundingRect') continue;
          const tids = sr.targetIds ?? [];
          if (!tids.includes(id)) continue;
          const next = tids.filter((x) => x !== id);
          if (next.length === 0) {
            s.items.delete(rid);
            s.selectedIds.delete(rid);
            if (s.inspectedId === rid) s.inspectedId = null;
          } else {
            sr.targetIds = next;
            const sole = next.length === 1 ? s.items.get(next[0]!) : null;
            if (!sole || sole.kind !== 'textLine') {
              sr.segmentIndices = null;
            }
          }
        }
        // Connectors that follow the doomed item keep their current geometry as a plain line.
        for (const sh of s.items.values()) {
          if (sh.kind !== 'shape' || !sh.endpoints || !connectorReferencedIds(sh.endpoints).includes(id)) continue;
          const geometry = connectorStaticGeometry(sh, {
            items: s.items,
            time: sh.startTime,
            frames: s.frames,
            startFrameId: s.startFrameId,
          });
          if (geometry) Object.assign(sh, geometry);
          sh.endpoints = null;
        }
        // Angle marks likewise become a plain polyline where they are.
        for (const sh of s.items.values()) {
          if (sh.kind !== 'shape' || !sh.angle || !boundShapeReferencedIds(sh).includes(id)) continue;
          const geometry = angleMarkStaticGeometry(sh, {
            items: s.items,
            time: sh.startTime,
            frames: s.frames,
            startFrameId: s.startFrameId,
          });
          if (geometry) Object.assign(sh, geometry);
          sh.angle = null;
        }
        s.items.delete(id);
        s.selectedIds.delete(id);
        if (s.inspectedId === id) s.inspectedId = null;
        if (s.polylinePointCaptureId === id) s.polylinePointCaptureId = null;
        if (
          s.targetAnimationPathCapture?.clipId === id ||
          s.targetAnimationPathCapture != null
        ) {
          const cap = s.targetAnimationPathCapture;
          if (cap?.clipId === id || cap == null) {
            s.targetAnimationPathCapture = null;
          } else {
            const clip = s.items.get(cap.clipId);
            if (
              clip?.kind !== 'target_animation' ||
              clip.targets[cap.rowIndex]?.targetId === id
            ) {
              s.targetAnimationPathCapture = null;
            }
          }
        }
      }),

      duplicateItem: (id) => {
        const src = get().items.get(id);
        if (!src) return;
        if (
          src.kind === 'graphPlot' ||
          src.kind === 'graphCurve' ||
          src.kind === 'graphDot' ||
          src.kind === 'graphField' ||
          src.kind === 'graphFunctionSeries' ||
          src.kind === 'graphPointSequence' ||
          src.kind === 'graphArea' ||
          src.kind === 'shape' ||
          src.kind === 'image'
        ) {
          const clone = structuredClone(src) as SceneItem;
          clone.id = crypto.randomUUID().slice(0, 12);
          clone.label = (src.label || '') + ' (copy)';
          clone.startTime = src.startTime + src.duration;
          stripExclusiveAudioClone(clone);
          set((s) => {
            s.items.set(clone.id, clone);
            if (clone.kind === 'graphFunctionSeries') {
              syncFunctionSeriesDerived(clone, s.items);
            }
            if (clone.kind === 'graphPointSequence') {
              syncPointSequenceDerived(clone, s.items);
            }
          });
          return;
        }
        if (src.kind === 'exit_animation') {
          const clone = structuredClone(src) as typeof src;
          clone.id = crypto.randomUUID().slice(0, 12);
          clone.label = (src.label || '') + ' (copy)';
          clone.startTime = src.startTime + src.duration;
          stripExclusiveAudioClone(clone);
          set((s) => { s.items.set(clone.id, clone); });
          return;
        }
        if (src.kind === 'blink_animation') {
          const clone = structuredClone(src) as typeof src;
          clone.id = crypto.randomUUID().slice(0, 12);
          clone.label = (src.label || '') + ' (copy)';
          clone.startTime = src.startTime + src.duration;
          stripExclusiveAudioClone(clone);
          set((s) => { s.items.set(clone.id, clone); });
          return;
        }
        if (src.kind === 'target_animation') {
          const clone = structuredClone(src) as typeof src;
          clone.id = crypto.randomUUID().slice(0, 12);
          clone.label = (src.label || '') + ' (copy)';
          clone.startTime = src.startTime + src.duration;
          stripExclusiveAudioClone(clone);
          set((s) => { s.items.set(clone.id, clone); });
          return;
        }
        if (src.kind === 'camera_move') {
          const clone = structuredClone(src) as typeof src;
          clone.id = crypto.randomUUID().slice(0, 12);
          clone.label = (src.label || '') + ' (copy)';
          clone.startTime = src.startTime + src.duration;
          set((s) => { s.items.set(clone.id, clone); });
          return;
        }
        if (src.kind === 'surroundingRect') {
          const clone = structuredClone(src) as typeof src;
          clone.id = crypto.randomUUID().slice(0, 12);
          clone.label = (src.label || '') + ' (copy)';
          clone.startTime = src.startTime + src.runTime;
          stripExclusiveAudioClone(clone);
          set((s) => { s.items.set(clone.id, clone); });
          return;
        }
        const clone = structuredClone(src) as SceneItem;
        clone.id = crypto.randomUUID().slice(0, 12);
        clone.label = src.label + ' (copy)';
        if (clone.kind === 'textLine' || clone.kind === 'axes' || clone.kind === 'shape' || clone.kind === 'image' || clone.kind === 'matrix') {
          clone.startTime = src.startTime + src.duration;
        }
        if (clone.kind === 'axes') {
          const ax = clone as AxesItem;
          ax.axisPreviewDataUrl = null;
          ax.axisPreviewError = null;
          ax.axisPreviewHash = null;
          ax.axisPreviewBounds = null;
        }
        stripExclusiveAudioClone(clone);
        set((s) => { s.items.set(clone.id, clone); });
      },

      addPastedItems: (items) => set((s) => {
        for (const it of items) s.items.set(it.id, it);
        for (const it of items) {
          if (it.kind === 'graphFunctionSeries') syncFunctionSeriesDerived(s.items.get(it.id) as GraphFunctionSeriesItem, s.items);
          if (it.kind === 'graphPointSequence') syncPointSequenceDerived(s.items.get(it.id) as GraphPointSequenceItem, s.items);
        }
        clampEffectClipStarts(s.items);
        s.selectedIds = new Set(items.map((it) => it.id));
        s.inspectedId = items[0]?.id ?? null;
        s.polylinePointCaptureId = null;
        s.targetAnimationPathCapture = null;
      }),

      // ── Timeline mutations ──
      moveItem: (id, newStartTime) => set((s) => {
        const audioBefore = get().audioItems;
        const item = s.items.get(id);
        if (!item) return;
        if (item.kind === 'camera_move' && !Number.isFinite(newStartTime)) return;
        let t = Math.max(0, newStartTime);
        if (
          item.kind === 'exit_animation' ||
          item.kind === 'blink_animation' ||
          item.kind === 'target_animation' ||
          item.kind === 'camera_move'
        ) {
          const minT =
            item.kind === 'exit_animation'
              ? minExitStartTimeForClip(item, s.items)
              : item.kind === 'blink_animation'
                ? minBlinkStartTimeForClip(item, s.items)
                : item.kind === 'target_animation'
                  ? minTargetAnimationStartTimeForClip(item, s.items)
                  : 0;
          if (minT != null) t = Math.max(t, minT);
        }
        item.startTime = t;
        syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
        followWordAnchorsInDraft(s, audioBefore, new Set([id]));
      }),
      moveAudioItem: (id, newStartTime) => set((s) => {
        const audioBefore = get().audioItems;
        if (explicitVisualOwnerForAudioTrack(s.items, id)) return;
        const track = s.audioItems.find((a) => a.id === id);
        if (track) track.startTime = Math.max(0, newStartTime);
        followWordAnchorsInDraft(s, audioBefore);
      }),

      removeAudioItem: (id) => set((s) => {
        const idx = s.audioItems.findIndex((a) => a.id === id);
        if (idx < 0) return;
        // The blob URL stays alive: undo can bring the clip back, and split pieces, pasted copies
        // and the audio clipboard share one file URL. Loading a project revokes them all.
        s.audioItems.splice(idx, 1);
        s.selectedIds.delete(id);
        for (const it of s.items.values()) {
          if (!('audioTrackId' in it)) continue;
          const link = it as { audioTrackId?: string | null };
          if (link.audioTrackId === id) link.audioTrackId = null;
        }
      }),

      /**
       * Collect visual/audio spans for a time edit. All audio tracks participate in
       * blocker detection; only unlinked tracks move directly (linked tracks follow
       * their visual owner through binding sync so they never shift twice).
       */
      closeTimelineRange: (rangeStart, rangeEnd) => {
        const state = get();
        const { itemSpans, audioSpans } = collectSurgerySpans(
          state.items,
          state.audioItems,
        );
        const plan = planCloseRange(itemSpans, audioSpans, rangeStart, rangeEnd);
        if (!plan.ok) return false;
        const itemStarts = new Map(plan.itemUpdates.map((u) => [u.id, u.startTime]));
        const audioStarts = new Map(plan.audioUpdates.map((u) => [u.id, u.startTime]));
        const nextTime = mapCloseRangePlayhead(state.currentTime, rangeStart, rangeEnd);
        set((s) => {
          for (const [id, t] of itemStarts) {
            const it = s.items.get(id);
            if (it) it.startTime = Math.max(0, t);
          }
          for (const [id, t] of audioStarts) {
            // Skip linked tracks here; the binding sync below moves them with
            // their (possibly shifted) visual owner exactly once.
            if (explicitVisualOwnerForAudioTrack(s.items, id)) continue;
            const track = s.audioItems.find((a) => a.id === id);
            if (track) track.startTime = Math.max(0, t);
          }
          s.currentTime = nextTime;
          if (s.defaults.timelineMarkers?.length) {
            s.defaults.timelineMarkers = remapMarkers(s.defaults.timelineMarkers, (t) => mapCloseRangePlayhead(t, rangeStart, rangeEnd));
          }
          clampEffectClipStarts(s.items);
          syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
        });
        return true;
      },

      addTimelineMarker: (time) => {
        const next = withMarkerAt(get().defaults.timelineMarkers ?? [], time, nanoid(8));
        if (!next) return false;
        set((s) => {
          s.defaults.timelineMarkers = next;
        });
        return true;
      },

      removeTimelineMarker: (id) => {
        set((s) => {
          s.defaults.timelineMarkers = (s.defaults.timelineMarkers ?? []).filter((m) => m.id !== id);
        });
      },

      insertEmptyTimelineTime: (at, durationSec) => {
        const state = get();
        const { itemSpans, audioSpans } = collectSurgerySpans(
          state.items,
          state.audioItems,
        );
        const plan = planInsertTime(itemSpans, audioSpans, at, durationSec);
        if (!plan.ok) return false;
        const itemStarts = new Map(plan.itemUpdates.map((u) => [u.id, u.startTime]));
        const audioStarts = new Map(plan.audioUpdates.map((u) => [u.id, u.startTime]));
        const nextTime = mapInsertPlayhead(state.currentTime, at, durationSec);
        set((s) => {
          for (const [id, t] of itemStarts) {
            const it = s.items.get(id);
            if (it) it.startTime = Math.max(0, t);
          }
          for (const [id, t] of audioStarts) {
            // Skip linked tracks here; the binding sync below moves them with
            // their (possibly shifted) visual owner exactly once.
            if (explicitVisualOwnerForAudioTrack(s.items, id)) continue;
            const track = s.audioItems.find((a) => a.id === id);
            if (track) track.startTime = Math.max(0, t);
          }
          s.currentTime = nextTime;
          if (s.defaults.timelineMarkers?.length) {
            s.defaults.timelineMarkers = remapMarkers(s.defaults.timelineMarkers, (t) => mapInsertPlayhead(t, at, durationSec));
          }
          clampEffectClipStarts(s.items);
          syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
        });
        return true;
      },

      scaleTimelineRange: (rangeStart, rangeEnd, factor) => {
        const state = get();
        const { itemSpans, audioSpans } = collectSurgerySpans(
          state.items,
          state.audioItems,
        );
        const plan = planScaleRange(itemSpans, audioSpans, rangeStart, rangeEnd, factor);
        if (!plan.ok) return false;
        const audioStarts = new Map(plan.audioUpdates.map((u) => [u.id, u.startTime]));
        const nextTime = mapScaleRangePlayhead(state.currentTime, rangeStart, rangeEnd, factor);
        set((s) => {
          for (const u of plan.itemUpdates) {
            const it = s.items.get(u.id);
            if (!it) continue;
            if (u.scaled) Object.assign(it, scaledDurationPatch(it, factor));
            it.startTime = Math.max(0, u.startTime);
          }
          for (const [id, t] of audioStarts) {
            if (explicitVisualOwnerForAudioTrack(s.items, id)) continue;
            const track = s.audioItems.find((a) => a.id === id);
            if (track) track.startTime = Math.max(0, t);
          }
          s.currentTime = nextTime;
          clampEffectClipStarts(s.items);
          syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
        });
        return true;
      },

      setSceneItemStartTimes: (updates) => set((s) => {
        const audioBefore = get().audioItems;
        for (const { id, startTime } of updates) {
          const item = s.items.get(id);
          if (!item || !isTopLevelItem(item)) continue;
          if (!Number.isFinite(startTime) || startTime < 0) continue;
          item.startTime = Math.max(0, startTime);
        }
        clampEffectClipStarts(s.items);
        syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
        followWordAnchorsInDraft(s, audioBefore, new Set(updates.map((u) => u.id)));
      }),

      setAudioItemStartTimes: (updates) => set((s) => {
        const audioBefore = get().audioItems;
        for (const { id, startTime } of updates) {
          if (explicitVisualOwnerForAudioTrack(s.items, id)) continue;
          const track = s.audioItems.find((a) => a.id === id);
          if (track) track.startTime = Math.max(0, startTime);
        }
        syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
        followWordAnchorsInDraft(s, audioBefore);
      }),

      applyRippleShift: (plan) => set((s) => {
        const audioBefore = get().audioItems;
        const moved = new Set<string>();
        for (const { id, startTime } of plan.itemUpdates) {
          const item = s.items.get(id);
          if (!item || !isTopLevelItem(item) || !Number.isFinite(startTime)) continue;
          item.startTime = Math.max(0, startTime);
          moved.add(id);
        }
        for (const { id, startTime } of plan.audioUpdates) {
          if (explicitVisualOwnerForAudioTrack(s.items, id) || !Number.isFinite(startTime)) continue;
          const track = s.audioItems.find((a) => a.id === id);
          if (track) track.startTime = Math.max(0, startTime);
        }
        if (plan.markers) s.defaults.timelineMarkers = plan.markers;
        clampEffectClipStarts(s.items);
        syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
        followWordAnchorsInDraft(s, audioBefore, moved);
      }),

      updateAudioBoundary: (id, index, patch) => set((s) => {
        const audioBefore = get().audioItems;
        const track = s.audioItems.find((a) => a.id === id);
        if (!track) return;
        const raw = track.boundaries ?? track.word_boundaries ?? [];
        if (index < 0 || index >= raw.length) return;

        const duration = Math.max(0.01, track.duration);
        const boundaries = raw.map((b) => ({
          word: b.word,
          start: boundaryTimeToSeconds(b.start, duration),
          end: boundaryTimeToSeconds(b.end, duration),
          ...(b.id ? { id: b.id } : {}),
        }));
        const boundary = boundaries[index]!;
        const prevStart = index > 0 ? boundaries[index - 1]!.start : 0;
        const nextStart =
          index + 1 < boundaries.length ? boundaries[index + 1]!.start : duration;
        const eps = 0.001;

        if (patch.word != null) boundary.word = patch.word;
        if (patch.start != null && Number.isFinite(patch.start)) {
          boundary.start = Math.min(
            Math.max(0, patch.start, index > 0 ? prevStart + eps : 0),
            Math.max(0, nextStart - eps),
          );
        }
        if (patch.end != null && Number.isFinite(patch.end)) {
          boundary.end = patch.end;
        }
        boundary.end = Math.min(
          Math.max(boundary.start + eps, boundary.end),
          duration,
          nextStart,
        );

        track.boundaries = boundaries;
        track.word_boundaries = undefined;
        followWordAnchorsInDraft(s, audioBefore);
      }),

      resizeItem: (id, newDuration) => set((s) => {
        const item = s.items.get(id);
        if (!item) return;
        if (item.kind === 'camera_move' && !Number.isFinite(newDuration)) return;
        if (item.kind === 'textLine') {
          const w = segmentWaitTotal(item.segments);
          const base = Math.max(0.01, newDuration - w);
          const tl = item as TextLineItem;
          tl.segments = scaleSegmentAnimForLineDuration(
            tl.segments,
            tl.duration,
            base,
          );
          tl.duration = base;
          return;
        }
        if (item.kind === 'surroundingRect') {
          item.runTime = Math.max(0.05, newDuration);
          return;
        }
        if (item.kind === 'graphFunctionSeries') {
          // Function series duration is derived from per-n anim+wait; ignore direct resize.
          return;
        }
        if (item.kind === 'graphPointSequence') {
          return;
        }
        if (
          item.kind === 'exit_animation' ||
          item.kind === 'blink_animation' ||
          item.kind === 'target_animation' ||
          item.kind === 'camera_move'
        ) {
          item.duration = Math.max(0.05, newDuration);
          return;
        }
        item.duration = Math.max(0.01, newDuration);
      }),
      setItemLayer: (id, layer) => set((s) => {
        const item = s.items.get(id);
        if (item) item.layer = Math.max(0, layer);
      }),

      // ── Spatial mutations ──
      setItemPosition: (id, x, y) => set((s) => {
        const item = s.items.get(id);
        if (
          item?.kind === 'exit_animation' ||
          item?.kind === 'blink_animation' ||
          item?.kind === 'target_animation' ||
          item?.kind === 'camera_move' ||
          item?.kind === 'surroundingRect'
        ) {
          return;
        }
        if (item) { item.x = x; item.y = y; }
      }),
      setItemScale: (id, scale) => set((s) => {
        const item = s.items.get(id);
        if (
          item?.kind === 'exit_animation' ||
          item?.kind === 'blink_animation' ||
          item?.kind === 'target_animation' ||
          item?.kind === 'camera_move' ||
          item?.kind === 'surroundingRect'
        ) {
          return;
        }
        if (!item) return;
        const sc = Math.max(0.01, scale);
        if (item.kind === 'axes') {
          const prev = Math.sqrt(
            Math.max(0.01, item.scaleX) * Math.max(0.01, item.scaleY),
          );
          const ratio = sc / prev;
          item.scaleX = Math.max(0.01, item.scaleX * ratio);
          item.scaleY = Math.max(0.01, item.scaleY * ratio);
          item.scale = sc;
          return;
        }
        item.scale = sc;
      }),

      // ── Measurement ──
      setMeasureResult: (id, result, error = null) => {
        // Measuring is not an edit: keep it out of undo history (every line in the scene is
        // measured in the background, so one Undo must not walk back through measure writes).
        const history = useSceneStore.temporal.getState();
        const wasTracking = history.isTracking;
        if (wasTracking) history.pause();
        try {
          set((s) => {
            const item = s.items.get(id);
            if (item && item.kind === 'textLine') {
              const tl = item as TextLineItem;
              tl.measure = result;
              tl.measureError = error ?? null;
              tl.previewDataUrl = result?.pngBase64
                ? `data:image/png;base64,${result.pngBase64}`
                : null;
              tl.segmentMeasures = result?.segmentMeasures ?? null;
              tl.mathChildMeasures = result?.mathChildMeasures ?? null;
            }
          });
        } finally {
          if (wasTracking) history.resume();
        }
      },

      setMatrixMeasure: (id, key, result, error) => {
        const history = useSceneStore.temporal.getState();
        const wasTracking = history.isTracking;
        if (wasTracking) history.pause();
        try {
          set((s) => {
            const item = s.items.get(id);
            if (item?.kind !== 'matrix') return;
            item.measureKey = key;
            item.measureError = error;
            // A failed measure must not leave an older geometry looking current.
            item.measure = result?.measure ?? null;
            item.previewDataUrl = result?.previewDataUrl ?? null;
          });
        } finally {
          if (wasTracking) history.resume();
        }
      },

      setMatrixStepMeasure: (clipId, key, result, error) => {
        const history = useSceneStore.temporal.getState();
        const wasTracking = history.isTracking;
        if (wasTracking) history.pause();
        try {
          set((s) => {
            const clip = s.items.get(clipId);
            const step = clip?.kind === 'target_animation' && clip.mode === 'matrix_step' ? clip.targets[0]?.step : null;
            if (!step) return;
            step.measureKey = key;
            step.measureError = error;
            step.measure = result?.measure ?? null;
            step.previewDataUrl = result?.previewDataUrl ?? null;
          });
        } finally {
          if (wasTracking) history.resume();
        }
      },

      setTextLineSource: (id, raw, baseDir, segmentPatches) => set((s) => {
        const item = s.items.get(id);
        if (item?.kind !== 'textLine') return;
        const sourceKeyBefore = textMeasureSourceKey(item);
        const dir: TextBaseDir = baseDir ?? item.baseDir ?? 'rtl';
        const parsed = parseSegments(raw, dir);
        const defaults = s.defaults;
        const { segments, remap } = reconcileSegmentStyles(id, item.segments, parsed, (p) =>
          createSegmentStyle(p.text, p.isMath, defaults),
        );
        item.raw = raw;
        item.baseDir = dir === 'rtl' ? undefined : dir;
        item.segments = segments.map((seg, i) => {
          const patch = segmentPatches?.[i];
          if (!patch) return seg;
          // Style and timing only: text and kind always come from the parsed source.
          const { color, bold, italic, waitAfterSec, animSec } = patch;
          return {
            ...seg,
            ...(color !== undefined && { color }),
            ...(bold !== undefined && { bold }),
            ...(italic !== undefined && { italic }),
            ...('waitAfterSec' in patch && { waitAfterSec }),
            ...('animSec' in patch && { animSec }),
          };
        });
        if (remap) {
          for (const other of s.items.values()) remapSegmentRefsInPlace(other as SceneItem, remap);
        }
        // The old geometry and picture show the old text: drop them in the same undo step, so
        // nothing is laid out from them while the line is measured again.
        if (textMeasureSourceKey(item) !== sourceKeyBefore) clearTextMeasureInPlace(item);
      }),

      setLineTransformConfig: (id, transformConfig) => set((s) => {
        const item = s.items.get(id);
        if (item?.kind !== 'textLine') return;
        if (transformConfig) {
          item.transformConfig = normalizeTransformMapping(transformConfig);
        } else {
          item.transformConfig = transformConfig;
        }
      }),

      // ── Defaults ──
      setDefaults: (patch) => set((s) => { Object.assign(s.defaults, patch); }),
      setVideoFormat: (format) => set((s) => {
        const ratio = frameWidthFor(format) / frameWidthFor(s.defaults.videoFormat);
        if (s.defaults.videoFormat === format) return;
        for (const it of s.items.values()) {
          if (it.kind === 'camera_move' && Number.isFinite(it.targetWidth)) it.targetWidth *= ratio;
        }
        s.defaults.videoFormat = format;
      }),
      setMeasureConfig: (patch) => set((s) => { Object.assign(s.measureConfig, patch); }),

      // ── Queries ──
      getVisibleItems: (time) => {
        const items = get().items;
        return Array.from(items.values())
          .filter((it) => {
            if (!isActiveAtTime(it, time, items)) return false;
            if (
              it.kind === 'textLine' &&
              isTransformSourceHiddenAt(it, time, items, get().audioItems)
            ) {
              return false;
            }
            return true;
          })
          .sort((a, b) => a.layer - b.layer);
      },

      getTimelineOrder: () => {
        return Array.from(get().items.values())
          .filter(isTopLevelItem)
          .sort((a, b) => a.startTime - b.startTime || a.layer - b.layer);
      },

      getSceneDuration: () => {
        const items = get().items;
        let max = 0;
        for (const it of items.values()) {
          const end = timelineSpanEnd(it, items);
          if (end > max) max = end;
        }
        for (const a of get().audioItems) {
          max = Math.max(max, a.startTime + a.duration);
        }
        return max;
      },

      getItem: (id) => get().items.get(id),

      // ── Serialization ──
      toProjectFile: () => ({
        version: PROJECT_VERSION,
        savedAt: new Date().toISOString(),
        defaults: { ...get().defaults },
        frames: get().frames.map((f) => ({ ...f })),
        startFrameId: get().startFrameId,
        items: Array.from(get().items.values()),
        measureConfig: { ...get().measureConfig },
        audioItems:
          get().audioItems.length > 0
            ? get().audioItems.map((a) => ({ ...a }))
            : undefined,
        audioBed: cloneAudioBed(get().audioBed),
      }),

      toSceneDiskPayload: () => ({
        defaults: { ...get().defaults },
        frames: get().frames.map((f) => ({ ...f })),
        startFrameId: get().startFrameId,
        items: Array.from(get().items.values()),
        audioItems:
          get().audioItems.length > 0
            ? get().audioItems.map((a) => ({ ...a }))
            : undefined,
        audioBed: cloneAudioBed(get().audioBed),
      }),

      loadProjectFile: (file) => {
        // Reject before touching the open scene or its undo history.
        assertUniqueSceneItemIds(file.items, { sceneName: file.defaults?.sceneName ?? null });
        useSceneStore.temporal.getState().pause();
        try {
          set((s) => {
            runLoadSceneDraft(
              s,
              {
                defaults: file.defaults,
                frames: file.frames,
                startFrameId: file.startFrameId,
                items: file.items as SceneItem[],
                audioItems: file.audioItems,
                audioBed: file.audioBed,
              },
              file.version ?? 0,
            );
            s.measureConfig = { ...s.measureConfig, ...file.measureConfig };
          });
        } finally {
          useSceneStore.temporal.getState().resume();
          useSceneStore.temporal.setState({
            pastStates: [],
            futureStates: [],
          });
        }
      },

      loadSceneDocument: (payload, fileVersion) => {
        // Reject before touching the open scene or its undo history.
        assertUniqueSceneItemIds(payload.items, { sceneName: payload.defaults?.sceneName ?? null });
        useSceneStore.temporal.getState().pause();
        try {
          set((s) => {
            runLoadSceneDraft(s, payload, fileVersion);
          });
        } finally {
          useSceneStore.temporal.getState().resume();
          useSceneStore.temporal.setState({
            pastStates: [],
            futureStates: [],
          });
        }
      },

      clearUndoHistory: () => {
        useSceneStore.temporal.setState({ pastStates: [], futureStates: [] });
      },

      importFragment: (fragment, opts) => {
        // Duplicates inside the fragment are rejected before the remap below would merge them;
        // IDs that only collide with the open scene are remapped on purpose.
        assertUniqueSceneItemIds(fragment.items, { source: 'fragment' });
        set((s) => {
          const migrated = migrateItemsToCurrentVersion(
            fragment.items as SceneItem[],
            fragment.version ?? 0,
            { source: 'fragment' },
          );
          const audioIn =
            fragment.audioItems?.map((a) => ({ ...a })) ?? [];

          const reserved = collectReservedIdsFromMap(s.items);
          for (const a of s.audioItems) {
            reserved.add(a.id);
          }
          remapFragmentItemsInPlace(migrated, audioIn, reserved);
          normalizeItemFrameIdsInPlace(
            migrated,
            s.frames,
            s.activeFrameId ?? s.startFrameId,
          );

          const t0 = fragmentEarliestStart(migrated, audioIn);
          let delta = 0;
          if (opts.timeMode === 'playhead') {
            delta = get().currentTime - t0;
          } else if (opts.timeMode === 'appendEnd') {
            let max = 0;
            for (const it of s.items.values()) {
              const end = timelineSpanEnd(it, s.items);
              if (end > max) max = end;
            }
            for (const a of s.audioItems) {
              max = Math.max(max, a.startTime + a.duration);
            }
            delta = max - t0;
          }
          applyTimeShiftToFragment(migrated, audioIn, delta);

          for (const it of migrated) {
            s.items.set(it.id, it);
          }
          for (const a of audioIn) {
            s.audioItems.push(a);
          }
          for (const it of migrated) {
            if (it.kind === 'graphFunctionSeries') {
              syncFunctionSeriesDerived(it, s.items);
            }
            if (it.kind === 'graphPointSequence') {
              syncPointSequenceDerived(it, s.items);
            }
          }
          clampEffectClipStarts(s.items);

          s.selectedIds = new Set(migrated.map((it) => it.id));
          s.inspectedId = migrated[0]?.id ?? null;
          s.polylinePointCaptureId = null;
          s.targetAnimationPathCapture = null;
          syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
        });
      },

      addAudioItem: async (text, lang) => {
        const trimmed = text.trim();
        if (!trimmed) return;
        const baseUrl = get().measureConfig.url;
        const { duration, boundaries, filePath } = await generateAudio(
          baseUrl,
          trimmed,
          lang,
        );
        const root = baseUrl.replace(/\/$/, '');
        const audioUrl = `${root}${filePath.startsWith('/') ? '' : '/'}${filePath}`;
        const startTime = get().currentTime ?? 0;
        const track: AudioTrackItem = {
          id: crypto.randomUUID().slice(0, 12),
          text: trimmed,
          audioUrl,
          assetRelPath: filePath,
          boundaries,
          startTime,
          duration,
        };
        set((s) => {
          s.audioItems.push(track);
        });
      },

      addRecordedAudioTrack: async (blob, options) => {
        const track = await get().prepareRecordedTrack(blob, options);
        set((s) => {
          s.audioItems.push(track);
        });
      },

      punchInAudio: async (clipId, from, to, blob, filename) => {
        const original = get().audioItems.find((a) => a.id === clipId);
        if (!original) return false;
        const take = await get().prepareRecordedTrack(blob, {
          filename,
          emptyLabel: 'Re-recorded part',
          transcriptionLang: clipLanguage(original),
          processing: processingToMatch(original.audioProcessing),
          startTime: 0,
        });
        const st = get();
        const res = punchInClip(
          st.audioItems,
          clipId,
          from,
          to,
          take,
          crypto.randomUUID().slice(0, 12),
          (aid) => explicitVisualOwnerForAudioTrack(st.items, aid) != null,
        );
        if (!res) return false;
        set((s) => {
          s.audioItems = res.audioItems;
          syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
          followWordAnchorsInDraft(s, st.audioItems);
        });
        return true;
      },

      recordAudioTake: async (clipId, blob, filename) => {
        const original = get().audioItems.find((a) => a.id === clipId);
        if (!original) return false;
        const script = original.text.trim();
        const track = await get().prepareRecordedTrack(blob, {
          filename,
          displayText: script,
          useScriptForTranscription: script.length > 0,
          emptyLabel: original.text,
          transcriptionLang: clipLanguage(original),
          processing: processingToMatch(original.audioProcessing),
          startTime: 0,
        });
        const st = get();
        const res = addTake(st.audioItems, clipId, takeFromTrack(track), (aid) => explicitVisualOwnerForAudioTrack(st.items, aid) != null);
        if (!res) return false;
        set((s) => {
          s.audioItems = res.audioItems;
          syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
          followWordAnchorsInDraft(s, st.audioItems);
        });
        return true;
      },

      switchAudioTake: (clipId, takeId) => {
        const st = get();
        const res = swapToTake(st.audioItems, clipId, takeId, (aid) => explicitVisualOwnerForAudioTrack(st.items, aid) != null);
        if (!res) return false;
        set((s) => {
          s.audioItems = res.audioItems;
          syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
          followWordAnchorsInDraft(s, st.audioItems);
        });
        return true;
      },

      revertToWhisperWords: (clipId) => {
        set((s) => {
          const track = s.audioItems.find((a) => a.id === clipId);
          if (!track?.whisperBoundaries) return;
          track.boundaries = track.whisperBoundaries.map((w) => ({ word: w.word, start: w.start, end: w.end }));
          delete track.word_boundaries;
          track.text = track.boundaries.map((w) => w.word).join(' ') || track.text;
          delete track.whisperBoundaries;
          delete track.scriptMatch;
        });
      },

      removeAudioTake: (clipId, takeId) => {
        const next = removeTake(get().audioItems, clipId, takeId);
        if (!next) return;
        set((s) => {
          s.audioItems = next;
        });
      },

      prepareRecordedTrack: async (blob, options) => {
        const baseUrl = get().measureConfig.url;
        const useScript = options?.useScriptForTranscription === true;
        const trimmed = useScript ? options?.displayText?.trim() : undefined;
        const trackText =
          trimmed || options?.emptyLabel || 'Mic recording';
        const uploadName = options?.filename?.trim() || 'recording.webm';
        const {
          file_path,
          duration: apiDuration,
          word_boundaries,
          script_match,
          whisper_word_boundaries,
        } = await uploadRecordedAudio(baseUrl, blob, uploadName, {
          lang: options?.transcriptionLang,
          script: trimmed,
        });
        const root = baseUrl.replace(/\/$/, '');
        const toUrl = (fp: string) =>
          fp.startsWith('http://') || fp.startsWith('https://')
            ? fp
            : `${root}${fp.startsWith('/') ? '' : '/'}${fp}`;
        const isServerAsset =
          !file_path.startsWith('http://') &&
          !file_path.startsWith('https://') &&
          file_path.replace(/\\/g, '/').startsWith('assets/audio/');

        let audioUrl = toUrl(file_path);
        let assetRelPath: string | undefined = isServerAsset ? file_path : undefined;
        let duration = apiDuration;
        if (duration == null || !Number.isFinite(duration) || duration <= 0) {
          const previewUrl = URL.createObjectURL(blob);
          try {
            const audio = document.createElement('audio');
            audio.preload = 'metadata';
            audio.src = previewUrl;
            await new Promise<void>((resolve, reject) => {
              audio.onloadedmetadata = () => resolve();
              audio.onerror = () =>
                reject(new Error('Could not read recording duration'));
            });
            duration = Number.isFinite(audio.duration) ? audio.duration : 1;
          } finally {
            URL.revokeObjectURL(previewUrl);
          }
        }
        duration = Math.max(0.01, duration);

        // Takes and punch-ins get the processing the clip already has (raw stays raw), so they play
        // at the clip's level. Non-fatal: if ffmpeg is missing or fails, keep the raw recording.
        let processingMeta: AudioProcessingMeta | undefined;
        const want = options?.processing;
        if (want && want.kind !== 'raw' && isServerAsset) {
          try {
            if (want.kind === 'clean') {
              const res = await processAudio(baseUrl, {
                sourcePath: file_path,
                targetLufs: want.targetLufs,
                highpassHz: want.highpassHz,
                denoise: want.denoise,
                compress: want.compress,
              });
              audioUrl = toUrl(res.file_path);
              assetRelPath = res.file_path;
              // Same timing as the recording: keep its measured (trimmed) length.
              duration = Math.max(0.01, Math.min(duration, res.duration));
              processingMeta = {
                originalAssetRelPath: file_path,
                cleaned: {
                  targetLufs: want.targetLufs,
                  sourceAssetRelPath: file_path,
                  measuredInputLufs: res.measured_input_lufs ?? undefined,
                  measuredOutputLufs: res.measured_output_lufs ?? undefined,
                  measuredInputNoiseFloorDb: res.measured_input_noise_floor_db ?? undefined,
                  highpassHz: want.highpassHz,
                  denoise: want.denoise,
                  compress: want.compress,
                  processedAt: new Date().toISOString(),
                },
              };
            } else {
              const res = await normalizeAudio(baseUrl, {
                sourcePath: file_path,
                targetLufs: want.targetLufs,
              });
              audioUrl = toUrl(res.file_path);
              assetRelPath = res.file_path;
              duration = Math.max(0.01, Math.min(duration, res.duration));
              processingMeta = {
                originalAssetRelPath: file_path,
                normalized: {
                  targetLufs: want.targetLufs,
                  sourceAssetRelPath: file_path,
                  measuredInputLufs: res.measured_input_lufs ?? undefined,
                  measuredOutputLufs: res.measured_output_lufs ?? undefined,
                  processedAt: new Date().toISOString(),
                },
              };
            }
          } catch (err) {
            console.warn('Processing the new recording failed; keeping it raw:', err);
          }
        }

        const startTime = Math.max(0, options?.startTime ?? get().currentTime ?? 0);
        const track: AudioTrackItem = {
          id: crypto.randomUUID().slice(0, 12),
          text: trackText,
          audioUrl,
          assetRelPath,
          boundaries: word_boundaries ?? [],
          startTime,
          duration,
          audioProcessing: processingMeta,
          ...(script_match != null ? { scriptMatch: script_match } : {}),
          ...(whisper_word_boundaries ? { whisperBoundaries: whisper_word_boundaries } : {}),
        };
        return track;
      },

      normalizeAudioTrack: async (id, options) => {
        const baseUrl = get().measureConfig.url;
        const track = get().audioItems.find((a) => a.id === id);
        if (!track) return;
        const meta = track.audioProcessing;
        const targetLufs = options?.targetLufs ?? -16;

        // A cleaned clip is re-cleaned from its recording at the new loudness (same settings), so
        // normalizing never stacks a second gain + limiter on the cleaned file.
        if (meta?.cleaned && !meta.matchedEq) {
          await get().processAudioTrack(id, {
            targetLufs,
            truePeak: options?.truePeak,
            lra: options?.lra,
            highpassHz: meta.cleaned.highpassHz,
            denoise: meta.cleaned.denoise,
            compress: meta.cleaned.compress,
          });
          return;
        }

        const prevRel = track.assetRelPath?.trim();
        const serverRel = measureServerRelativeAudioPath(track);
        // An EQ-matched clip is normalized as it is (the match can't be redone without its reference).
        const original = meta?.matchedEq ? null : originalAudioAssetPath(meta);
        const levels = { targetLufs: options?.targetLufs, truePeak: options?.truePeak, lra: options?.lra };

        const { result, fromOriginal, input } = await processFromOriginal(
          original,
          serverRel,
          (sourcePath) => normalizeAudio(baseUrl, { sourcePath, ...levels }),
          async () => {
            if (serverRel) return normalizeAudio(baseUrl, { sourcePath: serverRel, ...levels });
            const resp = await fetch(track.audioUrl);
            if (!resp.ok) {
              throw new Error(`Could not read audio for normalization (HTTP ${resp.status})`);
            }
            const blob = await resp.blob();
            const filename = deriveAudioAssetRelPath(track).split('/').pop() || 'audio.webm';
            return normalizeAudio(baseUrl, { file: blob, filename, ...levels });
          },
        );

        const root = baseUrl.replace(/\/$/, '');
        const fp = result.file_path;
        const newAudioUrl = `${root}${fp.startsWith('/') ? '' : '/'}${fp}`;

        set((s) => {
          const t = s.audioItems.find((a) => a.id === id);
          if (!t) return;
          t.audioUrl = newAudioUrl;
          t.assetRelPath = fp;
          Object.assign(t, trimOnProcessedFile(t, result.duration));
          t.audioProcessing = {
            // From the recording, an earlier normalize no longer applies (an EQ match stays).
            ...(fromOriginal && !meta?.matchedEq ? {} : t.audioProcessing),
            originalAssetRelPath:
              original ?? meta?.originalAssetRelPath ?? prevRel ?? serverRel ?? undefined,
            normalized: {
              targetLufs,
              sourceAssetRelPath: input ?? prevRel ?? undefined,
              measuredInputLufs: result.measured_input_lufs ?? undefined,
              measuredOutputLufs: result.measured_output_lufs ?? undefined,
              processedAt: new Date().toISOString(),
            },
          };
        });
      },

      processAudioTrack: async (id, options) => {
        const baseUrl = get().measureConfig.url;
        const track = get().audioItems.find((a) => a.id === id);
        if (!track) return;

        const prevRel = track.assetRelPath?.trim();
        const serverRel = measureServerRelativeAudioPath(track);
        const original = originalAudioAssetPath(track.audioProcessing);

        const denoise = options?.denoise ?? false;
        const compress = options?.compress ?? true;
        const highpassHz = options?.highpassHz ?? 80;
        const chain = {
          targetLufs: options?.targetLufs,
          truePeak: options?.truePeak,
          lra: options?.lra,
          highpassHz,
          denoise,
          compress,
        };

        const { result, fromOriginal, input } = await processFromOriginal(
          original,
          serverRel,
          (sourcePath) => processAudio(baseUrl, { sourcePath, ...chain }),
          async () => {
            if (serverRel) return processAudio(baseUrl, { sourcePath: serverRel, ...chain });
            const resp = await fetch(track.audioUrl);
            if (!resp.ok) {
              throw new Error(`Could not read audio for cleanup (HTTP ${resp.status})`);
            }
            const blob = await resp.blob();
            const filename = deriveAudioAssetRelPath(track).split('/').pop() || 'audio.webm';
            return processAudio(baseUrl, { file: blob, filename, ...chain });
          },
        );

        const root = baseUrl.replace(/\/$/, '');
        const fp = result.file_path;
        const newAudioUrl = `${root}${fp.startsWith('/') ? '' : '/'}${fp}`;
        const targetLufs = options?.targetLufs ?? -16;

        set((s) => {
          const t = s.audioItems.find((a) => a.id === id);
          if (!t) return;
          t.audioUrl = newAudioUrl;
          t.assetRelPath = fp;
          Object.assign(t, trimOnProcessedFile(t, result.duration));
          t.audioProcessing = {
            // From the recording, earlier steps (normalize, EQ match) no longer apply.
            ...(fromOriginal ? {} : t.audioProcessing),
            originalAssetRelPath:
              original ?? t.audioProcessing?.originalAssetRelPath ?? prevRel ?? serverRel ?? undefined,
            cleaned: {
              targetLufs,
              sourceAssetRelPath: input ?? prevRel ?? undefined,
              measuredInputLufs: result.measured_input_lufs ?? undefined,
              measuredOutputLufs: result.measured_output_lufs ?? undefined,
              measuredInputNoiseFloorDb:
                result.measured_input_noise_floor_db ?? undefined,
              highpassHz,
              denoise,
              compress,
              processedAt: new Date().toISOString(),
            },
          };
        });
      },

      setAudioReferenceId: (id) =>
        set((s) => {
          s.audioReferenceId =
            id && s.audioItems.some((a) => a.id === id) ? id : null;
        }),

      matchAudioTrackEq: async (id, options) => {
        const baseUrl = get().measureConfig.url;
        const state = get();
        const track = state.audioItems.find((a) => a.id === id);
        if (!track) return;

        const refId = options?.referenceId ?? state.audioReferenceId;
        if (!refId) {
          throw new Error('Pick a reference clip first (use "Set as ref").');
        }
        if (refId === id) {
          throw new Error('A clip cannot be matched to itself.');
        }
        const refTrack = state.audioItems.find((a) => a.id === refId);
        if (!refTrack) {
          throw new Error('Reference clip no longer exists.');
        }
        const refRel = measureServerRelativeAudioPath(refTrack);
        if (!refRel) {
          throw new Error(
            'Reference clip is not on the measure server — record, upload, or clean it first.',
          );
        }

        const prevRel = track.assetRelPath?.trim();
        const serverRel = measureServerRelativeAudioPath(track);

        // Re-matching starts from the file under the previous match, not from the matched file.
        const underMatch = track.audioProcessing?.matchedEq?.sourceAssetRelPath?.trim() || null;
        let matchedFromUnder = false;
        let result;
        if (underMatch && underMatch !== serverRel) {
          try {
            result = await matchEq(baseUrl, {
              referencePath: refRel,
              sourcePath: underMatch,
              targetLufs: options?.targetLufs,
              truePeak: options?.truePeak,
              lra: options?.lra,
              maxGainDb: options?.maxGainDb,
            });
            matchedFromUnder = true;
          } catch (err) {
            if (!isMissingAudioSourceError(err)) throw err;
          }
        }
        if (result) {
          /* matched from the file under the previous match */
        } else if (serverRel) {
          result = await matchEq(baseUrl, {
            referencePath: refRel,
            sourcePath: serverRel,
            targetLufs: options?.targetLufs,
            truePeak: options?.truePeak,
            lra: options?.lra,
            maxGainDb: options?.maxGainDb,
          });
        } else {
          const resp = await fetch(track.audioUrl);
          if (!resp.ok) {
            throw new Error(`Could not read audio for EQ match (HTTP ${resp.status})`);
          }
          const blob = await resp.blob();
          const filename =
            deriveAudioAssetRelPath(track).split('/').pop() || 'audio.webm';
          result = await matchEq(baseUrl, {
            referencePath: refRel,
            file: blob,
            filename,
            targetLufs: options?.targetLufs,
            truePeak: options?.truePeak,
            lra: options?.lra,
            maxGainDb: options?.maxGainDb,
          });
        }

        const root = baseUrl.replace(/\/$/, '');
        const fp = result.file_path;
        const newAudioUrl = `${root}${fp.startsWith('/') ? '' : '/'}${fp}`;
        const targetLufs = options?.targetLufs ?? -16;

        set((s) => {
          const t = s.audioItems.find((a) => a.id === id);
          if (!t) return;
          t.audioUrl = newAudioUrl;
          t.assetRelPath = fp;
          Object.assign(t, trimOnProcessedFile(t, result.duration));
          t.audioProcessing = {
            ...t.audioProcessing,
            originalAssetRelPath:
              originalAudioAssetPath(t.audioProcessing) ?? prevRel ?? serverRel ?? undefined,
            matchedEq: {
              targetLufs,
              referenceId: refId,
              referenceAssetRelPath: refRel,
              sourceAssetRelPath: (matchedFromUnder ? underMatch : null) ?? prevRel ?? serverRel ?? undefined,
              measuredInputLufs: result.measured_input_lufs ?? undefined,
              measuredOutputLufs: result.measured_output_lufs ?? undefined,
              bands: result.bands,
              maxGainDb: options?.maxGainDb,
              processedAt: new Date().toISOString(),
            },
          };
        });
      },

      normalizeAllAudioTracks: async (options) => {
        if (get().audioBatch) return; // a batch is already running
        const ids = get().audioItems.map((a) => a.id);
        if (ids.length === 0) return;
        set((s) => {
          s.audioBatch = { kind: 'normalize', total: ids.length, done: 0, failed: 0 };
        });
        try {
          for (const id of ids) {
            try {
              await get().normalizeAudioTrack(id, options);
            } catch (err) {
              console.error('normalizeAllAudioTracks: clip failed', id, err);
              set((s) => {
                if (s.audioBatch) s.audioBatch.failed += 1;
              });
            } finally {
              set((s) => {
                if (s.audioBatch) s.audioBatch.done += 1;
              });
            }
          }
        } finally {
          set((s) => {
            s.audioBatch = null;
          });
        }
      },

      matchAllAudioTracksToReference: async (options) => {
        if (get().audioBatch) return; // a batch is already running
        const state = get();
        const refId = options?.referenceId ?? state.audioReferenceId;
        if (!refId) {
          throw new Error('Pick a reference clip first (use "Set as ref").');
        }
        const ids = state.audioItems.filter((a) => a.id !== refId).map((a) => a.id);
        if (ids.length === 0) return;
        set((s) => {
          s.audioBatch = { kind: 'match', total: ids.length, done: 0, failed: 0 };
        });
        try {
          for (const id of ids) {
            try {
              await get().matchAudioTrackEq(id, { ...options, referenceId: refId });
            } catch (err) {
              console.error('matchAllAudioTracksToReference: clip failed', id, err);
              set((s) => {
                if (s.audioBatch) s.audioBatch.failed += 1;
              });
            } finally {
              set((s) => {
                if (s.audioBatch) s.audioBatch.done += 1;
              });
            }
          }
        } finally {
          set((s) => {
            s.audioBatch = null;
          });
        }
      },

      uploadAudioBed: async (blob, options) => {
        const baseUrl = get().measureConfig.url;
        const uploadName = options.filename?.trim() || 'bed.webm';
        const { file_path } = await uploadRecordedAudio(
          baseUrl,
          blob,
          uploadName,
          { transcribe: false },
        );
        set((s) => {
          applyServerBedAsset(
            s,
            baseUrl,
            file_path,
            options.kind,
            options.gainDb ?? s.audioBed?.gainDb ?? -24,
          );
        });
      },

      generateAudioBedNoise: async (options) => {
        const baseUrl = get().measureConfig.url;
        const { file_path } = await generateBedNoise(baseUrl, {
          color: options.color,
          durationSec: options.durationSec,
          levelDb: options.levelDb,
        });
        set((s) => {
          applyServerBedAsset(
            s,
            baseUrl,
            file_path,
            'noise',
            options.gainDb ?? s.audioBed?.gainDb ?? -24,
          );
        });
      },

      removeAudioBed: () =>
        set((s) => {
          s.audioBed = null;
        }),

      setAudioBedGain: (gainDb) =>
        set((s) => {
          if (!s.audioBed) return;
          s.audioBed.gainDb = gainDb;
        }),

      setAudioClipFades: (id, fades) =>
        set((s) => {
          const track = s.audioItems.find((a) => a.id === id);
          if (!track) return;
          if ('fadeInMs' in fades) {
            if (fades.fadeInMs === undefined) delete track.fadeInMs;
            else track.fadeInMs = fades.fadeInMs;
          }
          if ('fadeOutMs' in fades) {
            if (fades.fadeOutMs === undefined) delete track.fadeOutMs;
            else track.fadeOutMs = fades.fadeOutMs;
          }
        }),

      setCutFadeDefault: (ms) =>
        set((s) => {
          s.defaults.audioCutFadeMs = Math.max(0, Math.min(500, ms));
        }),

      splitAudioAt: (t) => {
        let count = 0;
        set((s) => {
          const under = (a: AudioTrackItem) =>
            t > a.startTime + MIN_CLIP_SEC && t < a.startTime + a.duration - MIN_CLIP_SEC;
          const selected = s.audioItems.filter((a) => s.selectedIds.has(a.id));
          const targets = new Set((selected.length ? selected : s.audioItems).filter(under).map((a) => a.id));
          if (targets.size === 0) return;
          const next: AudioTrackItem[] = [];
          for (const a of s.audioItems) {
            const parts = targets.has(a.id)
              ? splitClip(a, t - a.startTime, crypto.randomUUID().slice(0, 12))
              : null;
            if (parts) {
              next.push(parts[0], parts[1]);
              count += 1;
            } else {
              next.push(a);
            }
          }
          s.audioItems = next;
          syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
        });
        return count;
      },

      trimAudioClip: (id, edge, t, base) =>
        set((s) => {
          const i = s.audioItems.findIndex((a) => a.id === id);
          if (i < 0) return;
          const a = base?.id === id ? base : s.audioItems[i]!;
          if (edge === 'start') {
            if (explicitVisualOwnerForAudioTrack(s.items, id)) return;
            s.audioItems[i] = trimClipStart(a, t);
          } else {
            s.audioItems[i] = trimClipEnd(a, t);
          }
        }),

      deleteAudioRange: (id, from, to) => {
        const st = get();
        const res = deleteClipRange(
          st.audioItems,
          id,
          from,
          to,
          crypto.randomUUID().slice(0, 12),
          (aid) => explicitVisualOwnerForAudioTrack(st.items, aid) != null,
        );
        if (!res) return false;
        set((s) => {
          s.audioItems = res.audioItems;
          syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
          followWordAnchorsInDraft(s, st.audioItems);
        });
        return true;
      },

      pasteAudioClips: (pieces, at, mode) => {
        if (pieces.length === 0) return;
        const st = get();
        const res = pasteClips(
          st.audioItems,
          pieces,
          at,
          mode,
          () => crypto.randomUUID().slice(0, 12),
          (aid) => explicitVisualOwnerForAudioTrack(st.items, aid) != null,
        );
        const pastedIds = res.audioItems.slice(-pieces.length).map((a) => a.id);
        set((s) => {
          s.audioItems = res.audioItems;
          s.selectedIds = new Set(pastedIds);
          syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
          followWordAnchorsInDraft(s, st.audioItems);
        });
      },

      setAudioClipGain: (id, gainDb) =>
        set((s) => {
          const a = s.audioItems.find((x) => x.id === id);
          if (!a) return;
          if (gainDb === undefined || gainDb === 0) delete a.gainDb;
          else a.gainDb = Math.max(-40, Math.min(20, gainDb));
        }),

      commitAudioDrag: (before) => {
        const history = useSceneStore.temporal.getState();
        const after = get().audioItems;
        if (after !== before) {
          set((s) => {
            s.audioItems = before;
          });
        }
        history.resume();
        if (after !== before) {
          set((s) => {
            s.audioItems = after;
            syncAllExplicitAudioBindingsInDraft(s.items, s.audioItems);
            followWordAnchorsInDraft(s, before);
          });
        }
      },

      setWordAnchor: (itemId, anchor) =>
        set((s) => {
          const item = s.items.get(itemId);
          if (!item) return;
          if (!anchor) {
            delete item.wordAnchor;
            return;
          }
          const ti = s.audioItems.findIndex((a) => a.id === anchor.trackId);
          if (ti < 0) return;
          // A clip that owns this narration drives it (binding sync); it cannot also follow it.
          if ('audioTrackId' in item && item.audioTrackId === anchor.trackId) return;
          const track = withWordIds(s.audioItems[ti]!, () => crypto.randomUUID().slice(0, 12));
          const word = getAudioBoundaries(track)[anchor.wordIndex];
          if (!word?.id) return;
          s.audioItems[ti] = track;
          item.wordAnchor = { wordId: word.id };
        }),

      placeAudioAfterPrevious: (id, gapSec) =>
        set((s) => {
          const audioBefore = get().audioItems;
          if (explicitVisualOwnerForAudioTrack(s.items, id)) return;
          const nextStart = computeStartAfterPrevious(s.audioItems, id, gapSec);
          if (nextStart == null) return;
          const t = s.audioItems.find((a) => a.id === id);
          if (!t) return;
          t.startTime = nextStart;
          followWordAnchorsInDraft(s, audioBefore);
        }),

      spaceSelectedAudioItems: (gapSec) =>
        set((s) => {
          const audioBefore = get().audioItems;
          const ids = s.selectedIds;
          const unlinked: AudioTrackItem[] = [];
          for (const a of s.audioItems) {
            if (!ids.has(a.id)) continue;
            if (explicitVisualOwnerForAudioTrack(s.items, a.id)) continue;
            unlinked.push(a);
          }
          if (unlinked.length < 2) return;
          unlinked.sort(
            (x, y) =>
              x.startTime - y.startTime || x.id.localeCompare(y.id),
          );
          const updates = computeChainedStartsForSortedUnlinked(unlinked, gapSec);
          for (const u of updates) {
            const t = s.audioItems.find((a) => a.id === u.id);
            if (!t) continue;
            if (explicitVisualOwnerForAudioTrack(s.items, t.id)) continue;
            t.startTime = u.startTime;
          }
          followWordAnchorsInDraft(s, audioBefore);
        }),
    })),
    { limit: 50, partialize: historySnapshot, equality: sameHistorySnapshot },
  ),
);

// Undo no longer restores the selection or the active frame with the content, so drop what an undo
// (or any content change) left pointing at items or frames that are gone. Not recorded: the
// recorded fields do not change.
// Selections hold scene items and narration clips, so only ids that existed and were removed go.
// The frame width every reader uses (FRAME_W) follows the scene's format, including after undo.
// Registered before any component subscribes, so components render with the new width.
useSceneStore.subscribe((s, prev) => {
  if (s.defaults.videoFormat !== prev.defaults.videoFormat) setActiveVideoFormat(s.defaults.videoFormat);
});

useSceneStore.subscribe((s, prev) => {
  if (s.items === prev.items && s.frames === prev.frames && s.audioItems === prev.audioItems) return;
  const removed = (id: string) =>
    (prev.items.has(id) && !s.items.has(id)) ||
    (prev.audioItems.some((a) => a.id === id) && !s.audioItems.some((a) => a.id === id));
  const goneSelected = [...s.selectedIds].some(removed);
  const goneInspected = s.inspectedId != null && removed(s.inspectedId);
  const goneFrame = s.activeFrameId != null && !s.frames.some((f) => f.id === s.activeFrameId);
  if (!goneSelected && !goneInspected && !goneFrame) return;
  useSceneStore.setState((d) => {
    if (goneSelected) d.selectedIds = new Set([...d.selectedIds].filter((id) => !removed(id)));
    if (goneInspected) d.inspectedId = null;
    if (goneFrame) d.activeFrameId = d.startFrameId;
  });
});
if (typeof window !== 'undefined') {
  (window as unknown as Window & { useSceneStore: typeof useSceneStore }).useSceneStore = useSceneStore;
}
