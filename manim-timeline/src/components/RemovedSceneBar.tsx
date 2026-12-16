import { Button, CloseIcon, IconButton } from '@/components/ui';
import { useProjectScenesStore } from '@/store/useProjectScenesStore';

/** Offers the last removed scene back. Stays until it is used or closed, so the offer is not missed. */
export default function RemovedSceneBar() {
  const removed = useProjectScenesStore((s) => s.removedScene);
  if (!removed) return null;

  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-3 border-b border-rule bg-raised py-1.5 pr-3 pl-4 text-ctl"
    >
      <p className="m-0 min-w-0 truncate">
        Removed the scene <bdi>{removed.name}</bdi>.
      </p>
      <Button size="sm" onClick={() => useProjectScenesStore.getState().restoreRemovedScene()}>
        Bring it back
      </Button>
      <IconButton
        size="sm"
        className="ml-auto"
        label="Close (the scene stays removed)"
        onClick={() => useProjectScenesStore.getState().dismissRemovedScene()}
      >
        <CloseIcon />
      </IconButton>
    </div>
  );
}
