import { describe, expect, it } from 'vitest';
import { migrateItemsToV47 } from '@/lib/migrateProjectToV47';
import { migrateItemsToCurrentVersion } from '@/lib/migrateLoadedItems';
import { parseSegments } from '@/lib/textSegments';
import { createSegmentStyle, createTextLine, defaultSceneDefaults } from '@/store/factories';
import type { TextLineItem } from '@/types/scene';

const defaults = defaultSceneDefaults();
function line(raw: string): TextLineItem {
  const l = createTextLine(defaults);
  l.raw = raw;
  l.segments = parseSegments(raw).map((p) => createSegmentStyle(p.text, p.isMath, defaults));
  return l;
}

describe('migrateItemsToV47', () => {
  it('turns old newlines (read as spaces before v47) into spaces in the source and the segments', () => {
    const [m] = migrateItemsToV47([line('שורה\nעוד $x$ ||\n  סוף')]) as TextLineItem[];
    expect(m!.raw).toBe('שורה עוד $x$ || סוף');
    expect(m!.segments.map((s) => s.text)).toEqual(parseSegments(m!.raw).map((p) => p.text));
  });
  it('keeps a newline after a typed \\\\, which already was a line break', () => {
    const raw = 'מד"ר ליניארית הומוגנית מסדר שני || \\\\\nעם מקדמים רציפים';
    const [m] = migrateItemsToV47([line(raw)]) as TextLineItem[];
    expect(m!.raw).toBe(raw);
  });
  it('is idempotent and leaves other items alone', () => {
    const items = [line('א\nב'), line('בלי ירידת שורה')];
    const once = migrateItemsToV47(items);
    expect(migrateItemsToV47(once)).toEqual(once);
    expect(once[1]).toBe(items[1]);
  });
  it('runs for files older than v47 only', () => {
    expect((migrateItemsToCurrentVersion([line('א\nב')], 46)[0] as TextLineItem).raw).toBe('א ב');
    expect((migrateItemsToCurrentVersion([line('א\nב')], 47)[0] as TextLineItem).raw).toBe('א\nב');
  });
});
