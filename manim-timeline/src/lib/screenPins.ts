import { FRAME_H, FRAME_W } from '@/lib/constants';
import type { CameraPose } from '@/lib/camera';
import type { ItemId, SceneItem } from '@/types/scene';

/** Kinds that can be pinned to the screen (`pinnedToScreen`). */
const PINNABLE_KINDS = new Set<SceneItem['kind']>(['textLine', 'shape', 'image', 'matrix']);

export function canPinToScreen(item: SceneItem): boolean {
  return PINNABLE_KINDS.has(item.kind);
}

/**
 * Whether `item` stays put on screen while the camera moves: its own `pinnedToScreen`, or for a
 * surrounding rectangle, all of its targets pinned.
 */
export function isPinnedToScreen(item: SceneItem, items: ReadonlyMap<ItemId, SceneItem>): boolean {
  if (item.kind === 'surroundingRect') {
    return item.targetIds.length > 0 && item.targetIds.every((id) => {
      const t = items.get(id);
      return !!t && t.kind !== 'surroundingRect' && isPinnedToScreen(t, items);
    });
  }
  return canPinToScreen(item) && 'pinnedToScreen' in item && item.pinnedToScreen === true;
}

/**
 * Where a pinned object's world point `p` is drawn when the camera is at `camera`: the same spot
 * on screen as when the camera views the object's home frame (centred on `home`, `FRAME_W` wide).
 * Returned as `p ↦ scale·p + (dx, dy)`.
 */
export function screenPinMapping(
  home: { x: number; y: number },
  camera: CameraPose,
): { scale: number; dx: number; dy: number } {
  const scale = camera.width / FRAME_W;
  return { scale, dx: camera.x - home.x * scale, dy: camera.y - home.y * scale };
}

/**
 * The same mapping on the canvas, as a Konva group transform in the canvas's base pixels
 * (`manimToCanvas` space, origin at the canvas centre, y down).
 */
export function screenPinCanvasGroup(
  mapping: { scale: number; dx: number; dy: number },
  canvasWidth: number,
  canvasHeight: number,
): { x: number; y: number; scale: number } {
  const s = mapping.scale;
  return {
    scale: s,
    x: ((1 - s) * canvasWidth) / 2 + (mapping.dx * canvasWidth) / FRAME_W,
    y: ((1 - s) * canvasHeight) / 2 - (mapping.dy * canvasHeight) / FRAME_H,
  };
}
