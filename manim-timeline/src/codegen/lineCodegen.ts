import {
  getAudioBoundaries,
  isVisibleAtSceneStartItem,
  type TextLineItem,
  type ItemId,
  type SceneItem,
  type TransformMapping,
  type AudioTrackItem,
  type AxesItem,
  type GraphPlotItem,
  type GraphCurveItem,
  type GraphDotItem,
  type GraphFieldItem,
  type GraphFunctionSeriesItem,
  type GraphPointSequenceItem,
  type GraphAreaItem,
  type ShapeItem,
  type ImageItem,
  type MatrixItem,
} from '@/types/scene';
import { pySoundCall } from './audioClipCodegen';
import { deriveAudioAssetRelPath } from '@/lib/audioAssetPath';
import { isAudioBindingNone } from '@/lib/audioBinding';
import {
  effectiveDuration,
  effectiveStart,
  segmentWaitTotal,
  textLineAnimOnlyDuration,
} from '@/lib/time';
import { transformSourceIds } from '@/lib/transformMapping';
import { resolvePosition } from '@/lib/resolvePosition';
import { getSegmentAnimSec } from '@/lib/segmentAnimDurations';
import { flattenExportLeaves, type ExportLeaf } from './flattenExport';
import { buildExportParts, pythonStringLiteral } from './texUtils';

const BOUNDARY_SNAP_SEC = 0.15;
const OVERLAP_EPS = 1e-6;

function pyCommentValue(value: unknown): string {
  return JSON.stringify(value).replace(/\r?\n/g, ' ');
}

function audioAssetRelPath(track: AudioTrackItem): string {
  return deriveAudioAssetRelPath(track);
}

/**
 * Pick a timeline audio track for a clip: explicit `audioTrackId`, or any track whose
 * time range overlaps the clip window (no “closest” fallback when there is no overlap).
 * `audioTrackId` null/undefined = auto overlap; sentinel `AUDIO_BINDING_NONE` = no binding.
 */
export function pickAudioTrackForClip(
  audioTrackId: string | null | undefined,
  absStart: number,
  absEnd: number,
  audioItems: AudioTrackItem[],
): AudioTrackItem | undefined {
  if (isAudioBindingNone(audioTrackId)) {
    return undefined;
  }
  if (audioTrackId) {
    return audioItems.find((a) => a.id === audioTrackId);
  }
  const overlapping = audioItems.filter((a) => {
    const t0 = a.startTime - BOUNDARY_SNAP_SEC;
    const t1 = a.startTime + a.duration + BOUNDARY_SNAP_SEC;
    return absStart < t1 - OVERLAP_EPS && absEnd > t0 + OVERLAP_EPS;
  });
  if (overlapping.length === 0) return undefined;
  if (overlapping.length === 1) return overlapping[0];
  return [...overlapping].sort((a, b) => a.startTime - b.startTime)[0];
}

function findAudioTrackForLeaf(
  item: ExportLeafWithAudio,
  itemsMap: Map<ItemId, SceneItem>,
  audioItems: AudioTrackItem[],
): AudioTrackItem | undefined {
  const absStart = effectiveStart(item, itemsMap);
  const timelineDur =
    item.kind === 'textLine'
      ? effectiveDuration(item, itemsMap)
      : item.duration;
  const absEnd = absStart + timelineDur;
  return pickAudioTrackForClip(
    item.audioTrackId,
    absStart,
    absEnd,
    audioItems,
  );
}

function runTimeFromBoundaries(
  track: AudioTrackItem,
  absStart: number,
  absEnd: number,
  timelineFallback: number,
): number {
  const boundaries = getAudioBoundaries(track);
  const { startTime: a0 } = track;
  if (!boundaries.length) return Math.max(0.01, timelineFallback);

  let bestI = 0;
  let bestIErr = Infinity;
  for (let i = 0; i < boundaries.length; i++) {
    const e = Math.abs(absStart - (a0 + boundaries[i].start));
    if (e < bestIErr) {
      bestIErr = e;
      bestI = i;
    }
  }
  let bestJ = 0;
  let bestJErr = Infinity;
  for (let j = 0; j < boundaries.length; j++) {
    const e = Math.abs(absEnd - (a0 + boundaries[j].end));
    if (e < bestJErr) {
      bestJErr = e;
      bestJ = j;
    }
  }
  if (
    bestIErr < BOUNDARY_SNAP_SEC &&
    bestJErr < BOUNDARY_SNAP_SEC &&
    bestJ >= bestI
  ) {
    const sec = boundaries[bestJ].end - boundaries[bestI].start;
    if (sec > 0) return sec;
  }
  return Math.max(0.01, timelineFallback);
}

export type ExportLeafWithAudio =
  | TextLineItem
  | AxesItem
  | GraphPlotItem
  | GraphCurveItem
  | GraphDotItem
  | GraphFieldItem
  | GraphFunctionSeriesItem
  | GraphPointSequenceItem
  | GraphAreaItem
  | ShapeItem
  | ImageItem
  | MatrixItem;

/**
 * Native Manim audio export: path + run_time from Whisper boundaries when applicable.
 */
/**
 * Timeline audio that gets `add_sound` at `track.startTime` (before leaf playback runs).
 * Includes: tracks not bound to any leaf, and tracks bound to a leaf whose visual starts
 * *after* the audio clip (so sound must not wait until the line/axes plays).
 */
export function listUnboundAudioTracksForExport(
  audioItems: AudioTrackItem[],
  flat: ExportLeaf[],
  itemsMap: Map<ItemId, SceneItem>,
): AudioTrackItem[] {
  if (!audioItems.length) return [];
  const boundCount = boundLeafCountByTrack(flat, itemsMap, audioItems);
  const earlyBoundById = new Map<string, AudioTrackItem>();

  for (const leaf of flat) {
    if (isVisibleAtSceneStartItem(leaf)) continue;
    const t = findAudioTrackForLeaf(leaf, itemsMap, audioItems);
    if (!t) continue;
    const leafT0 = effectiveStart(leaf, itemsMap);
    // Early narration, or one file under several clips: added once at the track's own start.
    if (t.startTime < leafT0 - 1e-9 || (boundCount.get(t.id) ?? 0) > 1) {
      earlyBoundById.set(t.id, t);
    }
  }

  const trulyUnbound = audioItems.filter((a) => !boundCount.has(a.id));
  const merged = new Map<string, AudioTrackItem>();
  for (const t of earlyBoundById.values()) merged.set(t.id, t);
  for (const t of trulyUnbound) merged.set(t.id, t);
  return [...merged.values()].sort(
    (a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id),
  );
}

/** Playback leaves (scene-start leaves excluded) bound to each audio track id. */
function boundLeafCountByTrack(
  flat: ExportLeaf[],
  itemsMap: Map<ItemId, SceneItem>,
  audioItems: AudioTrackItem[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const leaf of flat) {
    if (isVisibleAtSceneStartItem(leaf)) continue;
    const t = findAudioTrackForLeaf(leaf, itemsMap, audioItems);
    if (t) counts.set(t.id, (counts.get(t.id) ?? 0) + 1);
  }
  return counts;
}

/**
 * The leaf's bound track is added by the event stream at the track's own `startTime`
 * (`listUnboundAudioTracksForExport`), so the leaf must not add it again: either the track
 * starts before this leaf, or it is bound to several leaves (one file under several clips).
 */
export function boundSoundEmittedAtTrackStart(
  item: ExportLeafWithAudio,
  itemsMap: Map<ItemId, SceneItem>,
  audioItems: AudioTrackItem[] | undefined,
): boolean {
  if (!audioItems?.length) return false;
  const track = findAudioTrackForLeaf(item, itemsMap, audioItems);
  if (!track) return false;
  if (track.startTime < effectiveStart(item, itemsMap) - 1e-9) return true;
  const flat = flattenExportLeaves([...itemsMap.values()]);
  return (boundLeafCountByTrack(flat, itemsMap, audioItems).get(track.id) ?? 0) > 1;
}

/** Global scene time when bound-audio-driven animations for this leaf have finished (before tail wait). */
export function sceneAnimEndForBoundAudioTail(
  leaf: ExportLeaf,
  itemsMap: Map<ItemId, SceneItem>,
  rec: ResolvedRecordedPlayback,
): number {
  const t0 = effectiveStart(leaf, itemsMap);
  // Text segment pauses are the only scene time a leaf spends beyond its run time.
  const extra = leaf.kind === 'textLine' ? segmentWaitTotal(leaf.segments) : 0;
  return t0 + rec.runTime + extra;
}

/** Optional cap for bound-audio tail waits (shared long narration under multiple clips). */
export type BoundAudioTailOpts = {
  /**
   * Absolute timeline time (seconds): do not extend the scene past this moment using
   * post-leaf audio tail `wait`s — the next export event will align the clock.
   */
  tailCeilingAbs?: number | null;
};

/** Trailing `self.wait` so the scene clock reaches end of the audio file after leaf anims. */
export function audioTailWaitAfterLeafPlayback(
  rec: ResolvedRecordedPlayback,
  leaf: ExportLeaf,
  itemsMap: Map<ItemId, SceneItem>,
  audioItems: AudioTrackItem[] | undefined,
  opts?: BoundAudioTailOpts,
): number {
  if (!audioItems?.length) return audioTailWaitSec(rec);
  const track = findAudioTrackForLeaf(leaf as ExportLeafWithAudio, itemsMap, audioItems);
  if (!track) return audioTailWaitSec(rec);
  const animEnd = sceneAnimEndForBoundAudioTail(leaf, itemsMap, rec);
  const audioEnd = track.startTime + rec.audioFileDuration;
  const raw = Math.max(0, audioEnd - animEnd);
  const ceil = opts?.tailCeilingAbs;
  if (ceil != null && Number.isFinite(ceil)) {
    const cap = Math.max(0, ceil - animEnd);
    return Math.min(raw, cap);
  }
  return raw;
}

export function appendAudioTailAfterLeafPlayback(
  indentPad: string,
  rec: ResolvedRecordedPlayback,
  leaf: ExportLeaf,
  itemsMap: Map<ItemId, SceneItem>,
  audioItems: AudioTrackItem[] | undefined,
  opts?: BoundAudioTailOpts,
): string {
  const w = audioTailWaitAfterLeafPlayback(rec, leaf, itemsMap, audioItems, opts);
  if (w <= 1e-9) return '';
  return `${indentPad}self.wait(${w.toFixed(4)})\n`;
}

/** Scene seconds consumed from the leaf's play block (anim + tail wait). */
export function sceneClockSecForLeafBoundPlayback(
  leaf: ExportLeaf,
  itemsMap: Map<ItemId, SceneItem>,
  audioItems: AudioTrackItem[] | undefined,
  opts?: BoundAudioTailOpts,
): number | null {
  const rec = resolveRecordedPlayback(leaf as ExportLeafWithAudio, itemsMap, audioItems);
  if (!rec) return null;
  const t0 = effectiveStart(leaf, itemsMap);
  const animEnd = sceneAnimEndForBoundAudioTail(leaf, itemsMap, rec);
  const tail = audioTailWaitAfterLeafPlayback(rec, leaf, itemsMap, audioItems, opts);
  return animEnd - t0 + tail;
}

/** One `self.add_sound(...)` line for a timeline audio file (path under `assets/audio/`). */
export function generateUnboundAudioAddSoundLine(
  track: AudioTrackItem,
  indent: number,
): string {
  const pad = ' '.repeat(indent);
  return `${pad}${pySoundCall(track)}\n`;
}

/** Bound TTS/recording: Whisper slice `runTime` vs full file (Manim plays entire file from `add_sound`). */
export type ResolvedRecordedPlayback = {
  runTime: number;
  soundPath: string;
  /** The bound clip; `pySoundCall(track)` plays it (whole file or edited piece). */
  track: AudioTrackItem;
  audioFileDuration: number;
};

export function audioTailWaitSec(rec: ResolvedRecordedPlayback): number {
  return Math.max(0, rec.audioFileDuration - rec.runTime);
}

/** Scene time that must elapse after `add_sound` before the next timeline event (play + tail wait). */
export function sceneClockSecForBoundAudio(rec: ResolvedRecordedPlayback): number {
  return rec.runTime + audioTailWaitSec(rec);
}

export function appendAudioTailWaitPad(
  indentPad: string,
  rec: ResolvedRecordedPlayback,
): string {
  const w = audioTailWaitSec(rec);
  if (w <= 1e-9) return '';
  return `${indentPad}self.wait(${w.toFixed(4)})\n`;
}

export function resolveRecordedPlayback(
  item: ExportLeafWithAudio,
  itemsMap: Map<ItemId, SceneItem>,
  audioItems: AudioTrackItem[] | undefined,
): ResolvedRecordedPlayback | null {
  if (!audioItems?.length) return null;

  const absStart = effectiveStart(item, itemsMap);
  // Use the animation-only duration (no segment waitAfterSec) for boundary matching and
  // the fallback run_time.  Segment waits are emitted as separate Wait() nodes in the
  // Succession; including them in absEnd would inflate the boundary snap target and cause
  // runTimeFromBoundaries to fall back to a duration that already includes the waits —
  // which then gets double-counted when textLineWriteFadePlayExpr adds the Wait() nodes.
  const animOnlyDur =
    item.kind === 'textLine'
      ? textLineAnimOnlyDuration(item, itemsMap)
      : item.duration;
  const absEnd = absStart + animOnlyDur;

  const track = findAudioTrackForLeaf(item, itemsMap, audioItems);
  if (!track) return null;

  const runTime = runTimeFromBoundaries(
    track,
    absStart,
    absEnd,
    animOnlyDur,
  );
  return {
    runTime,
    soundPath: audioAssetRelPath(track),
    track,
    audioFileDuration: Math.max(0, track.duration),
  };
}

/**
 * Generate the Manim definition string for a TextLineItem.
 * Returns: HebrewMathLine(...) constructor code.
 */
export function generateLineDef(
  item: TextLineItem,
  varName: string,
  indent: number,
): string {
  const pad = ' '.repeat(indent);
  const baseDir = item.baseDir ?? 'rtl';
  const parts = buildExportParts(item.raw, item.segments, baseDir);
  const fontLit = pythonStringLiteral(item.font ?? '');
  // Defaults (RTL, English font = Hebrew font) are omitted so existing exports are unchanged.
  let kwargs = `font_size=${item.fontSize}, hebrew_font=${fontLit},`;
  if (baseDir === 'ltr') kwargs += ` base_dir="ltr",`;
  if (item.englishFont?.trim()) {
    kwargs += ` english_font=${pythonStringLiteral(item.englishFont.trim())},`;
  }

  let s = `${pad}${varName} = HebrewMathLine(\n`;
  for (const part of parts) {
    s += `${pad}    ${pythonStringLiteral(part)},\n`;
  }
  s += `${pad}    ${kwargs}\n`;
  s += `${pad})\n`;
  return s;
}

/**
 * Generate positioning statements for a TextLineItem.
 * idToVarName maps each ItemId to its Python variable name (e.g. "line_1", "axes_2").
 */
export function generateLinePos(
  item: TextLineItem,
  varName: string,
  indent: number,
  _idToVarName: Map<ItemId, string>,
  itemsMap?: Map<ItemId, SceneItem>,
): string {
  const pad = ' '.repeat(indent);
  const lines: string[] = [
    `${pad}# timeline textLine ${pyCommentValue({
      id: item.id,
      label: item.label,
      raw: item.raw,
      x: item.x,
      y: item.y,
      scale: item.scale,
      posSteps: item.posSteps,
      measure: item.measure
        ? {
            width: item.measure.width,
            height: item.measure.height,
            widthInk: item.measure.widthInk,
            heightInk: item.measure.heightInk,
            offsetInkX: item.measure.offsetInkX,
            offsetInkY: item.measure.offsetInkY,
          }
        : null,
    })}`,
  ];

  const imap = itemsMap ?? new Map<ItemId, SceneItem>();

  const scale = Number.isFinite(item.scale) ? item.scale : 1;
  if (Math.abs(scale - 1) > 1e-6) {
    lines.push(`${pad}${varName}.scale(${scale.toFixed(6)})`);
  }
  const resolved = resolvePosition(item, imap);
  lines.push(
    `${pad}${varName}.move_to([${resolved.x.toFixed(6)}, ${resolved.y.toFixed(6)}, 0])`,
  );

  // Segment colors
  item.segments.forEach((seg, i) => {
    if (seg.color && seg.color !== '#ffffff') {
      lines.push(`${pad}${varName}[${i}].set_color(ManimColor("${seg.color}"))`);
    }
  });

  return lines.join('\n') + (lines.length ? '\n' : '');
}

export function collectTransformPlayAnims(
  item: TextLineItem,
  targetVar: string,
  sourceVars: string[],
  tc: TransformMapping,
  sourceSegCount: number,
): string[] {
  if ((tc.mode ?? 'segments') === 'whole') {
    const srcExpr =
      sourceVars.length > 1 ? `VGroup(${sourceVars.join(', ')})` : sourceVars[0]!;
    return [`ReplacementTransform(${srcExpr}, ${targetVar})`];
  }

  const sourceVar = sourceVars[0]!;
  const anims: string[] = [];
  const pairs = tc.segmentPairs;
  const mappedSources = new Set(
    Object.values(pairs).map((v) => Number(v)),
  );

  item.segments.forEach((_, tgtIdx) => {
    const srcIdx = pairs[tgtIdx as keyof typeof pairs];
    if (srcIdx !== undefined) {
      anims.push(
        `ReplacementTransform(${sourceVar}[${srcIdx}], ${targetVar}[${tgtIdx}])`,
      );
    } else if (tc.unmappedTargetBehavior === 'fade_in') {
      anims.push(`FadeIn(${targetVar}[${tgtIdx}])`);
    } else {
      anims.push(`Write(${targetVar}[${tgtIdx}])`);
    }
  });

  for (let s = 0; s < sourceSegCount; s++) {
    if (mappedSources.has(s)) continue;
    if (tc.unmappedSourceBehavior === 'fade_out') {
      anims.push(`FadeOut(${sourceVar}[${s}])`);
    }
  }

  return anims;
}

/** Python expression target for FadeOut/Uncreate/ShrinkToCenter on a text line. */
export function lineExitAnimTarget(varName: string, item: TextLineItem): string {
  return item.segments.length > 1 ? `*${varName}` : varName;
}

/**
 * `, run_time=…` for a segment `Succession`: its parts summed in floating point can land a hair
 * past the total (0.875 + 0.3 + 0.525 = 1.7000000000000002), and Manim counts one more frame
 * for it. Stating the total keeps the frame count that of a single `Write` of the same length.
 */
function successionRunTime(total: number): string {
  return `, run_time=${(Math.round(total * 1e6) / 1e6).toFixed(6)}`;
}

function fmtSegRt(sec: number): string {
  const x = !Number.isFinite(sec) || sec <= 0 ? 0.01 : sec;
  return x.toFixed(6);
}

/**
 * Python expression for write/fade_in: single play target or Succession over segments + segment waits.
 */
export function textLineWriteFadePlayExpr(
  varName: string,
  item: TextLineItem,
  animOnlySec: number,
  recordedRunTime: number | null,
): string {
  const fade = (item.animStyle ?? 'write') === 'fade_in';
  const n = item.segments.length;
  if (n === 0) {
    const rt = recordedRunTime != null ? recordedRunTime : animOnlySec;
    return fade
      ? `FadeIn(${varName}, run_time=${fmtSegRt(rt)})`
      : `Write(${varName}, run_time=${fmtSegRt(rt)})`;
  }
  const onlySeg = n === 1;
  const w0 = item.segments[0]?.waitAfterSec;
  const hasWait = onlySeg && w0 != null && w0 > 0;
  if (onlySeg && !hasWait) {
    const rt = recordedRunTime != null ? recordedRunTime : animOnlySec;
    return fade
      ? `FadeIn(${varName}, run_time=${fmtSegRt(rt)})`
      : `Write(${varName}, run_time=${fmtSegRt(rt)})`;
  }
  const animSecs = getSegmentAnimSec(item.segments, animOnlySec);
  const denom = animOnlySec > 1e-12 ? animOnlySec : 1;
  const parts: string[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const perSegRt =
      recordedRunTime != null
        ? (recordedRunTime * animSecs[i]!) / denom
        : animSecs[i]!;
    parts.push(
      fade
        ? `FadeIn(${varName}[${i}], run_time=${fmtSegRt(perSegRt)})`
        : `Write(${varName}[${i}], run_time=${fmtSegRt(perSegRt)})`,
    );
    total += perSegRt;
    const w = item.segments[i]?.waitAfterSec;
    if (w != null && w > 0) {
      parts.push(`Wait(${w.toFixed(4)})`);
      total += Number(w.toFixed(4));
    }
  }
  return `Succession(${parts.join(', ')}${successionRunTime(total)})`;
}

/** Concurrent `AnimationGroup` branch: stagger + segment waits + optional audio tail Wait. */
export function textLineConcurrentWriteFadeExpr(
  varName: string,
  item: TextLineItem,
  relWait: number,
  animOnlySec: number,
  recordedRunTime: number | null,
  recorded: ResolvedRecordedPlayback | null,
  itemsMap: Map<ItemId, SceneItem>,
  audioItems: AudioTrackItem[] | undefined,
  tailOpts?: BoundAudioTailOpts,
): string {
  const wStr = Math.max(0, relWait).toFixed(4);
  const fade = (item.animStyle ?? 'write') === 'fade_in';
  const n = item.segments.length;
  const tailSec =
    recorded && audioItems?.length
      ? audioTailWaitAfterLeafPlayback(recorded, item, itemsMap, audioItems, tailOpts)
      : recorded
        ? audioTailWaitSec(recorded)
        : 0;
  const tailArg =
    recorded && tailSec > 1e-9 ? `, Wait(${fmtSegRt(tailSec)})` : '';

  if (n === 0) {
    const effRt = recordedRunTime != null ? recordedRunTime : animOnlySec;
    const intro = fade
      ? `FadeIn(${varName}, run_time=${fmtSegRt(effRt)})`
      : `Write(${varName}, run_time=${fmtSegRt(effRt)})`;
    return `Succession(Wait(${wStr}), ${intro}${tailArg})`;
  }
  const onlySeg = n === 1;
  const w0 = item.segments[0]?.waitAfterSec;
  const hasWait = onlySeg && w0 != null && w0 > 0;
  if (onlySeg && !hasWait) {
    const effRt = recordedRunTime != null ? recordedRunTime : animOnlySec;
    const intro = fade
      ? `FadeIn(${varName}, run_time=${fmtSegRt(effRt)})`
      : `Write(${varName}, run_time=${fmtSegRt(effRt)})`;
    return `Succession(Wait(${wStr}), ${intro}${tailArg})`;
  }
  const animSecs = getSegmentAnimSec(item.segments, animOnlySec);
  const denom = animOnlySec > 1e-12 ? animOnlySec : 1;
  const parts: string[] = [`Wait(${wStr})`];
  let total = Number(wStr);
  for (let i = 0; i < n; i++) {
    const perSegRt =
      recordedRunTime != null
        ? (recordedRunTime * animSecs[i]!) / denom
        : animSecs[i]!;
    parts.push(
      fade
        ? `FadeIn(${varName}[${i}], run_time=${fmtSegRt(perSegRt)})`
        : `Write(${varName}[${i}], run_time=${fmtSegRt(perSegRt)})`,
    );
    total += perSegRt;
    const w = item.segments[i]?.waitAfterSec;
    if (w != null && w > 0) {
      parts.push(`Wait(${w.toFixed(4)})`);
      total += Number(w.toFixed(4));
    }
  }
  if (recorded && tailSec > 1e-9) total += Number(fmtSegRt(tailSec));
  return `Succession(${parts.join(', ')}${tailArg}${successionRunTime(total)})`;
}

/**
 * Generate playback / animation code for a TextLineItem.
 */
export function generateLinePlay(
  item: TextLineItem,
  varName: string,
  indent: number,
  idToVarName: Map<ItemId, string>,
  itemsMap?: Map<ItemId, SceneItem>,
  audioItems?: AudioTrackItem[],
  tailOpts?: BoundAudioTailOpts,
): string {
  const pad = ' '.repeat(indent);
  let s = '';

  if (item.visibleAtSceneStart) return '';

  const tc = item.transformConfig;
  const runDur = item.duration;
  const sourceIds =
    item.animStyle === 'transform' && tc ? transformSourceIds(tc) : [];
  const sourceVars = sourceIds
    .map((id) => idToVarName.get(id))
    .filter((v): v is string => !!v);
  const sourceItem =
    tc && itemsMap && sourceIds[0]
      ? (itemsMap.get(sourceIds[0]) as TextLineItem | undefined)
      : undefined;
  const sourceSegCount =
    sourceItem?.kind === 'textLine' ? sourceItem.segments.length : 0;

  const useTransform =
    item.animStyle === 'transform' &&
    tc &&
    sourceVars.length > 0 &&
    sourceItem?.kind === 'textLine';

  const transformPlayInner = useTransform
    ? `self.play(${collectTransformPlayAnims(item, varName, sourceVars, tc, sourceSegCount).join(', ')}, run_time=__RUN__)\n`
    : null;

  const recorded =
    itemsMap &&
    resolveRecordedPlayback(item, itemsMap, audioItems);

  const animOnly =
    itemsMap != null
      ? textLineAnimOnlyDuration(item, itemsMap)
      : runDur;
  const segWaitSum = segmentWaitTotal(item.segments);

  if (recorded) {
    const rt = recorded.runTime.toFixed(6);
    const soundEarly =
      itemsMap &&
      audioItems &&
      boundSoundEmittedAtTrackStart(item, itemsMap, audioItems);
    if (!soundEarly) {
      s += `${pad}${pySoundCall(recorded.track)}\n`;
    }
    if (transformPlayInner) {
      s += `${pad}${transformPlayInner.replace('__RUN__', rt)}`;
      s += appendAudioTailAfterLeafPlayback(
        pad,
        recorded,
        item,
        itemsMap!,
        audioItems,
        tailOpts,
      );
      if (segWaitSum > 1e-9) {
        s += `${pad}self.wait(${segWaitSum.toFixed(4)})\n`;
      }
    } else {
      const expr = textLineWriteFadePlayExpr(
        varName,
        item,
        animOnly,
        recorded.runTime,
      );
      s += `${pad}self.play(${expr})\n`;
      s += appendAudioTailAfterLeafPlayback(
        pad,
        recorded,
        item,
        itemsMap!,
        audioItems,
        tailOpts,
      );
    }
  } else {
    if (transformPlayInner) {
      s += `${pad}${transformPlayInner.replace('__RUN__', String(runDur))}`;
      if (segWaitSum > 1e-9) {
        s += `${pad}self.wait(${segWaitSum.toFixed(4)})\n`;
      }
    } else {
      const expr = textLineWriteFadePlayExpr(varName, item, animOnly, null);
      s += `${pad}self.play(${expr})\n`;
    }
  }

  return s;
}
