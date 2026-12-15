import { useMemo } from 'react';
import { fingerprintSceneDiskPayload } from '@/lib/sceneFingerprint';
import { useProjectScenesStore } from '@/store/useProjectScenesStore';
import { useSceneStore } from '@/store/useSceneStore';

/**
 * Fingerprint of every scene as it is now, by scene id; compare with a render's to see whether it
 * is current. Follows edits, not playback. Empty while `enabled` is false.
 */
export function useSceneFingerprints(enabled: boolean): Record<string, string> {
  const sceneIds = useProjectScenesStore((s) => s.sceneIds);
  const activeSceneId = useProjectScenesStore((s) => s.activeSceneId);
  const idleScenes = useProjectScenesStore((s) => s.idleScenes);
  const items = useSceneStore((s) => s.items);
  const defaults = useSceneStore((s) => s.defaults);
  const frames = useSceneStore((s) => s.frames);
  const startFrameId = useSceneStore((s) => s.startFrameId);
  const audioItems = useSceneStore((s) => s.audioItems);
  const audioBed = useSceneStore((s) => s.audioBed);

  const active = useMemo(
    () =>
      enabled
        ? fingerprintSceneDiskPayload({
            defaults,
            frames,
            startFrameId,
            items: Array.from(items.values()),
            audioItems,
            audioBed: audioBed ?? undefined,
          })
        : '',
    [enabled, items, defaults, frames, startFrameId, audioItems, audioBed],
  );
  const idle = useMemo(
    () =>
      enabled
        ? Object.fromEntries(Object.entries(idleScenes).map(([id, sc]) => [id, fingerprintSceneDiskPayload(sc)]))
        : {},
    [enabled, idleScenes],
  );
  return useMemo(
    () =>
      enabled
        ? Object.fromEntries(sceneIds.map((id) => [id, id === activeSceneId ? active : (idle[id] ?? '')]))
        : {},
    [enabled, sceneIds, activeSceneId, active, idle],
  );
}
