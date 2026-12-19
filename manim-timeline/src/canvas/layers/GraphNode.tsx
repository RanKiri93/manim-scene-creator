import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { clipWindowAlpha } from '@/lib/clipWindows';
import { laggedMemberProgress, manimSmooth } from '@/lib/axesCreatePlan';
import { clipPolylineByProgress } from '@/lib/createPlaybackPreview';
import type Konva from 'konva';
import type { KonvaEventObject } from 'konva/lib/Node';
import { Group, Rect, Line, Circle, Text, Ellipse, Arrow, Image as KonvaImage } from 'react-konva';
import type {
  AxesItem,
  GraphAreaCurveSource,
  GraphAreaItem,
  GraphDotItem,
  GraphFieldItem,
  ItemId,
  SceneItem,
} from '@/types/scene';
import { DEFAULT_FIELD_ARROW_STROKE_WIDTH, resolveGraphOverlayLineStyle } from '@/types/scene';
import type { GraphAxesDrawSlot } from '@/lib/graphPreview';
import {
  buildFunctionSeriesDrawSpec,
  functionSeriesDashArray,
  functionSeriesIndexAt,
  functionSeriesIndexLabelAnchor,
  functionSeriesIndexLabelText,
  FUNCTION_SERIES_INDEX_LABEL_COLOR,
  FUNCTION_SERIES_INDEX_LABEL_FONT_SIZE,
  FUNCTION_SERIES_INDEX_LABEL_INSET,
} from '@/lib/functionSeriesPreview';
import { effectiveStart } from '@/lib/time';
import { buildPointSequenceDrawSpec } from '@/lib/pointSequencePreview';
import { functionSeriesIsDisabled, pointSequenceIsDisabled } from '@/lib/graphPreview';
import { useDragSnap } from '@/canvas/hooks/useDragSnap';
import { FRAME_W, FRAME_H } from '@/lib/constants';
import { useSceneStore } from '@/store/useSceneStore';
import {
  evalGraphField,
  colorForMagnitude,
  rk4Step2d,
} from '@/canvas/layers/graphFieldPreview';
import { graphFieldArrowDelta } from '@/lib/graphFieldDisplay';
import { FIELD_COLORMAP_HEX } from '@/codegen/fieldColormap';
import { liveValueParameter, liveValueSlope } from '@/lib/graphLiveValue';
import { curveSourceFunction, fillWithAlpha, riemannPhase, riemannRects } from '@/lib/riemann';
import { effectiveTrace, graphDotTrail, TRAIL_STROKE_UNITS_PER_WIDTH } from '@/lib/graphDotTrail';
import { createGraphStreamPoint } from '@/store/factories';
import {
  buildAxesCreatePreviewSpec,
  buildGraphDotPreviewSpec,
  buildPlotCreatePreviewSpec,
  buildCurveCreatePreviewSpec,
  clampedAxesZeroOffsets,
} from '@/lib/graphCreatePreview';
import {
  effectColor,
  effectColorOverride,
  effectScale,
  uncreateAsUndraw,
  exitPreviewForTarget,
  graphAreaIntroProgress,
  graphDotIntroOpacity,
  graphFollowPreviewPosition,
  type ExitPreviewState,
} from '@/lib/visualPlaybackPreview';
import { axesRasterCoordinateGeometry, axesRasterGeometry, axesRasterLocalToGraph, axesVectorOverlayOffset, axesOverlayPoint } from '@/lib/axesRasterPreview';
import { resolveGraphDotPosition } from '@/lib/graphMotion';
import { CANVAS_CHROME } from '@/lib/theme';
import { areaCanReveal, areaRevealWindow, effectiveAreaIntroStyle, type AreaRevealWindow } from '@/lib/graphAreaReveal';

function evalGraphY(jsExpr: string, x: number): number | null {
  try {
    const y = new Function('x', `return ${jsExpr}`)(x) as number;
    return Number.isFinite(y) ? y : null;
  } catch {
    return null;
  }
}

function yFromAreaCurveSource(
  src: GraphAreaCurveSource,
  x: number,
  itemsMap: Map<ItemId, SceneItem>,
): number | null {
  if (src.sourceKind === 'plot') {
    const p = itemsMap.get(src.plotId);
    if (!p || p.kind !== 'graphPlot') return null;
    return evalGraphY(p.fn.jsExpr, x);
  }
  return evalGraphY(src.jsExpr, x);
}

function graphAreaPreviewPoints(
  area: GraphAreaItem,
  itemsMap: Map<ItemId, SceneItem>,
  xMin: number,
  xMax: number,
  _yMin: number,
  _yMax: number,
  toLocal: (gx: number, gy: number) => { lx: number; ly: number },
  /** Part of a curve area shown during a sweep / rise entrance (null = all of it). */
  reveal: AreaRevealWindow | null = null,
): number[] | null {
  const m = area.mode;
  const axLo = xMin;
  const axHi = xMax;
  const k = reveal?.k ?? 1;

  if (m.areaKind === 'underCurve') {
    const xa = Math.max(axLo, Math.min(axHi, reveal?.lo ?? m.xMin));
    const xb = Math.max(axLo, Math.min(axHi, reveal?.hi ?? m.xMax));
    if (!(xb > xa)) return null;
    const steps = 80;
    const pts: number[] = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const gx = xa + t * (xb - xa);
      const y = yFromAreaCurveSource(m.curve, gx, itemsMap);
      if (y == null) continue;
      const { lx, ly } = toLocal(gx, k * y);
      pts.push(lx, ly);
    }
    if (pts.length < 4) return null;
    const br = toLocal(xb, 0);
    const bl = toLocal(xa, 0);
    return [...pts, br.lx, br.ly, bl.lx, bl.ly];
  }

  if (m.areaKind === 'betweenCurves') {
    const xa = Math.max(axLo, Math.min(axHi, reveal?.lo ?? m.xMin));
    const xb = Math.max(axLo, Math.min(axHi, reveal?.hi ?? m.xMax));
    if (!(xb > xa)) return null;
    const steps = 80;
    const lower: { lx: number; ly: number }[] = [];
    const upper: { lx: number; ly: number }[] = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const gx = xa + t * (xb - xa);
      const y1 = yFromAreaCurveSource(m.lower, gx, itemsMap);
      const y2 = yFromAreaCurveSource(m.upper, gx, itemsMap);
      if (y1 != null) lower.push(toLocal(gx, y1));
      // Rise: the top climbs from the lower curve to the upper one.
      if (y2 != null) upper.push(toLocal(gx, y1 != null ? y1 + k * (y2 - y1) : y2));
    }
    if (lower.length < 2 || upper.length < 2) return null;
    const pts: number[] = [];
    for (const p of lower) pts.push(p.lx, p.ly);
    for (let i = upper.length - 1; i >= 0; i--) {
      const p = upper[i]!;
      pts.push(p.lx, p.ly);
    }
    return pts;
  }

  if (m.areaKind === 'parallelogramFour') {
    return m.corners.flatMap((c) => {
      const p = toLocal(c.x, c.y);
      return [p.lx, p.ly];
    });
  }

  if (m.areaKind === 'parallelogramVec') {
    const { ox, oy, ux, uy, vx, vy } = m;
    const corners = [
      toLocal(ox, oy),
      toLocal(ox + ux, oy + uy),
      toLocal(ox + ux + vx, oy + uy + vy),
      toLocal(ox + vx, oy + vy),
    ];
    return corners.flatMap((p) => [p.lx, p.ly]);
  }

  return null;
}

interface GraphNodeProps {
  axes: AxesItem;
  drawOrder: GraphAxesDrawSlot[];
  field: GraphFieldItem | null;
  /** When set, clicks add streamline seeds to this field item. */
  streamPlacementFieldId: ItemId | null;
  isSelected: boolean;
  /** Hide editor chrome (bbox stroke, drag handle) and rely on parent to hide grid. */
  renderLikePreview?: boolean;
  canvasWidth: number;
  canvasHeight: number;
  resolvedX: number;
  resolvedY: number;
  frameOffset: { x: number; y: number };
  currentTime: number;
  itemsMap: Map<ItemId, SceneItem>;
}

export default function GraphNode({
  axes,
  drawOrder,
  field,
  streamPlacementFieldId,
  isSelected,
  renderLikePreview = false,
  canvasWidth,
  canvasHeight,
  resolvedX,
  resolvedY,
  frameOffset,
  currentTime,
  itemsMap,
}: GraphNodeProps) {
  const updateItem = useSceneStore((s) => s.updateItem);
  const audioItems = useSceneStore((s) => s.audioItems);
  const selectedIds = useSceneStore((s) => s.selectedIds);
  const isPlaying = useSceneStore((s) => s.isPlaying);

  const pxPerUnitX = canvasWidth / FRAME_W;
  const pxPerUnitY = canvasHeight / FRAME_H;

  const canvasToManim = (cx: number, cy: number) => ({
    mx: (cx / canvasWidth - 0.5) * FRAME_W - frameOffset.x,
    my: (0.5 - cy / canvasHeight) * FRAME_H - frameOffset.y,
  });

  const placement = Boolean(streamPlacementFieldId) && isSelected;

  const { onDragStart, onDragMove, onDragEnd, onClick, draggable: baseDraggable } = useDragSnap({
    itemId: axes.id,
    posSteps: axes.posSteps,
    canvasToManim,
    locked: axes.locked === true,
  });
  const draggable = baseDraggable && !placement;
  /** Bbox ignores pointer when a dedicated handle is used so drag always starts cleanly. */
  const bboxListening = placement || !draggable;

  const posX = (resolvedX / FRAME_W + 0.5) * canvasWidth;
  const posY = (0.5 - resolvedY / FRAME_H) * canvasHeight;

  const [xMin, xMax] = axes.xRange;
  const [yMin, yMax] = axes.yRange;
  const axW = (xMax - xMin) * axes.scaleX * pxPerUnitX;
  const axH = (yMax - yMin) * axes.scaleY * pxPerUnitY;

  const { ox, oy } = clampedAxesZeroOffsets({
    xRange: axes.xRange,
    yRange: axes.yRange,
    axW,
    axH,
  });

  const axesPreviewSpecBase = useMemo(
    () =>
      buildAxesCreatePreviewSpec({
        axes,
        time: currentTime,
        itemsMap,
        audioItems,
        axW,
        axH,
        ox,
        oy,
        xMin,
        xMax,
        yMin,
        yMax,
        scenePxPerUnit: (pxPerUnitX + pxPerUnitY) / 2,
        pxPerUnitX: pxPerUnitX,
        pxPerUnitY: pxPerUnitY,
      }),
    [
      axes,
      currentTime,
      itemsMap,
      audioItems,
      axW,
      axH,
      ox,
      oy,
      xMin,
      xMax,
      yMin,
      yMax,
      pxPerUnitX,
      pxPerUnitY,
    ],
  );
  // Colour blinks / colour target clips on the axes: export `.set_color` recolours every part.
  const axesTinted = effectColorOverride(axes.id, '#ffffff', currentTime, itemsMap) != null;
  const axesPreviewSpec = axesTinted
    ? {
        ...axesPreviewSpecBase,
        axisStrokeColor: effectColor(axes.id, axesPreviewSpecBase.axisStrokeColor, currentTime, itemsMap),
        tickStrokeColor: effectColor(axes.id, axesPreviewSpecBase.tickStrokeColor, currentTime, itemsMap),
        numberColor: effectColor(axes.id, axesPreviewSpecBase.numberColor, currentTime, itemsMap),
        axisLabelColor: effectColor(axes.id, axesPreviewSpecBase.axisLabelColor, currentTime, itemsMap),
      }
    : axesPreviewSpecBase;

  // Manim-rasterized axes image: only used once the axes Create has completed
  // and the cached raster matches the current visual settings.
  // Missing/stale/loading rasters fall back to the fast vector preview below.
  // The loaded image is keyed by its data URL so a removed or replaced URL
  // reads as "no image" without a synchronous setState-in-effect reset
  // (see `react-hooks/set-state-in-effect`).
  const axesRasterUrl =
    typeof axes.axisPreviewDataUrl === 'string' &&
    axes.axisPreviewDataUrl.trim()
      ? axes.axisPreviewDataUrl
      : null;
  const [loadedRaster, setLoadedRaster] = useState<{
    url: string;
    img: HTMLImageElement;
  } | null>(null);
  useEffect(() => {
    if (!axesRasterUrl) return;
    let cancelled = false;
    const el = new window.Image();
    el.onload = () => {
      if (!cancelled) setLoadedRaster({ url: axesRasterUrl, img: el });
    };
    el.onerror = () => {
      if (!cancelled)
        setLoadedRaster((cur) => (cur?.url === axesRasterUrl ? null : cur));
    };
    el.src = axesRasterUrl;
    return () => {
      cancelled = true;
      el.onload = null;
      el.onerror = null;
    };
  }, [axesRasterUrl]);
  const axesRasterImg =
    loadedRaster && loadedRaster.url === axesRasterUrl
      ? loadedRaster.img
      : null;

  const axesRasterGeom = useMemo(
    () =>
      axesRasterGeometry({
        axes,
        time: currentTime,
        itemsMap,
        audioItems,
        pxPerUnitX,
        pxPerUnitY,
      }),
    [axes, currentTime, itemsMap, audioItems, pxPerUnitX, pxPerUnitY],
  );
  const axesCoordinateGeom = useMemo(
    () => axesRasterCoordinateGeometry({ axes, pxPerUnitX, pxPerUnitY }),
    [axes, pxPerUnitX, pxPerUnitY],
  );
  const useAxesRaster = axesRasterGeom != null && axesRasterImg != null && !axesTinted;
  const vectorAxesOffset = useMemo(
    () => !useAxesRaster && axesCoordinateGeom
      ? axesVectorOverlayOffset({ geometry: axesCoordinateGeom, xMin, xMax, yMin, yMax, axW, axH })
      : { x: 0, y: 0 },
    [useAxesRaster, axesCoordinateGeom, xMin, xMax, yMin, yMax, axW, axH],
  );

  const plotPolyline = (jsExpr: string, xLo: number, xHi: number): number[] => {
    const points: number[] = [];
    const steps = 200;
    if (!(xHi > xLo)) return points;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = xLo + t * (xHi - xLo);
      let y: number;
      try {
        y = new Function('x', `return ${jsExpr}`)(x) as number;
      } catch {
        continue;
      }
      if (!isFinite(y)) continue;
       const p = toLocal(x, y);
       points.push(p.lx, p.ly);
    }
    return points;
  };

  const toLocal = useCallback(
    (gx: number, gy: number) => {
      const p = axesOverlayPoint({ point: { x: gx, y: gy }, geometry: axesCoordinateGeom, rasterActive: useAxesRaster, vectorOffset: vectorAxesOffset, xMin, xMax, yMin, yMax, axW, axH });
      return { lx: p.x, ly: p.y };
    },
    [axW, axH, xMin, xMax, yMin, yMax, useAxesRaster, axesCoordinateGeom, vectorAxesOffset],
  );

  const curvePolyline = (
    jsXExpr: string,
    jsYExpr: string,
    tLo: number,
    tHi: number,
  ): number[] => {
    const points: number[] = [];
    const steps = 200;
    if (!(tHi > tLo)) return points;
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const tPar = tLo + u * (tHi - tLo);
      let gx: number;
      let gy: number;
      try {
        gx = new Function('t', `return ${jsXExpr}`)(tPar) as number;
        gy = new Function('t', `return ${jsYExpr}`)(tPar) as number;
      } catch {
        continue;
      }
      if (!isFinite(gx) || !isFinite(gy)) continue;
      const { lx, ly } = toLocal(gx, gy);
      points.push(lx, ly);
    }
    return points;
  };

  const fieldMode = field?.fieldMode ?? 'none';
  const cmin = field?.colorSchemeMin ?? 0;
  const cmax = field?.colorSchemeMax ?? 2;
  const cmap = field?.fieldColormap;

  const fieldArrows = useMemo(() => {
    // Full arrows; the render below grows them one after another like Create(vf) (fieldAlpha).
    if (!field || fieldMode === 'none')
      return [] as { key: string; points: number[]; color: string }[];

    const xSpan = xMax - xMin;
    const ySpan = yMax - yMin;
    const step = Math.max(0.05, field.fieldGridStep ?? 0.5);

    // Match Manim's `x_range=[xMin,xMax,step]`/`y_range=[...]` sampling:
    // inclusive sample count on each axis.
    let nx = Math.max(1, Math.round(xSpan / step));
    let ny = Math.max(1, Math.round(ySpan / step));
    // Performance safety cap: coarsen proportionally while preserving the
    // step ratio so the grid stays visually regular.
    const maxCells = 2000;
    if ((nx + 1) * (ny + 1) > maxCells) {
      const scale = Math.sqrt(maxCells / ((nx + 1) * (ny + 1)));
      nx = Math.max(4, Math.floor(nx * scale));
      ny = Math.max(4, Math.floor(ny * scale));
    }

    const dx = xSpan / nx;
    const dy = ySpan / ny;
    const pxPerX = axW / xSpan;
    const pxPerY = axH / ySpan;

    const out: { key: string; points: number[]; color: string }[] = [];
    let ki = 0;
    for (let i = 0; i <= nx; i++) {
      for (let j = 0; j <= ny; j++) {
        const x = xMin + i * dx;
        const y = yMin + j * dy;
        const v = evalGraphField(field, x, y);
        if (!v) continue;
        const [vx, vy] = v;
        const local = axesOverlayPoint({ point: { x, y }, geometry: axesCoordinateGeom, rasterActive: useAxesRaster, vectorOffset: vectorAxesOffset, xMin, xMax, yMin, yMax, axW, axH });
        const { lx, ly } = { lx: local.x, ly: local.y };

        // Arrow delta in scene units (shared with export: `graphFieldArrowDelta`), then pixels.
        // Pixels per scene unit along each axis = pixels per graph unit / scene units per graph unit.
        const delta = graphFieldArrowDelta(field, [vx, vy], axes.scaleX, axes.scaleY);
        if (!delta) continue;
        const mag = Math.hypot(vx, vy);
        const ex = lx + delta.dx * (pxPerX / axes.scaleX);
        const ey = ly - delta.dy * (pxPerY / axes.scaleY);
        const color = colorForMagnitude(mag, cmap, cmin, cmax);
        out.push({
          key: `fa-${ki++}`,
          points: [lx, ly, ex, ey],
          color,
        });
      }
    }
    return out;
  }, [field, fieldMode, xMin, xMax, yMin, yMax, axW, axH, axes.scaleX, axes.scaleY, axesCoordinateGeom, useAxesRaster, vectorAxesOffset, cmap, cmin, cmax]);

  const streamPreviewLines = useMemo(() => {
    // Full stream lines; the render below reveals them one after another like Create(streams).
    if (!field || fieldMode === 'none') return [] as { key: string; points: number[] }[];
    const seeds = field.streamPoints ?? [];
    if (seeds.length === 0) return [];
    const dt = field.streamDt ?? 0.05;
    const vt = field.streamVirtualTime ?? 3;
    const maxSteps = Math.max(2, Math.ceil(vt / dt) + 1);
    const pad = 0.5;
    const fx = (x: number, y: number) => evalGraphField(field, x, y);
    const lines: { key: string; points: number[] }[] = [];
    seeds.forEach((seed, si) => {
      const pts: number[] = [];
      let x = seed.x;
      let y = seed.y;
      for (let k = 0; k < maxSteps; k++) {
        const local = axesOverlayPoint({ point: { x, y }, geometry: axesCoordinateGeom, rasterActive: useAxesRaster, vectorOffset: vectorAxesOffset, xMin, xMax, yMin, yMax, axW, axH });
        const { lx, ly } = { lx: local.x, ly: local.y };
        pts.push(lx, ly);
        const next = rk4Step2d(fx, x, y, dt);
        if (!next) break;
        x = next[0];
        y = next[1];
        if (
          x < xMin - pad ||
          x > xMax + pad ||
          y < yMin - pad ||
          y > yMax + pad
        ) {
          break;
        }
      }
      if (pts.length >= 4) {
        lines.push({ key: `sl-${seed.id ?? si}`, points: pts });
      }
    });
    return lines;
  }, [field, fieldMode, xMin, xMax, yMin, yMax, axW, axH, axesCoordinateGeom, useAxesRaster, vectorAxesOffset]);

  const onAxesClick = useCallback(
    (ev: KonvaEventObject<MouseEvent>) => {
      if (!placement || !streamPlacementFieldId) return;
      ev.cancelBubble = true;
      const rect = ev.target;
      const pos = rect.getRelativePointerPosition();
      if (!pos) return;
      const graphGeometry = useAxesRaster ? axesRasterGeom : axesCoordinateGeom;
      const inverse = graphGeometry ? axesRasterLocalToGraph(graphGeometry, pos.x, pos.y)
        : { x: xMin + ((pos.x - vectorAxesOffset.x) / axW) * (xMax - xMin), y: yMax - ((pos.y - vectorAxesOffset.y) / axH) * (yMax - yMin) };
      if (!inverse) return;
      const gx = inverse.x;
      const gy = inverse.y;
      const sp = createGraphStreamPoint();
      sp.x = gx;
      sp.y = gy;
      const target = useSceneStore.getState().items.get(streamPlacementFieldId);
      if (target?.kind !== 'graphField') return;
      updateItem(streamPlacementFieldId, {
        streamPoints: [...(target.streamPoints ?? []), sp],
      });
    },
    [
      placement,
      streamPlacementFieldId,
      axW,
      axH,
      xMin,
      xMax,
      yMin,
      yMax,
      useAxesRaster,
      axesRasterGeom,
      axesCoordinateGeom,
      vectorAxesOffset,
      updateItem,
    ],
  );

  const hideEditorChrome = renderLikePreview && !placement;

  return (
    <Group
      x={posX}
      y={posY}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragMove={onDragMove}
      onDragEnd={onDragEnd}
    >
      <Rect
        x={-axW / 2}
        y={-axH / 2}
        width={axW}
        height={axH}
        fill="rgba(0,0,0,0.001)"
        stroke={
          hideEditorChrome
            ? 'transparent'
            : isSelected
              ? CANVAS_CHROME.selection
              : !draggable
                ? CANVAS_CHROME.locked
                : CANVAS_CHROME.idleOutline
        }
        strokeWidth={hideEditorChrome ? 0 : isSelected ? 2 : 1}
        dash={hideEditorChrome ? undefined : !draggable ? [6, 3] : undefined}
        cornerRadius={2}
        listening={bboxListening}
        onClick={placement ? onAxesClick : undefined}
      />

      <Group x={vectorAxesOffset.x} y={vectorAxesOffset.y}>
      {useAxesRaster && axesRasterGeom && axesRasterImg ? (
        <KonvaImage
          image={axesRasterImg}
          x={axesRasterGeom.x}
          y={axesRasterGeom.y}
          width={axesRasterGeom.width}
          height={axesRasterGeom.height}
          listening={false}
        />
      ) : (
        <>
      {axesPreviewSpec.xAxisPoints.length >= 4 ? (
        <Line
          points={axesPreviewSpec.xAxisPoints}
          stroke={axesPreviewSpec.axisStrokeColor}
          strokeWidth={axesPreviewSpec.axisStrokeWidth}
          listening={false}
        />
      ) : null}
      {axesPreviewSpec.xTip ? (
        <Arrow
          points={axesPreviewSpec.xTip.points}
          stroke={axesPreviewSpec.axisStrokeColor}
          fill={axesPreviewSpec.axisStrokeColor}
          strokeWidth={axesPreviewSpec.axisStrokeWidth}
          pointerLength={axesPreviewSpec.xPointerLength}
          pointerWidth={axesPreviewSpec.xPointerWidth}
          opacity={axesPreviewSpec.xTip.opacity}
          lineJoin="round"
          listening={false}
        />
      ) : null}
      {axesPreviewSpec.yAxisPoints.length >= 4 ? (
        <Line
          points={axesPreviewSpec.yAxisPoints}
          stroke={axesPreviewSpec.axisStrokeColor}
          strokeWidth={axesPreviewSpec.axisStrokeWidth}
          listening={false}
        />
      ) : null}
      {axesPreviewSpec.yTip ? (
        <Arrow
          points={axesPreviewSpec.yTip.points}
          stroke={axesPreviewSpec.axisStrokeColor}
          fill={axesPreviewSpec.axisStrokeColor}
          strokeWidth={axesPreviewSpec.axisStrokeWidth}
          pointerLength={axesPreviewSpec.yPointerLength}
          pointerWidth={axesPreviewSpec.yPointerWidth}
          opacity={axesPreviewSpec.yTip.opacity}
          lineJoin="round"
          listening={false}
        />
      ) : null}

      <Group listening={false}>
        {[...axesPreviewSpec.xTickSegments, ...axesPreviewSpec.yTickSegments].map((seg, i) => (
          <Line
            key={`tick-${i}`}
            points={seg}
            stroke={axesPreviewSpec.tickStrokeColor}
            strokeWidth={axesPreviewSpec.tickStrokeWidth}
            listening={false}
          />
        ))}
        {[...axesPreviewSpec.xNumberLabels, ...axesPreviewSpec.yNumberLabels].map((lbl) => (
          <Text
            key={lbl.key}
            x={lbl.x}
            y={lbl.y}
            width={lbl.width}
            align={lbl.key.startsWith('x') ? 'center' : 'right'}
            text={lbl.text}
            fontSize={axesPreviewSpec.numberFontSize}
            fill={axesPreviewSpec.numberColor}
            opacity={lbl.opacity}
            listening={false}
          />
        ))}
        {[axesPreviewSpec.xAxisLabel, axesPreviewSpec.yAxisLabel].map((lbl) =>
          lbl ? (
            <Text
              key={lbl.key}
              x={lbl.x}
              y={lbl.y}
              width={lbl.width}
              align={lbl.key === 'xl' ? 'center' : 'right'}
              text={lbl.text}
              fontSize={axesPreviewSpec.axisLabelFontSize}
              fill={axesPreviewSpec.axisLabelColor}
              opacity={lbl.opacity}
              listening={false}
            />
          ) : null,
        )}
      </Group>
        </>
      )}

      {drawOrder.map((slot) => {
        const key = `${slot.kind}-${slot.id}`;
        if (slot.kind === 'area') {
          const it = itemsMap.get(slot.id);
          if (!it || it.kind !== 'graphArea') return null;
          const exit = exitPreviewForTarget(it.id, currentTime, itemsMap);
          const fill = effectColor(slot.id, it.fillColor, currentTime, itemsMap);
          // Entrance: a fade scales the opacity; a sweep / rise draws part of the area.
          const introP = graphAreaIntroProgress(it, currentTime, itemsMap, audioItems);
          const introStyle = effectiveAreaIntroStyle(it);
          const reveal =
            introStyle !== 'fade_in' && areaCanReveal(it.mode) && introP < 1
              ? areaRevealWindow(introStyle, it.mode.xMin, it.mode.xMax, introP)
              : null;
          if (introP <= 0) return null;
          const fo = Math.max(0, Math.min(1, it.fillOpacity)) * (introStyle === 'fade_in' ? introP : 1);
          const sw = Math.max(0, it.strokeWidth);
          const sc = effectColor(slot.id, it.strokeColor, currentTime, itemsMap);
          const m = it.mode;
          if (m.areaKind === 'riemann') {
            // One count at a time; while a count replaces the previous one they cross-fade.
            const phase = riemannPhase({ ...it, mode: m }, currentTime, itemsMap, audioItems);
            const f = curveSourceFunction(m.curve, itemsMap);
            if (!phase || !f) return null;
            const rectFill = fillWithAlpha(fill, it.fillOpacity);
            const layers: { count: number; alpha: number }[] = [];
            if (phase.from != null) layers.push({ count: m.counts[phase.from]!, alpha: 1 - phase.progress });
            layers.push({ count: m.counts[phase.to]!, alpha: phase.progress });
            return (
              <GraphPlaybackWrap key={key} exit={exit} scale={effectScale(slot.id, currentTime, itemsMap)}>
                {layers.map((layer, li) =>
                  riemannRects(f, m.xMin, m.xMax, layer.count, m.rule).map((r, ri) => {
                    const a = toLocal(r.x0, 0);
                    const b = toLocal(r.x1, 0);
                    const c = toLocal(r.x1, r.h);
                    const d = toLocal(r.x0, r.h);
                    return (
                      <Line
                        key={`r-${li}-${ri}`}
                        points={[a.lx, a.ly, b.lx, b.ly, c.lx, c.ly, d.lx, d.ly]}
                        closed
                        fill={rectFill}
                        opacity={layer.alpha}
                        stroke={sw > 0 ? sc : undefined}
                        strokeWidth={sw}
                        listening={false}
                      />
                    );
                  }),
                )}
              </GraphPlaybackWrap>
            );
          }
          if (m.areaKind === 'disk') {
            const c = toLocal(m.cx, m.cy);
            const pr = toLocal(m.cx + m.radius, m.cy);
            const pu = toLocal(m.cx, m.cy + m.radius);
            const rx = Math.hypot(pr.lx - c.lx, pr.ly - c.ly);
            const ry = Math.hypot(pu.lx - c.lx, pu.ly - c.ly);
            if (!(rx > 0.5 && ry > 0.5)) return null;
            return (
              <GraphPlaybackWrap key={key} exit={exit} scale={effectScale(slot.id, currentTime, itemsMap)}>
              <Ellipse
                x={c.lx}
                y={c.ly}
                radiusX={rx}
                radiusY={ry}
                fill={fill}
                opacity={fo}
                stroke={sc}
                strokeWidth={sw}
                listening={false}
              />
              </GraphPlaybackWrap>
            );
          }
          const poly = graphAreaPreviewPoints(it, itemsMap, xMin, xMax, yMin, yMax, toLocal, reveal);
          if (!poly || poly.length < 6) return null;
          return (
            <GraphPlaybackWrap key={key} exit={exit} scale={effectScale(slot.id, currentTime, itemsMap)}>
            <Line
              points={poly}
              closed
              fill={fill}
              opacity={fo}
              stroke={sw > 0 ? sc : undefined}
              strokeWidth={sw}
              listening={false}
            />
            </GraphPlaybackWrap>
          );
        }
        if (slot.kind === 'plot') {
          const it = itemsMap.get(slot.id);
          if (!it || it.kind !== 'graphPlot') return null;
          const exit = exitPreviewForTarget(it.id, currentTime, itemsMap);
          // Uncreate un-draws the line (Create backwards, `smooth`) instead of fading it.
          const out = uncreateAsUndraw(exit);
          const xd = it.xDomain;
          const xLo = xd == null ? xMin : Math.min(xd[0], xd[1]);
          const xHi = xd == null ? xMax : Math.max(xd[0], xd[1]);
          const pts = plotPolyline(it.fn.jsExpr, xLo, xHi);
          if (pts.length < 4) return null;
          const plotPreview = buildPlotCreatePreviewSpec({
            plot: it,
            time: currentTime,
            itemsMap,
            fullPoints: pts,
            audioItems,
          });
          if (plotPreview.points.length < 4) return null;
          return (
            <GraphPlaybackWrap key={key} exit={out.exit} scale={effectScale(slot.id, currentTime, itemsMap)}>
            <Group listening={false}>
              <Line
                points={out.drawn != null ? clipPolylineByProgress(plotPreview.points, manimSmooth(out.drawn)) : plotPreview.points}
                stroke={effectColor(slot.id, it.fn.color, currentTime, itemsMap)}
                strokeWidth={Math.max(0, it.strokeWidth)}
                lineCap="round"
                lineJoin="round"
                dash={functionSeriesDashArray(
                  resolveGraphOverlayLineStyle(it.lineStyle),
                  Math.max(0, it.strokeWidth),
                )}
                listening={false}
              />
              {plotPreview.revealHead ? (
                <Circle
                  x={plotPreview.revealHead.x}
                  y={plotPreview.revealHead.y}
                  radius={4}
                  stroke="#ffffff"
                  strokeWidth={1.5}
                  fill={effectColor(slot.id, it.fn.color, currentTime, itemsMap)}
                  listening={false}
                />
              ) : null}
            </Group>
            </GraphPlaybackWrap>
          );
        }
        if (slot.kind === 'curve') {
          const it = itemsMap.get(slot.id);
          if (!it || it.kind !== 'graphCurve') return null;
          const exit = exitPreviewForTarget(it.id, currentTime, itemsMap);
          // Uncreate un-draws the line (Create backwards, `smooth`) instead of fading it.
          const out = uncreateAsUndraw(exit);
          const td = it.tDomain;
          const tLo = Math.min(td[0], td[1]);
          const tHi = Math.max(td[0], td[1]);
          const pts = curvePolyline(
            it.curve.jsXExpr,
            it.curve.jsYExpr,
            tLo,
            tHi,
          );
          if (pts.length < 4) return null;
          const curvePreview = buildCurveCreatePreviewSpec({
            curveItem: it,
            time: currentTime,
            itemsMap,
            fullPoints: pts,
            audioItems,
          });
          if (curvePreview.points.length < 4) return null;
          const strokeCol = effectColor(
            slot.id,
            typeof it.curve.color === 'string' && it.curve.color.trim() ? it.curve.color.trim() : '#3b82f6',
            currentTime,
            itemsMap,
          );
          return (
            <GraphPlaybackWrap key={key} exit={out.exit} scale={effectScale(slot.id, currentTime, itemsMap)}>
              <Group listening={false}>
                <Line
                  points={out.drawn != null ? clipPolylineByProgress(curvePreview.points, manimSmooth(out.drawn)) : curvePreview.points}
                  stroke={strokeCol}
                  strokeWidth={Math.max(0, it.strokeWidth)}
                  lineCap="round"
                  lineJoin="round"
                  dash={functionSeriesDashArray(
                    resolveGraphOverlayLineStyle(it.lineStyle),
                    Math.max(0, it.strokeWidth),
                  )}
                  listening={false}
                />
                {curvePreview.revealHead ? (
                  <Circle
                    x={curvePreview.revealHead.x}
                    y={curvePreview.revealHead.y}
                    radius={4}
                    stroke="#ffffff"
                    strokeWidth={1.5}
                    fill={strokeCol}
                    listening={false}
                  />
                ) : null}
              </Group>
            </GraphPlaybackWrap>
          );
        }
        if (slot.kind === 'field' && field && field.id === slot.id) {
          const exit = exitPreviewForTarget(field.id, currentTime, itemsMap);
          const streamStroke = effectColor(
            field.id,
            FIELD_COLORMAP_HEX[field.fieldColormap ?? 'viridis']?.[2] ?? '#22a884',
            currentTime,
            itemsMap,
          );
          const arrowColor = (c: string) => effectColor(field.id, c, currentTime, itemsMap);
          const arrowSw = Math.max(
            0,
            field.arrowStrokeWidth ?? DEFAULT_FIELD_ARROW_STROKE_WIDTH,
          );
          // Head scales with shaft width so thicker arrows get proportional
          // pointers instead of stubby caps. Clamped so it never exceeds
          // half the arrow length on small arrows.
          const headBase = Math.max(3, arrowSw * 1.6);
          // Export: Create(field) and Create(streams) together over the clip (narration-aware), each
          // a lagged Create: arrows one after another, stream lines one after another.
          const fieldAlpha = clipWindowAlpha(field, currentTime, itemsMap, audioItems);
          return (
            <GraphPlaybackWrap key={key} exit={exit} scale={effectScale(slot.id, currentTime, itemsMap)}>
            <Group listening={false}>
              {fieldArrows.map((a, ai) => {
                const grow = laggedMemberProgress(ai, fieldArrows.length, fieldAlpha);
                if (grow <= 0) return null;
                const [sx, sy, fx, fy] = a.points;
                const ex = sx + (fx - sx) * grow;
                const ey = sy + (fy - sy) * grow;
                const plen = Math.hypot(ex - sx, ey - sy);
                // Below ~3px the arrowhead would dwarf the shaft and look
                // like noise; fall back to a plain segment.
                if (plen < 3 || grow < 1) {
                  return (
                    <Line
                      key={a.key}
                      points={[sx, sy, ex, ey]}
                      stroke={arrowColor(a.color)}
                      strokeWidth={arrowSw}
                      lineCap="round"
                      listening={false}
                    />
                  );
                }
                const pointerLen = Math.min(headBase, plen * 0.5);
                return (
                  <Arrow
                    key={a.key}
                    points={a.points}
                    fill={arrowColor(a.color)}
                    stroke={arrowColor(a.color)}
                    strokeWidth={arrowSw}
                    pointerLength={pointerLen}
                    pointerWidth={pointerLen}
                    lineCap="round"
                    lineJoin="round"
                    listening={false}
                  />
                );
              })}
              {streamPreviewLines.map((sl, si) => (
                <Line
                  key={sl.key}
                  points={clipPolylineByProgress(sl.points, laggedMemberProgress(si, streamPreviewLines.length, fieldAlpha))}
                  stroke={streamStroke}
                  strokeWidth={2}
                  lineCap="round"
                  lineJoin="round"
                  opacity={0.9}
                  listening={false}
                />
              ))}
            </Group>
            </GraphPlaybackWrap>
          );
        }
        if (slot.kind === 'functionSeries') {
          const it = itemsMap.get(slot.id);
          if (!it || it.kind !== 'graphFunctionSeries') return null;
          const exit = exitPreviewForTarget(it.id, currentTime, itemsMap);
          if (functionSeriesIsDisabled(it)) {
            // Origin marker so disabled series is visible but playback-blocked.
            const o = toLocal(0, 0);
            return (
              <GraphPlaybackWrap key={key} exit={exit} scale={effectScale(slot.id, currentTime, itemsMap)}>
              <Group listening={false}>
                <Text
                  x={o.lx - 8}
                  y={o.ly - 10}
                  text="⚠"
                  fontSize={18}
                  fill={CANVAS_CHROME.error}
                  listening={false}
                />
              </Group>
              </GraphPlaybackWrap>
            );
          }
          const spec = buildFunctionSeriesDrawSpec(
            it,
            axes,
            currentTime,
            itemsMap,
            toLocal,
          );
          if (!spec) return null;
          // One `n = k` label (opt-in), top-right inside the axes domain; same schedule as export.
          const seriesIndex =
            it.showIndexLabel === true
              ? functionSeriesIndexAt(it, currentTime - effectiveStart(it, itemsMap))
              : null;
          let indexLabel: ReactNode = null;
          if (seriesIndex != null) {
            const scenePx = (pxPerUnitX + pxPerUnitY) / 2;
            const corner = functionSeriesIndexLabelAnchor(axes);
            const c = toLocal(corner.x, corner.y);
            const inset = FUNCTION_SERIES_INDEX_LABEL_INSET * scenePx;
            const fontPx = Math.max(1, (FUNCTION_SERIES_INDEX_LABEL_FONT_SIZE * scenePx) / 180);
            const boxW = fontPx * 8;
            indexLabel = (
              <Text
                x={c.lx - inset - boxW}
                y={c.ly + inset}
                width={boxW}
                align="right"
                text={functionSeriesIndexLabelText(seriesIndex)}
                fontSize={fontPx}
                fontStyle="italic"
                fill={FUNCTION_SERIES_INDEX_LABEL_COLOR}
                listening={false}
              />
            );
          }
          // Replacement-mode series: `buildFunctionSeriesDrawSpec` only returns
          // the currently-active curve — predecessors are NOT emitted as layers.
          // `visible={layer.opacity > 0}` is a belt-and-suspenders safeguard: any
          // future exit-animation fade that multiplies opacity on a parent Group
          // can never resurrect a curve that this spec considers hidden.
          return (
            <GraphPlaybackWrap key={key} exit={exit} scale={effectScale(slot.id, currentTime, itemsMap)}>
            <Group listening={false}>
              {spec.layers.map((layer) =>
                layer.points.length >= 4 ? (
                  <Line
                    key={layer.key}
                    points={layer.points}
                    stroke={effectColor(slot.id, layer.color, currentTime, itemsMap)}
                    strokeWidth={layer.strokeWidth}
                    lineCap="round"
                    lineJoin="round"
                    opacity={layer.opacity}
                    visible={layer.opacity > 0}
                    dash={functionSeriesDashArray(
                      layer.lineStyle,
                      layer.strokeWidth,
                    )}
                    listening={false}
                  />
                ) : null,
              )}
              {indexLabel}
            </Group>
            </GraphPlaybackWrap>
          );
        }
        if (slot.kind === 'pointSequence') {
          const it = itemsMap.get(slot.id);
          if (!it || it.kind !== 'graphPointSequence') return null;
          const exit = exitPreviewForTarget(it.id, currentTime, itemsMap);
          if (pointSequenceIsDisabled(it)) {
            const o = toLocal(0, 0);
            return (
              <GraphPlaybackWrap key={key} exit={exit} scale={effectScale(slot.id, currentTime, itemsMap)}>
              <Group listening={false}>
                <Text
                  x={o.lx - 8}
                  y={o.ly - 10}
                  text="⚠"
                  fontSize={18}
                  fill={CANVAS_CHROME.error}
                  listening={false}
                />
              </Group>
              </GraphPlaybackWrap>
            );
          }
          const scenePxPerUnit = (pxPerUnitX + pxPerUnitY) / 2;
          const spec = buildPointSequenceDrawSpec(
            it,
            currentTime,
            itemsMap,
            toLocal,
            scenePxPerUnit,
          );
          if (!spec || spec.dots.length === 0) return null;
          return (
            <GraphPlaybackWrap key={key} exit={exit} scale={effectScale(slot.id, currentTime, itemsMap)}>
            <Group listening={false}>
              {spec.dots.map((d) => (
                <Circle
                  key={d.key}
                  x={d.lx}
                  y={d.ly}
                  radius={d.radiusPx}
                  fill={effectColor(slot.id, d.color, currentTime, itemsMap)}
                  opacity={d.opacity}
                  listening={false}
                />
              ))}
            </Group>
            </GraphPlaybackWrap>
          );
        }
        if (slot.kind === 'dot') {
          const it = itemsMap.get(slot.id);
          // Trail: drawn under the dot, not faded in with it (export adds the TracedPath at the start).
          const trailSegments = (dotItem: GraphDotItem) => {
            const trace = effectiveTrace(dotItem.dot);
            if (!trace) return null;
            const pts = graphDotTrail(dotItem, itemsMap, currentTime).map((q) => ({ ...toLocal(q.x, q.y), age: q.age }));
            if (pts.length < 2) return null;
            const width = Math.max(0.5, trace.width * TRAIL_STROKE_UNITS_PER_WIDTH * ((pxPerUnitX + pxPerUnitY) / 2));
            if (trace.fadeSeconds == null) {
              return <Line points={pts.flatMap((q) => [q.lx, q.ly])} stroke={trace.color} strokeWidth={width} lineCap="round" lineJoin="round" listening={false} />;
            }
            // Fading tail: opacity 0 at the oldest point to 1 at the dot, in short runs.
            const runs = 24;
            const step = Math.max(1, Math.ceil((pts.length - 1) / runs));
            const parts = [];
            for (let i = 0; i < pts.length - 1; i += step) {
              const run = pts.slice(i, Math.min(pts.length, i + step + 1));
              const age = run[Math.floor(run.length / 2)]!.age;
              parts.push(
                <Line key={`trail-${i}`} points={run.flatMap((q) => [q.lx, q.ly])} stroke={trace.color} strokeWidth={width} opacity={Math.max(0, Math.min(1, 1 - age / trace.fadeSeconds))} lineCap="round" lineJoin="round" listening={false} />,
              );
            }
            return <>{parts}</>;
          };
          if (!it || it.kind !== 'graphDot') return null;
          const exit = exitPreviewForTarget(it.id, currentTime, itemsMap);
          const motion = graphFollowPreviewPosition(it.id, currentTime, itemsMap) ?? resolveGraphDotPosition({ dot: it, items: [...itemsMap.values()], time: currentTime });
          const resolvedDot = { ...it.dot, dx: motion.point.x, dy: motion.point.y };
          const dotPreview = buildGraphDotPreviewSpec({
            dot: resolvedDot,
            axW,
            axH,
            xMin,
            xMax,
            yMin,
            yMax,
            scenePxPerUnit: (pxPerUnitX + pxPerUnitY) / 2,
            axes,
            graphToLocal: (gx, gy) => {
              const p = toLocal(gx, gy);
              return { x: p.lx, y: p.ly };
            },
            slope: liveValueSlope(it, motion.point.x, itemsMap),
            parameter: liveValueParameter(motion),
          });
          return (
            <GraphPlaybackWrap key={key} exit={exit} scale={effectScale(slot.id, currentTime, itemsMap)}>
            {trailSegments(it)}
            {/* A selected dot keeps a faint ring while paused, so it can be found at opacity 0 (its clip start). */}
            {!isPlaying && !hideEditorChrome && selectedIds.has(it.id) && (
              <Circle
                x={dotPreview.x}
                y={dotPreview.y}
                radius={dotPreview.radius + 5}
                stroke={CANVAS_CHROME.selection}
                strokeWidth={1.5}
                dash={[3, 3]}
                opacity={0.7}
                listening={false}
              />
            )}
            {/* Export brings the dot, label, coordinates and guides in together over the clip. */}
            <Group opacity={graphDotIntroOpacity(it, currentTime, itemsMap, audioItems)}>
              {it.dot.showProjectionGuides === true && <>
                {dotPreview.projectionGuides.map((points, index) => <Line key={`projection-${index}`} points={points} stroke="#94a3b8" dash={[4, 3]} listening={false} />)}
              </>}
              <Circle
                x={dotPreview.x}
                y={dotPreview.y}
                radius={dotPreview.radius}
                fill={effectColor(slot.id, it.dot.color, currentTime, itemsMap)}
                listening={false}
              />
              {dotPreview.label && (
                <Text
                  x={dotPreview.label.x}
                  y={dotPreview.label.y}
                  text={dotPreview.label.text}
                  fontSize={dotPreview.label.fontSize}
                  fill={dotPreview.label.fill}
                  width={dotPreview.label.width}
                  align={dotPreview.label.align}
                  direction={dotPreview.label.direction}
                  listening={false}
                />
              )}
              {dotPreview.coordinateLabel && <Text x={dotPreview.coordinateLabel.x} y={dotPreview.coordinateLabel.y} text={dotPreview.coordinateLabel.text} fontSize={dotPreview.coordinateLabel.fontSize} fill={dotPreview.coordinateLabel.fill} width={dotPreview.coordinateLabel.width} align={dotPreview.coordinateLabel.align} direction={dotPreview.coordinateLabel.direction} listening={false} />}
              {motion.error && <Text x={dotPreview.x + 8} y={dotPreview.y - 18} text="⚠ invalid graph motion" fontSize={11} fill={CANVAS_CHROME.error} listening={false} />}
            </Group>
            </GraphPlaybackWrap>
          );
        }
        return null;
      })}

      {placement && (
        <Text
          x={-axW / 2 + 4}
          y={-axH / 2 + 4}
          text="Click to place seed"
          fontSize={11}
          fill={CANVAS_CHROME.guide}
          listening={false}
        />
      )}
      </Group>

      {draggable && !hideEditorChrome && (
        <Group x={axW / 2 - 14} y={-axH / 2 + 14} onClick={onClick} onTap={onClick}>
          <Rect
            x={-18}
            y={-18}
            width={36}
            height={36}
            fill="rgba(0,0,0,0.001)"
            cornerRadius={6}
          />
          <Rect
            x={-12}
            y={-12}
            width={24}
            height={24}
            fill={CANVAS_CHROME.gripFill}
            stroke={isSelected ? CANVAS_CHROME.selection : CANVAS_CHROME.gripIdle}
            strokeWidth={1}
            cornerRadius={4}
          />
          <Line
            points={[-7, -4, 7, -4]}
            stroke={CANVAS_CHROME.gripLines}
            strokeWidth={1.5}
            lineCap="round"
            listening={false}
          />
          <Line
            points={[-7, 0, 7, 0]}
            stroke={CANVAS_CHROME.gripLines}
            strokeWidth={1.5}
            lineCap="round"
            listening={false}
          />
          <Line
            points={[-7, 4, 7, 4]}
            stroke={CANVAS_CHROME.gripLines}
            strokeWidth={1.5}
            lineCap="round"
            listening={false}
          />
        </Group>
      )}
    </Group>
  );
}

function GraphPlaybackWrap({
  exit,
  scale = 1,
  children,
}: {
  exit: ExitPreviewState | null;
  /** Scale blinks and scale target clips: about the object's own centre, like Manim's `.scale`. */
  scale?: number;
  children: React.ReactNode;
}) {
  const scaled = Math.abs(scale - 1) > 1e-6 ? <ScaleAboutOwnCenter scale={scale}>{children}</ScaleAboutOwnCenter> : children;
  if (!exit) return <>{scaled}</>;
  return (
    <Group opacity={exit.opacity} scaleX={exit.scale} scaleY={exit.scale}>
      {scaled}
    </Group>
  );
}

/** Scales its children about the centre of their own drawn bounds (measured after each render). */
function ScaleAboutOwnCenter({ scale, children }: { scale: number; children: React.ReactNode }) {
  const ref = useRef<Konva.Group>(null);
  useLayoutEffect(() => {
    const g = ref.current;
    const parent = g?.getParent();
    if (!g || !parent) return;
    g.setAttrs({ x: 0, y: 0, offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1 });
    const r = g.getClientRect({ relativeTo: parent, skipShadow: true });
    const cx = r.x + r.width / 2;
    const cy = r.y + r.height / 2;
    g.setAttrs({ x: cx, y: cy, offsetX: cx, offsetY: cy, scaleX: scale, scaleY: scale });
    g.getLayer()?.batchDraw();
  });
  return <Group ref={ref} listening={false}>{children}</Group>;
}
