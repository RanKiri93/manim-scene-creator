import type { SceneItem } from '@/types/scene';

/** Kinds drawn as their own object on the stage, and so the kinds that can be locked there. */
const LOCKABLE_KINDS: ReadonlySet<SceneItem['kind']> = new Set([
  'textLine',
  'shape',
  'image',
  'matrix',
  'axes',
]);

/** Whether the item list offers a lock for this item. */
export function isLockable(item: SceneItem | undefined): boolean {
  return !!item && LOCKABLE_KINDS.has(item.kind);
}

/** Locked on the stage: clicks and drags pass through it, arrow keys and Align leave it alone. */
export function isLockedOnStage(item: SceneItem | undefined): boolean {
  return isLockable(item) && (item as { locked?: boolean }).locked === true;
}
