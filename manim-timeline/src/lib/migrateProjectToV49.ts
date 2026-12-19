import type { SceneItem } from '@/types/scene';

/**
 * v49: per-axis display, equal-length field arrows and the function-series index label.
 * - Axes: `axisVisibility: 'both'`, `xTicks`/`yTicks: true`. `xTip`/`yTip` stay absent so both
 *   tips keep following `includeTip`; authored values are kept.
 * - Graph field: `directionOnly: false`. Function series: `showIndexLabel: false`.
 * Text measurements are left alone: `autoWrapped` stays unknown (never stamped false), and
 * previews are kept. Idempotent; copies only items it changes; never mutates its input.
 */
export function migrateItemsToV49(items: readonly SceneItem[]): SceneItem[] {
  return items.map((it) => {
    if (it.kind === 'axes') {
      if (it.axisVisibility !== undefined && it.xTicks !== undefined && it.yTicks !== undefined) return it;
      return {
        ...it,
        axisVisibility: it.axisVisibility ?? 'both',
        xTicks: it.xTicks ?? true,
        yTicks: it.yTicks ?? true,
      };
    }
    if (it.kind === 'graphField') {
      return it.directionOnly === undefined ? { ...it, directionOnly: false } : it;
    }
    if (it.kind === 'graphFunctionSeries') {
      return it.showIndexLabel === undefined ? { ...it, showIndexLabel: false } : it;
    }
    return it;
  });
}
