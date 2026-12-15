import { planMoves, isArrangeable } from '@/lib/arrange';
import { isAudioBindingNone } from '@/lib/audioBinding';
import { associatedFrameId } from '@/lib/frameGrid';
import { newId } from '@/lib/ids';
import { collectCodegenIdsFromItems, remapSceneItem } from '@/lib/projectFragment';
import { resolvePosition } from '@/lib/resolvePosition';
import { angleMarkStaticGeometry, boundShapeReferencedIds, connectorStaticGeometry } from '@/lib/shapeAnchors';
import { effectiveEnd, effectiveStart, runDuration } from '@/lib/time';
import { transformSourceIds } from '@/lib/transformMapping';
import type { FrameDef, ItemId, SceneItem } from '@/types/scene';

/*
 * Copying scene objects (Ctrl+C) and pasting them at the playhead, in the same scene or another one.
 * The clip keeps the scene it was copied from as it was (store items are immutable, so this is only
 * a set of references), because a paste may need objects that were not selected: the axes of a
 * plot, or the position of a line that another line was placed next to.
 */

export interface ObjectClip {
  ids: readonly ItemId[];
  items: ReadonlyMap<ItemId, SceneItem>;
  frames: readonly FrameDef[];
  startFrameId: ItemId;
}

export interface PasteScene {
  items: Map<ItemId, SceneItem>;
  frames: readonly FrameDef[];
  startFrameId: ItemId;
  /** Where objects copied from a single frame go, like inserted ones. */
  activeFrameId: ItemId | null;
  /** The earliest pasted clip starts here. */
  time: number;
}

export interface PastePlan {
  /** New items, ready to add to the scene. The copied ones come first. */
  items: SceneItem[];
  /** How many of them were copied; the rest were brought along because a copied one needs them. */
  copied: number;
  /** Copied effects left out because none of their objects is in this scene. */
  skipped: number;
  /** Text lines whose transform source was not copied with them; they write themselves in. */
  untransformed: number;
}

/** Shift of a copy that would exactly cover what is already on the stage. */
export const PASTE_OFFSET = 0.3;
const SAME_SPOT = 0.01;

export function clipObjects(
  selectedIds: Iterable<ItemId>,
  scene: { items: ReadonlyMap<ItemId, SceneItem>; frames: readonly FrameDef[]; startFrameId: ItemId },
): ObjectClip | null {
  const ids = [...selectedIds]
    .filter((id) => scene.items.has(id))
    .sort((a, b) => scene.items.get(a)!.startTime - scene.items.get(b)!.startTime);
  return ids.length ? { ids, items: scene.items, frames: scene.frames, startFrameId: scene.startFrameId } : null;
}

/** Objects `item` cannot be shown without. */
function requiredIds(item: SceneItem): ItemId[] {
  const ids: (ItemId | undefined)[] = [];
  if ('axesId' in item) ids.push(item.axesId);
  if (item.kind === 'graphDot') {
    const at = item.dot.attachment;
    if (at?.kind === 'function') ids.push(at.graphPlotId);
    if (at?.kind === 'parametric') ids.push(at.graphCurveId);
  }
  if (item.kind === 'graphArea') {
    const m = item.mode;
    const sources =
      m.areaKind === 'betweenCurves' ? [m.lower, m.upper] : m.areaKind === 'underCurve' || m.areaKind === 'riemann' ? [m.curve] : [];
    for (const s of sources) if (s.sourceKind === 'plot') ids.push(s.plotId);
  }
  if (item.kind === 'target_animation') {
    for (const t of item.targets) ids.push(t.graphPlotId, t.graphCurveId);
  }
  return ids.filter((id): id is ItemId => !!id);
}

/** The frame of the target scene that stands for `frameId` of the copied one (same id, else same cell). */
function matchingFrame(clip: ObjectClip, scene: PasteScene, frameId: ItemId | null | undefined): ItemId | null {
  if (scene.frames.some((f) => f.id === frameId)) return frameId!;
  const from = clip.frames.find((f) => f.id === frameId);
  return (from && scene.frames.find((f) => f.col === from.col && f.row === from.row)?.id) ?? null;
}

/** Whether a pasted object would lie exactly on one that is on the stage at the same time. */
function coversExisting(pasted: readonly SceneItem[], scene: PasteScene, all: Map<ItemId, SceneItem>): boolean {
  return pasted.some((it) => {
    if (!isArrangeable(it)) return false;
    const p = resolvePosition(it, all);
    const start = effectiveStart(it, all);
    const end = effectiveEnd(it, all);
    for (const other of scene.items.values()) {
      if (other.kind !== it.kind || !isArrangeable(other)) continue;
      if ((other.frameId ?? scene.startFrameId) !== it.frameId) continue;
      if (effectiveEnd(other, all) <= start || effectiveStart(other, all) >= end) continue;
      const q = resolvePosition(other, all);
      if (Math.abs(p.x - q.x) < SAME_SPOT && Math.abs(p.y - q.y) < SAME_SPOT) return true;
    }
    return false;
  });
}

export function planPaste(clip: ObjectClip, scene: PasteScene): PastePlan {
  const source = clip.items as Map<ItemId, SceneItem>;
  const included = new Map<ItemId, SceneItem>();
  const here = (id: ItemId) => included.has(id) || scene.items.has(id);
  const chosen = new Set<ItemId>();
  let skipped = 0;
  let untransformed = 0;

  const include = (id: ItemId): void => {
    const original = source.get(id);
    if (!original || included.has(id)) return;
    included.set(id, structuredClone(original));
    // Anything needed that this scene does not have comes along.
    for (const need of requiredIds(original)) if (!clip.ids.includes(need) && !here(need)) include(need);
  };
  const choose = (id: ItemId) => {
    chosen.add(id);
    include(id);
  };

  // Objects first, then boxes around them, then the effects on any of those.
  const copied = clip.ids.map((id) => source.get(id)).filter((it): it is SceneItem => !!it);
  const isEffect = (it: SceneItem) =>
    it.kind === 'exit_animation' || it.kind === 'blink_animation' || it.kind === 'target_animation';
  for (const it of copied) if (!isEffect(it) && it.kind !== 'surroundingRect') choose(it.id);
  for (const it of copied) {
    if (it.kind !== 'surroundingRect') continue;
    const targetIds = it.targetIds.filter(here);
    if (targetIds.length === 0) {
      skipped++;
      continue;
    }
    choose(it.id);
    (included.get(it.id) as typeof it).targetIds = targetIds;
  }
  for (const it of copied) {
    if (it.kind !== 'exit_animation' && it.kind !== 'blink_animation' && it.kind !== 'target_animation') continue;
    const targets = it.targets.filter((t) => here(t.targetId));
    if (targets.length === 0) {
      skipped++;
      continue;
    }
    choose(it.id);
    (included.get(it.id) as { targets: typeof targets }).targets = structuredClone(targets);
  }

  // Loosen ties to things that are not here, keeping every object where it was.
  for (const it of included.values()) {
    delete it.wordAnchor;
    if ('audioTrackId' in it && !isAudioBindingNone(it.audioTrackId)) it.audioTrackId = null; // one owner per narration clip
    if ('posSteps' in it && it.posSteps.some((s) => s.kind === 'next_to' && s.refId && !here(s.refId))) {
      const p = resolvePosition(source.get(it.id)!, source);
      it.x = p.x;
      it.y = p.y;
      it.posSteps = [{ kind: 'absolute' }];
    }
    if (it.kind === 'textLine' && it.animStyle === 'transform') {
      // The source is gone from the stage once the original transform has played, so only a source
      // that was copied too can turn into this line again.
      const sources = it.transformConfig ? transformSourceIds(it.transformConfig) : [];
      if (sources.length === 0 || !sources.every((id) => included.has(id))) {
        it.animStyle = 'write';
        it.transformConfig = null;
        untransformed++;
      }
    }
    if (it.kind === 'shape' && !boundShapeReferencedIds(it).every(here)) {
      const ctx = { items: source, time: it.startTime, frames: clip.frames, startFrameId: clip.startFrameId };
      const geometry = it.endpoints ? connectorStaticGeometry(it, ctx) : angleMarkStaticGeometry(it, ctx);
      if (geometry) Object.assign(it, geometry);
      it.endpoints = null;
      it.angle = null;
    }
    if (it.kind === 'camera_move') {
      it.targetFrameId = matchingFrame(clip, scene, it.targetFrameId) ?? scene.activeFrameId ?? scene.startFrameId;
      if (it.follow && !here(it.follow.targetId)) it.follow = null;
    }
  }

  // Objects of one frame go to the active frame; a wider selection keeps its layout.
  const drawn = [...included.values()].filter((it) => 'posSteps' in it);
  const sourceFrame = (it: SceneItem) => associatedFrameId(source.get(it.id)!, source, clip.startFrameId);
  const fallbackFrame = scene.activeFrameId ?? scene.startFrameId;
  const oneFrame = new Set(drawn.map(sourceFrame)).size === 1;
  for (const it of drawn) {
    if (!('posSteps' in it)) continue;
    const axes = 'axesId' in it && !included.has(it.axesId) ? scene.items.get(it.axesId) : undefined;
    it.frameId =
      axes?.kind === 'axes'
        ? (axes.frameId ?? scene.startFrameId)
        : oneFrame
          ? fallbackFrame
          : (matchingFrame(clip, scene, sourceFrame(it)) ?? fallbackFrame);
  }

  // What was brought along appears first, one after the other, then the copied clips in their rhythm.
  const pasted = [...included.values()].filter((it) => chosen.has(it.id));
  const brought = [...included.values()].filter((it) => !chosen.has(it.id)).sort((a, b) => a.startTime - b.startTime);
  let at = Math.max(0, scene.time);
  for (const it of brought) {
    it.startTime = at;
    at += runDuration(it, included);
  }
  const first = Math.min(...pasted.map((it) => it.startTime));
  for (const it of pasted) it.startTime = at + (it.startTime - first);
  for (const it of included.values()) {
    if ('visibleAtSceneStart' in it && it.startTime > 0) delete it.visibleAtSceneStart;
  }

  // New ids; references to objects that stay in this scene keep theirs.
  const used = collectCodegenIdsFromItems([...scene.items.values()]);
  const ids = new Map<string, string>([...scene.items.keys()].map((id) => [id, id]));
  const items = [...pasted, ...brought];
  const own = collectCodegenIdsFromItems(items);
  for (const id of own) {
    if (scene.items.has(id) && !included.has(id)) continue;
    let fresh = newId();
    while (used.has(fresh) || own.has(fresh)) fresh = newId();
    used.add(fresh);
    ids.set(id, fresh);
  }
  for (const it of items) remapSceneItem(it, ids);

  // A copy never hides exactly behind (or over) its original: step aside until it is free.
  for (let step = 0; step < 50 && items.length > 0; step++) {
    const all = new Map(scene.items);
    for (const it of items) all.set(it.id, it);
    if (!coversExisting(items, scene, all)) break;
    const deltas = new Map(items.filter(isArrangeable).map((it) => [it.id, { x: PASTE_OFFSET, y: -PASTE_OFFSET }]));
    for (const [id, placement] of planMoves(all, deltas)) Object.assign(all.get(id)!, placement);
  }
  return { items, copied: pasted.length, skipped, untransformed };
}
