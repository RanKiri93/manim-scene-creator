import { describe, expect, it } from 'vitest';
import { migrateItemsToV49 } from '@/lib/migrateProjectToV49';
import { migrateItemsToCurrentVersion } from '@/lib/migrateLoadedItems';
import { PROJECT_VERSION } from '@/lib/constants';
import {
  createAxes,
  createGraphFieldItem,
  createGraphFunctionSeries,
  createTextLine,
  defaultSceneDefaults,
} from '@/store/factories';
import type { AxesItem, GraphFieldItem, GraphFunctionSeriesItem, MeasureResult, SceneItem, TextLineItem } from '@/types/scene';

const defaults = defaultSceneDefaults();

function legacyAxes(includeTip: boolean): AxesItem {
  const a = createAxes(defaults, 0);
  delete a.axisVisibility;
  delete a.xTicks;
  delete a.yTicks;
  return { ...a, includeTip };
}

function legacyField(): GraphFieldItem {
  const f = createGraphFieldItem('ax', 0);
  delete f.directionOnly;
  return f;
}

function legacySeries(): GraphFunctionSeriesItem {
  const s = createGraphFunctionSeries('ax', 0);
  delete s.showIndexLabel;
  return s;
}

const measure = { width: 2, height: 1, pngBase64: 'AA==', measureKey: 'k' } as MeasureResult;

describe('migrateItemsToV49', () => {
  it('is version 49', () => {
    expect(PROJECT_VERSION).toBe(49);
  });

  it('backfills both axes and both ticks, and leaves tips following includeTip', () => {
    for (const includeTip of [true, false]) {
      const [m] = migrateItemsToV49([legacyAxes(includeTip)]) as AxesItem[];
      expect(m).toMatchObject({ axisVisibility: 'both', xTicks: true, yTicks: true, includeTip });
      expect(m).not.toHaveProperty('xTip');
      expect(m).not.toHaveProperty('yTip');
    }
  });

  it('keeps partial authored overrides and dormant labels', () => {
    const a = { ...legacyAxes(true), axisVisibility: 'x' as const, yTip: false, yLabel: 'dormant' };
    const [m] = migrateItemsToV49([a]) as AxesItem[];
    expect(m).toMatchObject({ axisVisibility: 'x', xTicks: true, yTicks: true, yTip: false, yLabel: 'dormant' });
  });

  it('backfills the two false toggles', () => {
    const [f, s] = migrateItemsToV49([legacyField(), legacySeries()]);
    expect((f as GraphFieldItem).directionOnly).toBe(false);
    expect((s as GraphFunctionSeriesItem).showIndexLabel).toBe(false);
  });

  it('does not mutate input, is idempotent, copies only changed items', () => {
    const line: TextLineItem = { ...createTextLine(defaults), raw: 'x', measure, previewDataUrl: 'data:image/png;base64,AA==' };
    const field = { ...legacyField(), directionOnly: true };
    const input: SceneItem[] = [legacyAxes(true), line, field];
    const once = migrateItemsToV49(input);
    expect(input[0]).not.toHaveProperty('axisVisibility');
    expect(once[1]).toBe(line);
    expect(once[2]).toBe(field);
    const twice = migrateItemsToV49(once);
    twice.forEach((it, i) => expect(it).toBe(once[i]));
  });

  it('never stamps a cached measurement as unwrapped and keeps its preview', () => {
    const line: TextLineItem = { ...createTextLine(defaults), raw: 'x', measure, previewDataUrl: 'data:image/png;base64,AA==' };
    const [m] = migrateItemsToV49([line]) as TextLineItem[];
    expect(m.measure).not.toHaveProperty('autoWrapped');
    expect(m.previewDataUrl).toBe('data:image/png;base64,AA==');
  });
});

describe('migrateItemsToCurrentVersion v49 chain', () => {
  it('upgrades v47 and v48 items to v49 defaults', () => {
    for (const from of [47, 48]) {
      const out = migrateItemsToCurrentVersion([legacyAxes(false), legacyField(), legacySeries()], from);
      expect(out[0]).toMatchObject({ axisVisibility: 'both', xTicks: true, yTicks: true, includeTip: false });
      expect(out[1]).toMatchObject({ directionOnly: false });
      expect(out[2]).toMatchObject({ showIndexLabel: false });
    }
  });

  it('round-trips v49 non-default choices unchanged', () => {
    const a: AxesItem = { ...createAxes(defaults, 0), axisVisibility: 'y', xTicks: false, xTip: true, yTip: false };
    const f: GraphFieldItem = { ...createGraphFieldItem('ax', 0), directionOnly: true };
    const s: GraphFunctionSeriesItem = { ...createGraphFunctionSeries('ax', 0), showIndexLabel: true };
    expect(migrateItemsToCurrentVersion([a, f, s], 49)).toEqual([a, f, s]);
  });
});
