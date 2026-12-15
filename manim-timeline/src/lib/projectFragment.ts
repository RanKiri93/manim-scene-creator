import { remapShapeAnchor } from '@/lib/shapeAnchors';
import { newId } from '@/lib/ids';
import {
  type AudioTrackItem,
  type GraphAreaItem,
  type ItemId,
  type PosStep,
  type SceneItem,
} from '@/types/scene';
import { isTopLevelItem } from '@/lib/time';

/** Ids used in codegen / cross-refs for collision checks and remapping. */
export function collectCodegenIdsFromItems(items: SceneItem[]): Set<string> {
  const s = new Set<string>();
  for (const it of items) {
    s.add(it.id);
    if (it.kind === 'graphPlot') s.add(it.fn.id);
    if (it.kind === 'graphCurve') s.add(it.curve.id);
    if (it.kind === 'graphDot') s.add(it.dot.id);
    if (it.kind === 'graphField') {
      for (const p of it.streamPoints) s.add(p.id);
    }
    if (it.kind === 'graphArea') {
      const mode = it.mode;
      if ((mode.areaKind === 'underCurve' || mode.areaKind === 'riemann') && mode.curve.sourceKind === 'plot') {
        s.add(mode.curve.plotId);
      }
      if (mode.areaKind === 'betweenCurves') {
        if (mode.lower.sourceKind === 'plot') s.add(mode.lower.plotId);
        if (mode.upper.sourceKind === 'plot') s.add(mode.upper.plotId);
      }
    }
  }
  return s;
}

function allocFreshId(used: Set<string>): string {
  let id: string;
  do {
    id = newId();
  } while (used.has(id));
  used.add(id);
  return id;
}

function buildRemapMap(
  fragmentItems: SceneItem[],
  fragmentAudio: AudioTrackItem[],
  reservedIds: Set<string>,
): Map<string, string> {
  const used = new Set(reservedIds);
  const oldIds = new Set<string>();
  for (const id of collectCodegenIdsFromItems(fragmentItems)) oldIds.add(id);
  for (const a of fragmentAudio) oldIds.add(a.id);

  const map = new Map<string, string>();
  for (const old of oldIds) {
    map.set(old, allocFreshId(used));
  }
  return map;
}

function remapPosSteps(steps: PosStep[], m: Map<string, string>): PosStep[] {
  return steps.map((step) => {
    if (step.kind !== 'next_to' || !step.refId) return step;
    const nextId = m.get(step.refId);
    if (nextId == null) return step;
    return { ...step, refId: nextId };
  });
}

function requireRemappedGraphSource(map: Map<string, string>, sourceId: string, dotId: string): string {
  const mapped = map.get(sourceId);
  if (!mapped) throw new Error(`Cannot copy attached graph dot ${dotId}: include its referenced graph source.`);
  return mapped;
}

function remapGraphAreaMode(
  mode: GraphAreaItem['mode'],
  m: Map<string, string>,
): GraphAreaItem['mode'] {
  if (mode.areaKind === 'underCurve' || mode.areaKind === 'riemann') {
    const c = mode.curve;
    if (c.sourceKind !== 'plot') return mode;
    const plotId = m.get(c.plotId) ?? c.plotId;
    return {
      ...mode,
      curve: { ...c, plotId },
    };
  }
  if (mode.areaKind === 'betweenCurves') {
    const lower =
      mode.lower.sourceKind === 'plot'
        ? { ...mode.lower, plotId: m.get(mode.lower.plotId) ?? mode.lower.plotId }
        : mode.lower;
    const upper =
      mode.upper.sourceKind === 'plot'
        ? { ...mode.upper, plotId: m.get(mode.upper.plotId) ?? mode.upper.plotId }
        : mode.upper;
    return { ...mode, lower, upper };
  }
  return mode;
}

export function remapSceneItem(it: SceneItem, m: Map<string, string>): void {
  const newTop = m.get(it.id);
  if (newTop) (it as { id: string }).id = newTop;

  switch (it.kind) {
    case 'textLine': {
      it.posSteps = remapPosSteps(it.posSteps, m);
      if (it.transformConfig?.sourceLineId) {
        const { sourceLineId, sourceLineIds } = it.transformConfig;
        it.transformConfig = {
          ...it.transformConfig,
          sourceLineId: m.get(sourceLineId) ?? sourceLineId,
          ...(sourceLineIds ? { sourceLineIds: sourceLineIds.map((id) => m.get(id) ?? id) } : {}),
        };
      }
      if (it.audioTrackId) {
        const aid = m.get(it.audioTrackId);
        if (aid) it.audioTrackId = aid;
      }
      break;
    }
    case 'axes':
    case 'shape':
    case 'image':
    case 'matrix':
      it.posSteps = remapPosSteps(it.posSteps, m);
      if (it.kind === 'shape' && it.endpoints) {
        const tangent = it.endpoints.tangent;
        it.endpoints = {
          ...it.endpoints,
          start: remapShapeAnchor(it.endpoints.start, m),
          end: remapShapeAnchor(it.endpoints.end, m),
          ...(tangent?.plotId ? { tangent: { ...tangent, plotId: m.get(tangent.plotId) ?? tangent.plotId } } : {}),
        };
      }
      if (it.kind === 'shape' && it.angle) {
        it.angle = {
          ...it.angle,
          vertex: remapShapeAnchor(it.angle.vertex, m),
          from: remapShapeAnchor(it.angle.from, m),
          to: remapShapeAnchor(it.angle.to, m),
        };
      }
      if (it.audioTrackId) {
        const aid = m.get(it.audioTrackId);
        if (aid) it.audioTrackId = aid;
      }
      break;
    case 'graphPlot':
      it.axesId = m.get(it.axesId) ?? it.axesId;
      it.posSteps = remapPosSteps(it.posSteps, m);
      it.fn = { ...it.fn, id: m.get(it.fn.id) ?? it.fn.id };
      if (it.audioTrackId) {
        const aid = m.get(it.audioTrackId);
        if (aid) it.audioTrackId = aid;
      }
      break;
    case 'graphCurve':
      it.axesId = m.get(it.axesId) ?? it.axesId;
      it.posSteps = remapPosSteps(it.posSteps, m);
      it.curve = { ...it.curve, id: m.get(it.curve.id) ?? it.curve.id };
      if (it.audioTrackId) {
        const aid = m.get(it.audioTrackId);
        if (aid) it.audioTrackId = aid;
      }
      break;
    case 'graphDot':
      it.axesId = m.get(it.axesId) ?? it.axesId;
      it.posSteps = remapPosSteps(it.posSteps, m);
      it.dot = {
        ...it.dot,
        id: m.get(it.dot.id) ?? it.dot.id,
        ...(it.dot.attachment?.kind === 'function'
          ? { attachment: { ...it.dot.attachment, graphPlotId: requireRemappedGraphSource(m, it.dot.attachment.graphPlotId, it.id) } }
          : it.dot.attachment?.kind === 'parametric'
            ? { attachment: { ...it.dot.attachment, graphCurveId: requireRemappedGraphSource(m, it.dot.attachment.graphCurveId, it.id) } }
            : {}),
      };
      if (it.audioTrackId) {
        const aid = m.get(it.audioTrackId);
        if (aid) it.audioTrackId = aid;
      }
      break;
    case 'graphField':
      it.axesId = m.get(it.axesId) ?? it.axesId;
      it.posSteps = remapPosSteps(it.posSteps, m);
      it.streamPoints = it.streamPoints.map((p) => ({
        ...p,
        id: m.get(p.id) ?? p.id,
      }));
      if (it.audioTrackId) {
        const aid = m.get(it.audioTrackId);
        if (aid) it.audioTrackId = aid;
      }
      break;
    case 'graphFunctionSeries':
      it.axesId = m.get(it.axesId) ?? it.axesId;
      it.posSteps = remapPosSteps(it.posSteps, m);
      if (it.audioTrackId) {
        const aid = m.get(it.audioTrackId);
        if (aid) it.audioTrackId = aid;
      }
      break;
    case 'graphPointSequence':
      it.axesId = m.get(it.axesId) ?? it.axesId;
      it.posSteps = remapPosSteps(it.posSteps, m);
      if (it.audioTrackId) {
        const aid = m.get(it.audioTrackId);
        if (aid) it.audioTrackId = aid;
      }
      break;
    case 'graphArea':
      it.axesId = m.get(it.axesId) ?? it.axesId;
      it.posSteps = remapPosSteps(it.posSteps, m);
      it.mode = remapGraphAreaMode(it.mode, m);
      if (it.audioTrackId) {
        const aid = m.get(it.audioTrackId);
        if (aid) it.audioTrackId = aid;
      }
      break;
    case 'exit_animation':
      it.targets = it.targets.map((t) => ({
        ...t,
        targetId: m.get(t.targetId) ?? t.targetId,
      }));
      break;
    case 'blink_animation':
      it.targets = it.targets.map((t) => ({
        ...t,
        targetId: m.get(t.targetId) ?? t.targetId,
      }));
      break;
    case 'target_animation':
      it.targets = it.targets.map((t) => {
        if (it.mode === 'graphFollow' && (!m.has(t.targetId) || (t.graphPlotId && !m.has(t.graphPlotId)) || (t.graphCurveId && !m.has(t.graphCurveId)))) {
          throw new Error(`Cannot copy graph-follow animation ${it.id}: include its referenced dot and source.`);
        }
        return {
          ...t,
          targetId: m.get(t.targetId) ?? t.targetId,
          ...(t.graphPlotId ? { graphPlotId: m.get(t.graphPlotId) ?? t.graphPlotId } : {}),
          ...(t.graphCurveId ? { graphCurveId: m.get(t.graphCurveId) ?? t.graphCurveId } : {}),
        };
      });
      break;
    case 'surroundingRect':
      it.targetIds = it.targetIds.map((tid) => m.get(tid) ?? tid);
      break;
    case 'camera_move':
      if (it.follow?.targetId) it.follow = { targetId: m.get(it.follow.targetId) ?? it.follow.targetId };
      break;
    default:
      break;
  }
}

export function remapFragmentItemsInPlace(
  items: SceneItem[],
  audioItems: AudioTrackItem[],
  reservedIds: Set<string>,
): Map<string, string> {
  const m = buildRemapMap(items, audioItems, reservedIds);
  for (const it of items) remapSceneItem(it, m);
  for (const a of audioItems) {
    const nid = m.get(a.id);
    if (nid) a.id = nid;
  }
  return m;
}

export type FragmentTimeMode = 'preserve' | 'playhead' | 'appendEnd';

function fragmentTimelineMinStart(items: SceneItem[]): number {
  let min = Infinity;
  for (const it of items) {
    if (!isTopLevelItem(it)) continue;
    min = Math.min(min, it.startTime);
  }
  return Number.isFinite(min) ? min : 0;
}

function fragmentAudioMinStart(audio: AudioTrackItem[]): number {
  if (audio.length === 0) return Infinity;
  return Math.min(...audio.map((a) => a.startTime));
}

/** Earliest start among scene clips and bundled audio (for a common shift). */
export function fragmentEarliestStart(
  items: SceneItem[],
  audio: AudioTrackItem[],
): number {
  const clipMin = fragmentTimelineMinStart(items);
  const audioMin = fragmentAudioMinStart(audio);
  const m = Math.min(
    Number.isFinite(clipMin) ? clipMin : Infinity,
    audioMin,
  );
  return Number.isFinite(m) ? m : 0;
}

export function applyTimeShiftToFragment(
  items: SceneItem[],
  audio: AudioTrackItem[],
  delta: number,
): void {
  if (delta === 0) return;
  for (const it of items) {
    if ('startTime' in it) {
      (it as { startTime: number }).startTime = Math.max(0, it.startTime + delta);
    }
  }
  for (const a of audio) {
    a.startTime = Math.max(0, a.startTime + delta);
  }
}

/** Reserved = codegen ids already used in the destination project. */
export function collectReservedIdsFromMap(items: Map<ItemId, SceneItem>): Set<string> {
  return collectCodegenIdsFromItems([...items.values()]);
}
