import type { SceneItem } from '@/types/scene';

/**
 * v48: a text line's `measure` records which source it was measured for (`measure.measureKey`).
 * Results saved before v48 have no record; they are marked unknown (`null`), never given a key
 * computed from today's source, because that would vouch for geometry nobody checked. Unknown
 * results stay in use (offline previews keep working) unless the boxes contradict the source,
 * which the loader checks for every file version. Idempotent; copies only changed lines.
 */
export function migrateItemsToV48(items: readonly SceneItem[]): SceneItem[] {
  return items.map((it) => {
    if (it.kind !== 'textLine' || !it.measure || it.measure.measureKey !== undefined) return it;
    return { ...it, measure: { ...it.measure, measureKey: null } };
  });
}
