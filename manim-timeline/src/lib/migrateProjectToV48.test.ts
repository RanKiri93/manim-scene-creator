import { describe, expect, it } from 'vitest';
import { migrateItemsToV48 } from '@/lib/migrateProjectToV48';
import { migrateItemsToCurrentVersion } from '@/lib/migrateLoadedItems';
import { textMeasureSourceKey } from '@/lib/textMeasure';
import { parseSegments } from '@/lib/textSegments';
import { createExitAnimation, createSegmentStyle, createTextLine, defaultSceneDefaults } from '@/store/factories';
import type { MeasureResult, SceneItem, TextLineItem } from '@/types/scene';

const defaults = defaultSceneDefaults();

function line(raw: string, patch: Partial<TextLineItem> = {}): TextLineItem {
  const l = createTextLine(defaults);
  l.raw = raw;
  l.segments = parseSegments(raw).map((p) => createSegmentStyle(p.text, p.isMath, defaults));
  return { ...l, ...patch };
}

function measure(patch: Partial<MeasureResult> = {}): MeasureResult {
  return {
    width: 2, height: 1, widthInk: 2, heightInk: 1, offsetInkX: 0, offsetInkY: 0, inkLeftX: -1, inkRightX: 1,
    inkTopY: 0.5, inkBottomY: -0.5, bboxLeft: -1, bboxRight: 1, bboxTop: 0.5, bboxBottom: -0.5,
    pngBase64: 'AA==', pngWidth: 2, pngHeight: 1, segmentMeasures: null, mathChildMeasures: null,
    ...patch,
  };
}

const preview = 'data:image/png;base64,AA==';
const asLine = (it: SceneItem | undefined) => it as TextLineItem;

describe('migrateItemsToV48', () => {
  it('marks an old measurement as unverified without minting a key, and keeps its preview', () => {
    const old = line('אם $a$', { measure: measure(), previewDataUrl: preview });
    const [m] = migrateItemsToV48([old]);
    expect(asLine(m).measure!.measureKey).toBeNull();
    expect(asLine(m).previewDataUrl).toBe(preview);
    expect(asLine(m).measure!.width).toBe(2);
  });

  it('does not mutate its input, is idempotent, and leaves other items alone', () => {
    const old = line('x', { measure: measure() });
    const exit = createExitAnimation([old.id], 1);
    const unmeasured = line('y');
    const input: SceneItem[] = [old, exit, unmeasured];
    const once = migrateItemsToV48(input);
    expect(old.measure!.measureKey).toBeUndefined();
    expect(once[1]).toBe(exit);
    expect(once[2]).toBe(unmeasured);
    const twice = migrateItemsToV48(once);
    expect(twice[0]).toBe(once[0]);
  });

  it('keeps an existing key', () => {
    const l = line('x');
    const keyed = { ...l, measure: measure({ measureKey: textMeasureSourceKey(l) }) };
    expect(migrateItemsToV48([keyed])[0]).toBe(keyed);
  });
});

describe('migrateItemsToCurrentVersion v48 chain', () => {
  it('runs v46 → v47 → v48 in order', () => {
    const old = line('א\nב', { measure: measure(), previewDataUrl: preview });
    const [m] = migrateItemsToCurrentVersion([old], 46);
    expect(asLine(m).raw).toBe('א ב');
    expect(asLine(m).measure!.measureKey).toBeNull();
    expect(asLine(m).previewDataUrl).toBe(preview);
  });

  it('leaves v47 and v48 files with good caches as they were (round trip)', () => {
    const l = line('אם $a$ אז', { previewDataUrl: preview });
    const keyed = { ...l, measure: measure({ measureKey: textMeasureSourceKey(l) }) };
    // The shared normalizer copies items, so compare values.
    expect(migrateItemsToCurrentVersion([keyed], 48)[0]).toEqual(keyed);
    const fromV47 = migrateItemsToCurrentVersion([line('x', { measure: measure(), previewDataUrl: preview })], 47);
    expect(asLine(fromV47[0]).measure!.measureKey).toBeNull();
    const again = migrateItemsToCurrentVersion(fromV47, 48);
    expect(again[0]).toEqual(fromV47[0]);
  });

  it('drops a stale text cache in a current file too', () => {
    const l = line('אם $a$ אז', { previewDataUrl: preview, measureError: null });
    const stale = { ...l, measure: measure({ measureKey: 'from another source' }) };
    const [m] = migrateItemsToCurrentVersion([stale], 48);
    expect(asLine(m)).toMatchObject({ measure: null, previewDataUrl: null, segmentMeasures: null, mathChildMeasures: null });
    expect(stale.measure).not.toBeNull();
  });
});
