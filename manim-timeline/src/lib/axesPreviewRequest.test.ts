import { describe, expect, it } from 'vitest';
import { createAxes, defaultSceneDefaults } from '@/store/factories';
import {
  AXES_PREVIEW_METADATA_VERSION,
  axesPreviewNeedsAxisOptions,
  axesPreviewVisualKey,
  axisVisibilityOf,
  buildAxesPreviewRequestBody,
  resolveAxisDisplay,
  storedAxisTip,
} from '@/lib/axesPreviewRequest';

describe('axesPreviewRequest', () => {
  it('buildAxesPreviewRequestBody matches visual fields only ordering', () => {
    const ax = createAxes(defaultSceneDefaults(), 0);
    ax.xRange = [-2, 4, 0.5];
    ax.yRange = [1, 5, 1];
    ax.scaleX = 1.2;
    ax.scaleY = 0.9;
    ax.xLabel = 't';
    ax.yLabel = 's';
    ax.includeNumbers = true;
    ax.includeTip = false;
    ax.axisColor = '#abc';
    ax.axisStrokeWidth = 2;
    ax.tickLength = 0.1;
    ax.tickColor = '#def';
    ax.tickStrokeWidth = 1.5;
    ax.numberColor = '#111';
    ax.numberFontSize = 20;
    ax.tipShape = 'StealthTip';
    ax.tipHeight = 0.2;

    const body = buildAxesPreviewRequestBody(ax);
    expect(body.x_range).toEqual([-2, 4, 0.5]);
    expect(body.include_tip).toBe(false);
    expect(body.tip_shape).toBe('StealthTip');
    expect(body.tip_height).toBe(0.2);
    expect(body.axis_color).toBe('#abc');
  });

  it('axesPreviewVisualKey changes when stroke changes', () => {
    const a = createAxes(defaultSceneDefaults(), 0);
    const b = createAxes(defaultSceneDefaults(), 0);
    b.axisStrokeWidth = 3;
    expect(axesPreviewVisualKey(a)).not.toBe(axesPreviewVisualKey(b));
    expect(axesPreviewVisualKey(a)).toMatch(new RegExp(`^${AXES_PREVIEW_METADATA_VERSION}:`));
  });

  it('axesPreviewVisualKey ignores timeline fields', () => {
    const a = createAxes(defaultSceneDefaults(), 0);
    const b = createAxes(defaultSceneDefaults(), 0);
    b.startTime = 99;
    b.duration = 0.5;
    b.layer = 7;
    expect(axesPreviewVisualKey(a)).toBe(axesPreviewVisualKey(b));
  });

  it('ordinary axes send no per-axis fields, so their key stays as before v49', () => {
    const legacy = createAxes(defaultSceneDefaults(), 0);
    delete legacy.axisVisibility;
    delete legacy.xTicks;
    delete legacy.yTicks;
    const current = createAxes(defaultSceneDefaults(), 0);
    const body = buildAxesPreviewRequestBody(current);
    expect(body).not.toHaveProperty('axis_visibility');
    expect(axesPreviewNeedsAxisOptions(body)).toBe(false);
    expect(axesPreviewVisualKey(current)).toBe(axesPreviewVisualKey(legacy));
    // Explicit tips equal to includeTip are still ordinary.
    current.xTip = current.includeTip;
    expect(buildAxesPreviewRequestBody(current)).not.toHaveProperty('x_tip');
  });

  it('custom display sends all five stage-4 fields and changes the key per option', () => {
    const ax = createAxes(defaultSceneDefaults(), 0);
    ax.includeTip = true;
    ax.axisVisibility = 'x';
    ax.xTicks = false;
    const body = buildAxesPreviewRequestBody(ax);
    expect(body).toMatchObject({ axis_visibility: 'x', x_ticks: false, y_ticks: true, x_tip: true, y_tip: true });
    expect(axesPreviewNeedsAxisOptions(body)).toBe(true);
    const keys = new Set<string>();
    for (const patch of [{}, { axisVisibility: 'y' as const }, { yTicks: false }, { xTip: false }, { yTip: false }]) {
      keys.add(axesPreviewVisualKey({ ...ax, ...patch }));
    }
    expect(keys.size).toBe(5);
  });
});

describe('resolveAxisDisplay', () => {
  it('defaults: both axes, ticks on, tips follow includeTip', () => {
    const ax = createAxes(defaultSceneDefaults(), 0);
    ax.includeTip = false;
    ax.includeNumbers = true;
    delete ax.axisVisibility;
    delete ax.xTicks;
    delete ax.yTicks;
    const d = resolveAxisDisplay(ax);
    expect(d.custom).toBe(false);
    expect(d.x).toEqual({ visible: true, ticks: true, tip: false, numbers: true, label: ax.xLabel.trim() });
  });

  it('a hidden axis masks its decorations but keeps the stored settings', () => {
    const ax = createAxes(defaultSceneDefaults(), 0);
    ax.includeNumbers = true;
    ax.axisVisibility = 'y';
    ax.xLabel = 't';
    const d = resolveAxisDisplay(ax);
    expect(d.x).toEqual({ visible: false, ticks: false, tip: false, numbers: false, label: '' });
    expect(d.y.visible).toBe(true);
    expect(d.custom).toBe(true);
    expect(ax.xLabel).toBe('t');
  });

  it('storedAxisTip: own setting, else includeTip, regardless of visibility', () => {
    const ax = createAxes(defaultSceneDefaults(), 0);
    ax.includeTip = false;
    ax.axisVisibility = 'y';
    expect(storedAxisTip(ax, 'x')).toBe(false);
    ax.xTip = true;
    expect(storedAxisTip(ax, 'x')).toBe(true);
    expect(resolveAxisDisplay(ax).x.tip).toBe(false); // hidden axis draws no tip
    expect(storedAxisTip(ax, 'y')).toBe(false);
    expect(axisVisibilityOf({ axisVisibility: 'bogus' as never })).toBe('both');
  });

  it('tips opposite to each other', () => {
    const ax = createAxes(defaultSceneDefaults(), 0);
    ax.includeTip = true;
    ax.yTip = false;
    const d = resolveAxisDisplay(ax);
    expect([d.x.tip, d.y.tip]).toEqual([true, false]);
    expect(d.custom).toBe(true);
  });
});
