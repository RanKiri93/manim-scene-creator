import { isAngleMark, isBoundShape, isConnectorShape } from '@/lib/shapeAnchors';
import { formatScreenPinsSetup, pinnedItemsForExport, screenPinsHelperSource } from './screenPinsCodegen';
import { anyEditedAudio, audioClipHelperSource, pySoundCall } from './audioClipCodegen';
import { RIEMANN_MAX_COUNT } from '@/lib/riemann';
import { FRAME_H, VIDEO_FORMAT_RATIOS, frameWidthFor } from '@/lib/constants';
import type {
  SceneItem,
  SceneDefaults,
  VideoFormat,
  ItemId,
  AudioTrackItem,
  AxesItem,
  ExitAnimationItem,
  BlinkAnimationItem,
  CameraMoveItem,
  FrameDef,
  TargetAnimationItem,
  GraphPlotItem,
  GraphCurveItem,
  GraphDotItem,
  GraphFieldItem,
  GraphFunctionSeriesItem,
  GraphPointSequenceItem,
  GraphAreaItem,
  SurroundingRectItem,
  ExitAnimStyle,
  ImageItem,
} from '@/types/scene';
import { functionSeriesHasErrors, isVisibleAtSceneStartItem, pointSequenceHasErrors } from '@/types/scene';
import { safeSceneClassName } from '@/lib/pythonIdent';
import { compareGraphStackOverlays } from '@/lib/graphPreview';
import {
  type BoundAudioTailOpts,
  generateLineDef,
  generateLinePos,
  generateLinePlay,
  listUnboundAudioTracksForExport,
  generateUnboundAudioAddSoundLine,
} from './lineCodegen';
import {
  generateAxesDef,
  generateAxesPos,
  generateAxesPlay,
  generateGraphCurveDef,
  generateGraphCurvePlay,
  generateGraphPlotDef,
  generateGraphPlotPlay,
  generateGraphDotDef,
  generateGraphDotSnapToAxes,
  graphDotAnnotationHelperSource,
  generateGraphDotPlay,
  generateGraphOverlayZIndexLines,
  generateGraphFieldDef,
  generateGraphFieldPlay,
  generateGraphAreaDef,
  generateGraphAreaPlay,
  anyGraphAreaReveal,
  graphAreaRevealSource,
  validateAxesExit,
  formatExitGroupPlayLine,
  overlayAreaVar,
  overlayCurveVar,
  overlayDotVar,
  overlayPlotVar,
  overlayPointSequenceGroupVar,
  pythonOverlaySuffix,
  resolveExitTargetsForExport,
  graphDotExitCompanions,
  functionSeriesHasIndexLabel,
  functionSeriesIndexLabelVar,
  graphDotAnnotationVars,
  anyFadingTrail,
  graphFadingTrailSource,
  anyRiemannArea,
  riemannRectsSource,
} from './graphCodegen';
import {
  generateSurroundingRectPosBlock,
  generateSurroundingRectPlay,
  surroundBuiltWhenShown,
  resolveSurroundRectTargetExpr,
  surroundPlacementLeafId,
} from './surroundCodegen';
import {
  generateShapeDef,
  generateShapePos,
  generateShapePlay,
  generateConnectorBind,
  generateAngleMarkBind,
  anyGeometryMarks,
  geometryMarksSource,
  anyDashedShape,
  shapeDashSource,
} from './shapeCodegen';
import {
  generateImageDef,
  generateImagePos,
  generateImagePlay,
  gifImageHelperSource,
  imageNeedsEmbeddedDataHelper,
} from './imageCodegen';
import { isGifImage } from '@/lib/gifTiming';
import { anyMatrix, anyMatrixStep, generateMatrixDef, generateMatrixPlay, generateMatrixPos } from './matrixCodegen';
import { flattenExportLeaves, selectExportLeaves, type ExportLeaf } from './flattenExport';
import { assertUniqueSceneItemIds, quoteOneLine } from '@/lib/sceneItemIds';
import { textMeasureIssue } from '@/lib/textMeasure';
import {
  sequentialAnimSecondsForExit,
  sequentialAnimSecondsForBlink,
  sequentialAnimSecondsForCameraMove,
  sequentialAnimSecondsForTargetAnimation,
  sequentialAnimSecondsForLeaf,
  sequentialAnimSecondsForSurroundingRect,
} from './groupPlaybackSpan';
import {
  buildConcurrentVisualClusterPlay,
  clusterConcurrentVisualPlayback,
  visualClusterManimSeconds,
} from './leafConcurrentCodegen';
import {
  anyReplacementFunctionSeries,
  anyFunctionSeriesIndexLabel,
  functionSeriesIndexSwitchSource,
  functionSeriesRevealTransformSource,
  generateGraphFunctionSeriesDef,
  generateGraphFunctionSeriesPlay,
} from './functionSeriesCodegen';
import {
  generateGraphPointSequenceDef,
  generateGraphPointSequencePlay,
} from './pointSequenceCodegen';
import { blinkExportProblems, formatBlinkClipPlay } from './blinkCodegen';
import {
  delayedTargetPathHelperSource,
  formatTargetAnimationClipPlay,
} from './targetAnimationCodegen';
import { generateSceneStartStaticAdds } from './staticAddCodegen';
import { canBeSurroundTarget, effectiveStart, holdEnd } from '@/lib/time';
import { cameraPoseFromSchedule, resolveCameraSchedule } from '@/lib/camera';
import {
  cameraHasMovingCameraRequirement,
  cameraExportPreconditionNote,
  cameraPoseAnimationHelperSource,
  formatCameraFrameInitialization,
  formatStandaloneCameraPlay,
  cameraFollowExprFor,
} from './cameraCodegen';
import { timelineWaitHelperSource, timelineWaitLine } from './timelineWaitCodegen';
import {
  ensureFrameConfig,
  frameCenter,
  frameCenterById,
} from '@/lib/frameGrid';

type PlaybackEvent =
  | { t: number; kind: 'audio'; track: AudioTrackItem }
  | { t: number; kind: 'leaf'; leaf: ExportLeaf }
  | {
      t: number;
      kind: 'visual_cluster';
      leaves: ExportLeaf[];
      surroundingRects: SurroundingRectItem[];
      exitClips: ExitAnimationItem[];
      blinkClips: BlinkAnimationItem[];
      targetAnimationClips: TargetAnimationItem[];
      cameraClips: CameraMoveItem[];
      cameraSegments: import('@/lib/camera').CameraTransitionSegment[];
    }
  | { t: number; kind: 'surrounding_rect'; sr: SurroundingRectItem }
  | { t: number; kind: 'exit'; exit: ExitAnimationItem }
  | { t: number; kind: 'blink'; blink: BlinkAnimationItem }
  | { t: number; kind: 'camera'; cam: CameraMoveItem }
  | { t: number; kind: 'target_animation'; ta: TargetAnimationItem };

const TIMELINE_GAP_EPS = 0.001;

/** Smallest `playEvents[].t` strictly after `t` (timeline ordering). */
function nextTimelineEventAfter(
  t: number,
  playEvents: PlaybackEvent[],
): number | null {
  let best: number | null = null;
  for (const e of playEvents) {
    if (e.t > t + TIMELINE_GAP_EPS) {
      if (best === null || e.t < best) best = e.t;
    }
  }
  return best;
}

function concurrentClusterWallTimelineEnd(
  vc: {
    leaves: ExportLeaf[];
    surroundingRects: SurroundingRectItem[];
    exitClips: ExitAnimationItem[];
    blinkClips: BlinkAnimationItem[];
    targetAnimationClips: TargetAnimationItem[];
    cameraClips: CameraMoveItem[];
  },
  itemsMap: Map<ItemId, SceneItem>,
): number {
  let m = -Infinity;
  for (const L of vc.leaves) {
    m = Math.max(m, holdEnd(L, itemsMap));
  }
  for (const sr of vc.surroundingRects) {
    m = Math.max(m, holdEnd(sr, itemsMap));
  }
  for (const ex of vc.exitClips) {
    m = Math.max(m, ex.startTime + ex.duration);
  }
  for (const bl of vc.blinkClips) {
    m = Math.max(m, bl.startTime + bl.duration);
  }
  for (const ta of vc.targetAnimationClips) {
    m = Math.max(m, ta.startTime + ta.duration);
  }
  for (const camera of vc.cameraClips) {
    m = Math.max(m, camera.startTime + camera.duration);
  }
  return m;
}

function itemsToMap(items: SceneItem[]): Map<ItemId, SceneItem> {
  return new Map(items.map((it) => [it.id, it]));
}

interface ExportOptions {
  fullFile: boolean;
  defaults: SceneDefaults;
  audioItems?: AudioTrackItem[];
  frames?: FrameDef[];
  startFrameId?: ItemId;
}

function manimVectorExpr(x: number, y: number): string {
  const parts: string[] = [];
  if (Math.abs(x) > 1e-9) parts.push(`${x.toFixed(6)} * RIGHT`);
  if (Math.abs(y) > 1e-9) parts.push(`${y.toFixed(6)} * UP`);
  return parts.length > 0 ? parts.join(' + ') : 'ORIGIN';
}

function leafNeedsNumpy(it: ExportLeaf): boolean {
  return (
    it.kind === 'axes' ||
    it.kind === 'graphPlot' ||
    it.kind === 'graphCurve' ||
    it.kind === 'graphField' ||
    it.kind === 'graphFunctionSeries' ||
    it.kind === 'graphPointSequence' ||
    it.kind === 'graphArea' ||
    isBoundShape(it)
  );
}

function validateOverlayAxes(
  item:
    | GraphPlotItem
    | GraphCurveItem
    | GraphDotItem
    | GraphFieldItem
    | GraphFunctionSeriesItem
    | GraphPointSequenceItem
    | GraphAreaItem,
  itemsMap: Map<ItemId, SceneItem>,
): string | null {
  const ax = itemsMap.get(item.axesId);
  if (!ax || ax.kind !== 'axes') {
    return (
      `Clip "${item.label || item.id}" (${item.kind}) references missing axes id "${item.axesId}".`
    );
  }
  return null;
}

function validateGraphCurveExport(
  item: GraphCurveItem,
  itemsMap: Map<ItemId, SceneItem>,
): string | null {
  const axErr = validateOverlayAxes(item, itemsMap);
  if (axErr) return axErr;
  const dom = item.tDomain;
  if (!Array.isArray(dom) || dom.length !== 2) {
    return `Graph curve "${item.label || item.id}": tDomain must be two numbers [t_min, t_max].`;
  }
  const lo = Math.min(dom[0]!, dom[1]!);
  const hi = Math.max(dom[0]!, dom[1]!);
  if (!(hi > lo)) {
    return `Graph curve "${item.label || item.id}": t domain must have min < max.`;
  }
  return null;
}

function validateGraphPlotExport(
  item: GraphPlotItem,
  itemsMap: Map<ItemId, SceneItem>,
): string | null {
  const axErr = validateOverlayAxes(item, itemsMap);
  if (axErr) return axErr;
  if (item.xDomain == null) return null;
  const ax = itemsMap.get(item.axesId)! as AxesItem;
  const xLo = ax.xRange[0];
  const xHi = ax.xRange[1];
  const lo = Math.min(item.xDomain[0], item.xDomain[1]);
  const hi = Math.max(item.xDomain[0], item.xDomain[1]);
  if (!(hi > lo)) {
    return `Graph plot "${item.label || item.id}": x domain must have min < max.`;
  }
  if (hi < xLo || lo > xHi) {
    return `Graph plot "${item.label || item.id}": x domain [${lo}, ${hi}] is outside axes domain [${xLo}, ${xHi}].`;
  }
  return null;
}

function validateGraphAreaExport(
  item: GraphAreaItem,
  itemsMap: Map<ItemId, SceneItem>,
): string | null {
  const axErr = validateOverlayAxes(item, itemsMap);
  if (axErr) return axErr;
  const ax = itemsMap.get(item.axesId)! as AxesItem;
  const xLo = ax.xRange[0];
  const xHi = ax.xRange[1];
  const checkX = (a: number, b: number) => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (hi < xLo || lo > xHi) {
      return `x range [${lo}, ${hi}] is outside axes domain [${xLo}, ${xHi}].`;
    }
    return null;
  };
  const checkPlot = (plotId: ItemId) => {
    const p = itemsMap.get(plotId);
    if (!p || p.kind !== 'graphPlot' || p.axesId !== item.axesId) {
      return `invalid plot reference "${plotId}".`;
    }
    return null;
  };
  const m = item.mode;
  if (m.areaKind === 'riemann') {
    const xE = checkX(m.xMin, m.xMax);
    if (xE) return `Graph area "${item.label || item.id}": ${xE}`;
    if (m.counts.length === 0 || m.counts.some((n) => !Number.isInteger(n) || n < 1 || n > RIEMANN_MAX_COUNT)) {
      return `Graph area "${item.label || item.id}": Riemann counts must be whole numbers from 1 to ${RIEMANN_MAX_COUNT}.`;
    }
    if (m.curve.sourceKind === 'plot') {
      const pe = checkPlot(m.curve.plotId);
      if (pe) return `Graph area "${item.label || item.id}": ${pe}`;
    }
  } else if (m.areaKind === 'underCurve') {
    const xE = checkX(m.xMin, m.xMax);
    if (xE) return `Graph area "${item.label || item.id}": ${xE}`;
    if (m.curve.sourceKind === 'plot') {
      const pe = checkPlot(m.curve.plotId);
      if (pe) return `Graph area "${item.label || item.id}": ${pe}`;
    }
  } else if (m.areaKind === 'betweenCurves') {
    const xE = checkX(m.xMin, m.xMax);
    if (xE) return `Graph area "${item.label || item.id}": ${xE}`;
    if (m.lower.sourceKind === 'plot') {
      const pe = checkPlot(m.lower.plotId);
      if (pe) return `Graph area "${item.label || item.id}": ${pe}`;
    }
    if (m.upper.sourceKind === 'plot') {
      const pe = checkPlot(m.upper.plotId);
      if (pe) return `Graph area "${item.label || item.id}": ${pe}`;
    }
  }
  return null;
}

function validateNextToExportOrder(
  flat: ExportLeaf[],
  itemsMap: Map<ItemId, SceneItem>,
  frameIdFor: (item: SceneItem) => ItemId,
): void {
  const orderIndex = new Map<ItemId, number>();
  flat.forEach((leaf, i) => orderIndex.set(leaf.id, i));

  for (const it of flat) {
    if (
      it.kind !== 'textLine' &&
      it.kind !== 'axes' &&
      it.kind !== 'shape' &&
      it.kind !== 'image' &&
      it.kind !== 'matrix'
    ) {
      continue;
    }
    const ti = orderIndex.get(it.id);
    if (ti === undefined) continue;

    for (const step of it.posSteps) {
      if (step.kind !== 'next_to' || !step.refId) continue;
      const refItem = itemsMap.get(step.refId);
      if (refItem && frameIdFor(it) !== frameIdFor(refItem)) {
        throw new Error(
          `Positioning: "${it.label || it.id}" uses next_to toward "${refItem.label || refItem.id}" in a different frame. Cross-frame next_to is not supported yet.`,
        );
      }
      const ri = orderIndex.get(step.refId);
      if (ri === undefined) {
        throw new Error(
          `Positioning: "${it.label || it.id}" next_to references "${step.refId}", which is not exported as a top-level line/axes/shape/image.`,
        );
      }
      if (ri >= ti) {
        throw new Error(
          `Positioning: "${it.label || it.id}" uses next_to toward "${step.refId}", but that object must be defined earlier in export order (place it before this clip on the timeline or reorder).`,
        );
      }
      if (!refItem) continue;
      if (
        step.refSegmentIndex != null &&
        refItem.kind === 'textLine'
      ) {
        const n = refItem.segments.length;
        if (n === 0 || step.refSegmentIndex < 0 || step.refSegmentIndex >= n) {
          throw new Error(
            `Positioning: "${it.label || it.id}" next_to ref segment index ${step.refSegmentIndex} is out of range for line "${refItem.label || refItem.id}" (${n} segments).`,
          );
        }
      }
      if (
        step.selfSegmentIndex != null &&
        it.kind === 'textLine'
      ) {
        const n = it.segments.length;
        if (n === 0 || step.selfSegmentIndex < 0 || step.selfSegmentIndex >= n) {
          throw new Error(
            `Positioning: "${it.label || it.id}" next_to self segment index ${step.selfSegmentIndex} is out of range (${n} segments).`,
          );
        }
      }
    }
  }
}

/**
 * Throw for the first text line whose cached measurement provably no longer matches its source
 * ({@link textMeasureIssue}): placement would use the wrong ink, so the export must not guess.
 */
function validateTextMeasures(items: readonly SceneItem[]): void {
  for (const it of items) {
    if (it.kind !== 'textLine') continue;
    const issue = textMeasureIssue(it);
    if (!issue) continue;
    const label = it.label?.trim();
    const name = label && label !== it.id
      ? `${quoteOneLine(label)} (id ${quoteOneLine(it.id)})`
      : `id ${quoteOneLine(it.id)}`;
    throw new Error(
      `Text line ${name} has an out-of-date measurement: ${issue}. ` +
        'Measure it again (open the project in the editor with the measure server running, or edit the line) and export again.',
    );
  }
}

function exportManimCodeInner(
  items: SceneItem[],
  options: ExportOptions,
): string {
  // Before anything is keyed by ID: a duplicate would silently replace an item in the maps
  // (and show up later as a misleading placement cycle).
  assertUniqueSceneItemIds(items);
  validateTextMeasures(items);
  const flat = flattenExportLeaves(items);
  const itemsMap = itemsToMap(items);
  const frameConfig = ensureFrameConfig(options.frames, options.startFrameId);
  const frames = frameConfig.frames;
  const startFrameId = frameConfig.startFrameId;
  const frameIdFor = (item: SceneItem): ItemId =>
    'frameId' in item && item.frameId && frames.some((f) => f.id === item.frameId)
      ? item.frameId
      : startFrameId;
  const cameraSchedule = resolveCameraSchedule(items, frames, startFrameId);
  if (cameraSchedule.diagnostics.length > 0) {
    const first = cameraSchedule.diagnostics[0]!;
    throw new Error(`Camera clip "${first.clipId}": ${first.message}`);
  }
  const cameraItems = items.filter((item): item is CameraMoveItem => item.kind === 'camera_move');
  const movingCameraRequired = cameraHasMovingCameraRequirement(items, cameraSchedule.initialPose);
  const needsDelayedPathHelper = items.some((item) =>
    item.kind === 'target_animation' && item.mode === 'path' &&
    cameraItems.some((camera) =>
      Math.min(item.startTime + item.duration, camera.startTime + camera.duration) -
      Math.max(item.startTime, camera.startTime) > 1e-4,
    ),
  );

  for (const a of options.audioItems ?? []) {
    if (a.assetRelPath?.trim()) continue;
    if (a.audioUrl.trim().toLowerCase().startsWith('blob:')) {
      throw new Error(
        'An audio clip uses a temporary blob URL (older TTS). Remove it and add the line again with TTS so the file is stored on the measure server under assets/audio.',
      );
    }
  }

  for (const it of flat) {
    if (it.kind === 'axes') {
      const err = validateAxesExit(it, items);
      if (err) throw new Error(err);
    }
    if (it.kind === 'graphPlot') {
      const err = validateGraphPlotExport(it, itemsMap);
      if (err) throw new Error(err);
    }
    if (it.kind === 'graphCurve') {
      const err = validateGraphCurveExport(it, itemsMap);
      if (err) throw new Error(err);
    }
    if (
      it.kind === 'graphDot' ||
      it.kind === 'graphField'
    ) {
      const err = validateOverlayAxes(it, itemsMap);
      if (err) throw new Error(err);
    }
    if (it.kind === 'graphFunctionSeries') {
      const err = validateOverlayAxes(it, itemsMap);
      if (err) throw new Error(err);
      if (functionSeriesHasErrors(it)) {
        throw new Error(
          `Function series "${it.label || it.id}" has validation errors — fix the formula / n range before exporting.`,
        );
      }
    }
    if (it.kind === 'graphPointSequence') {
      const err = validateOverlayAxes(it, itemsMap);
      if (err) throw new Error(err);
      if (pointSequenceHasErrors(it)) {
        throw new Error(
          `Point sequence "${it.label || it.id}" has validation errors — fix expressions / n range before exporting.`,
        );
      }
    }
    if (it.kind === 'graphArea') {
      const err = validateGraphAreaExport(it, itemsMap);
      if (err) throw new Error(err);
    }
  }

  validateNextToExportOrder(flat, itemsMap, frameIdFor);

  // Pinned objects only need carrying when the camera can move.
  const screenPinned = movingCameraRequired ? pinnedItemsForExport(items, itemsMap) : [];
  const needsNumpy = flat.some(leafNeedsNumpy) || screenPinned.length > 0;
  const needsEmbeddedImageData = flat.some(
    (it): it is ImageItem => it.kind === 'image' && imageNeedsEmbeddedDataHelper(it),
  );

  const base = options.fullFile ? 8 : 4;
  const prefix = options.defaults.exportNamePrefix;
  const pf = (name: string) => (prefix ? `${prefix}${name}` : name);

  const idToVarName = new Map<ItemId, string>();
  let lineNum = 0;
  let axesNum = 0;
  let shapeNum = 0;
  let imageNum = 0;
  let matrixNum = 0;
  for (const it of flat) {
    if (it.kind === 'textLine') {
      lineNum += 1;
      idToVarName.set(it.id, pf(`line_${lineNum}`));
    } else if (it.kind === 'axes') {
      axesNum += 1;
      idToVarName.set(it.id, pf(`axes_${axesNum}`));
    } else if (it.kind === 'shape') {
      shapeNum += 1;
      idToVarName.set(it.id, pf(`shape_${shapeNum}`));
    } else if (it.kind === 'image') {
      imageNum += 1;
      idToVarName.set(it.id, pf(`image_${imageNum}`));
    } else if (it.kind === 'matrix') {
      matrixNum += 1;
      idToVarName.set(it.id, pf(`matrix_${matrixNum}`));
    }
  }

  const srSorted = items
    .filter((i): i is SurroundingRectItem => i.kind === 'surroundingRect')
    .sort((a, b) => a.id.localeCompare(b.id));
  let srNum = 0;
  for (const sr of srSorted) {
    srNum += 1;
    idToVarName.set(sr.id, pf(`sr_${srNum}`));
  }

  const surroundByAnchor = new Map<ItemId, SurroundingRectItem[]>();
  // Highlights on a matrix that a matrix step changes first: built right before they play.
  const surroundsBuiltLate = new Set<ItemId>();
  for (const raw of items) {
    if (raw.kind !== 'surroundingRect') continue;
    if (surroundBuiltWhenShown(raw, itemsMap)) {
      surroundsBuiltLate.add(raw.id);
      continue;
    }
    const placementId = surroundPlacementLeafId(raw, flat, itemsMap);
    if (!placementId) continue;
    const list = surroundByAnchor.get(placementId) ?? [];
    list.push(raw);
    surroundByAnchor.set(placementId, list);
  }
  for (const list of surroundByAnchor.values()) {
    list.sort((a, b) => a.id.localeCompare(b.id));
  }

  for (const it of items) {
    if (it.kind !== 'surroundingRect') continue;
    const ids = it.targetIds?.filter(Boolean) ?? [];
    if (ids.length === 0) {
      throw new Error(
        `Surrounding rectangle "${it.label || it.id}" has no targets.`,
      );
    }
    for (const tid of ids) {
      const tgt = itemsMap.get(tid);
      if (!tgt || !canBeSurroundTarget(tgt)) {
        throw new Error(
          `Surrounding rectangle "${it.label || it.id}" has a missing or invalid target.`,
        );
      }
    }
    if (!resolveSurroundRectTargetExpr(it, idToVarName, itemsMap)) {
      throw new Error(
        `Surrounding rectangle "${it.label || it.id}" could not resolve a Manim target for export.`,
      );
    }
  }

  const anyGif = flat.some((it) => it.kind === 'image' && isGifImage(it));
  let defStr = anyGif ? `${' '.repeat(base)}_ManimUIGif.use_scene(self)\n` : '';
  let posStr = '';
  let playStr = '';
  /** Monotonic z_index for graph overlays so curves/dots stack predictably in Manim. */
  let nextGraphOverlayZ = 10;

  const axesLeaves = flat.filter((it): it is AxesItem => it.kind === 'axes');
  for (const it of axesLeaves) {
    const axVar = idToVarName.get(it.id)!;
    defStr += generateAxesDef(it, axVar, base);
  }

  const overlays = flat.filter(
    (
      it,
    ): it is
      | GraphPlotItem
      | GraphCurveItem
      | GraphDotItem
      | GraphFieldItem
      | GraphFunctionSeriesItem
      | GraphPointSequenceItem
      | GraphAreaItem =>
      it.kind === 'graphPlot' ||
      it.kind === 'graphCurve' ||
      it.kind === 'graphDot' ||
      it.kind === 'graphField' ||
      it.kind === 'graphFunctionSeries' ||
      it.kind === 'graphPointSequence' ||
      it.kind === 'graphArea',
  );
  overlays.sort((a, b) => a.id.localeCompare(b.id));

  for (const ov of overlays) {
    const axVar = idToVarName.get(ov.axesId);
    if (!axVar) continue;
    if (itemsMap.get(ov.axesId)?.kind !== 'axes') continue;

    if (ov.kind === 'graphDot') {
      defStr += generateGraphDotDef(ov, axVar, base, itemsMap);
    }
    // graphPlot / graphField / graphFunctionSeries / graphPointSequence: emitted after generateAxesPos — they sample
    // coords_to_point or fit_to the axes while the axes may still be at the default pose.
  }

  for (const it of flat) {
    if (it.kind === 'textLine') {
      const varName = idToVarName.get(it.id)!;
      defStr += generateLineDef(it, varName, base);
    } else if (it.kind === 'shape') {
      const varName = idToVarName.get(it.id)!;
      defStr += generateShapeDef(it, varName, base);
    } else if (it.kind === 'image') {
      const varName = idToVarName.get(it.id)!;
      defStr += generateImageDef(it, varName, base, isGifImage(it) ? effectiveStart(it, itemsMap) : undefined);
    } else if (it.kind === 'matrix') {
      defStr += generateMatrixDef(it, idToVarName.get(it.id)!, base);
    }
  }

  for (const it of flat) {
    if (it.kind === 'axes') {
      const axVar = idToVarName.get(it.id)!;
      posStr += generateAxesPos(it, axVar, base, idToVarName, itemsMap);
      for (const ov of overlays) {
        if (ov.kind === 'graphDot' && ov.axesId === it.id) {
          posStr += generateGraphDotSnapToAxes(ov, axVar, base, [...itemsMap.values()], it);
        } else if (ov.kind === 'graphPlot' && ov.axesId === it.id) {
          posStr += generateGraphPlotDef(ov, axVar, base);
        } else if (ov.kind === 'graphCurve' && ov.axesId === it.id) {
          posStr += generateGraphCurveDef(ov, axVar, base);
        } else if (ov.kind === 'graphField' && ov.axesId === it.id) {
          posStr += generateGraphFieldDef(ov, axVar, it, base);
        } else if (ov.kind === 'graphFunctionSeries' && ov.axesId === it.id) {
          posStr += generateGraphFunctionSeriesDef(ov, axVar, base, it);
        } else if (ov.kind === 'graphPointSequence' && ov.axesId === it.id) {
          posStr += generateGraphPointSequenceDef(ov, axVar, base);
        }
      }
      for (const ov of overlays) {
        if (ov.kind === 'graphArea' && ov.axesId === it.id) {
          posStr += generateGraphAreaDef(ov, axVar, base, itemsMap);
        }
      }
      const stack = overlays.filter(
        (o) =>
          o.axesId === it.id &&
          (o.kind === 'graphPlot' ||
            o.kind === 'graphCurve' ||
            o.kind === 'graphDot' ||
            o.kind === 'graphFunctionSeries' ||
            o.kind === 'graphPointSequence' ||
            o.kind === 'graphArea' ||
            (o.kind === 'graphField' && o.fieldMode !== 'none')),
      );
      stack.sort(compareGraphStackOverlays);
      for (const ov of stack) {
        posStr += generateGraphOverlayZIndexLines(
          ov,
          axVar,
          nextGraphOverlayZ++,
          base,
        );
      }
      const srs = surroundByAnchor.get(it.id);
      if (srs) {
        for (const sr of srs) {
          const sv = idToVarName.get(sr.id);
          if (!sv) continue;
          posStr += generateSurroundingRectPosBlock(
            sr,
            sv,
            idToVarName,
            itemsMap,
            base,
          );
        }
      }
    } else if (it.kind === 'textLine') {
      const varName = idToVarName.get(it.id)!;
      posStr += generateLinePos(it, varName, base, idToVarName, itemsMap);
      const srs = surroundByAnchor.get(it.id);
      if (srs) {
        for (const sr of srs) {
          const sv = idToVarName.get(sr.id);
          if (!sv) continue;
          posStr += generateSurroundingRectPosBlock(
            sr,
            sv,
            idToVarName,
            itemsMap,
            base,
          );
        }
      }
    } else if (it.kind === 'shape') {
      const varName = idToVarName.get(it.id)!;
      posStr += generateShapePos(it, varName, base, idToVarName, itemsMap);
      const srs = surroundByAnchor.get(it.id);
      if (srs) {
        for (const sr of srs) {
          const sv = idToVarName.get(sr.id);
          if (!sv) continue;
          posStr += generateSurroundingRectPosBlock(
            sr,
            sv,
            idToVarName,
            itemsMap,
            base,
          );
        }
      }
    } else if (it.kind === 'image') {
      const varName = idToVarName.get(it.id)!;
      posStr += generateImagePos(it, varName, base, idToVarName, itemsMap);
      const srs = surroundByAnchor.get(it.id);
      if (srs) {
        for (const sr of srs) {
          const sv = idToVarName.get(sr.id);
          if (!sv) continue;
          posStr += generateSurroundingRectPosBlock(
            sr,
            sv,
            idToVarName,
            itemsMap,
            base,
          );
        }
      }
    } else if (it.kind === 'matrix') {
      const varName = idToVarName.get(it.id)!;
      posStr += generateMatrixPos(it, varName, base, idToVarName, itemsMap);
      const srs = surroundByAnchor.get(it.id);
      if (srs) {
        for (const sr of srs) {
          const sv = idToVarName.get(sr.id);
          if (!sv) continue;
          posStr += generateSurroundingRectPosBlock(
            sr,
            sv,
            idToVarName,
            itemsMap,
            base,
          );
        }
      }
    }
  }

  const frameVars = new Map<ItemId, Set<string>>();
  const addFrameVar = (frameId: ItemId, varName: string | undefined | null) => {
    if (!varName) return;
    const set = frameVars.get(frameId) ?? new Set<string>();
    set.add(varName);
    frameVars.set(frameId, set);
  };
  for (const it of flat) {
    if (
      it.kind === 'textLine' ||
      it.kind === 'axes' ||
      it.kind === 'shape' ||
      it.kind === 'image' ||
      it.kind === 'matrix'
    ) {
      addFrameVar(frameIdFor(it), idToVarName.get(it.id));
      continue;
    }
    const axVar = 'axesId' in it ? idToVarName.get(it.axesId) : undefined;
    if (!axVar) continue;
    const ax = itemsMap.get(it.axesId);
    const fid = ax ? frameIdFor(ax) : startFrameId;
    if (it.kind === 'graphPlot') {
      addFrameVar(fid, overlayPlotVar(axVar, it.id));
    } else if (it.kind === 'graphCurve') {
      addFrameVar(fid, overlayCurveVar(axVar, it.id));
    } else if (it.kind === 'graphArea') {
      addFrameVar(fid, overlayAreaVar(axVar, it.id));
    } else if (it.kind === 'graphDot') {
      const dVar = overlayDotVar(axVar, it.id);
      // Everything the dot's `_update` positioned before this shift moves with it, so the
      // live value and guides show beside the dot from the first frame.
      addFrameVar(fid, dVar);
      if (it.dot.label.trim()) addFrameVar(fid, `${dVar}_lbl`);
      for (const v of graphDotAnnotationVars(dVar, it.dot)) addFrameVar(fid, v);
    } else if (it.kind === 'graphField' && it.fieldMode !== 'none') {
      const suf = pythonOverlaySuffix(it.id);
      addFrameVar(fid, `${axVar}_vf_${suf}`);
      if ((it.streamPoints ?? []).length > 0) {
        addFrameVar(fid, `${axVar}_streams_${suf}`);
      }
    } else if (it.kind === 'graphFunctionSeries') {
      addFrameVar(fid, `${axVar}_fs_${pythonOverlaySuffix(it.id)}`);
      // The label is outside the curve group; it moves with the frame like the axes it sits on.
      if (functionSeriesHasIndexLabel(it)) addFrameVar(fid, functionSeriesIndexLabelVar(axVar, it.id));
    } else if (it.kind === 'graphPointSequence') {
      addFrameVar(fid, overlayPointSequenceGroupVar(axVar, it.id));
    }
  }
  for (const sr of srSorted) {
    if (surroundsBuiltLate.has(sr.id)) continue;
    const sv = idToVarName.get(sr.id);
    const anchorId = surroundPlacementLeafId(sr, flat, itemsMap);
    const anchor = anchorId ? itemsMap.get(anchorId) : null;
    addFrameVar(anchor ? frameIdFor(anchor) : startFrameId, sv);
  }
  for (const frame of frames) {
    const center = frameCenter(frame);
    if (Math.abs(center.x) < 1e-9 && Math.abs(center.y) < 1e-9) continue;
    const vars = [...(frameVars.get(frame.id) ?? [])];
    if (vars.length === 0) continue;
    posStr += `${' '.repeat(base)}VGroup(${vars.join(', ')}).shift(${manimVectorExpr(center.x, center.y)})\n`;
  }
  // Connectors follow their anchors, so they bind only after everything is placed and shifted.
  for (const it of flat) {
    if (isAngleMark(it)) {
      posStr += generateAngleMarkBind(it, idToVarName.get(it.id)!, base, idToVarName, itemsMap, frameCenterById(frames, frameIdFor(it)));
      continue;
    }
    if (!isConnectorShape(it)) continue;
    posStr += generateConnectorBind(
      it,
      idToVarName.get(it.id)!,
      base,
      idToVarName,
      itemsMap,
      frameCenterById(frames, frameIdFor(it)),
    );
  }

  const playPad = ' '.repeat(base);
  let timelineCursor = 0;
  // Cursor waits are emitted as absolute `_wait_to(self, t)` targets (see timelineWaitCodegen.ts).
  let usesTimelineWait = false;
  const emittedClusterAudioIds = new Set<ItemId>();

  const flatPlayback = flat.filter((l) => !isVisibleAtSceneStartItem(l));

  const audioList = options.audioItems ?? [];
  const unboundAudio = listUnboundAudioTracksForExport(audioList, flat, itemsMap);

  const visualClusters = clusterConcurrentVisualPlayback(
    flatPlayback,
    items,
    itemsMap,
    cameraItems,
    audioList,
  );
  const inVisualCluster = new Set<ItemId>();
  for (const c of visualClusters) {
    const n =
      c.leaves.length +
      c.surroundingRects.length +
      c.exitClips.length +
      c.blinkClips.length +
      c.targetAnimationClips.length;
    const clusterSize = n + c.cameraClips.length;
    if (clusterSize >= 2) {
      for (const L of c.leaves) inVisualCluster.add(L.id);
      for (const sr of c.surroundingRects) inVisualCluster.add(sr.id);
      for (const ex of c.exitClips) inVisualCluster.add(ex.id);
      for (const bl of c.blinkClips) inVisualCluster.add(bl.id);
      for (const ta of c.targetAnimationClips) inVisualCluster.add(ta.id);
      for (const camera of c.cameraClips) inVisualCluster.add(camera.id);
    }
  }

  const clusterScheduledAudioIds = new Set<ItemId>();
  for (const c of visualClusters) {
    if (c.leaves.length + c.surroundingRects.length + c.exitClips.length + c.blinkClips.length + c.targetAnimationClips.length + c.cameraClips.length < 2) continue;
    const starts = [
      ...c.leaves.map((leaf) => effectiveStart(leaf, itemsMap)),
      ...c.surroundingRects.map((sr) => effectiveStart(sr, itemsMap)),
      ...c.exitClips.map((clip) => clip.startTime),
      ...c.blinkClips.map((clip) => clip.startTime),
      ...c.targetAnimationClips.map((clip) => clip.startTime),
      ...c.cameraClips.map((clip) => clip.startTime),
    ];
    const start = Math.min(...starts);
    const end = concurrentClusterWallTimelineEnd(c, itemsMap);
    for (const track of unboundAudio) {
      if (track.startTime > start + TIMELINE_GAP_EPS && track.startTime < end - TIMELINE_GAP_EPS) {
        clusterScheduledAudioIds.add(track.id);
      }
    }
  }
  const playEvents: PlaybackEvent[] = [];
  for (const it of flatPlayback) {
    if (inVisualCluster.has(it.id)) continue;
    playEvents.push({ t: effectiveStart(it, itemsMap), kind: 'leaf', leaf: it });
  }
  for (const c of visualClusters) {
    if (
      c.leaves.length +
        c.surroundingRects.length +
        c.exitClips.length +
        c.blinkClips.length +
      c.targetAnimationClips.length + c.cameraClips.length <
      2
    ) {
      continue;
    }
    const clusterTimes = [
      ...c.leaves.map((L) => effectiveStart(L, itemsMap)),
      ...c.surroundingRects.map((sr) => effectiveStart(sr, itemsMap)),
      ...c.exitClips.map((ex) => ex.startTime),
      ...c.blinkClips.map((bl) => bl.startTime),
        ...c.targetAnimationClips.map((ta) => ta.startTime),
        ...c.cameraClips.map((camera) => camera.startTime),
    ];
    const t = Math.min(...clusterTimes);
    const sortedLeaves = [...c.leaves].sort(
      (a, b) =>
        effectiveStart(a, itemsMap) - effectiveStart(b, itemsMap) ||
        a.id.localeCompare(b.id),
    );
    const sortedSrs = [...c.surroundingRects].sort(
      (a, b) =>
        effectiveStart(a, itemsMap) - effectiveStart(b, itemsMap) ||
        a.id.localeCompare(b.id),
    );
    const sortedExits = [...c.exitClips].sort(
      (a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id),
    );
    const sortedBlinks = [...c.blinkClips].sort(
      (a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id),
    );
    const sortedTas = [...c.targetAnimationClips].sort(
      (a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id),
    );
    playEvents.push({
      t,
      kind: 'visual_cluster',
      leaves: sortedLeaves,
      surroundingRects: sortedSrs,
      exitClips: sortedExits,
      blinkClips: sortedBlinks,
      targetAnimationClips: sortedTas,
      cameraClips: [...c.cameraClips].sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id)),
      cameraSegments: cameraSchedule.segments,
    });
  }
  for (const tr of unboundAudio) {
    if (clusterScheduledAudioIds.has(tr.id)) continue;
    playEvents.push({ t: tr.startTime, kind: 'audio', track: tr });
  }
  for (const it of items) {
    if (it.kind === 'surroundingRect' && !inVisualCluster.has(it.id)) {
      if (isVisibleAtSceneStartItem(it)) continue;
      playEvents.push({
        t: effectiveStart(it, itemsMap),
        kind: 'surrounding_rect',
        sr: it,
      });
    }
  }
  for (const it of items) {
    if (
      it.kind === 'exit_animation' &&
      it.targets.some((x) => x.animStyle !== 'none') &&
      !inVisualCluster.has(it.id)
    ) {
      playEvents.push({ t: it.startTime, kind: 'exit', exit: it });
    }
  }
  for (const it of items) {
    if (
      it.kind === 'blink_animation' &&
      it.targets.length > 0 &&
      !inVisualCluster.has(it.id)
    ) {
      playEvents.push({ t: it.startTime, kind: 'blink', blink: it });
    }
  }
  for (const it of items) {
    if (
      it.kind === 'target_animation' &&
      it.targets.length > 0 &&
      !inVisualCluster.has(it.id)
    ) {
      playEvents.push({ t: it.startTime, kind: 'target_animation', ta: it });
    }
  }
  for (const it of items) {
    if (it.kind === 'camera_move') {
      if (inVisualCluster.has(it.id)) continue;
      playEvents.push({ t: it.startTime, kind: 'camera', cam: it });
    }
  }
  const eventKindOrder = (k: PlaybackEvent['kind']) => {
    if (k === 'audio') return 0;
    if (k === 'leaf' || k === 'visual_cluster') return 1;
    if (k === 'surrounding_rect') return 2;
    if (k === 'camera') return 4;
    return 3;
  };
  const leafEventSortKey = (e: PlaybackEvent): string => {
    if (e.kind === 'leaf') return e.leaf.id;
    if (e.kind === 'visual_cluster') {
      return [
        ...e.leaves.map((L) => L.id),
        ...e.surroundingRects.map((s) => s.id),
        ...e.exitClips.map((x) => x.id),
        ...e.blinkClips.map((x) => x.id),
        ...e.targetAnimationClips.map((x) => x.id),
      ]
        .sort()
        .join(',');
    }
    return '';
  };
  playEvents.sort((a, b) => {
    const d = a.t - b.t;
    if (Math.abs(d) > TIMELINE_GAP_EPS) return d;
    const ko = eventKindOrder(a.kind) - eventKindOrder(b.kind);
    if (ko !== 0) return ko;
    if (a.kind === 'audio' && b.kind === 'audio') {
      return a.track.id.localeCompare(b.track.id);
    }
    if (
      (a.kind === 'leaf' || a.kind === 'visual_cluster') &&
      (b.kind === 'leaf' || b.kind === 'visual_cluster')
    ) {
      return leafEventSortKey(a).localeCompare(leafEventSortKey(b));
    }
    if (a.kind === 'surrounding_rect' && b.kind === 'surrounding_rect') {
      return a.sr.id.localeCompare(b.sr.id);
    }
    if (a.kind === 'exit' && b.kind === 'exit') {
      return a.exit.id.localeCompare(b.exit.id);
    }
    if (a.kind === 'blink' && b.kind === 'blink') {
      return a.blink.id.localeCompare(b.blink.id);
    }
    if (a.kind === 'target_animation' && b.kind === 'target_animation') {
      return a.ta.id.localeCompare(b.ta.id);
    }
    if (a.kind === 'camera' && b.kind === 'camera') {
      return a.cam.id.localeCompare(b.cam.id);
    }
    return 0;
  });

  if (movingCameraRequired) {
    playStr += formatCameraFrameInitialization(cameraSchedule, playPad);
  }
  playStr += formatScreenPinsSetup(
    screenPinned.flatMap((it) => {
      const varName = idToVarName.get(it.id);
      if (!varName || surroundsBuiltLate.has(it.id)) return [];
      const homeOf = it.kind === 'surroundingRect' ? itemsMap.get(it.targetIds[0]!) ?? it : it;
      return [{ varName, home: frameCenterById(frames, frameIdFor(homeOf)) }];
    }),
    playPad,
  );
  playStr += generateSceneStartStaticAdds(flat, items, idToVarName, base);

  const emitLeafPlay = (
    it: ExportLeaf,
    tailOpts?: BoundAudioTailOpts,
  ): string => {
    if (it.kind === 'textLine') {
      const varName = idToVarName.get(it.id)!;
      return generateLinePlay(
        it,
        varName,
        base,
        idToVarName,
        itemsMap,
        options.audioItems,
        tailOpts,
      );
    }
    if (it.kind === 'axes') {
      const axVar = idToVarName.get(it.id)!;
      return generateAxesPlay(
        it,
        axVar,
        base,
        itemsMap,
        options.audioItems,
        tailOpts,
      );
    }
    if (it.kind === 'graphPlot') {
      const axVar = idToVarName.get(it.axesId);
      if (!axVar) return '';
      return generateGraphPlotPlay(
        it,
        axVar,
        base,
        itemsMap,
        options.audioItems,
        tailOpts,
      );
    }
    if (it.kind === 'graphCurve') {
      const axVar = idToVarName.get(it.axesId);
      if (!axVar) return '';
      return generateGraphCurvePlay(
        it,
        axVar,
        base,
        itemsMap,
        options.audioItems,
        tailOpts,
      );
    }
    if (it.kind === 'graphDot') {
      const axVar = idToVarName.get(it.axesId);
      if (!axVar) return '';
      return generateGraphDotPlay(
        it,
        axVar,
        base,
        itemsMap,
        options.audioItems,
        tailOpts,
      );
    }
    if (it.kind === 'graphField') {
      const axVar = idToVarName.get(it.axesId);
      if (!axVar) return '';
      return generateGraphFieldPlay(
        it,
        axVar,
        base,
        itemsMap,
        options.audioItems,
        tailOpts,
      );
    }
    if (it.kind === 'graphFunctionSeries') {
      const axVar = idToVarName.get(it.axesId);
      if (!axVar) return '';
      return generateGraphFunctionSeriesPlay(
        it,
        axVar,
        base,
        itemsMap,
        options.audioItems,
        tailOpts,
      );
    }
    if (it.kind === 'graphPointSequence') {
      const axVar = idToVarName.get(it.axesId);
      if (!axVar) return '';
      return generateGraphPointSequencePlay(
        it,
        axVar,
        base,
        itemsMap,
        options.audioItems,
        tailOpts,
      );
    }
    if (it.kind === 'graphArea') {
      const axVar = idToVarName.get(it.axesId);
      if (!axVar) return '';
      return generateGraphAreaPlay(
        it,
        axVar,
        base,
        itemsMap,
        options.audioItems,
        tailOpts,
      );
    }
    if (it.kind === 'shape') {
      const varName = idToVarName.get(it.id)!;
      return generateShapePlay(
        it,
        varName,
        base,
        itemsMap,
        options.audioItems,
        tailOpts,
      );
    }
    if (it.kind === 'image') {
      const varName = idToVarName.get(it.id)!;
      return generateImagePlay(
        it,
        varName,
        base,
        itemsMap,
        options.audioItems,
        tailOpts,
      );
    }
    if (it.kind === 'matrix') {
      return generateMatrixPlay(it, idToVarName.get(it.id)!, base, itemsMap, options.audioItems, tailOpts);
    }
    return '';
  };

  for (let i = 0; i < playEvents.length; ) {
    const t0 = playEvents[i]!.t;
    const group: PlaybackEvent[] = [];
    while (
      i < playEvents.length &&
      (group.length === 0 || Math.abs(playEvents[i]!.t - t0) <= TIMELINE_GAP_EPS)
    ) {
      group.push(playEvents[i]!);
      i++;
    }

    if (t0 > timelineCursor + TIMELINE_GAP_EPS) {
      playStr += timelineWaitLine(playPad, t0);
      usesTimelineWait = true;
      timelineCursor = t0;
    }

    const audios = group.filter((e): e is Extract<PlaybackEvent, { kind: 'audio' }> => e.kind === 'audio');
    const leaves = group.filter((e): e is Extract<PlaybackEvent, { kind: 'leaf' }> => e.kind === 'leaf');
    const visualClustersInGroup = group.filter(
      (e): e is Extract<PlaybackEvent, { kind: 'visual_cluster' }> =>
        e.kind === 'visual_cluster',
    );
    const surrounds = group.filter(
      (e): e is Extract<PlaybackEvent, { kind: 'surrounding_rect' }> =>
        e.kind === 'surrounding_rect',
    );
    const exits = group.filter((e): e is Extract<PlaybackEvent, { kind: 'exit' }> => e.kind === 'exit');
    const blinks = group.filter((e): e is Extract<PlaybackEvent, { kind: 'blink' }> => e.kind === 'blink');
    const targetAnims = group.filter(
      (e): e is Extract<PlaybackEvent, { kind: 'target_animation' }> =>
        e.kind === 'target_animation',
    );
    const cameraMoves = group.filter(
      (e): e is Extract<PlaybackEvent, { kind: 'camera' }> =>
        e.kind === 'camera',
    );

    if (audios.length && t0 + TIMELINE_GAP_EPS < timelineCursor) {
      playStr += `${playPad}# Note: audio below overlaps earlier playback in export order (Manim runs sequentially).\n`;
    }

    for (const a of audios) {
      playStr += generateUnboundAudioAddSoundLine(a.track, base);
    }
    const buildLateSurround = (sr: SurroundingRectItem) => {
      const sv = idToVarName.get(sr.id);
      if (sv && surroundsBuiltLate.has(sr.id)) {
        playStr += generateSurroundingRectPosBlock(sr, sv, idToVarName, itemsMap, base);
        // Built around pinned objects already carried to the camera: pinned from where it is.
        if (screenPinned.some((it) => it.id === sr.id)) playStr += `${playPad}_screen_pins.add_here(${sv})\n`;
      }
    };
    for (const vc of visualClustersInGroup) {
      vc.surroundingRects.forEach(buildLateSurround);
      for (const track of unboundAudio) {
        if (!clusterScheduledAudioIds.has(track.id)) continue;
        if (emittedClusterAudioIds.has(track.id)) continue;
        if (track.startTime <= t0 + TIMELINE_GAP_EPS) continue;
        const clusterEnd = concurrentClusterWallTimelineEnd(vc, itemsMap);
        if (track.startTime >= clusterEnd - TIMELINE_GAP_EPS) continue;
        playStr += `${playPad}${pySoundCall(track, track.startTime - t0)}\n`;
        emittedClusterAudioIds.add(track.id);
      }
      const wallT = concurrentClusterWallTimelineEnd(vc, itemsMap);
      const clusterTailCeil = nextTimelineEventAfter(wallT, playEvents);
      playStr += buildConcurrentVisualClusterPlay(
        vc.leaves,
        vc.surroundingRects,
        vc.exitClips,
        vc.blinkClips,
        vc.targetAnimationClips,
        vc.cameraClips,
        vc.cameraSegments,
        cameraPoseFromSchedule(t0, cameraSchedule),
        playPad,
        base,
        idToVarName,
        itemsMap,
        options.audioItems,
        clusterTailCeil != null
          ? { tailCeilingAbs: clusterTailCeil }
          : undefined,
      );
    }
    if (visualClustersInGroup.length && leaves.length) {
      playStr += `${playPad}# Note: mergeable concurrent cluster(s) above run with non-mergeable clip(s) below in one time group — verify timing if they overlap.\n`;
    }
    for (const e of leaves) {
      const he = holdEnd(e.leaf, itemsMap);
      const tailCeil = nextTimelineEventAfter(he, playEvents);
      playStr += emitLeafPlay(
        e.leaf,
        tailCeil != null ? { tailCeilingAbs: tailCeil } : undefined,
      );
    }
    for (const su of surrounds) {
      const sv = idToVarName.get(su.sr.id);
      if (sv) {
        buildLateSurround(su.sr);
        playStr += generateSurroundingRectPlay(su.sr, sv, base);
      }
    }
    for (const ex of exits) {
      const parts: { targetsStr: string; animStyle: ExitAnimStyle }[] = [];
      for (const spec of ex.exit.targets) {
        if (spec.animStyle === 'none') continue;
        const tgt = itemsMap.get(spec.targetId);
        if (!tgt) continue;
        const targetsStr = resolveExitTargetsForExport(tgt, idToVarName, 'exit');
        if (!targetsStr) continue;
        const companions = graphDotExitCompanions(tgt, idToVarName);
        parts.push({ targetsStr: [targetsStr, ...companions].join(', '), animStyle: spec.animStyle });
      }
      playStr += formatExitGroupPlayLine(parts, ex.exit.duration, playPad);
    }
    for (const bl of blinks) {
      playStr += formatBlinkClipPlay(bl.blink, playPad, idToVarName, itemsMap);
    }
    for (const tac of targetAnims) {
      playStr += formatTargetAnimationClipPlay(
        tac.ta,
        playPad,
        idToVarName,
        itemsMap,
      );
    }
    for (const cam of cameraMoves) {
      const segment = cameraSchedule.segments.find((candidate) => candidate.clip.id === cam.cam.id);
      if (segment && !segment.supersededByEqualStart) {
        playStr += formatStandaloneCameraPlay(segment, playPad, cameraFollowExprFor(idToVarName, itemsMap));
      }
    }

    let groupEnd = t0;
    for (const a of audios) {
      groupEnd = Math.max(groupEnd, t0 + a.track.duration);
    }
    for (const vc of visualClustersInGroup) {
      for (const L of vc.leaves) {
        groupEnd = Math.max(groupEnd, holdEnd(L, itemsMap));
      }
      for (const sr of vc.surroundingRects) {
        groupEnd = Math.max(groupEnd, holdEnd(sr, itemsMap));
      }
      for (const ex of vc.exitClips) {
        groupEnd = Math.max(groupEnd, ex.startTime + ex.duration);
      }
      for (const bl of vc.blinkClips) {
        groupEnd = Math.max(groupEnd, bl.startTime + bl.duration);
      }
      for (const ta of vc.targetAnimationClips) {
        groupEnd = Math.max(groupEnd, ta.startTime + ta.duration);
      }
      for (const camera of vc.cameraClips) {
        groupEnd = Math.max(groupEnd, camera.startTime + camera.duration);
      }
    }
    for (const e of leaves) {
      groupEnd = Math.max(groupEnd, holdEnd(e.leaf, itemsMap));
    }
    for (const su of surrounds) {
      groupEnd = Math.max(groupEnd, holdEnd(su.sr, itemsMap));
    }
    for (const ex of exits) {
      groupEnd = Math.max(groupEnd, ex.exit.startTime + ex.exit.duration);
    }
    for (const bl of blinks) {
      groupEnd = Math.max(groupEnd, bl.blink.startTime + bl.blink.duration);
    }
    for (const tac of targetAnims) {
      groupEnd = Math.max(groupEnd, tac.ta.startTime + tac.ta.duration);
    }
    for (const cam of cameraMoves) {
      groupEnd = Math.max(groupEnd, cam.cam.startTime + cam.cam.duration);
    }

    // Manim's `add_sound` does not advance scene time. Pad with wait() so the scene clock
    // catches up — but do not wait past the *next* timeline event, or overlapping clips
    // (e.g. text at 0.8s while audio runs 0–4s) would run only after the full audio wait.
    const nextT =
      i < playEvents.length ? playEvents[i]!.t : Number.POSITIVE_INFINITY;
    const capEnd = Math.min(groupEnd, nextT);
    const groupSpanCapped = capEnd - t0;

    let animSec = 0;
    for (const vc of visualClustersInGroup) {
      const wallT = concurrentClusterWallTimelineEnd(vc, itemsMap);
      const clusterTailCeil = nextTimelineEventAfter(wallT, playEvents);
      animSec += visualClusterManimSeconds(
        vc.leaves,
        vc.surroundingRects,
        vc.exitClips,
        vc.blinkClips,
        vc.targetAnimationClips,
        itemsMap,
        vc.cameraClips,
        options.audioItems,
        clusterTailCeil != null
          ? { tailCeilingAbs: clusterTailCeil }
          : undefined,
      );
    }
    for (const e of leaves) {
      const he = holdEnd(e.leaf, itemsMap);
      const tailCeil = nextTimelineEventAfter(he, playEvents);
      animSec += sequentialAnimSecondsForLeaf(
        e.leaf,
        itemsMap,
        options.audioItems,
        tailCeil != null ? { tailCeilingAbs: tailCeil } : undefined,
      );
    }
    for (const su of surrounds) {
      animSec += sequentialAnimSecondsForSurroundingRect(su.sr);
    }
    for (const ex of exits) {
      animSec += sequentialAnimSecondsForExit(ex.exit);
    }
    for (const bl of blinks) {
      animSec += sequentialAnimSecondsForBlink(bl.blink);
    }
    for (const tac of targetAnims) {
      animSec += sequentialAnimSecondsForTargetAnimation(tac.ta);
    }
    for (const cam of cameraMoves) {
      animSec += sequentialAnimSecondsForCameraMove(cam.cam);
    }
    const padAfter = Math.max(0, groupSpanCapped - animSec);
    const advanced = t0 + animSec + padAfter;
    if (padAfter > TIMELINE_GAP_EPS) {
      playStr += timelineWaitLine(playPad, advanced);
      usesTimelineWait = true;
    }

    if (Number.isFinite(nextT) && advanced > nextT + TIMELINE_GAP_EPS) {
      playStr += `${playPad}# Note: scene clock after this group (${advanced.toFixed(4)}s) exceeds next timeline event at ${nextT.toFixed(4)}s — verify timing.\n`;
    }

    timelineCursor = Math.max(timelineCursor, advanced);
  }

  let fullSceneEnd = timelineCursor;
  for (const tr of audioList) {
    fullSceneEnd = Math.max(fullSceneEnd, tr.startTime + tr.duration);
  }
  for (const leaf of flat) {
    fullSceneEnd = Math.max(fullSceneEnd, holdEnd(leaf, itemsMap));
  }
  for (const it of items) {
    if (
      it.kind === 'exit_animation' &&
      it.targets.some((x) => x.animStyle !== 'none')
    ) {
      fullSceneEnd = Math.max(fullSceneEnd, it.startTime + it.duration);
    }
    if (it.kind === 'blink_animation' && it.targets.length > 0) {
      fullSceneEnd = Math.max(fullSceneEnd, it.startTime + it.duration);
    }
    if (it.kind === 'target_animation' && it.targets.length > 0) {
      fullSceneEnd = Math.max(fullSceneEnd, it.startTime + it.duration);
    }
    if (it.kind === 'camera_move') {
      fullSceneEnd = Math.max(fullSceneEnd, it.startTime + it.duration);
    }
    if (it.kind === 'surroundingRect') {
      fullSceneEnd = Math.max(fullSceneEnd, holdEnd(it, itemsMap));
    }
  }
  if (fullSceneEnd > timelineCursor + TIMELINE_GAP_EPS) {
    playStr += timelineWaitLine(playPad, fullSceneEnd);
    usesTimelineWait = true;
    timelineCursor = fullSceneEnd;
  }

  // Clips the render leaves out although the preview shows them: say so instead of dropping them.
  const problemPad = ' '.repeat(base);
  const problemLines = items
    .flatMap((it) => (it.kind === 'blink_animation' ? blinkExportProblems(it, idToVarName, itemsMap) : []))
    .map((msg) => `${problemPad}# EXPORT ERROR: ${msg}\n`)
    .join('');

  if (!options.fullFile) {
    const waitHelper = usesTimelineWait ? `${timelineWaitHelperSource()}\n` : '';
    const cameraSnippet = movingCameraRequired ? `${cameraExportPreconditionNote()}\n` : '';
    const cameraHelper =
      (cameraItems.length > 0 ? `${cameraPoseAnimationHelperSource()}\n` : '') +
      (screenPinned.length > 0 ? `${screenPinsHelperSource()}\n` : '');
    const pathSnippet = needsDelayedPathHelper ? `${delayedTargetPathHelperSource()}\n` : '';
    const hasGraphDots = items.some((it) => it.kind === 'graphDot');
    const hasCoordinateDots = items.some((it) => it.kind === 'graphDot' && it.dot.showCoordinates);
    // A series index label brings its own prebuilt text; it needs only the cluster switch helper.
    const dotHelper =
      (hasGraphDots ? `${graphDotAnnotationHelperSource(0, hasCoordinateDots)}\n` : '') +
      (anyFunctionSeriesIndexLabel(items) ? `${functionSeriesIndexSwitchSource(0)}\n` : '');
    const areaHelper = anyGraphAreaReveal(items) ? `${graphAreaRevealSource(0)}\n` : '';
    const trailHelper = anyFadingTrail(items) ? `${graphFadingTrailSource(0)}\n` : '';
    const riemannHelper = anyRiemannArea(items) ? `${riemannRectsSource(0)}\n` : '';
    const marksHelper = anyGeometryMarks(items) ? `${geometryMarksSource(0)}\n` : '';
    const dashHelper = anyDashedShape(items) ? `${shapeDashSource(0)}\n` : '';
    const gifHelper = anyGif ? `${gifImageHelperSource()}\n` : '';
    const clipHelper = anyEditedAudio(options.audioItems)
      ? `${audioClipHelperSource(options.defaults.audioCutFadeMs ?? 0)}\n`
      : '';
    return `${cameraSnippet}${cameraHelper}${pathSnippet}${dotHelper}${areaHelper}${trailHelper}${riemannHelper}${marksHelper}${dashHelper}${gifHelper}${clipHelper}${waitHelper}${problemLines}${defStr}\n${posStr}\n${playStr}`;
  }

  let header = 'from manim import *\n';
  header +=
    'try:\n' +
    '    from manim.utils.color import ManimColor\n' +
    'except ImportError:\n' +
    '    def ManimColor(c):\n' +
    '        return c\n';
  if (needsNumpy) {
    header += 'import numpy as np\n';
  }
  if (needsEmbeddedImageData) {
    header += 'import base64\nimport os\nimport tempfile\n';
  }
  header += 'from hebrew_math_line import HebrewMathLine\n';
  header += videoFormatConfigSource(options.defaults.videoFormat);
  if (anyMatrix(flat)) header += `from hebrew_matrix import HebrewMatrix${anyMatrixStep(items) ? ', MatrixStep' : ''}\n`;
  // Before any helper `class`: multi-scene export splits each file at its first `class`.
  if (usesTimelineWait) header += '\n\n' + timelineWaitHelperSource();
  if (anyEditedAudio(options.audioItems)) {
    header += '\n\n' + audioClipHelperSource(options.defaults.audioCutFadeMs ?? 0);
  }
  const hasGraphDots = items.some((it) => it.kind === 'graphDot');
  const hasCoordinateDots = items.some((it) => it.kind === 'graphDot' && it.dot.showCoordinates);
  if (hasGraphDots) header += '\n\n' + graphDotAnnotationHelperSource(0, hasCoordinateDots);
  // A series index label brings its own prebuilt text; it needs only the cluster switch helper.
  if (anyFunctionSeriesIndexLabel(items)) header += '\n\n' + functionSeriesIndexSwitchSource(0);
  if (anyFadingTrail(items)) header += '\n\n' + graphFadingTrailSource(0);
  if (anyRiemannArea(items)) header += '\n\n' + riemannRectsSource(0);
  if (anyGeometryMarks(items)) header += '\n\n' + geometryMarksSource(0);
  if (anyDashedShape(items)) header += '\n\n' + shapeDashSource(0);
  if (anyGif) header += '\n\n' + gifImageHelperSource();

  // Emit the `_FSRevealTransform` helper (used only by replacement-mode
  // graphFunctionSeries) at module scope so both concurrent-cluster
  // Successions and standalone `self.play(...)` calls can reference it.
  if (anyReplacementFunctionSeries(items)) {
    header += '\n\n' + functionSeriesRevealTransformSource(0);
  }
  if (anyGraphAreaReveal(items)) {
    header += '\n\n' + graphAreaRevealSource(0);
  }
  if (cameraItems.length > 0) {
    header += '\n\n' + cameraPoseAnimationHelperSource(0);
  }
  if (screenPinned.length > 0) {
    header += '\n\n' + screenPinsHelperSource(0);
  }
  if (needsDelayedPathHelper) {
    header += '\n\n' + delayedTargetPathHelperSource(0);
  }

  const className = safeSceneClassName(options.defaults.sceneName ?? '');
  const needsMovingCamera = movingCameraRequired;
  let body = `\nclass ${className}(${needsMovingCamera ? 'MovingCameraScene' : 'Scene'}):\n`;
  body += '    def construct(self):\n';
  body += problemLines;

  body += `        # ========== 1. Definitions ==========\n`;
  body += defStr;
  body += `\n        # ========== 2. Positioning ==========\n`;
  body += posStr;
  body += `\n        # ========== 3. Playback ==========\n`;
  body += playStr;

  return header + body;
}

/**
 * Module-level Manim config for a non-16:9 video format: the render quality's short side
 * (1080 for -qh, 480 for -ql) becomes the video's short side, the long side follows the ratio,
 * and the camera frame is 8 units tall with the matching width. Empty for 16:9 (Manim's default).
 */
export function videoFormatConfigSource(format: VideoFormat | undefined): string {
  if (!format || format === '16:9') return '';
  const [w, h] = VIDEO_FORMAT_RATIOS[format];
  const short = Math.min(w, h);
  return (
    `# Video format ${format}: frame ${frameWidthFor(format).toFixed(4)} x ${FRAME_H} units\n` +
    `_mt_short = min(config.pixel_width, config.pixel_height)\n` +
    `config.pixel_width = int(round(_mt_short * ${w} / ${short} / 2)) * 2\n` +
    `config.pixel_height = int(round(_mt_short * ${h} / ${short} / 2)) * 2\n` +
    `config.frame_height = ${FRAME_H.toFixed(1)}\n` +
    `config.frame_width = ${frameWidthFor(format).toFixed(6)}\n`
  );
}

/** Total scene timeline length in seconds (matches export tail `wait` padding). */
export function computeSceneDurationSec(
  items: SceneItem[],
  options: Pick<ExportOptions, 'audioItems' | 'frames' | 'startFrameId'>,
): number {
  const itemsMap = itemsToMap(items);
  // Only the maximum hold matters, so placement order is irrelevant here: a bad next_to order
  // fails the export, not the scene length.
  const flat = selectExportLeaves(items);
  const audioList = options.audioItems ?? [];

  let fullSceneEnd = 0;
  for (const tr of audioList) {
    fullSceneEnd = Math.max(fullSceneEnd, tr.startTime + tr.duration);
  }
  for (const leaf of flat) {
    fullSceneEnd = Math.max(fullSceneEnd, holdEnd(leaf, itemsMap));
  }
  for (const it of items) {
    if (
      it.kind === 'exit_animation' &&
      it.targets.some((x) => x.animStyle !== 'none')
    ) {
      fullSceneEnd = Math.max(fullSceneEnd, it.startTime + it.duration);
    }
    if (it.kind === 'blink_animation' && it.targets.length > 0) {
      fullSceneEnd = Math.max(fullSceneEnd, it.startTime + it.duration);
    }
    if (it.kind === 'target_animation' && it.targets.length > 0) {
      fullSceneEnd = Math.max(fullSceneEnd, it.startTime + it.duration);
    }
    if (it.kind === 'camera_move') {
      fullSceneEnd = Math.max(fullSceneEnd, it.startTime + it.duration);
    }
    if (it.kind === 'surroundingRect') {
      fullSceneEnd = Math.max(fullSceneEnd, holdEnd(it, itemsMap));
    }
  }
  return Math.max(0.01, fullSceneEnd);
}

/**
 * Generate the complete Manim Python source from a list of SceneItems.
 */
export function exportManimCode(
  items: SceneItem[],
  options: ExportOptions,
): string {
  try {
    return exportManimCodeInner(items, options);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!options.fullFile) {
      return `# EXPORT ERROR: ${msg}\n`;
    }
    return (
      'from manim import *\n\n' +
      `# EXPORT ERROR: ${msg}\n` +
      'class ExportErrorScene(Scene):\n' +
      '    def construct(self):\n' +
      '        pass\n'
    );
  }
}
