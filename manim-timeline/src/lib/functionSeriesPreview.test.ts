import { describe, expect, it } from 'vitest';
import { createGraphFunctionSeries } from '@/store/factories';
import {
  functionSeriesIndexAt,
  functionSeriesIndexLabelAnchor,
  functionSeriesIndexLabelText,
} from '@/lib/functionSeriesPreview';
import type { GraphFunctionSeriesItem } from '@/types/scene';

function series(patch: Partial<GraphFunctionSeriesItem> = {}): GraphFunctionSeriesItem {
  // Curves 1 s each with 0.5 s waits: n starts at 0, 1.5, 3, … after the series start.
  const s = createGraphFunctionSeries('ax', 4);
  return { ...s, defaults: { ...s.defaults, animDuration: 1, waitAfter: 0.5 }, showIndexLabel: true, ...patch };
}

describe('functionSeriesIndexAt', () => {
  it('is the latest begun n, held across waits and after the last curve', () => {
    const s = series({ nMin: 1, nMax: 3 });
    expect(functionSeriesIndexAt(s, -0.01)).toBeNull();
    expect(functionSeriesIndexAt(s, 0)).toBe(1);
    expect(functionSeriesIndexAt(s, 1.2)).toBe(1); // in the wait after n = 1
    expect(functionSeriesIndexAt(s, 1.5)).toBe(2); // exact boundary: n = 2 has begun
    expect(functionSeriesIndexAt(s, 1.49)).toBe(1);
    expect(functionSeriesIndexAt(s, 3)).toBe(3);
    expect(functionSeriesIndexAt(s, 60)).toBe(3);
  });

  it('shows the destination from the start of a replacement morph', () => {
    const s = series({ nMin: 1, nMax: 3, mode: 'replacement' });
    expect(functionSeriesIndexAt(s, 1.5)).toBe(2);
    expect(functionSeriesIndexAt(s, 2)).toBe(2);
  });

  it('goes from negative n through zero, in both display modes', () => {
    for (const displayMode of ['individual', 'partialSum'] as const) {
      const s = series({ nMin: -2, nMax: 1, displayMode });
      expect([0, 1.5, 3, 4.5].map((t) => functionSeriesIndexAt(s, t))).toEqual([-2, -1, 0, 1]);
    }
  });

  it('follows per-n overrides of duration and wait', () => {
    const s = series({ nMin: 1, nMax: 3, perN: { '1': { animDuration: 2, waitAfter: 3 } } });
    expect(functionSeriesIndexAt(s, 4.99)).toBe(1);
    expect(functionSeriesIndexAt(s, 5)).toBe(2);
  });

  it('static accumulation shows the last index from time zero', () => {
    const s = series({ nMin: 1, nMax: 4, mode: 'accumulation', visibleAtSceneStart: true });
    expect(functionSeriesIndexAt(s, 0)).toBe(4);
  });

  it('shows nothing for a disabled, invalid or empty series', () => {
    expect(functionSeriesIndexAt(series({ topLevelError: 'bad' }), 1)).toBeNull();
    expect(functionSeriesIndexAt(series({ perNErrors: { '2': 'bad' } }), 1)).toBeNull();
    expect(functionSeriesIndexAt(series({ jsExpr: 'Math.sin(' }), 1)).toBeNull();
    expect(functionSeriesIndexAt(series({ nMin: 3, nMax: 3 }), 1)).toBeNull();
    expect(functionSeriesIndexAt(series(), Number.NaN)).toBeNull();
  });

  it('labels and anchors at the axes domain top right', () => {
    expect(functionSeriesIndexLabelText(-1)).toBe('n = -1');
    expect(functionSeriesIndexLabelAnchor({ xRange: [-3, 5, 1], yRange: [-1, 2, 1] })).toEqual({ x: 5, y: 2 });
  });
});
