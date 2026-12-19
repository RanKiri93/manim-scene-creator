import { isLockable, isLockedOnStage } from '@/lib/stageLock';
import type { ItemId, SceneItem } from '@/types/scene';

/** A rectangle in stage pixels (y grows downwards). */
export type PxRect = { left: number; top: number; right: number; bottom: number };
type Pt = { x: number; y: number };

/** A press that moves less than this (in pixels) is a click, not a selection box. */
export const MARQUEE_MIN_PX = 4;
/** Slack for "fully inside", so a box drawn exactly along an edge still takes the object. */
const INSIDE_SLACK_PX = 1;

/** The box spanned by a drag, whichever way it went. */
export function rectFromDrag(a: Pt, b: Pt): PxRect {
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    right: Math.max(a.x, b.x),
    bottom: Math.max(a.y, b.y),
  };
}

/** Whether the pointer went far enough for a selection box. */
export function isMarqueeDrag(a: Pt, b: Pt): boolean {
  return Math.abs(b.x - a.x) >= MARQUEE_MIN_PX || Math.abs(b.y - a.y) >= MARQUEE_MIN_PX;
}

/**
 * Objects a selection box can take: those with a place of their own on the stage (text lines,
 * shapes, pictures, matrices, axes), not locked ones, which clicks pass through as well.
 */
export function isMarqueeSelectable(item: SceneItem | undefined): boolean {
  return isLockable(item) && !isLockedOnStage(item);
}

/**
 * Ids of the objects whose drawn box lies fully inside the selection box, so a large background
 * panel or a set of axes the box only crosses is not taken along. Empty boxes are skipped.
 */
export function idsInsideRect(candidates: readonly { id: ItemId; rect: PxRect }[], box: PxRect): ItemId[] {
  return candidates
    .filter(({ rect }) =>
      rect.right - rect.left > 0 || rect.bottom - rect.top > 0
        ? rect.left >= box.left - INSIDE_SLACK_PX &&
          rect.right <= box.right + INSIDE_SLACK_PX &&
          rect.top >= box.top - INSIDE_SLACK_PX &&
          rect.bottom <= box.bottom + INSIDE_SLACK_PX
        : false,
    )
    .map(({ id }) => id);
}
