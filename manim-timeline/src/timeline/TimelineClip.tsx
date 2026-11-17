import { useRef, useCallback, useMemo, type ReactNode } from 'react';
import { useSceneStore } from '@/store/useSceneStore';
import { rippleScopeFor } from '@/lib/rippleShift';
import { startRippleDrag } from './rippleDrag';
import {
  type PreviewOp,
  usePreviewMergedItems,
  usePreviewOps,
} from '@/agent/previewSelectors';
import type {
  GraphFunctionSeriesItem,
  GraphPointSequenceItem,
  SceneItem,
  TextLineItem,
} from '@/types/scene';
import {
  functionSeriesChildStartOffset,
  functionSeriesHasErrors,
  functionSeriesIndices,
  pointSequenceChildStartOffset,
  pointSequenceHasErrors,
  pointSequenceIndices,
  resolveFunctionSeriesN,
  resolvePointSequenceN,
} from '@/types/scene';
import {
  applyWaitBodyShift,
  isTopLevelItem,
  runDuration,
  segmentWaitTotal,
  textLineAnimOnlyDuration,
} from '@/lib/time';
import { itemClipDisplayName } from '@/lib/itemDisplayName';
import { graphMotionConflicts, resolveGraphDotPosition } from '@/lib/graphMotion';
import { resolveCameraSchedule } from '@/lib/camera';
import {
  cameraClipPresentation,
  cameraPreviewDeletedIds,
} from './cameraClipPresentation';
import {
  audioTrackLabel,
  isAudioBindingNone,
} from '@/lib/audioBinding';
import { isMultiSelectModifier } from '@/lib/uiModifiers';
import { ITEM_COLOR_GROUP } from '@/lib/theme';
import { kindBg } from '@/components/ui';
import { SNAP_PX, collectSnapTargets, showSnapGuide, snapEdges, type SnapTarget } from './timelineSnap';
import { findAnchorWord } from '@/lib/wordAnchors';
import {
  applyWaitEdgeResize,
  getSegmentAnimSec,
  shiftAnimBoundaryFromBaseline,
} from '@/lib/segmentAnimDurations';

interface TimelineClipProps {
  item: SceneItem;
  /** Order within the layer (later clips stack above earlier for easier overlap clicks). */
  stackIndex: number;
  pxPerSecond: number;
  viewStart: number;
  isSelected: boolean;
  /** When set, the clip is part of an unapproved agent preview and styled accordingly. */
  previewOp?: PreviewOp;
}


export default function TimelineClip({
  item,
  stackIndex,
  pxPerSecond,
  viewStart,
  isSelected,
  previewOp,
}: TimelineClipProps) {
  const select = useSceneStore((s) => s.select);
  const moveItem = useSceneStore((s) => s.moveItem);
  const setSceneItemStartTimes = useSceneStore((s) => s.setSceneItemStartTimes);
  const resizeItem = useSceneStore((s) => s.resizeItem);
  const updateItem = useSceneStore((s) => s.updateItem);
  const setCurrentTime = useSceneStore((s) => s.setCurrentTime);
  const audioItems = useSceneStore((s) => s.audioItems);
  const frames = useSceneStore((s) => s.frames);
  const startFrameId = useSceneStore((s) => s.startFrameId);
  const itemsMap = usePreviewMergedItems();
  const previewOps = usePreviewOps();

  const dragRef = useRef<{
    startX: number;
    primaryBaseline: number;
    baselines: Record<string, number>;
  } | null>(null);
  const lastSnappedStartRef = useRef<number | null>(null);
  const resizeRef = useRef<{ startX: number; startDuration: number } | null>(null);
  const waitResizeRef = useRef<{
    segmentIndex: number;
    edge: 'left' | 'right';
    startX: number;
    startWait: number;
    baselineSegments: TextLineItem['segments'];
    baselineAnim: number[];
    baselineW: number[];
  } | null>(null);
  const waitMoveRef = useRef<{
    segmentIndex: number;
    startX: number;
    segments: TextLineItem['segments'];
    duration: number;
  } | null>(null);
  const animBoundaryRef = useRef<{
    leftIndex: number;
    startX: number;
    baselineAnim: number[];
    segments: TextLineItem['segments'];
    duration: number;
  } | null>(null);

  const anchorWord = useMemo(
    () => (item.wordAnchor ? findAnchorWord(audioItems, item.wordAnchor.wordId) : null),
    [item.wordAnchor, audioItems],
  );

  const left = (item.startTime - viewStart) * pxPerSecond;
  const barDuration = runDuration(item, itemsMap);
  const width = Math.max(barDuration * pxPerSecond, 16);
  const cameraPresentation = useMemo(() => {
    if (item.kind !== 'camera_move') return null;
    const deleted = cameraPreviewDeletedIds(previewOps);
    const schedule = resolveCameraSchedule(itemsMap, frames, startFrameId, deleted);
    return cameraClipPresentation(item, schedule);
  }, [item, previewOps, itemsMap, frames, startFrameId]);

  const label = (() => {
    const s = itemClipDisplayName(item);
    if (
      item.kind === 'exit_animation' ||
      item.kind === 'blink_animation' ||
      item.kind === 'target_animation' ||
      item.kind === 'camera_move'
    ) {
      return s.length > 22 ? `${s.slice(0, 22)}…` : s;
    }
    return s.length > 28 ? `${s.slice(0, 28)}…` : s;
  })();

  const hasAudioBindingField = 'audioTrackId' in item;
  const rawAudioTrackId = hasAudioBindingField
    ? item.audioTrackId
    : undefined;
  const audioDisabled = isAudioBindingNone(rawAudioTrackId);
  const explicitAudioId =
    rawAudioTrackId && !audioDisabled ? rawAudioTrackId : undefined;
  const explicitAudioTrack = explicitAudioId
    ? audioItems.find((a) => a.id === explicitAudioId)
    : undefined;

  const explicitAudioBadgeTitle =
    explicitAudioTrack != null
      ? [
          `Bound audio clip: ${audioTrackLabel(explicitAudioTrack)}`,
          `Audio timeline starts at ${explicitAudioTrack.startTime.toFixed(2)}s and moves with this item.`,
        ].join('\n')
      : '';

  const clipTitle = (() => {
    const parts = [itemClipDisplayName(item)];
    if (item.kind === 'target_animation' && item.mode === 'graphFollow') {
      for (const row of item.targets) {
        const dot = itemsMap.get(row.targetId);
        if (dot?.kind !== 'graphDot') parts.push(`Missing graph dot: ${row.targetId}`);
        else {
          const attachment = dot.dot.attachment ?? { kind: 'free' as const };
          const parameter = attachment.kind === 'parametric' ? row.targetT : row.targetX;
          const sourceId = attachment.kind === 'function' ? attachment.graphPlotId
            : attachment.kind === 'parametric' ? attachment.graphCurveId : row.graphPlotId;
          parts.push(`${attachment.kind === 'parametric' ? 't' : 'x'} target: ${Number.isFinite(parameter) ? parameter!.toFixed(3) : 'missing'} · source: ${sourceId ?? 'missing'}`);
          parts.push(...graphMotionConflicts(dot.id, [...itemsMap.values()]));
          const result = resolveGraphDotPosition({ dot, items: [...itemsMap.values()], time: item.startTime });
          if (result.error) parts.push(result.error);
        }
      }
    }
    if (hasAudioBindingField) {
      if (explicitAudioTrack) {
        parts.push(`Bound audio clip: ${audioTrackLabel(explicitAudioTrack)}`);
        parts.push(
          `Audio timeline start: ${explicitAudioTrack.startTime.toFixed(2)}s (follows this item)`,
        );
      } else if (explicitAudioId) {
        parts.push(
          `Audio: track missing from timeline (${explicitAudioId.slice(0, 12)})`,
        );
      }
      if (audioDisabled) parts.push('Audio: disabled');
    }
    if (cameraPresentation?.overridden && cameraPresentation.winnerLabel && cameraPresentation.overrideStart != null) {
      parts.push(`Overridden by ${cameraPresentation.winnerLabel} at ${cameraPresentation.overrideStart.toFixed(2)}s`);
    } else if (cameraPresentation?.superseded && cameraPresentation.winnerLabel) {
      parts.push(`Superseded by ${cameraPresentation.winnerLabel} at the same start time`);
    }
    return parts.join('\n');
  })();

  // Solid Manim kind color; overlays below darken with ink so they read on every kind.
  const colors = kindBg[ITEM_COLOR_GROUP[item.kind]];

  const onMouseDownMove = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const rippleScope = rippleScopeFor(e, 'items');
      if (rippleScope) {
        startRippleDrag({
          e,
          pivot: useSceneStore.getState().items.get(item.id)?.startTime ?? item.startTime,
          clipDuration: runDuration(item, itemsMap),
          scope: rippleScope,
          pxPerSecond,
          itemsMap,
          onClick: () => select(item.id, true),
        });
        return;
      }
      select(item.id, isMultiSelectModifier(e));
      const state = useSceneStore.getState();
      const baselines: Record<string, number> = {};
      for (const id of state.selectedIds) {
        const it = state.items.get(id);
        if (it && isTopLevelItem(it)) baselines[id] = it.startTime;
      }
      baselines[item.id] = state.items.get(item.id)?.startTime ?? item.startTime;
      dragRef.current = {
        startX: e.clientX,
        primaryBaseline: baselines[item.id]!,
        baselines,
      };
      lastSnappedStartRef.current = baselines[item.id]!;
      const targets = collectSnapTargets({
        audioItems: state.audioItems,
        items: state.items.values(),
        itemsMap,
        playhead: state.currentTime,
        markers: state.defaults.timelineMarkers,
        excludeItemIds: new Set(Object.keys(baselines)),
      });
      const clipDur = runDuration(item, itemsMap);
      let wordTarget: SnapTarget['word'] | null = null;

      const applyDelta = (primarySnapped: number) => {
        const d = dragRef.current;
        if (!d) return;
        const delta = primarySnapped - d.primaryBaseline;
        const ids = Object.keys(d.baselines);
        if (ids.length <= 1) {
          moveItem(item.id, primarySnapped);
          return;
        }
        setSceneItemStartTimes(
          ids.map((id) => ({
            id,
            startTime: Math.max(0, d.baselines[id]! + delta),
          })),
        );
      };

      const onMove = (ev: MouseEvent) => {
        if (!dragRef.current) return;
        const dx = ev.clientX - dragRef.current.startX;
        const dt = dx / pxPerSecond;
        const dragged = Math.max(0, dragRef.current.primaryBaseline + dt);
        const snap = ev.altKey ? null : snapEdges([dragged, dragged + clipDur], targets, SNAP_PX / pxPerSecond);
        const snapped = Math.max(0, dragged + (snap?.delta ?? 0));
        wordTarget = snap && snap.edgeIndex === 0 ? (snap.target.word ?? null) : null;
        showSnapGuide(snap?.target ?? null);
        lastSnappedStartRef.current = snapped;
        applyDelta(snapped);
      };
      const onUp = () => {
        showSnapGuide(null);
        const finalStart = lastSnappedStartRef.current;
        const saved = dragRef.current;
        dragRef.current = null;
        lastSnappedStartRef.current = null;
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (finalStart != null && saved) {
          const delta = finalStart - saved.primaryBaseline;
          const ids = Object.keys(saved.baselines);
          if (ids.length <= 1) {
            moveItem(item.id, finalStart);
          } else {
            setSceneItemStartTimes(
              ids.map((id) => ({
                id,
                startTime: Math.max(0, saved.baselines[id]! + delta),
              })),
            );
          }
        }
        // Dropping the start on a word anchors the clip to it; dropping elsewhere clears it.
        if (saved && finalStart != null && Math.abs(finalStart - saved.primaryBaseline) > 1e-9) {
          const current = useSceneStore.getState().items.get(item.id);
          if (wordTarget) useSceneStore.getState().setWordAnchor(item.id, wordTarget);
          else if (current?.wordAnchor) useSceneStore.getState().setWordAnchor(item.id, null);
        }
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [
      item,
      pxPerSecond,
      moveItem,
      setSceneItemStartTimes,
      select,
      itemsMap,
    ],
  );

  const onMouseDownResize = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      resizeRef.current = {
        startX: e.clientX,
        startDuration: runDuration(item, itemsMap),
      };

      const st = useSceneStore.getState();
      const targets = collectSnapTargets({
        audioItems: st.audioItems,
        items: st.items.values(),
        itemsMap,
        playhead: st.currentTime,
        markers: st.defaults.timelineMarkers,
        excludeItemIds: new Set([item.id]),
      });
      const onMove = (ev: MouseEvent) => {
        if (!resizeRef.current) return;
        const dx = ev.clientX - resizeRef.current.startX;
        const dt = dx / pxPerSecond;
        const raw = resizeRef.current.startDuration + dt;
        const snap = ev.altKey ? null : snapEdges([item.startTime + raw], targets, SNAP_PX / pxPerSecond);
        showSnapGuide(snap?.target ?? null);
        const newVisual = Math.max(0.05, raw + (snap?.delta ?? 0));
        resizeItem(item.id, newVisual);
      };
      const onUp = () => {
        showSnapGuide(null);
        resizeRef.current = null;
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [item, itemsMap, pxPerSecond, resizeItem],
  );

  const onMouseDownWaitResize = useCallback(
    (e: React.MouseEvent, segmentIndex: number, edge: 'left' | 'right') => {
      e.preventDefault();
      e.stopPropagation();
      if (item.kind !== 'textLine') return;
      select(item.id, isMultiSelectModifier(e));
      const tl = item as TextLineItem;
      const animOnly = textLineAnimOnlyDuration(tl, itemsMap);
      const startWait = Math.max(0, tl.segments[segmentIndex]?.waitAfterSec ?? 0);
      waitResizeRef.current = {
        segmentIndex,
        edge,
        startX: e.clientX,
        startWait,
        baselineSegments: tl.segments.map((s) => ({ ...s })),
        baselineAnim: getSegmentAnimSec(tl.segments, animOnly),
        baselineW: tl.segments.map((s) => Math.max(0, s.waitAfterSec ?? 0)),
      };

      const onMove = (ev: MouseEvent) => {
        const d = waitResizeRef.current;
        if (!d) return;
        const dt = (ev.clientX - d.startX) / pxPerSecond;
        const targetWait =
          d.edge === 'right' ? d.startWait + dt : d.startWait - dt;
        const { segments, duration } = applyWaitEdgeResize(
          d.segmentIndex,
          d.edge,
          targetWait,
          d.baselineSegments,
          d.baselineAnim,
          d.baselineW,
        );
        updateItem(item.id, { segments, duration });
      };
      const onUp = () => {
        waitResizeRef.current = null;
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [item, select, updateItem, pxPerSecond, itemsMap],
  );

  const onMouseDownWaitMove = useCallback(
    (e: React.MouseEvent, segmentIndex: number) => {
      e.preventDefault();
      e.stopPropagation();
      if (item.kind !== 'textLine') return;
      select(item.id, isMultiSelectModifier(e));
      const tl = item as TextLineItem;
      waitMoveRef.current = {
        segmentIndex,
        startX: e.clientX,
        segments: tl.segments.map((s) => ({ ...s })),
        duration: tl.duration,
      };

      const onMove = (ev: MouseEvent) => {
        const d = waitMoveRef.current;
        if (!d) return;
        const shift = (ev.clientX - d.startX) / pxPerSecond;
        const { segments, duration } = applyWaitBodyShift(
          d.segmentIndex,
          shift,
          d.segments,
          d.duration,
        );
        updateItem(item.id, { segments, duration });
      };
      const onUp = () => {
        waitMoveRef.current = null;
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [item, select, updateItem, pxPerSecond],
  );

  const onMouseDownAnimBoundary = useCallback(
    (e: React.MouseEvent, leftIndex: number) => {
      e.preventDefault();
      e.stopPropagation();
      if (item.kind !== 'textLine') return;
      select(item.id, isMultiSelectModifier(e));
      const tl = item as TextLineItem;
      const animOnly = textLineAnimOnlyDuration(tl, itemsMap);
      animBoundaryRef.current = {
        leftIndex,
        startX: e.clientX,
        baselineAnim: getSegmentAnimSec(tl.segments, animOnly),
        segments: tl.segments.map((s) => ({ ...s })),
        duration: tl.duration,
      };

      const onMove = (ev: MouseEvent) => {
        const d = animBoundaryRef.current;
        if (!d) return;
        const dt = (ev.clientX - d.startX) / pxPerSecond;
        const nextSegs = shiftAnimBoundaryFromBaseline(
          d.segments,
          d.duration,
          d.leftIndex,
          dt,
          d.baselineAnim,
        );
        updateItem(item.id, { segments: nextSegs });
      };
      const onUp = () => {
        animBoundaryRef.current = null;
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [item, select, updateItem, pxPerSecond, itemsMap],
  );

  const onMouseDownFsWait = useCallback(
    (e: React.MouseEvent, n: number) => {
      e.preventDefault();
      e.stopPropagation();
      if (item.kind !== 'graphFunctionSeries') return;
      select(item.id, isMultiSelectModifier(e));
      const fs = item as GraphFunctionSeriesItem;
      const startWait = Math.max(0, resolveFunctionSeriesN(fs, n).waitAfter);
      const startX = e.clientX;
      const onMove = (ev: MouseEvent) => {
        const dt = (ev.clientX - startX) / pxPerSecond;
        const next = Math.max(0, startWait + dt);
        const key = String(n);
        const existing = fs.perN[key] ?? {};
        updateItem(item.id, {
          perN: { ...fs.perN, [key]: { ...existing, waitAfter: next } },
        });
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [item, select, updateItem, pxPerSecond],
  );

  const onMouseDownFsAnim = useCallback(
    (e: React.MouseEvent, n: number) => {
      e.preventDefault();
      e.stopPropagation();
      if (item.kind !== 'graphFunctionSeries') return;
      select(item.id, isMultiSelectModifier(e));
      const fs = item as GraphFunctionSeriesItem;
      const startAnim = Math.max(
        0.01,
        resolveFunctionSeriesN(fs, n).animDuration,
      );
      const startX = e.clientX;
      const onMove = (ev: MouseEvent) => {
        const dt = (ev.clientX - startX) / pxPerSecond;
        const next = Math.max(0.01, startAnim + dt);
        const key = String(n);
        const existing = fs.perN[key] ?? {};
        updateItem(item.id, {
          perN: { ...fs.perN, [key]: { ...existing, animDuration: next } },
        });
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [item, select, updateItem, pxPerSecond],
  );

  const onClickFsBookmark = useCallback(
    (e: React.MouseEvent, n: number) => {
      e.preventDefault();
      e.stopPropagation();
      if (item.kind !== 'graphFunctionSeries') return;
      select(item.id, isMultiSelectModifier(e));
      const fs = item as GraphFunctionSeriesItem;
      const offset = functionSeriesChildStartOffset(fs, n);
      setCurrentTime(item.startTime + offset);
    },
    [item, select, setCurrentTime],
  );

  const onMouseDownPsWait = useCallback(
    (e: React.MouseEvent, n: number) => {
      e.preventDefault();
      e.stopPropagation();
      if (item.kind !== 'graphPointSequence') return;
      select(item.id, isMultiSelectModifier(e));
      const ps = item as GraphPointSequenceItem;
      const startWait = Math.max(0, resolvePointSequenceN(ps, n).waitAfter);
      const startX = e.clientX;
      const onMove = (ev: MouseEvent) => {
        const dt = (ev.clientX - startX) / pxPerSecond;
        const next = Math.max(0, startWait + dt);
        const key = String(n);
        const existing = ps.perN[key] ?? {};
        updateItem(item.id, {
          perN: { ...ps.perN, [key]: { ...existing, waitAfter: next } },
        });
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [item, select, updateItem, pxPerSecond],
  );

  const onMouseDownPsAnim = useCallback(
    (e: React.MouseEvent, n: number) => {
      e.preventDefault();
      e.stopPropagation();
      if (item.kind !== 'graphPointSequence') return;
      select(item.id, isMultiSelectModifier(e));
      const ps = item as GraphPointSequenceItem;
      const startAnim = Math.max(
        0.01,
        resolvePointSequenceN(ps, n).animDuration,
      );
      const startX = e.clientX;
      const onMove = (ev: MouseEvent) => {
        const dt = (ev.clientX - startX) / pxPerSecond;
        const next = Math.max(0.01, startAnim + dt);
        const key = String(n);
        const existing = ps.perN[key] ?? {};
        updateItem(item.id, {
          perN: { ...ps.perN, [key]: { ...existing, animDuration: next } },
        });
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [item, select, updateItem, pxPerSecond],
  );

  const onClickPsBookmark = useCallback(
    (e: React.MouseEvent, n: number) => {
      e.preventDefault();
      e.stopPropagation();
      if (item.kind !== 'graphPointSequence') return;
      select(item.id, isMultiSelectModifier(e));
      const ps = item as GraphPointSequenceItem;
      const offset = pointSequenceChildStartOffset(ps, n);
      setCurrentTime(item.startTime + offset);
    },
    [item, select, setCurrentTime],
  );

  const functionSeriesStripes =
    item.kind === 'graphFunctionSeries'
      ? (() => {
          const fs = item as GraphFunctionSeriesItem;
          const indices = functionSeriesIndices(fs);
          const totalSec = runDuration(fs, itemsMap);
          if (indices.length === 0 || totalSec <= 1e-9) return null;
          const hasErr = functionSeriesHasErrors(fs);
          const lastN = indices[indices.length - 1]!;
          return (
            <div className="absolute inset-0 flex flex-row z-0" aria-hidden>
              {indices.map((n) => {
                const res = resolveFunctionSeriesN(fs, n);
                const animW = ((res.animDuration ?? 0) / totalSec) * 100;
                const waitW =
                  n === lastN ? 0 : ((res.waitAfter ?? 0) / totalSec) * 100;
                const err = fs.perNErrors?.[String(n)];
                return (
                  <div
                    key={`fs-row-${n}`}
                    className="flex h-full shrink-0"
                    style={{ width: `${animW + waitW}%` }}
                  >
                    <div
                      className={`relative flex h-full shrink-0 min-w-[2px] ${
                        err ? 'bg-danger/70' : 'bg-ink/10'
                      }`}
                      style={{
                        width: `${
                          animW + waitW > 0
                            ? (animW / (animW + waitW)) * 100
                            : 100
                        }%`,
                      }}
                      title={`n=${n} (Create ${res.animDuration.toFixed(2)}s)${
                        err ? ` — error: ${err}` : ''
                      }`}
                    >
                      <div className="absolute left-0 top-0 bottom-0 w-[2px] bg-ink/60 pointer-events-auto cursor-pointer"
                        onClick={(ev) => onClickFsBookmark(ev, n)}
                        title={`Jump to n=${n} start`}
                      />
                      <div className="flex-1" />
                      <div
                        className="relative z-[5] w-2 shrink-0 cursor-ew-resize hover:bg-ink/25 rounded-sm pointer-events-auto"
                        onMouseDown={(ev) => onMouseDownFsAnim(ev, n)}
                        title={`Drag to resize Create duration for n=${n}`}
                      />
                    </div>
                    {n !== lastN && (
                      <div
                        className="relative flex h-full shrink-0 min-w-[6px] pointer-events-auto"
                        style={{
                          width: `${
                            animW + waitW > 0
                              ? (waitW / (animW + waitW)) * 100
                              : 0
                          }%`,
                        }}
                        title={`Wait ${res.waitAfter.toFixed(2)}s before n=${n + 1}`}
                      >
                        <div className="absolute inset-0 border-l border-ink/30 bg-[repeating-linear-gradient(135deg,rgb(26_25_22/0.38)_0_3px,rgb(26_25_22/0.18)_3px_6px)] pointer-events-none" />
                        <div
                          className="relative z-[5] flex-1 cursor-ew-resize hover:bg-ink/20"
                          onMouseDown={(ev) => onMouseDownFsWait(ev, n)}
                          title="Drag to resize wait (ripples subsequent curves)"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
              {hasErr && (
                <div className="absolute inset-0 rounded-ctl bg-danger/20 ring-2 ring-danger ring-inset pointer-events-none" />
              )}
            </div>
          );
        })()
      : null;

  const pointSequenceStripes =
    item.kind === 'graphPointSequence'
      ? (() => {
          const ps = item as GraphPointSequenceItem;
          const indices = pointSequenceIndices(ps);
          const totalSec = runDuration(ps, itemsMap);
          if (indices.length === 0 || totalSec <= 1e-9) return null;
          const hasErr = pointSequenceHasErrors(ps);
          const lastN = indices[indices.length - 1]!;
          return (
            <div className="absolute inset-0 flex flex-row z-0" aria-hidden>
              {indices.map((n) => {
                const res = resolvePointSequenceN(ps, n);
                const animW = ((res.animDuration ?? 0) / totalSec) * 100;
                const waitW =
                  n === lastN ? 0 : ((res.waitAfter ?? 0) / totalSec) * 100;
                const err = ps.perNErrors?.[String(n)];
                return (
                  <div
                    key={`ps-row-${n}`}
                    className="flex h-full shrink-0"
                    style={{ width: `${animW + waitW}%` }}
                  >
                    <div
                      className={`relative flex h-full shrink-0 min-w-[2px] ${
                        err ? 'bg-danger/70' : 'bg-ink/10'
                      }`}
                      style={{
                        width: `${
                          animW + waitW > 0
                            ? (animW / (animW + waitW)) * 100
                            : 100
                        }%`,
                      }}
                      title={`n=${n} (FadeIn ${res.animDuration.toFixed(2)}s)${
                        err ? ` — error: ${err}` : ''
                      }`}
                    >
                      <div
                        className="absolute left-0 top-0 bottom-0 w-[2px] bg-ink/60 pointer-events-auto cursor-pointer"
                        onClick={(ev) => onClickPsBookmark(ev, n)}
                        title={`Jump to n=${n} start`}
                      />
                      <div className="flex-1" />
                      <div
                        className="relative z-[5] w-2 shrink-0 cursor-ew-resize hover:bg-ink/25 rounded-sm pointer-events-auto"
                        onMouseDown={(ev) => onMouseDownPsAnim(ev, n)}
                        title={`Drag to resize FadeIn duration for n=${n}`}
                      />
                    </div>
                    {n !== lastN && (
                      <div
                        className="relative flex h-full shrink-0 min-w-[6px] pointer-events-auto"
                        style={{
                          width: `${
                            animW + waitW > 0
                              ? (waitW / (animW + waitW)) * 100
                              : 0
                          }%`,
                        }}
                        title={`Wait ${res.waitAfter.toFixed(2)}s before n=${n + 1}`}
                      >
                        <div className="absolute inset-0 border-l border-ink/30 bg-[repeating-linear-gradient(135deg,rgb(26_25_22/0.38)_0_3px,rgb(26_25_22/0.18)_3px_6px)] pointer-events-none" />
                        <div
                          className="relative z-[5] flex-1 cursor-ew-resize hover:bg-ink/20"
                          onMouseDown={(ev) => onMouseDownPsWait(ev, n)}
                          title="Drag to resize wait"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
              {hasErr && (
                <div className="absolute inset-0 rounded-ctl bg-danger/20 ring-2 ring-danger ring-inset pointer-events-none" />
              )}
            </div>
          );
        })()
      : null;

  const zBase = 10 + Math.min(stackIndex, 200);
  const zIndex = isSelected ? zBase + 500 : zBase;

  const borderRing = isSelected
    ? 'ring-2 ring-highlight ring-offset-1 ring-offset-panel'
    : '';

  const previewClass = previewOp
    ? previewOp === 'delete'
      ? 'opacity-40 border-dashed border-danger! ring-1 ring-danger/70'
      : previewOp === 'create'
        ? 'opacity-70 border-dashed border-chalk! ring-1 ring-chalk/60'
        : 'opacity-75 border-dashed border-warn! ring-1 ring-warn/60'
    : '';

  const segmentWaitStripes =
    item.kind === 'textLine' && segmentWaitTotal(item.segments) > 0 ? (
      (() => {
        const tl = item as TextLineItem;
        const totalSec = runDuration(tl, itemsMap);
        const animOnly = textLineAnimOnlyDuration(tl, itemsMap);
        const n = Math.max(1, tl.segments.length);
        const animSecs = getSegmentAnimSec(tl.segments, animOnly);
        if (totalSec <= 1e-9) return null;
        return (
          <div className="absolute inset-0 flex flex-row z-0" aria-hidden>
            {tl.segments.flatMap((seg, i) => {
              // Chronological bar: anim[i] → wait[i] → (boundary i|i+1) → anim[i+1] → …
              // The anim–wait boundary must touch so the wait’s left handle visibly shortens segment i.
              const cells: ReactNode[] = [
                <div
                  key={`a-${i}`}
                  className="h-full shrink-0 bg-ink/10 min-w-[2px] pointer-events-none"
                  style={{
                    width: `${((animSecs[i] ?? 0) / totalSec) * 100}%`,
                  }}
                />,
              ];
              if ((seg.waitAfterSec ?? 0) > 0) {
                cells.push(
                  <div
                    key={`w-${i}`}
                    className="relative flex h-full shrink-0 flex-row min-w-[28px] pointer-events-auto"
                    style={{
                      width: `${((seg.waitAfterSec ?? 0) / totalSec) * 100}%`,
                    }}
                    title={`Wait ${seg.waitAfterSec}s after segment ${i} — center: slide; left/right: scale vs adjacent animation`}
                  >
                    <div className="absolute inset-0 border-l border-ink/30 bg-[repeating-linear-gradient(135deg,rgb(26_25_22/0.38)_0_3px,rgb(26_25_22/0.18)_3px_6px)] pointer-events-none" />
                    <div
                      className="relative z-[5] w-2.5 shrink-0 cursor-ew-resize hover:bg-ink/25 rounded-sm"
                      onMouseDown={(ev) => onMouseDownWaitResize(ev, i, 'left')}
                      title="Grow/shrink wait vs segment before (shortens or lengthens its animation)"
                    />
                    <div
                      className="relative z-[2] min-w-[6px] flex-1 cursor-grab active:cursor-grabbing hover:bg-ink/10"
                      onMouseDown={(ev) => onMouseDownWaitMove(ev, i)}
                      title="Slide wait along the line"
                    />
                    <div
                      className="relative z-[5] w-2.5 shrink-0 cursor-ew-resize hover:bg-ink/25 rounded-sm"
                      onMouseDown={(ev) => onMouseDownWaitResize(ev, i, 'right')}
                      title="Grow/shrink wait vs segment after"
                    />
                  </div>,
                );
              }
              if (i < n - 1) {
                cells.push(
                  <div
                    key={`b-${i}`}
                    className="h-full shrink-0 w-1 min-w-[4px] max-w-[6px] cursor-col-resize hover:bg-ink/30 z-[4]"
                    title="Shift animation time between this segment and the next"
                    onMouseDown={(ev) => onMouseDownAnimBoundary(ev, i)}
                  />,
                );
              }
              return cells;
            })}
          </div>
        );
      })()
    ) : null;

  return (
    <div
      className={`absolute top-1 bottom-1 flex cursor-grab select-none items-center overflow-hidden rounded-ctl border border-ink/25 text-meta font-medium text-highlight-ink truncate ${colors} ${borderRing} ${previewClass}`}
      style={{ left: `${left}px`, width: `${width}px`, zIndex }}
      title={clipTitle}
      onMouseDown={onMouseDownMove}
    >
      {segmentWaitStripes}
      {functionSeriesStripes}
      {pointSequenceStripes}
      {cameraPresentation && (cameraPresentation.overridden || cameraPresentation.superseded) ? (
        <div
          className="absolute inset-y-0 z-[5] pointer-events-none bg-ink/30 border-r-2 border-warn"
          style={{
            left: cameraPresentation.superseded
              ? 0
              : Math.max(0, (cameraPresentation.overrideStart ?? item.startTime) - item.startTime) * pxPerSecond,
            width: cameraPresentation.superseded
              ? '100%'
              : Math.max(2, (cameraPresentation.effectiveEnd - (cameraPresentation.overrideStart ?? item.startTime)) * pxPerSecond),
          }}
        />
      ) : null}
      <div className="pointer-events-none relative z-[6] flex min-h-5 min-w-0 flex-1 items-center gap-1 px-1.5">
        <span className="min-w-0 flex-1 truncate" dir="auto">{label}</span>
        {anchorWord ? (
          <span
            title={`Starts on the word "${anchorWord.word}" and follows it when narration is moved or edited. Drag the clip off the word to release it.`}
            className="pointer-events-none shrink-0 truncate rounded-ctl bg-ink/25 px-1 leading-4 max-w-24"
            dir="auto"
          >
            ⟂ {anchorWord.word}
          </span>
        ) : null}
        {explicitAudioTrack !== undefined ? (
          <span
            title={
              explicitAudioBadgeTitle ||
              `Bound audio clip: ${audioTrackLabel(explicitAudioTrack)}`
            }
            className="pointer-events-none shrink-0 rounded-ctl bg-ink/25 px-1 leading-4"
          >
            audio
          </span>
        ) : explicitAudioId ? (
          <span
            title="Timeline has no clip with this audio id."
            className="pointer-events-none shrink-0 rounded-ctl bg-ink/70 px-1 leading-4 text-warn"
          >
            audio
          </span>
        ) : null}
        {audioDisabled && hasAudioBindingField ? (
          <span
            title="Audio binding disabled for this item"
            className="pointer-events-none shrink-0 rounded-ctl bg-ink/25 px-1 leading-4 line-through"
          >
            mute
          </span>
        ) : null}
      </div>

      {item.kind !== 'graphFunctionSeries' && item.kind !== 'graphPointSequence' && (
        <div
          className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-ink/20 rounded-r-ctl z-[2]"
          onMouseDown={onMouseDownResize}
        />
      )}
    </div>
  );
}
