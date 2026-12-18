import { projectColors } from '@/lib/projectColors';
import { useProjectScenesStore } from '@/store/useProjectScenesStore';
import { useSceneStore } from '@/store/useSceneStore';
import type { ItemId, SceneItem } from '@/types/scene';

export type Inputs = {
  items: Map<ItemId, SceneItem>;
  sceneIds: string[];
  idleScenes: ReturnType<typeof useProjectScenesStore.getState>['idleScenes'];
  activeSceneId: string | null;
};

// One result for every colour picker on screen, recomputed only when the scenes change.
let last: { inputs: Inputs; colors: string[] } | null = null;

export function colorsFor(inputs: Inputs): string[] {
  if (
    last &&
    last.inputs.items === inputs.items &&
    last.inputs.sceneIds === inputs.sceneIds &&
    last.inputs.idleScenes === inputs.idleScenes &&
    last.inputs.activeSceneId === inputs.activeSceneId
  ) {
    return last.colors;
  }
  const { items, sceneIds, idleScenes, activeSceneId } = inputs;
  const lists: (readonly unknown[])[] = [[...items.values()]];
  for (const id of sceneIds) if (id !== activeSceneId) lists.push(idleScenes[id]?.items ?? []);
  const colors = projectColors(lists);
  last = { inputs, colors };
  return colors;
}

/** Colours used anywhere in the open project (all scenes), most used first, laid out by hue. */
export function useProjectColors(): string[] {
  const items = useSceneStore((s) => s.items);
  const sceneIds = useProjectScenesStore((s) => s.sceneIds);
  const idleScenes = useProjectScenesStore((s) => s.idleScenes);
  const activeSceneId = useProjectScenesStore((s) => s.activeSceneId);
  return colorsFor({ items, sceneIds, idleScenes, activeSceneId });
}
