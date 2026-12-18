import { itemBoundsAt } from '@/lib/itemBounds';
import { resolvePosition } from '@/lib/resolvePosition';
import { isBoundShape } from '@/lib/shapeAnchors';
import { isLockedOnStage } from '@/lib/stageLock';
import type { SnapBox } from '@/lib/textSnap';
import { targetAnimPreviewAccum } from '@/lib/visualPlaybackPreview';
import type { AxesItem, ImageItem, ItemId, MatrixItem, PosStep, SceneItem, ShapeItem, TextLineItem } from '@/types/scene';

export type ArrangeAction =
  | 'left' | 'centerX' | 'right'
  | 'top' | 'centerY' | 'bottom'
  | 'spaceX' | 'spaceY';

/** Objects with a place of their own on the stage (not effects, graph parts or boxes around things). */
export type ArrangeableItem = TextLineItem | ShapeItem | ImageItem | MatrixItem | AxesItem;

export interface Placement { x: number; y: number; posSteps: PosStep[] }

type Vec = { x: number; y: number };

const EPS = 1e-6;
const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

export function isArrangeable(item: SceneItem | undefined): item is ArrangeableItem {
  if (!item) return false;
  if (item.kind === 'shape') return !isBoundShape(item); // its ends follow other objects
  return item.kind === 'textLine' || item.kind === 'image' || item.kind === 'matrix' || item.kind === 'axes';
}

/**
 * The placement that puts `item` (dx, dy) away from where its steps put it now. Plain coordinates
 * are changed directly. Positioning steps are kept: the last one absorbs the change when it can,
 * otherwise a `shift` is added, so "next to" and "to edge" relations stay alive.
 */
export function placementMovedBy(item: ArrangeableItem, dx: number, dy: number): Placement {
  const steps = item.posSteps;
  if (steps.every((s) => s.kind === 'absolute')) {
    return { x: round6(item.x + dx), y: round6(item.y + dy), posSteps: steps };
  }
  const next = [...steps];
  let restX = dx;
  let restY = dy;
  const last = next[next.length - 1]!;
  if (last.kind === 'set_x') {
    next[next.length - 1] = { kind: 'set_x', x: round6(last.x + dx) };
    restX = 0;
  } else if (last.kind === 'set_y') {
    next[next.length - 1] = { kind: 'set_y', y: round6(last.y + dy) };
    restY = 0;
  } else if (last.kind === 'shift') {
    next.pop();
    restX += last.dx;
    restY += last.dy;
  }
  if (Math.abs(restX) > EPS || Math.abs(restY) > EPS) {
    next.push({ kind: 'shift', dx: round6(restX), dy: round6(restY) });
  }
  return { x: item.x, y: item.y, posSteps: next };
}

/**
 * New placements that move each object by its delta. An object placed next to another one follows
 * it, so the deltas are from where everything starts and are applied until all have arrived.
 */
export function planMoves(items: Map<ItemId, SceneItem>, deltas: ReadonlyMap<ItemId, Vec>): Map<ItemId, Placement> {
  const work = new Map(items);
  const goals = new Map<ItemId, Vec>();
  for (const [id, d] of deltas) {
    const item = items.get(id);
    if (!isArrangeable(item)) continue;
    const p = resolvePosition(item, items);
    goals.set(id, { x: p.x + d.x, y: p.y + d.y });
  }
  const out = new Map<ItemId, Placement>();
  for (let pass = 0; pass <= goals.size; pass++) {
    let moved = false;
    for (const [id, goal] of goals) {
      const item = work.get(id) as ArrangeableItem;
      const p = resolvePosition(item, work);
      const dx = goal.x - p.x;
      const dy = goal.y - p.y;
      if (Math.abs(dx) <= 2 * EPS && Math.abs(dy) <= 2 * EPS) continue;
      const placement = placementMovedBy(item, dx, dy);
      out.set(id, placement);
      work.set(id, { ...item, ...placement });
      moved = true;
    }
    if (!moved) break;
  }
  return out;
}

/** The box an object shows at `time`: moves and scales played before then count, rotation clips do not. */
function boxAtTime(item: ArrangeableItem, items: Map<ItemId, SceneItem>, time: number): SnapBox | null {
  const p = resolvePosition(item, items);
  const box = itemBoundsAt(item, p.x, p.y);
  if (!box) return null;
  const ta = targetAnimPreviewAccum(item.id, time, items);
  return {
    id: box.id,
    left: p.x + ta.dx + (box.left - p.x) * ta.scaleMul,
    right: p.x + ta.dx + (box.right - p.x) * ta.scaleMul,
    bottom: p.y + ta.dy + (box.bottom - p.y) * ta.scaleMul,
    top: p.y + ta.dy + (box.top - p.y) * ta.scaleMul,
  };
}

export interface ArrangeSelection {
  /** Selected objects that can be arranged. */
  ids: ItemId[];
  boxes: SnapBox[];
  /** Why arranging is off, or null. */
  blocked: string | null;
}

export function arrangeSelection(
  selectedIds: Iterable<ItemId>,
  items: Map<ItemId, SceneItem>,
  time: number,
  startFrameId: ItemId | null,
): ArrangeSelection {
  const chosen = [...selectedIds].map((id) => items.get(id)).filter(isArrangeable);
  const ids = chosen.map((it) => it.id);
  const boxes = chosen.map((it) => boxAtTime(it, items, time)).filter((b): b is SnapBox => b !== null);
  let blocked: string | null = null;
  if (chosen.some(isLockedOnStage)) {
    blocked = 'A locked object is selected. Unlock it in the item list to move it.';
  } else if (new Set(chosen.map((it) => it.frameId ?? startFrameId)).size > 1) {
    blocked = 'These objects are in different frames.';
  } else if (boxes.length < chosen.length) {
    blocked = 'Some text has no measured size yet. Check that the measure server is running.';
  }
  return { ids, boxes, blocked };
}

/** How far each box moves for an action. Aligning uses the outer edges of the selection. */
export function arrangeDeltas(boxes: readonly SnapBox[], action: ArrangeAction): Map<ItemId, Vec> {
  const out = new Map<ItemId, Vec>();
  if (boxes.length < 2) return out;

  if (action === 'spaceX' || action === 'spaceY') {
    if (boxes.length < 3) return out;
    // `lo`/`hi` along the axis; the first and the last object stay, the gaps between become equal.
    const spans = boxes
      .map((b) => (action === 'spaceX' ? { id: b.id, lo: b.left, hi: b.right } : { id: b.id, lo: b.bottom, hi: b.top }))
      .sort((a, b) => a.lo + a.hi - (b.lo + b.hi));
    const first = spans[0]!;
    const last = spans[spans.length - 1]!;
    const inner = spans.slice(1, -1);
    const gap = (last.lo - first.hi - inner.reduce((sum, s) => sum + s.hi - s.lo, 0)) / (spans.length - 1);
    let at = first.hi + gap;
    for (const s of inner) {
      out.set(s.id, action === 'spaceX' ? { x: at - s.lo, y: 0 } : { x: 0, y: at - s.lo });
      at += s.hi - s.lo + gap;
    }
    return out;
  }

  const left = Math.min(...boxes.map((b) => b.left));
  const right = Math.max(...boxes.map((b) => b.right));
  const bottom = Math.min(...boxes.map((b) => b.bottom));
  const top = Math.max(...boxes.map((b) => b.top));
  for (const b of boxes) {
    const d = { x: 0, y: 0 };
    if (action === 'left') d.x = left - b.left;
    else if (action === 'right') d.x = right - b.right;
    else if (action === 'centerX') d.x = (left + right - b.left - b.right) / 2;
    else if (action === 'bottom') d.y = bottom - b.bottom;
    else if (action === 'top') d.y = top - b.top;
    else d.y = (bottom + top - b.bottom - b.top) / 2;
    out.set(b.id, d);
  }
  return out;
}
