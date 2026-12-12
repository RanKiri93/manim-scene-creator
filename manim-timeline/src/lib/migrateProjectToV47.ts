import type { SceneItem } from '@/types/scene';
import { mapSourceNewlines } from '@/lib/textSegments';

/**
 * v47: a newline typed in a text line's source is now a line break. Before v47 LaTeX read it as a
 * space, so older lines get a space there and render as before. A newline right after a typed
 * `\\` was already a break and stays. Raw and segment texts get the same rule, so the segments
 * still match the source. Idempotent.
 */
export function migrateItemsToV47(items: readonly SceneItem[]): SceneItem[] {
  return items.map((it) => {
    if (it.kind !== 'textLine' || !it.raw.includes('\n')) return it;
    return {
      ...it,
      raw: mapSourceNewlines(it.raw, ' '),
      segments: it.segments.map((s) => (s.text.includes('\n') ? { ...s, text: mapSourceNewlines(s.text, ' ') } : s)),
    };
  });
}
