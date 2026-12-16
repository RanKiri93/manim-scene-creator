import type { SceneDiskPayload } from '@/store/useSceneStore';
import type { MeasureConfig, SceneItem } from '@/types/scene';

/**
 * A string that changes exactly when the user's work changes; used for the unsaved dot and for
 * deciding when to keep a recovery copy.
 *
 * Left out, so that opening a project does not look like editing it: measurements and preview
 * pictures from the server, validation messages, and which scene tab is open.
 */

/** Fields the app fills in by itself, at any depth. */
const DERIVED_FIELDS = new Set([
  'measure',
  'measureError',
  'measureKey',
  'previewDataUrl',
  'segmentMeasures',
  'mathChildMeasures',
  'axisPreviewDataUrl',
  'axisPreviewError',
  'axisPreviewHash',
  'axisPreviewBounds',
  'perNErrors',
  'topLevelError',
]);

/** Functions that turn scene content into a string, leaving out the `ignored` fields at any depth. */
export function contentKeyer(ignored: ReadonlySet<string>) {
  /** Drops ignored fields and sorts keys (loading a file can reorder them). */
  function replacer(key: string, value: unknown): unknown {
    if (ignored.has(key)) return undefined;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const o = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  }

  /** Store objects are immutable, so an unchanged one keeps its string (a drag re-keys one item). */
  const cache = new WeakMap<object, string>();

  function keyOf(value: object | null | undefined): string {
    if (!value) return 'null';
    let key = cache.get(value);
    if (key === undefined) {
      key = JSON.stringify(value, replacer);
      cache.set(value, key);
    }
    return key;
  }

  /** `frameId` apart: missing means the start frame, and loading a scene writes that out. */
  function itemKey(item: SceneItem, startFrameId: string): string {
    let key = cache.get(item);
    if (key === undefined) {
      key = JSON.stringify({ ...item, frameId: undefined }, replacer);
      cache.set(item, key);
    }
    const frameId = 'frameId' in item ? item.frameId : undefined;
    return `${key}@${frameId ?? startFrameId}`;
  }

  function sceneKey(sc: SceneDiskPayload): string {
    return [
      // Loading a scene writes these two out when they are missing.
      JSON.stringify({ timelineMarkers: [], videoFormat: '16:9', ...sc.defaults }, replacer),
      keyOf(sc.frames),
      sc.startFrameId,
      ...sc.items.map((it) => itemKey(it, sc.startFrameId)),
      ...(sc.audioItems ?? []).map(keyOf),
      keyOf(sc.audioBed),
    ].join('\n');
  }

  return { keyOf, sceneKey };
}

const { keyOf, sceneKey } = contentKeyer(DERIVED_FIELDS);

/** {@link projectContentKey} for a single scene. */
export const sceneContentKey = sceneKey;

export interface ProjectContent {
  sceneIds: string[];
  sceneTabNames: Record<string, string>;
  idleScenes: Record<string, SceneDiskPayload>;
  activeSceneId: string | null;
  /** The open scene, which lives in the scene store. */
  activePayload: SceneDiskPayload;
  measureConfig: MeasureConfig;
  copilotNotes: string[];
}

export function projectContentKey(p: ProjectContent): string {
  const scenes = p.sceneIds.map((id) => {
    const payload = id === p.activeSceneId ? p.activePayload : p.idleScenes[id];
    return `${id}\n${p.sceneTabNames[id] ?? 'Scene'}\n${payload ? sceneKey(payload) : ''}`;
  });
  return [keyOf(p.measureConfig), JSON.stringify(p.copilotNotes), ...scenes].join('\n\n');
}
