import { arrangeDeltas, arrangeSelection, isArrangeable, planMoves, type ArrangeAction, type Placement } from '@/lib/arrange';
import { isLockedOnStage } from '@/lib/stageLock';
import { useSceneStore } from '@/store/useSceneStore';
import type { ItemId, SceneItem } from '@/types/scene';

function applyPlacements(placements: ReadonlyMap<ItemId, Placement>): void {
  useSceneStore.setState((s) => {
    for (const [id, placement] of placements) {
      const item = s.items.get(id);
      if (item) Object.assign(item, placement);
    }
  });
}

/** Align or space out the selected objects as one undo step. Returns whether anything moved. */
export function arrangeSelected(action: ArrangeAction): boolean {
  const s = useSceneStore.getState();
  const selection = arrangeSelection(s.selectedIds, s.items, s.currentTime, s.startFrameId);
  if (selection.blocked) return false;
  const placements = planMoves(s.items, arrangeDeltas(selection.boxes, action));
  if (placements.size === 0) return false;
  applyPlacements(placements);
  return true;
}

const NUDGE_RUN_MS = 800;
let lastNudge: { items: Map<ItemId, SceneItem>; at: number } | null = null;

/**
 * Move the selected objects by (dx, dy). Presses that follow each other quickly, with no other edit
 * in between, are one undo step. Returns whether anything moved.
 */
export function nudgeSelected(dx: number, dy: number, now = Date.now()): boolean {
  const s = useSceneStore.getState();
  // Locked objects stay put; the rest of the selection still moves.
  const ids = [...s.selectedIds].filter((id) => {
    const item = s.items.get(id);
    return isArrangeable(item) && !isLockedOnStage(item);
  });
  const placements = planMoves(s.items, new Map(ids.map((id) => [id, { x: dx, y: dy }])));
  if (placements.size === 0) return false;

  const history = useSceneStore.temporal.getState();
  const continues = lastNudge !== null && lastNudge.items === s.items && now - lastNudge.at < NUDGE_RUN_MS;
  const pause = continues && history.isTracking;
  if (pause) history.pause();
  try {
    applyPlacements(placements);
  } finally {
    if (pause) history.resume();
  }
  lastNudge = { items: useSceneStore.getState().items, at: now };
  return true;
}
