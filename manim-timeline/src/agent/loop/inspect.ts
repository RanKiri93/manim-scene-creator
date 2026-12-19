import type { GraphFunctionSeriesItem, ItemId, SceneItem, SurroundingRectItem, TextLineItem } from '@/types/scene';
import { surroundPreviewBBoxManim } from '@/lib/surroundCanvasPreview';
import { functionSeriesChildStartOffset, functionSeriesIndices, resolveFunctionSeriesN } from '@/types/scene';
import { FRAME_H, FRAME_W } from '@/lib/constants';
import { cameraPoseAtTime } from '@/lib/camera';
import { frameCenterById } from '@/lib/frameGrid';
import { resolveGraphDotPosition } from '@/lib/graphMotion';
import { getItemBBox, resolvePosition } from '@/lib/resolvePosition';
import { axesGraphToWorld, isAngleMark, isConnectorShape, resolveAngleMark, resolveConnectorEndpoints } from '@/lib/shapeAnchors';
import { buildGraphAnnotationLayout } from '@/lib/graphAnnotationLayout';
import { liveValueParameter, liveValueSlope } from '@/lib/graphLiveValue';
import { functionSeriesIndexAt } from '@/lib/functionSeriesPreview';
import { graphDotTrail } from '@/lib/graphDotTrail';
import { riemannPhase } from '@/lib/riemann';
import { effectiveEnd, effectiveStart } from '@/lib/time';
import { isTransformSourceHiddenAt } from '@/lib/clipWindows';
import { transformSourceIds } from '@/lib/transformMapping';
import { targetAnimPreviewAccum } from '@/lib/visualPlaybackPreview';
import { itemClipDisplayName } from '@/lib/itemDisplayName';
import { computeSceneDurationSec } from '@/codegen/manimExporter';
import type { DraftSession } from './draft';
import { actionItemId } from '../types';
import { areaFacts, fieldFacts } from '../graphRegions';
import { transformFacts } from '../textTransforms';
import { narrationWords, wordsDuring, type SpokenWord } from '../narration';
import { isMatrixStepClip, matrixStates } from '@/lib/matrixSteps';
import { isPinnedToScreen, screenPinMapping } from '@/lib/screenPins';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const pt = (p: { x: number; y: number }) => [r3(p.x), r3(p.y)];

const CLIP_KINDS = new Set(['exit_animation', 'blink_animation', 'target_animation', 'camera_move']);

/** Text lines that morph out of `lineId` (animStyle "transform" with it as a source). */
function morphTargets(lineId: ItemId, scene: Map<ItemId, SceneItem>): ItemId[] {
  const out: ItemId[] = [];
  for (const it of scene.values()) {
    if (it.kind === 'textLine' && it.animStyle === 'transform' && it.transformConfig && transformSourceIds(it.transformConfig).includes(lineId)) {
      out.push(it.id);
    }
  }
  return out;
}

interface Rect {
  left: number;
  right: number;
  bottom: number;
  top: number;
}

/** What the camera shows at `time` (world units), or null without a start frame. */
function cameraRect(session: DraftSession, scene: Map<ItemId, SceneItem>, time: number): Rect | null {
  const { startFrameId } = session.base;
  const frames = session.frames();
  if (!startFrameId) return null;
  const pose = cameraPoseAtTime(time, scene, frames, startFrameId);
  const h = (pose.width * FRAME_H) / FRAME_W;
  return { left: pose.x - pose.width / 2, right: pose.x + pose.width / 2, bottom: pose.y - h / 2, top: pose.y + h / 2 };
}

/**
 * Where a positioned item is drawn at `time` (world centre and size). A screen-pinned item keeps
 * its place on screen relative to its home frame, so it moves and scales with the camera, as on
 * the canvas and in the export.
 */
function placedBox(
  item: SceneItem,
  scene: Map<ItemId, SceneItem>,
  session: DraftSession,
  time: number,
): { world: { x: number; y: number }; w: number; h: number; pinned: boolean } {
  const { startFrameId } = session.base;
  const frames = session.frames();
  const center = resolvePosition(item, scene);
  const fc = frameCenterById(frames, ('frameId' in item ? item.frameId : undefined) ?? startFrameId);
  const ta = targetAnimPreviewAccum(item.id, time, scene);
  const box = getItemBBox(item);
  let world = { x: center.x + fc.x + ta.dx, y: center.y + fc.y + ta.dy };
  let w = box.w * ta.scaleMul;
  let h = box.h * ta.scaleMul;
  if (!startFrameId || !isPinnedToScreen(item, scene)) return { world, w, h, pinned: false };
  // Home = the item's own frame (fc above), as on the canvas.
  const m = screenPinMapping(fc, cameraPoseAtTime(time, scene, frames, startFrameId));
  world = { x: m.scale * world.x + m.dx, y: m.scale * world.y + m.dy };
  w *= m.scale;
  h *= m.scale;
  return { world, w, h, pinned: true };
}

/**
 * Whether inspect can report where a screen-pinned summary box is drawn: every target a whole
 * text line (no segment or matrix highlight), on one frame. `missing` lists targets without a
 * measured size (their bounds would be placeholders).
 */
function pinnedSummaryBox(
  item: SurroundingRectItem,
  scene: Map<ItemId, SceneItem>,
  startFrameId: ItemId | null,
): { lines: TextLineItem[]; missing: ItemId[] } | null {
  if (!isPinnedToScreen(item, scene)) return null;
  if (item.segmentIndices?.length || item.cells?.length || item.mark === 'strike') return null;
  const lines = item.targetIds.map((id) => scene.get(id));
  if (!lines.every((t): t is TextLineItem => t?.kind === 'textLine')) return null;
  const frameOf = (t: TextLineItem) => t.frameId ?? startFrameId;
  if (new Set(lines.map(frameOf)).size !== 1) return null;
  return { lines, missing: lines.filter((t) => !t.measure).map((t) => t.id) };
}

/**
 * Where a measured, screen-pinned summary box is drawn at `time`, padding included, mirroring the
 * canvas: the union of its targets' ink boxes plus `buff` (`surroundPreviewBBoxManim`), shifted by
 * the first target's frame and the box's own moves, then mapped through the pin for the camera
 * there (both edges, so a zoom scales the padding too). Null when the box is not drawn then.
 */
function pinnedSummaryBounds(
  item: SurroundingRectItem,
  first: TextLineItem,
  scene: Map<ItemId, SceneItem>,
  session: DraftSession,
  time: number,
): Rect | null {
  const { startFrameId } = session.base;
  if (!startFrameId) return null;
  const local = surroundPreviewBBoxManim(item, scene, time, new Set());
  if (!local) return null;
  const frames = session.frames();
  const fc = frameCenterById(frames, first.frameId ?? startFrameId);
  const ta = targetAnimPreviewAccum(item.id, time, scene);
  const m = screenPinMapping(fc, cameraPoseAtTime(time, scene, frames, startFrameId));
  const x = (v: number) => m.scale * (v + fc.x + ta.dx) + m.dx;
  const y = (v: number) => m.scale * (v + fc.y + ta.dy) + m.dy;
  return { left: x(local.left), right: x(local.right), bottom: y(local.bottom), top: y(local.top) };
}

function rectOf(center: { x: number; y: number }, w: number, h: number): Rect {
  return { left: center.x - w / 2, right: center.x + w / 2, bottom: center.y - h / 2, top: center.y + h / 2 };
}

/** Sides of `inner` that stick out of `outer` (empty when it fits; 0.02 units of slack). */
function outsideSides(inner: Rect, outer: Rect): string[] {
  const eps = 0.02;
  const out: string[] = [];
  if (inner.left < outer.left - eps) out.push('left');
  if (inner.right > outer.right + eps) out.push('right');
  if (inner.top > outer.top + eps) out.push('top');
  if (inner.bottom < outer.bottom - eps) out.push('bottom');
  return out;
}

/** Segment list of a text line with the indices blink / surround / styling use (line[i]). */
function segmentFacts(item: TextLineItem): Record<string, unknown>[] {
  return item.segments.map((seg, i) => ({
    i,
    text: seg.text,
    ...(seg.isMath ? { math: true } : {}),
    color: seg.color,
    ...(seg.bold ? { bold: true } : {}),
    ...(seg.italic ? { italic: true } : {}),
  }));
}

interface CurveWindow {
  n: number;
  from: number;
  to: number;
}

/** When each curve of a function series animates (scene seconds). */
function seriesSchedule(item: GraphFunctionSeriesItem, start: number): CurveWindow[] {
  return functionSeriesIndices(item).map((n) => {
    const from = start + functionSeriesChildStartOffset(item, n);
    return { n, from: r3(from), to: r3(from + Math.max(0, resolveFunctionSeriesN(item, n).animDuration)) };
  });
}

/** Which curves of a series show at `time`: replacement shows one (or a morph), accumulation all drawn so far. */
function seriesShowing(item: GraphFunctionSeriesItem, schedule: CurveWindow[], time: number): (number | string)[] {
  const begun = schedule.filter((c) => time >= c.from);
  if (!begun.length) return [];
  if (item.mode !== 'replacement') return begun.map((c) => (time < c.to ? `${c.n} (drawing)` : c.n));
  const last = begun[begun.length - 1]!;
  if (time >= last.to) return [last.n];
  return begun.length > 1 ? [`${begun[begun.length - 2]!.n}→${last.n} (morphing)`] : [`${last.n} (drawing)`];
}

/** Default times: request time, plus the start, middle and end of every draft-touched clip. */
function defaultTimes(session: DraftSession, scene: Map<ItemId, SceneItem>): number[] {
  const times = new Set<number>([r3(session.base.currentTimeSec)]);
  for (const action of session.actions) {
    const id = action.action === 'DELETE' ? null : actionItemId(action);
    const item = id == null ? undefined : scene.get(id);
    if (!item) continue;
    const start = item.startTime;
    const duration = 'duration' in item ? item.duration : 'runTime' in item ? item.runTime : 0;
    times.add(r3(start));
    times.add(r3(start + duration / 2));
    times.add(r3(start + duration));
  }
  return [...times].sort((a, b) => a - b).slice(0, 8);
}

function itemFacts(
  item: SceneItem,
  scene: Map<ItemId, SceneItem>,
  session: DraftSession,
  times: number[],
  words: readonly SpokenWord[],
) {
  const { startFrameId } = session.base;
  const frames = session.frames();
  const ctx = (time: number) => ({ items: scene, time, frames, startFrameId });
  const facts: Record<string, unknown> = { id: item.id, kind: item.kind, name: itemClipDisplayName(item) };
  if (words.length) {
    const span = 'duration' in item ? item.duration : 'runTime' in item ? item.runTime : 0;
    facts.spoken = wordsDuring(words, item.startTime, item.startTime + span);
  }
  if (CLIP_KINDS.has(item.kind)) {
    const duration = 'duration' in item ? item.duration : 0;
    facts.window = [r3(item.startTime), r3(item.startTime + duration)];
    if (isMatrixStepClip(item)) {
      const matrix = scene.get(item.targets[0]?.targetId ?? '');
      if (matrix?.kind === 'matrix') {
        const states = matrixStates(matrix, scene);
        const k = states.findIndex((st) => st.clip?.id === item.id);
        if (k > 0) facts.matrixStep = { before: states[k - 1]!.view.entries, after: states[k]!.view.entries };
      }
    }
    if (item.kind === 'camera_move') {
      const cam = cameraRect(session, scene, item.startTime + item.duration);
      if (cam) {
        facts.endsAt = { center: pt({ x: (cam.left + cam.right) / 2, y: (cam.bottom + cam.top) / 2 }), width: r3(cam.right - cam.left) };
      }
    }
    return facts;
  }
  const start = effectiveStart(item, scene);
  const end = effectiveEnd(item, scene);
  facts.visible = [r3(start), Number.isFinite(end) ? r3(end) : 'end of scene'];
  if (item.kind === 'textLine') {
    if (!item.measure) facts.note = 'not measured yet: size is a placeholder';
    facts.segments = segmentFacts(item);
    const transform = transformFacts(item, scene);
    if (transform) facts.transform = transform;
    const into = morphTargets(item.id, scene);
    if (into.length) facts.turnsInto = into;
  }
  if (item.kind === 'matrix') {
    const states = matrixStates(item, scene);
    if (states.length > 1) facts.steps = states.slice(1).map((st) => ({ clip: st.clip!.id, from: r3(st.start), entries: st.view.entries }));
  }
  const schedule = item.kind === 'graphFunctionSeries' ? seriesSchedule(item, start) : null;
  if (schedule) facts.curves = schedule;
  if (item.kind === 'graphArea' || item.kind === 'graphField') {
    const axes = scene.get(item.axesId);
    if (item.kind === 'graphArea') {
      const area = areaFacts(item, scene);
      if (Array.isArray(area.labelAt) && axes?.kind === 'axes') {
        const [gx, gy] = area.labelAt as [number, number];
        area.labelAtWorld = pt(axesGraphToWorld(axes, gx, gy, ctx(Number.isFinite(start) ? start : 0)));
      }
      facts.area = area;
    } else {
      facts.field = fieldFacts(item, axes?.kind === 'axes' ? axes : undefined);
    }
  }
  const summary = item.kind === 'surroundingRect' ? pinnedSummaryBox(item, scene, session.base.startFrameId) : null;
  if (summary?.missing.length) {
    facts.note = `not measured yet (${summary.missing.join(', ')}): no bounds for the box`;
  }
  facts.at = times.map((time) => {
    const row: Record<string, unknown> = { t: time, onScreen: time >= start && time < end };
    if (item.kind === 'graphArea' && item.mode.areaKind === 'riemann') {
      const phase = riemannPhase({ ...item, mode: item.mode }, time, scene, session.base.audioItems);
      if (phase) row.riemannN = item.mode.counts[phase.progress >= 0.5 || phase.from == null ? phase.to : phase.from];
    }
    if (item.kind === 'textLine' && row.onScreen && isTransformSourceHiddenAt(item, time, scene, session.audio())) {
      row.onScreen = false;
      row.note = 'morphed into the next line';
    }
    if (item.kind === 'graphFunctionSeries' && schedule) {
      row.showing = row.onScreen ? seriesShowing(item, schedule, time) : [];
      // The "n = k" label, from the same per-n schedule as the canvas and export.
      if (item.showIndexLabel === true && row.onScreen) {
        const n = functionSeriesIndexAt(item, time - start);
        if (n != null) row.index = n;
      }
      return row;
    }
    if (item.kind === 'graphDot') {
      const axes = scene.get(item.axesId);
      const motion = resolveGraphDotPosition({ dot: item, items: [...scene.values()], time });
      if (motion.error) row.error = motion.error;
      row.graph = pt(motion.point);
      if (axes?.kind === 'axes') row.world = pt(axesGraphToWorld(axes, motion.point.x, motion.point.y, ctx(time)));
      if (item.dot.trace && !motion.error) {
        const trail = graphDotTrail(item, scene, time);
        if (trail.length > 1) {
          let length = 0;
          for (let i = 1; i < trail.length; i++) length += Math.hypot(trail[i]!.x - trail[i - 1]!.x, trail[i]!.y - trail[i - 1]!.y);
          if (length > 1e-9) row.trail = { from: pt(trail[0]!), graphLength: r3(length) };
        }
      }
      if (item.dot.showCoordinates && !motion.error) {
        row.liveLabel = buildGraphAnnotationLayout({
          dot: item.dot,
          point: { x: 0, y: 0 },
          coordinate: motion.point,
          radiusPx: 1,
          pxPerUnit: 1,
          slope: liveValueSlope(item, motion.point.x, scene),
          parameter: liveValueParameter(motion),
        }).coordinateText;
      }
      return row;
    }
    if (isAngleMark(item)) {
      const mark = resolveAngleMark(item, ctx(time));
      if (mark.error != null) row.error = mark.error;
      else {
        row.angleDegrees = r3(mark.degrees);
        row.rightAngle = mark.right;
        row.vertex = pt(mark.vertex);
        row.labelAtWorld = pt(mark.labelAt);
      }
      return row;
    }
    if (isConnectorShape(item)) {
      const ends = resolveConnectorEndpoints(item, ctx(time));
      if (ends.error != null) row.error = ends.error;
      else {
        row.start = pt(ends.start);
        row.end = pt(ends.end);
        row.length = r3(Math.hypot(ends.end.x - ends.start.x, ends.end.y - ends.start.y));
        if (ends.slope != null) row.slope = r3(ends.slope);
      }
      return row;
    }
    if ('axesId' in item) {
      row.note = 'drawn on its axes';
      return row;
    }
    // A surrounding rectangle follows its targets: pinned when all of them are.
    if (item.kind === 'surroundingRect' && isPinnedToScreen(item, scene)) row.pinned = true;
    if (item.kind === 'surroundingRect' && summary && !summary.missing.length && row.onScreen) {
      const b = pinnedSummaryBounds(item, summary.lines[0]!, scene, session, time);
      if (b) {
        row.bounds = { left: r3(b.left), right: r3(b.right), bottom: r3(b.bottom), top: r3(b.top) };
        row.center = [r3((b.left + b.right) / 2), r3((b.bottom + b.top) / 2)];
        row.size = [r3(b.right - b.left), r3(b.top - b.bottom)];
        const cam = cameraRect(session, scene, time);
        if (cam) {
          const sides = outsideSides(b, cam);
          row.inCamera = sides.length === 0;
          if (sides.length) row.outside = sides;
        }
      }
    }
    if (!('posSteps' in item)) return row;
    const { world, w, h, pinned } = placedBox(item, scene, session, time);
    row.center = pt(world);
    row.size = [r3(w), r3(h)];
    if (pinned) row.pinned = true;
    const cam = cameraRect(session, scene, time);
    if (cam && !(item.kind === 'textLine' && !item.measure)) {
      const sides = outsideSides(rectOf(world, w, h), cam);
      row.inCamera = sides.length === 0;
      if (sides.length) row.outside = sides;
    }
    return row;
  });
  return facts;
}

/**
 * Pairs of measured text lines whose boxes overlap while both are on screen, at the inspected
 * times (at most 10).
 */
function textOverlaps(scene: Map<ItemId, SceneItem>, session: DraftSession, times: number[]) {
  const lines = [...scene.values()].filter((it): it is TextLineItem => it.kind === 'textLine' && !!it.measure);
  const morphPair = (a: string, b: string) => morphTargets(a, scene).includes(b) || morphTargets(b, scene).includes(a);
  const out: { t: number; ids: [string, string]; overlap: [number, number] }[] = [];
  for (const time of times) {
    const boxes = lines
      .filter((line) => time >= effectiveStart(line, scene) && time < effectiveEnd(line, scene))
      .filter((line) => !isTransformSourceHiddenAt(line, time, scene, session.audio()))
      .map((line) => {
        const { world, w, h } = placedBox(line, scene, session, time);
        return { id: line.id, rect: rectOf(world, w, h) };
      });
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        if (morphPair(boxes[i]!.id, boxes[j]!.id)) continue; // a line and the step it morphs into
        const a = boxes[i]!.rect;
        const b = boxes[j]!.rect;
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const h = Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom);
        if (w > 0.02 && h > 0.02) out.push({ t: time, ids: [boxes[i]!.id, boxes[j]!.id], overlap: [r3(w), r3(h)] });
        if (out.length >= 10) return out;
      }
    }
  }
  return out;
}

/**
 * Exact facts about the draft scene for the model: scene length, camera view, and for each item
 * its time window and resolved position at the requested times (world units; graph dots also in
 * graph coordinates; connectors as both ends). Same resolvers as the canvas and the exporter.
 */
export function inspectDraft(session: DraftSession, input: { times?: unknown; itemIds?: unknown }): Record<string, unknown> {
  const scene = session.scene();
  const { startFrameId } = session.base;
  const frames = session.frames();
  const audioItems = session.audio();
  const times = Array.isArray(input.times)
    ? input.times.filter((t): t is number => typeof t === 'number' && Number.isFinite(t)).slice(0, 8).map(r3)
    : defaultTimes(session, scene);
  const touched = session.actions.map(actionItemId).filter((id): id is ItemId => id != null);
  const requested = Array.isArray(input.itemIds)
    ? input.itemIds.filter((id): id is string => typeof id === 'string')
    : touched;
  const ids = (requested.length ? requested : [...scene.keys()]).slice(0, 30);
  const words = narrationWords(audioItems);
  const items = ids.map((id) => {
    const item = scene.get(id);
    return item ? itemFacts(item, scene, session, times, words) : { id, error: 'no such item in the draft scene' };
  });
  const sceneDurationSec = r3(computeSceneDurationSec([...scene.values()], { audioItems, frames, startFrameId: startFrameId ?? undefined }));
  const camera = startFrameId
    ? times.map((t) => {
        const pose = cameraPoseAtTime(t, scene, frames, startFrameId);
        return { t, center: pt(pose), width: r3(pose.width), height: r3((pose.width * FRAME_H) / FRAME_W) };
      })
    : [];
  return {
    sceneDurationSec,
    units: `Manim scene units; the camera frame is ${r3(FRAME_W)} × ${FRAME_H} centred on (0, 0) of the home frame`,
    camera,
    items,
    textOverlaps: textOverlaps(scene, session, times),
    draftActions: session.actions.length,
  };
}
