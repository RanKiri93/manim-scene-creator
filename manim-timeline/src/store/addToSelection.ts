import { useSceneStore } from '@/store/useSceneStore';
import type { ItemId } from '@/types/scene';

/**
 * Add objects to the selection in one update (a selection box on the stage). The last one opens in
 * Properties. Ids no longer in the scene are skipped. Returns how many were added.
 */
export function addToSelection(ids: readonly ItemId[]): number {
  const s = useSceneStore.getState();
  const fresh = ids.filter((id) => s.items.has(id) && !s.selectedIds.has(id));
  if (fresh.length === 0) return 0;
  useSceneStore.setState((st) => {
    for (const id of fresh) st.selectedIds.add(id);
    st.inspectedId = fresh[fresh.length - 1]!;
  });
  return fresh.length;
}
