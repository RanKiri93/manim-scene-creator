import type { AxesItem, AxisVisibility } from '@/types/scene';

/** Increment whenever the `/api/preview_axes` response/transform contract changes. */
export const AXES_PREVIEW_METADATA_VERSION = 2;

/** JSON body for `POST /api/preview_axes` (snake_case matches measure server). */
export interface AxesPreviewRequestBody {
  x_range: [number, number, number];
  y_range: [number, number, number];
  scale_x: number;
  scale_y: number;
  x_label: string;
  y_label: string;
  include_numbers: boolean;
  include_tip: boolean;
  axis_color: string | null;
  axis_stroke_width: number | null;
  tick_length: number | null;
  tick_color: string | null;
  tick_stroke_width: number | null;
  number_color: string | null;
  number_font_size: number | null;
  tip_shape: string | null;
  tip_height: number | null;
  tip_width: number | null;
  tip_stroke_width: number | null;
  tip_fill_opacity: number | null;
  /**
   * Per-axis display (measure server stage 4). Sent only when the axes differ from the ordinary
   * two-axis look, so ordinary requests and their cache keys stay as they were.
   */
  axis_visibility?: AxisVisibility;
  x_ticks?: boolean;
  y_ticks?: boolean;
  x_tip?: boolean | null;
  y_tip?: boolean | null;
}

/** What one axis of an axes item actually draws. */
export interface AxisDisplay {
  /** The axis is drawn. A hidden axis keeps its range and basis (an invisible shaft in Manim). */
  visible: boolean;
  /** Tick marks drawn (false on a hidden axis). */
  ticks: boolean;
  /** Arrow tip drawn (false on a hidden axis). */
  tip: boolean;
  /** Numbers drawn (false on a hidden axis). They sit at the tick places, with or without ticks. */
  numbers: boolean;
  /** Axis label drawn, trimmed; '' when none or hidden. */
  label: string;
}

export interface ResolvedAxisDisplay {
  x: AxisDisplay;
  y: AxisDisplay;
  /** True when this differs from the ordinary look (both axes, ticks on, tips = `includeTip`). */
  custom: boolean;
}

/** Effective axis visibility (absent or unknown = both). */
export function axisVisibilityOf(axes: Pick<AxesItem, 'axisVisibility'>): AxisVisibility {
  return axes.axisVisibility === 'x' || axes.axisVisibility === 'y' ? axes.axisVisibility : 'both';
}

/**
 * The tip setting stored for one axis: its own `xTip`/`yTip` when set, else the shared
 * `includeTip`. Ignores visibility (a hidden axis keeps this setting; see `resolveAxisDisplay`).
 */
export function storedAxisTip(axes: Pick<AxesItem, 'includeTip' | 'xTip' | 'yTip'>, axis: 'x' | 'y'): boolean {
  const own = axis === 'x' ? axes.xTip : axes.yTip;
  return typeof own === 'boolean' ? own : !!axes.includeTip;
}

/**
 * Effective per-axis display of an axes item (v49 fields with their defaults): visibility
 * (absent = both), ticks (absent = on), tips (absent = `includeTip`). A hidden axis masks all its
 * decorations without changing the stored settings. Shared by preview, raster request and export.
 */
export function resolveAxisDisplay(axes: AxesItem): ResolvedAxisDisplay {
  const vis = axisVisibilityOf(axes);
  const showX = vis !== 'y';
  const showY = vis !== 'x';
  const tipX = storedAxisTip(axes, 'x');
  const tipY = storedAxisTip(axes, 'y');
  const ticksX = axes.xTicks !== false;
  const ticksY = axes.yTicks !== false;
  const label = (s: unknown) => (typeof s === 'string' ? s.trim() : '');
  const x: AxisDisplay = {
    visible: showX,
    ticks: showX && ticksX,
    tip: showX && tipX,
    numbers: showX && !!axes.includeNumbers,
    label: showX ? label(axes.xLabel) : '',
  };
  const y: AxisDisplay = {
    visible: showY,
    ticks: showY && ticksY,
    tip: showY && tipY,
    numbers: showY && !!axes.includeNumbers,
    label: showY ? label(axes.yLabel) : '',
  };
  const custom =
    vis !== 'both' || !ticksX || !ticksY || tipX !== !!axes.includeTip || tipY !== !!axes.includeTip;
  return { x, y, custom };
}

export function buildAxesPreviewRequestBody(item: AxesItem): AxesPreviewRequestBody {
  const tip =
    item.tipShape && item.tipShape !== 'default' ? item.tipShape : null;
  const display = resolveAxisDisplay(item);
  const perAxis = display.custom
    ? {
        axis_visibility: axisVisibilityOf(item),
        x_ticks: item.xTicks !== false,
        y_ticks: item.yTicks !== false,
        x_tip: storedAxisTip(item, 'x'),
        y_tip: storedAxisTip(item, 'y'),
      } satisfies Partial<AxesPreviewRequestBody>
    : {};
  return {
    x_range: [item.xRange[0], item.xRange[1], item.xRange[2]],
    y_range: [item.yRange[0], item.yRange[1], item.yRange[2]],
    scale_x: item.scaleX,
    scale_y: item.scaleY,
    x_label: item.xLabel ?? '',
    y_label: item.yLabel ?? '',
    include_numbers: item.includeNumbers,
    include_tip: item.includeTip,
    axis_color: item.axisColor?.trim() || null,
    axis_stroke_width:
      typeof item.axisStrokeWidth === 'number' &&
      Number.isFinite(item.axisStrokeWidth)
        ? item.axisStrokeWidth
        : null,
    tick_length:
      typeof item.tickLength === 'number' && Number.isFinite(item.tickLength)
        ? item.tickLength
        : null,
    tick_color: item.tickColor?.trim() || null,
    tick_stroke_width:
      typeof item.tickStrokeWidth === 'number' &&
      Number.isFinite(item.tickStrokeWidth)
        ? item.tickStrokeWidth
        : null,
    number_color: item.numberColor?.trim() || null,
    number_font_size:
      typeof item.numberFontSize === 'number' &&
      Number.isFinite(item.numberFontSize)
        ? item.numberFontSize
        : null,
    tip_shape: tip,
    tip_height:
      typeof item.tipHeight === 'number' && Number.isFinite(item.tipHeight)
        ? item.tipHeight
        : null,
    tip_width:
      typeof item.tipWidth === 'number' && Number.isFinite(item.tipWidth)
        ? item.tipWidth
        : null,
    tip_stroke_width:
      typeof item.tipStrokeWidth === 'number' &&
      Number.isFinite(item.tipStrokeWidth)
        ? item.tipStrokeWidth
        : null,
    tip_fill_opacity:
      typeof item.tipFillOpacity === 'number' &&
      Number.isFinite(item.tipFillOpacity)
        ? item.tipFillOpacity
        : null,
    ...perAxis,
  };
}

/** Whether the request asks the server for per-axis options (old servers ignore them). */
export function axesPreviewNeedsAxisOptions(body: AxesPreviewRequestBody): boolean {
  return body.axis_visibility !== undefined;
}

/** Stable string for change detection and skip logic. */
export function axesPreviewVisualKey(item: AxesItem): string {
  return `${AXES_PREVIEW_METADATA_VERSION}:${JSON.stringify(buildAxesPreviewRequestBody(item))}`;
}
