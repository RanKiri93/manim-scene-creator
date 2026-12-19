import type {
  AudioTrackItem,
  ExitAnimStyle,
  ExitAnimationItem,
  BlinkAnimationItem,
  BlinkTargetSpec,
  FrameDef,
  GraphAreaItem,
  GraphDotItem,
  ImageItem,
  ItemId,
  SceneItem,
  ShapeItem,
  SurroundingRectItem,
  TextLineItem,
  TargetAnimationItem,
  TargetAnimationTargetSpec,
} from '@/types/scene';
import { resolveGraphDotPosition, type GraphMotionResult } from '@/lib/graphMotion';
import { manimSmooth } from '@/lib/axesCreatePlan';
import { isVisibleAtSceneStartItem } from '@/types/scene';
import { transformSourceIds } from '@/lib/transformMapping';
import {
  effectiveStart,
  segmentWaitTotal,
  textLineAnimOnlyDuration,
} from '@/lib/time';
import { getSegmentAnimSec } from '@/lib/segmentAnimDurations';
import {
  resolveRecordedPlayback,
  type ExportLeafWithAudio,
} from '@/codegen/lineCodegen';
import {
  resolveTextBlinkPieces,
  textBlinkUsesWholeObjectScale,
} from '@/lib/blinkTextTargets';
import { canBeTargetAnimationTarget } from '@/lib/time';
import {
  cameraPoseAtTime,
  cameraPoseFromSchedule,
  type CameraSchedule,
} from '@/lib/camera';

export interface TextSegmentPreviewState {
  index: number;
  /** Raw linear timing progress (segment start/end times and waits unchanged). */
  progress: number;
  /**
   * Visual progress for canvas rendering only, paced like the export: `FadeIn` eases with
   * Manim `smooth` (`manimSmoothProgress`), `Write` is linear in Manim (its default
   * `rate_func`), so it equals `progress`. Timing stays aligned with export either way.
   */
  visualProgress: number;
  opacity: number;
  visible: boolean;
}

export interface TextTransformPreviewState {
  source: TextLineItem;
  target: TextLineItem;
  /** Raw linear timing progress (active window unchanged). */
  progress: number;
  /** Eased visual progress for canvas rendering only (see above). */
  visualProgress: number;
}

export interface ExitPreviewState {
  clip: ExitAnimationItem;
  style: ExitAnimStyle;
  progress: number;
  opacity: number;
  scale: number;
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

function positiveDuration(sec: number): number {
  return Number.isFinite(sec) && sec > 0 ? sec : 0.01;
}

/**
 * Visual-only easing: Manim's `smooth` rate function exactly (`manimSmooth`, sigmoid with
 * inflection 10), the default of `Animation` and so of `FadeIn`, `Create`, `Transform` and
 * `ReplacementTransform` when export passes no explicit `rate_func`. Not for `Write`, whose
 * default is `linear` in Manim 0.20.1 (`creation.py`), see `textIntroSegmentStates`.
 *
 * This must never feed timing math (`previewRunTime`, segment windows,
 * `sequentialAnimSecondsForLeaf`): it only reshapes how far the canvas has
 * drawn/faded/morphed within an already-timed segment.
 */
export function manimSmoothProgress(p: number): number {
  return manimSmooth(clamp01(p));
}

export function cameraOffsetAtTime(
  time: number,
  items: Map<ItemId, SceneItem>,
  frames: readonly FrameDef[],
  startFrameId: ItemId,
): { x: number; y: number } {
  const pose = cameraPoseAtTime(time, items, frames, startFrameId);
  return { x: pose.x, y: pose.y };
}

export function cameraPosePreviewAtTime(
  time: number,
  items: Map<ItemId, SceneItem>,
  frames: readonly FrameDef[],
  startFrameId: ItemId,
  excludedIds?: ReadonlySet<ItemId>,
) {
  return cameraPoseAtTime(time, items, frames, startFrameId, excludedIds);
}

export function cameraPosePreviewFromSchedule(time: number, schedule: CameraSchedule) {
  return cameraPoseFromSchedule(time, schedule);
}

function isExportLeafWithAudio(item: SceneItem): item is ExportLeafWithAudio {
  return (
    item.kind === 'textLine' ||
    item.kind === 'axes' ||
    item.kind === 'graphPlot' ||
    item.kind === 'graphCurve' ||
    item.kind === 'graphDot' ||
    item.kind === 'graphField' ||
    item.kind === 'graphFunctionSeries' ||
    item.kind === 'graphPointSequence' ||
    item.kind === 'graphArea' ||
    item.kind === 'shape' ||
    item.kind === 'image' ||
    item.kind === 'matrix'
  );
}

export function previewRunTime(
  item: SceneItem,
  items: Map<ItemId, SceneItem>,
  audioItems?: AudioTrackItem[],
): number {
  if (isExportLeafWithAudio(item)) {
    const recorded = resolveRecordedPlayback(item, items, audioItems);
    if (recorded) return positiveDuration(recorded.runTime);
  }
  if (item.kind === 'textLine') {
    return positiveDuration(textLineAnimOnlyDuration(item, items));
  }
  if ('duration' in item) {
    return positiveDuration(item.duration);
  }
  return 0.01;
}

function textSegmentDurationsForPreview(
  item: TextLineItem,
  items: Map<ItemId, SceneItem>,
  audioItems?: AudioTrackItem[],
): number[] {
  const baseAnimOnly = textLineAnimOnlyDuration(item, items);
  const raw = getSegmentAnimSec(item.segments, baseAnimOnly);
  const recorded = resolveRecordedPlayback(item, items, audioItems);
  if (!recorded) return raw;
  const denom = baseAnimOnly > 1e-12 ? baseAnimOnly : 1;
  return raw.map((sec) => (recorded.runTime * sec) / denom);
}

export function textIntroSegmentStates(
  item: TextLineItem,
  time: number,
  items: Map<ItemId, SceneItem>,
  audioItems?: AudioTrackItem[],
): TextSegmentPreviewState[] {
  const t0 = effectiveStart(item, items);
  if (isVisibleAtSceneStartItem(item) && time >= t0) {
    const n = item.segments.length;
    if (n === 0) {
      return [{ index: 0, progress: 1, visualProgress: 1, opacity: 1, visible: true }];
    }
    return item.segments.map((_, i) => ({
      index: i,
      progress: 1,
      visualProgress: 1,
      opacity: 1,
      visible: true,
    }));
  }
  const n = item.segments.length;
  // Export: `FadeIn` (Manim `smooth`) or `Write` (Manim default `rate_func=linear`).
  const fade = (item.animStyle ?? 'write') === 'fade_in';
  const pace = (p: number) => (fade ? manimSmoothProgress(p) : clamp01(p));
  if (n === 0) {
    const p = clamp01((time - effectiveStart(item, items)) / previewRunTime(item, items, audioItems));
    return [{ index: 0, progress: p, visualProgress: pace(p), opacity: pace(p), visible: p > 0 }];
  }

  const localT = time - effectiveStart(item, items);
  const animSecs = textSegmentDurationsForPreview(item, items, audioItems);
  const out: TextSegmentPreviewState[] = [];
  let cursor = 0;
  for (let i = 0; i < n; i++) {
    const anim = positiveDuration(animSecs[i] ?? 0);
    let progress = 0;
    if (localT >= cursor + anim) {
      progress = 1;
    } else if (localT >= cursor) {
      progress = clamp01((localT - cursor) / anim);
    }
    const visualProgress = pace(progress);
    out.push({
      index: i,
      progress,
      visualProgress,
      opacity: fade ? visualProgress : progress > 0 ? 1 : 0,
      visible: progress > 0,
    });
    cursor += anim + Math.max(0, item.segments[i]?.waitAfterSec ?? 0);
  }
  return out;
}

export function textIntroFinished(
  item: TextLineItem,
  time: number,
  items: Map<ItemId, SceneItem>,
  audioItems?: AudioTrackItem[],
): boolean {
  const t0 = effectiveStart(item, items);
  if (isVisibleAtSceneStartItem(item) && time >= t0) return true;
  const animOnly = previewRunTime(item, items, audioItems);
  return time >= t0 + animOnly + segmentWaitTotal(item.segments);
}

/**
 * Intro opacity multiplier `[0, 1]` for the Konva image preview.
 *
 * Mirrors export `FadeIn(image_N, run_time=item.duration)`: linear progress over
 * `previewRunTime` (the image `duration`), reshaped by `manimSmoothProgress` to
 * match Manim's default eased pacing. `0` before `effectiveStart`, `1` once the
 * intro window ends or for `visibleAtSceneStart` items. The item's own
 * `opacity` stays out — callers multiply `clampImageOpacity(item.opacity)` by
 * this so the user-controlled final opacity remains the source of truth.
 */
export function imageIntroOpacity(
  item: ImageItem,
  time: number,
  items: Map<ItemId, SceneItem>,
  audioItems?: AudioTrackItem[],
): number {
  return fadeInIntroOpacity(item, time, items, audioItems);
}

/**
 * Graph dot intro: export fades the dot, coordinates and guides in and writes the label as
 * one group over the clip's run time (`graphDotIntroParts`); the preview fades the whole group.
 */
export function graphDotIntroOpacity(
  item: GraphDotItem,
  time: number,
  items: Map<ItemId, SceneItem>,
  audioItems?: AudioTrackItem[],
): number {
  return fadeInIntroOpacity(item, time, items, audioItems);
}

/**
 * Graph-area entrance progress (0–1, Manim `smooth`) over the clip's run time: the fade-in
 * opacity, or how far a sweep / rise has got (`areaRevealWindow`).
 */
export function graphAreaIntroProgress(
  item: GraphAreaItem,
  time: number,
  items: Map<ItemId, SceneItem>,
  audioItems?: AudioTrackItem[],
): number {
  return fadeInIntroOpacity(item, time, items, audioItems);
}

/**
 * Shape entrance at `time`. Export plays `FadeIn(shape)` or `Create(shape)` over the clip's run
 * time (`generateShapePlay`): a fade gives a Manim-smooth `opacity`; a create gives the linear
 * `createProgress` that `shapeCreateFrame` eases per part, like Manim's lagged `Create`.
 */
export function shapeIntroPreview(
  item: ShapeItem,
  time: number,
  items: Map<ItemId, SceneItem>,
  audioItems?: AudioTrackItem[],
): IntroPreview {
  return introPreview(item.introStyle, introLinearProgress(item, time, items, previewRunTime(item, items, audioItems)));
}

/**
 * Surrounding-rectangle entrance at `time`: export plays `FadeIn(rect)` or `Create(rect)` over
 * its `runTime` (`generateSurroundingRectPlay`), shown like a shape's ({@link shapeIntroPreview}).
 */
export function surroundIntroPreview(
  item: SurroundingRectItem,
  time: number,
  items: Map<ItemId, SceneItem>,
): IntroPreview {
  return introPreview(item.introStyle, introLinearProgress(item, time, items, Math.max(0.05, item.runTime)));
}

/** Entrance state: `opacity` for a fade, linear `createProgress` (0–1) for a create. */
export interface IntroPreview {
  opacity: number;
  createProgress: number;
}

function introPreview(style: 'create' | 'fade_in', p: number): IntroPreview {
  return style === 'fade_in' ? { opacity: manimSmoothProgress(p), createProgress: 1 } : { opacity: 1, createProgress: p };
}

/** Manim-smooth `FadeIn` opacity over the item's preview run time (`previewRunTime`). */
function fadeInIntroOpacity(
  item: ImageItem | GraphDotItem | GraphAreaItem,
  time: number,
  items: Map<ItemId, SceneItem>,
  audioItems?: AudioTrackItem[],
): number {
  return manimSmoothProgress(introLinearProgress(item, time, items, previewRunTime(item, items, audioItems)));
}

/**
 * Linear progress `[0, 1]` of an item's entrance over its run time `dur`: `0` before
 * `effectiveStart`, `1` once the run time ends or for `visibleAtSceneStart` items.
 */
function introLinearProgress(
  item: ImageItem | GraphDotItem | GraphAreaItem | ShapeItem | SurroundingRectItem,
  time: number,
  items: Map<ItemId, SceneItem>,
  dur: number,
): number {
  const t0 = effectiveStart(item, items);
  if (time < t0) return 0;
  if (isVisibleAtSceneStartItem(item)) return 1;
  if (!(dur > 0) || !Number.isFinite(dur)) return 1;
  if (time >= t0 + dur) return 1;
  return (time - t0) / dur;
}

export function activeTextTransformForLine(
  line: TextLineItem,
  time: number,
  items: Map<ItemId, SceneItem>,
  audioItems?: AudioTrackItem[],
): TextTransformPreviewState | null {
  let best: TextTransformPreviewState | null = null;
  let bestStart = -Infinity;
  for (const it of items.values()) {
    if (it.kind !== 'textLine') continue;
    if (it.animStyle !== 'transform') continue;
    const sourceIds = it.transformConfig ? transformSourceIds(it.transformConfig) : [];
    if (!sourceIds.includes(line.id) && it.id !== line.id) continue;
    const sourceId = sourceIds[0];
    const source = sourceId ? items.get(sourceId) : null;
    if (!source || source.kind !== 'textLine') continue;
    const start = effectiveStart(it, items);
    const dur = previewRunTime(it, items, audioItems);
    if (time < start || time >= start + dur) continue;
    if (start < bestStart) continue;
    bestStart = start;
    const progress = clamp01((time - start) / dur);
    best = {
      source,
      target: it,
      progress,
      visualProgress: manimSmoothProgress(progress),
    };
  }
  return best;
}

export function exitPreviewForTarget(
  targetId: ItemId,
  time: number,
  items: Map<ItemId, SceneItem>,
): ExitPreviewState | null {
  let best: ExitPreviewState | null = null;
  let bestStart = -Infinity;
  for (const it of items.values()) {
    if (it.kind !== 'exit_animation') continue;
    if (time < it.startTime || time >= it.startTime + positiveDuration(it.duration)) continue;
    const spec = it.targets.find(
      (row) => row.targetId === targetId && row.animStyle !== 'none',
    );
    if (!spec) continue;
    if (it.startTime < bestStart) continue;
    bestStart = it.startTime;
    // Linear time progress (`uncreateAsUndraw` needs it linear); opacity / scale are eased as
    // the export plays them, none with an explicit rate_func: `FadeOut` and `ShrinkToCenter`
    // (a Transform) use Manim `smooth`; `Uncreate` sets `reverse_rate_function=True`, so what
    // is left is `smooth(1 - alpha)`.
    const progress = clamp01((time - it.startTime) / positiveDuration(it.duration));
    const gone = manimSmoothProgress(progress);
    const uncreateLeft = manimSmooth(1 - progress);
    const opacity =
      spec.animStyle === 'fade_out'
        ? 1 - gone
        : spec.animStyle === 'uncreate'
          ? uncreateLeft
          : progress >= 0.98
            ? 0
            : 1;
    const scale =
      spec.animStyle === 'shrink_to_center'
        ? Math.max(0.001, 1 - gone)
        : spec.animStyle === 'uncreate'
          ? Math.max(0.001, uncreateLeft)
          : 1;
    best = {
      clip: it,
      style: spec.animStyle,
      progress,
      opacity,
      scale,
    };
  }
  return best;
}

/**
 * Uncreate on an object the canvas can draw partially (shapes, plots, curves): export plays
 * `Uncreate` = `Create` backwards, so instead of the generic fade + shrink the object is un-drawn.
 * Returns the exit for the wrapper without fade/shrink, and the linear drawn fraction to use as
 * the object's create progress (`undefined` when this is not an Uncreate). Linear on purpose: the
 * create frame eases each member with `smooth`, so a one-member object draws `smooth(1 - alpha)`,
 * which is exactly Manim's `Uncreate` (`reverse_rate_function=True`).
 */
export function uncreateAsUndraw(exit: ExitPreviewState | null): {
  exit: ExitPreviewState | null;
  drawn: number | undefined;
} {
  if (!exit || exit.style !== 'uncreate') return { exit, drawn: undefined };
  return { exit: { ...exit, opacity: 1, scale: 1 }, drawn: 1 - exit.progress };
}

function blinkEnvelopeAtTime(clip: BlinkAnimationItem, time: number): number {
  const dur = positiveDuration(clip.duration);
  if (time < clip.startTime || time >= clip.startTime + dur) return 0;
  const local = time - clip.startTime;
  const reps = Math.max(1, Math.round(clip.repetitions) || 1);
  const cycleLen = dur / reps;
  const u = (local % cycleLen) / cycleLen;
  return blinkEnvelope(u);
}

/**
 * Blink strength (0–1) at position `u` (0–1) in one there-and-back cycle. Export plays each half
 * as its own equal-length step with no rate_func (`.animate.scale/set_color` or `ApplyFunction`;
 * `formatBlinkClipPlay`, `buildBlinkConcurrentSuccessionInner`), so each half is Manim `smooth`:
 * up as `smooth(2u)`, back (`scale(1/sf)`, original colour) as `1 - smooth(2u - 1)`.
 */
export function blinkEnvelope(u: number): number {
  const v = clamp01(u);
  return v < 0.5 ? manimSmooth(2 * v) : 1 - manimSmooth(2 * v - 1);
}

function resolvedBlinkSf(row: BlinkTargetSpec): number {
  const s = row.scaleFactor;
  if (typeof s === 'number' && Number.isFinite(s) && s > 1e-6) return s;
  return 1.15;
}

function resolvedBlinkHex(row: BlinkTargetSpec): string {
  const h = row.blinkColor?.trim();
  return h || '#fbbf24';
}

export interface BlinkPreviewState {
  clip: BlinkAnimationItem;
  row: BlinkTargetSpec;
  envelope: number;
  /** Multiply with exit/other scale. */
  scaleMultiplier: number;
  /** 0..1 lerp toward blinkColor for flat colors (shapes / simple strokes). */
  colorMix: number;
  blinkColor: string;
  /** For text lines: blink tint only these segment indices; `null` = all segments. */
  textSegmentIndices: Set<number> | null;
  /** Manim math subobjects (`line[seg][child]`) to tint; skips full-segment tint for those segments. */
  textMathChildHighlights: { segmentIndex: number; childIndex: number }[] | null;
  /**
   * When false, canvas should apply blink scale inside the text preview (piecewise) instead of
   * scaling the whole line node.
   */
  applyOuterBlinkScale: boolean;
}

export function blinkPreviewForTarget(
  targetId: ItemId,
  time: number,
  items: Map<ItemId, SceneItem>,
): BlinkPreviewState | null {
  let best: BlinkPreviewState | null = null;
  let bestStart = -Infinity;
  for (const it of items.values()) {
    if (it.kind !== 'blink_animation') continue;
    if (it.targets.length === 0) continue;
    const row = it.targets.find((r) => r.targetId === targetId);
    if (!row) continue;
    const dur = positiveDuration(it.duration);
    if (time < it.startTime || time >= it.startTime + dur) continue;
    if (it.startTime < bestStart) continue;
    const env = blinkEnvelopeAtTime(it, time);
    const mode = row.mode;
    const sf = resolvedBlinkSf(row);
    const bc = resolvedBlinkHex(row);
    let scaleMul = 1;
    let colorMix = 0;
    if (mode === 'scale') {
      scaleMul = 1 + (sf - 1) * env;
    }
    if (mode === 'color') {
      colorMix = env;
    }

    const tgt = items.get(targetId);
    let textSegmentIndices: Set<number> | null = null;
    let textMathChildHighlights: {
      segmentIndex: number;
      childIndex: number;
    }[] | null = null;
    let applyOuterBlinkScale = true;

    if (tgt?.kind === 'textLine') {
      const line = tgt;
      const rawSeg = row.segmentIndices?.filter(
        (i) => Number.isInteger(i) && i >= 0 && i < line.segments.length,
      );
      textSegmentIndices =
        rawSeg != null && rawSeg.length > 0 ? new Set(rawSeg) : null;

      const childHits: { segmentIndex: number; childIndex: number }[] = [];
      for (const p of resolveTextBlinkPieces(line, row)) {
        if (!p.whole) {
          for (const c of p.childIndices) {
            childHits.push({ segmentIndex: p.segmentIndex, childIndex: c });
          }
        }
      }
      textMathChildHighlights = childHits.length > 0 ? childHits : null;

      const usesSc = mode === 'scale';
      applyOuterBlinkScale = !usesSc || textBlinkUsesWholeObjectScale(line, row);
    }

    bestStart = it.startTime;
    best = {
      clip: it,
      row,
      envelope: env,
      scaleMultiplier: scaleMul,
      colorMix,
      blinkColor: bc,
      textSegmentIndices,
      textMathChildHighlights,
      applyOuterBlinkScale,
    };
  }
  return best;
}

function resolvedTaScale(sf: TargetAnimationTargetSpec): number {
  const s = sf.scaleFactor;
  if (typeof s === 'number' && Number.isFinite(s) && s > 1e-9) return s;
  return 1.15;
}

function resolvedTaHex(sf: TargetAnimationTargetSpec): string {
  const h = sf.color?.trim();
  return h && /^#[0-9a-fA-F]{6}$/.test(h) ? h : '#38bdf8';
}

function interpolatePathOffset(
  pts: TargetAnimationTargetSpec['pathPoints'],
  u: number,
): { x: number; y: number } | null {
  if (!pts || pts.length < 2) return null;
  const t = clamp01(u);
  let total = 0;
  const lens: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    lens.push(len);
    total += len;
  }
  if (total <= 1e-9) {
    const last = pts[pts.length - 1]!;
    const first = pts[0]!;
    return { x: last.x - first.x, y: last.y - first.y };
  }
  let remain = t * total;
  const first = pts[0]!;
  for (let i = 1; i < pts.length; i++) {
    const segLen = lens[i - 1] ?? 0;
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (remain <= segLen || i === pts.length - 1) {
      const local = segLen > 1e-9 ? remain / segLen : 1;
      return {
        x: a.x + (b.x - a.x) * local - first.x,
        y: a.y + (b.y - a.y) * local - first.y,
      };
    }
    remain -= segLen;
  }
  const last = pts[pts.length - 1]!;
  return { x: last.x - first.x, y: last.y - first.y };
}

function evalParametricPathExpr(expr: string, t: number): number | null {
  const src = expr.trim() || '0';
  try {
    const v = new Function('t', `"use strict"; return (${src});`)(t);
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

function parametricPathOffset(
  row: TargetAnimationTargetSpec,
  u: number,
): { x: number; y: number } | null {
  const p = row.parametricPath;
  if (!p) return null;
  const t0 = Number.isFinite(p.tMin) ? p.tMin : 0;
  const t1 = Number.isFinite(p.tMax) ? p.tMax : 1;
  const t = t0 + clamp01(u) * (t1 - t0);
  const x0 = evalParametricPathExpr(p.jsXExpr, t0);
  const y0 = evalParametricPathExpr(p.jsYExpr, t0);
  const x = evalParametricPathExpr(p.jsXExpr, t);
  const y = evalParametricPathExpr(p.jsYExpr, t);
  if (x0 == null || y0 == null || x == null || y == null) return null;
  return { x: x - x0, y: y - y0 };
}

export interface TargetAnimPreviewAccum {
  dx: number;
  dy: number;
  scaleMul: number;
  rotDeg: number;
  /** When set, preview uses this stroke/line color (after finished color animations). */
  strokeReplaceHex?: string;
  /** In-progress color morph toward this hex (`t` ∈ [0,1]). */
  colorLerpTo?: string;
  colorLerpT?: number;
}

/** Graph-dot position source shared by canvas rendering and timeline scrubbing. */
export function graphFollowPreviewPosition(targetId: ItemId, time: number, items: Map<ItemId, SceneItem>): GraphMotionResult | null {
  const target = items.get(targetId);
  if (!target || target.kind !== 'graphDot') return null;
  return resolveGraphDotPosition({ dot: target, items: [...items.values()], time });
}

export function targetAnimPreviewAccum(
  targetId: ItemId,
  time: number,
  items: Map<ItemId, SceneItem>,
): TargetAnimPreviewAccum {
  const clips = [...items.values()]
    .filter((it): it is TargetAnimationItem => it.kind === 'target_animation')
    .filter((c) => c.targets.some((r) => r.targetId === targetId))
    .sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id));

  let dx = 0;
  let dy = 0;
  let scaleMul = 1;
  let rotDeg = 0;
  let strokeReplaceHex: string | undefined;
  let colorLerpTo: string | undefined;
  let colorLerpT = 0;

  for (const clip of clips) {
    const row = clip.targets.find((r) => r.targetId === targetId);
    if (!row) continue;
    const tgt = items.get(targetId);
    if (!tgt || !canBeTargetAnimationTarget(tgt, clip.mode)) continue;

    const dur = positiveDuration(clip.duration);
    const t0 = clip.startTime;
    const tEnd = t0 + dur;
    if (time < t0) continue;

    // Export plays these clips with no rate_func, so Manim `smooth`: move / rotate / scale /
    // colour through `.animate` (or `ApplyFunction`), path through `MoveAlongPath` (also inside
    // the linear `_DelayedPathGroup`, whose inner MoveAlongPath applies its own smooth).
    const u = time >= tEnd ? 1 : manimSmoothProgress(clamp01((time - t0) / dur));

    switch (clip.mode) {
      case 'scale': {
        const sf = resolvedTaScale(row);
        scaleMul *= 1 + u * (sf - 1);
        break;
      }
      case 'move': {
        const mdx = row.dx ?? 0;
        const mdy = row.dy ?? 0;
        dx += u * mdx;
        dy += u * mdy;
        break;
      }
      case 'path': {
        const off =
          row.pathKind === 'parametric'
            ? parametricPathOffset(row, u)
            : interpolatePathOffset(row.pathPoints, u);
        if (off) {
          dx += off.x;
          dy += off.y;
        }
        break;
      }
      case 'rotate': {
        rotDeg += u * (row.angleDeg ?? 0);
        break;
      }
      case 'color': {
        const h = resolvedTaHex(row);
        if (time >= tEnd) {
          strokeReplaceHex = h;
          colorLerpTo = undefined;
          colorLerpT = 0;
        } else {
          colorLerpTo = h;
          colorLerpT = u;
        }
        break;
      }
      default:
        break;
    }
  }

  const out: TargetAnimPreviewAccum = {
    dx,
    dy,
    scaleMul,
    rotDeg,
  };
  if (strokeReplaceHex) out.strokeReplaceHex = strokeReplaceHex;
  if (colorLerpTo != null && colorLerpT > 1e-6) {
    out.colorLerpTo = colorLerpTo;
    out.colorLerpT = colorLerpT;
  }
  return out;
}

function parseHexColor(hex: string): { r: number; g: number; b: number } | null {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/** Linear RGB lerp between two #RRGGBB colors. */
export function lerpHexColor(from: string, to: string, t: number): string {
  const x = clamp01(t);
  const a = parseHexColor(from) ?? { r: 255, g: 255, b: 255 };
  const b = parseHexColor(to) ?? { r: 251, g: 191, b: 36 };
  const r = Math.round(a.r + (b.r - a.r) * x);
  const gch = Math.round(a.g + (b.g - a.g) * x);
  const bl = Math.round(a.b + (b.b - a.b) * x);
  const h = (n: number) => n.toString(16).padStart(2, '0');
  return `#${h(r)}${h(gch)}${h(bl)}`;
}

/**
 * A stroke or fill colour after colour blinks, then finished and running colour target clips, at
 * `time` (export: `.set_color` on the object). `undefined` when nothing changes it.
 */
export function effectColorOverride(
  id: ItemId,
  base: string,
  time: number,
  items: Map<ItemId, SceneItem>,
): string | undefined {
  const blink = blinkPreviewForTarget(id, time, items);
  const ta = targetAnimPreviewAccum(id, time, items);
  const byBlink = blink != null && blink.row.mode === 'color' && blink.colorMix > 0;
  const byTa = Boolean(ta.strokeReplaceHex) || Boolean(ta.colorLerpTo && (ta.colorLerpT ?? 0) > 1e-6);
  if (!byBlink && !byTa) return undefined;
  let c = base;
  if (byBlink) c = lerpHexColor(c, blink!.blinkColor, blink!.colorMix);
  if (ta.strokeReplaceHex) c = ta.strokeReplaceHex;
  if (ta.colorLerpTo != null && (ta.colorLerpT ?? 0) > 1e-6) c = lerpHexColor(c, ta.colorLerpTo, ta.colorLerpT!);
  return c;
}

/** `base` after colour blinks and colour target clips at `time`. */
export function effectColor(id: ItemId, base: string, time: number, items: Map<ItemId, SceneItem>): string {
  return effectColorOverride(id, base, time, items) ?? base;
}

/**
 * Scale about the object's own centre at `time` from scale target clips and a scale blink
 * (export: `.scale(...)` on the object, which scales about its centre).
 */
export function effectScale(id: ItemId, time: number, items: Map<ItemId, SceneItem>): number {
  const blink = blinkPreviewForTarget(id, time, items);
  const blinkScale = blink && blink.row.mode === 'scale' ? blink.scaleMultiplier : 1;
  return targetAnimPreviewAccum(id, time, items).scaleMul * blinkScale;
}
