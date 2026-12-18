import { historySnapshot, useSceneStore } from '@/store/useSceneStore';
import { locateCut, locateWord, type AgentAudioEdit } from './audioEdits';
import type {
  FunctionSeriesDefaults,
  FunctionSeriesPerN,
  GraphCurveItem,
  GraphFunctionSeriesItem,
  GraphPointSequenceItem,
  PointSequenceDefaults,
  PointSequencePerN,
  SceneItem,
  TargetAnimationItem,
  TargetAnimationTargetSpec,
  TextLineItem,
} from '@/types/scene';
import { parseSegments } from '@/lib/textSegments';
import { createSegmentStyle } from '@/store/factories';
import type { AgentAction } from './types';

/** Same cap as the store's zundo `limit`. */
const UNDO_LIMIT = 50;

/**
 * Apply a validated list of agent actions to the main scene store. Actions are
 * applied in the order the agent emitted them so it can express dependencies
 * (e.g. create an axes before a graphPlot that references it, or create an item
 * and then update it in the same batch). The whole batch is one undo entry:
 * history is paused while it applies, then the pre-batch state is pushed once.
 *
 * We re-read `getState()` for every action so UPDATE / DELETE see the mutations
 * made by earlier CREATEs in the same batch, not a stale initial snapshot.
 */
export function commitActions(actions: AgentAction[]): void {
  const before = useSceneStore.getState();
  const history = useSceneStore.temporal.getState();
  history.pause();
  try {
    applyActions(actions);
  } finally {
    history.resume();
  }
  if (useSceneStore.getState() !== before) {
    useSceneStore.temporal.setState((t) => ({
      pastStates: [...t.pastStates, historySnapshot(before)].slice(-UNDO_LIMIT),
      futureStates: [],
    }));
  }
}

function applyActions(actions: AgentAction[]): void {
  // Frames first: the validator let every other action use the frames this proposal adds.
  for (const action of actions) {
    if (action.action !== 'FRAME') continue;
    const s = useSceneStore.getState();
    const e = action.edit;
    if (e.op === 'add') s.addFrame({ id: e.id, col: e.col, row: e.row, ...(e.label ? { label: e.label } : {}) });
    else s.updateFrame(e.frameId, { label: e.label });
  }
  for (const action of actions) {
    const s = useSceneStore.getState();
    if (action.action === 'FRAME') continue;
    if (action.action === 'CREATE') {
      s.addItem(ensureTextLineSegments(action.item, s.defaults));
    } else if (action.action === 'UPDATE') {
      applyUpdate(action.itemId, action.updates);
    } else if (action.action === 'TIMELINE') {
      const e = action.edit;
      // The store numbers, sorts and de-duplicates markers (within 0.05 s); never replace the list.
      if (e.op === 'marker') s.addTimelineMarker(e.at);
      else if (e.op === 'insert') s.insertEmptyTimelineTime(e.at, e.seconds);
      else if (e.op === 'remove') s.closeTimelineRange(e.from, e.to);
      else s.scaleTimelineRange(e.from, e.to, e.factor);
    } else if (action.action === 'AUDIO') {
      applyAudioAction(action.edit);
    } else {
      if (s.items.has(action.itemId)) s.removeItem(action.itemId);
    }
  }
}

/** Narration edits through the store's own actions (one undo step with the rest of the proposal). */
function applyAudioAction(edit: AgentAudioEdit): void {
  const s = useSceneStore.getState();
  if (edit.op === 'cut') {
    const where = locateCut(s.audioItems, edit.from, edit.to);
    if (typeof where !== 'string') s.deleteAudioRange(where.track.id, where.from, where.to);
  } else if (edit.op === 'gain') {
    s.setAudioClipGain(edit.trackId, edit.gainDb);
  } else {
    const hit = locateWord(s.audioItems, edit.at);
    if (!hit || !s.items.has(edit.itemId)) return;
    s.moveItem(edit.itemId, hit.start);
    useSceneStore.getState().setWordAnchor(edit.itemId, { trackId: hit.track.id, wordIndex: hit.wordIndex });
  }
}

/**
 * If the agent created a textLine with `raw` set but `segments` empty,
 * auto-populate segments by parsing `raw` — mirroring the behaviour of
 * `LineEditor.onRawChange` so styling can be applied immediately afterward.
 */
function ensureTextLineSegments(
  item: SceneItem,
  defaults: ReturnType<typeof useSceneStore.getState>['defaults'],
): SceneItem {
  if (item.kind !== 'textLine') return item;
  const tl = item as TextLineItem;
  if (!tl.raw.trim() || tl.segments.length > 0) return item;
  const parsed = parseSegments(tl.raw, tl.baseDir ?? 'rtl');
  const segments = parsed.map((p) => createSegmentStyle(p.text, p.isMath, defaults));
  return { ...tl, segments };
}

function applyUpdate(id: string, updates: Partial<SceneItem>): void {
  const s = useSceneStore.getState();
  const existing = s.items.get(id);
  if (!existing) return;

  // Kind-specific deep-merge: LLMs frequently "helpfully" regenerate nested
  // dictionaries from a partial view of the item, which would otherwise wipe
  // user-authored entries. We merge at the right granularity so the patch
  // only touches the fields the LLM actually specified.
  if (existing.kind === 'graphFunctionSeries') {
    const merged = mergeFunctionSeriesUpdates(
      existing as GraphFunctionSeriesItem,
      updates as Partial<GraphFunctionSeriesItem>,
    );
    s.updateItem(id, merged as never);
    return;
  }

  if (existing.kind === 'graphPointSequence') {
    const merged = mergePointSequenceUpdates(
      existing as GraphPointSequenceItem,
      updates as Partial<GraphPointSequenceItem>,
    );
    s.updateItem(id, merged as never);
    return;
  }

  if (existing.kind === 'graphCurve') {
    const merged = mergeGraphCurveUpdates(
      existing as GraphCurveItem,
      updates as Partial<GraphCurveItem>,
    );
    s.updateItem(id, merged as never);
    return;
  }

  if (existing.kind === 'textLine' && ('raw' in updates || 'baseDir' in updates)) {
    // Same path as the editor: segments follow their text and scene references are remapped.
    // `segments` in the patch is applied by index on top (style/timing only).
    const { raw, baseDir, segments, ...rest } = updates as Partial<TextLineItem>;
    s.setTextLineSource(
      id,
      typeof raw === 'string' ? raw : existing.raw,
      'baseDir' in updates ? (baseDir ?? 'rtl') : undefined,
      Array.isArray(segments) ? segments : undefined,
    );
    if (Object.keys(rest).length > 0) {
      useSceneStore.getState().updateItem(id, rest as never);
    }
    return;
  }

  if (existing.kind === 'target_animation') {
    const merged = mergeTargetAnimationUpdates(
      existing as TargetAnimationItem,
      updates as Partial<TargetAnimationItem>,
    );
    s.updateItem(id, merged as never);
    return;
  }

  s.updateItem(id, updates as never);
}

/**
 * Deep-merge an UPDATE patch for a `graphFunctionSeries` item so that nested
 * state (`perN`, `defaults`) is never blindly overwritten by a partial LLM
 * patch. This is the single source of truth for keeping the Properties panel
 * UI in sync with agent edits:
 *
 *   • `perN` is merged entry-by-entry. If the patch only specifies styling
 *     for `n=3`, the existing styling for `n=2` is preserved verbatim.
 *   • Within each per-n entry, individual fields are merged (so the LLM can
 *     tweak only `color` without clearing `strokeWidth`).
 *   • `defaults` is shallow-merged over the existing defaults.
 *   • Scalar top-level fields (`nMin`, `nMax`, `mode`, `jsExpr`, `pyExpr`,
 *     `xDomain`, etc.) pass through unchanged — the validator already
 *     normalized them.
 *
 * Returns a new patch object (never mutates `existing` or `patch`).
 */
function mergeFunctionSeriesUpdates(
  existing: GraphFunctionSeriesItem,
  patch: Partial<GraphFunctionSeriesItem>,
): Partial<GraphFunctionSeriesItem> {
  const out: Partial<GraphFunctionSeriesItem> = { ...patch };

  if (patch.perN && typeof patch.perN === 'object') {
    const mergedPerN: Record<string, FunctionSeriesPerN> = { ...existing.perN };
    for (const [key, incoming] of Object.entries(patch.perN)) {
      if (!incoming || typeof incoming !== 'object') continue;
      const prev = mergedPerN[key] ?? {};
      mergedPerN[key] = { ...prev, ...incoming };
    }
    out.perN = mergedPerN;
  }

  if (patch.defaults && typeof patch.defaults === 'object') {
    out.defaults = {
      ...existing.defaults,
      ...patch.defaults,
    } as FunctionSeriesDefaults;
  }

  return out;
}

function mergePointSequenceUpdates(
  existing: GraphPointSequenceItem,
  patch: Partial<GraphPointSequenceItem>,
): Partial<GraphPointSequenceItem> {
  const out: Partial<GraphPointSequenceItem> = { ...patch };

  if (patch.perN && typeof patch.perN === 'object') {
    const mergedPerN: Record<string, PointSequencePerN> = { ...existing.perN };
    for (const [key, incoming] of Object.entries(patch.perN)) {
      if (!incoming || typeof incoming !== 'object') continue;
      const prev = mergedPerN[key] ?? {};
      mergedPerN[key] = { ...prev, ...incoming };
    }
    out.perN = mergedPerN;
  }

  if (patch.defaults && typeof patch.defaults === 'object') {
    out.defaults = {
      ...existing.defaults,
      ...patch.defaults,
    } as PointSequenceDefaults;
  }

  return out;
}

function mergeGraphCurveUpdates(
  existing: GraphCurveItem,
  patch: Partial<GraphCurveItem>,
): Partial<GraphCurveItem> {
  const out: Partial<GraphCurveItem> = { ...patch };
  if (patch.curve && typeof patch.curve === 'object') {
    out.curve = {
      ...existing.curve,
      ...patch.curve,
    };
  }
  return out;
}

/**
 * Deep-merge an UPDATE patch for a `target_animation` item so a partial row
 * (e.g. only `parametricPath.jsXExpr`) never wipes sibling rows or sibling
 * fields. Rows are matched by `targetId`; each patch row spreads over the
 * stored row, and a patch `parametricPath` spreads over the stored one, so
 * the untouched `y(t)` axis and mode fields survive. Rows without a
 * `targetId` (or with an unknown one) pass through unchanged.
 *
 * Returns a new patch object (never mutates `existing` or `patch`).
 */
function mergeTargetAnimationUpdates(
  existing: TargetAnimationItem,
  patch: Partial<TargetAnimationItem>,
): Partial<TargetAnimationItem> {
  const out: Partial<TargetAnimationItem> = { ...patch };
  if (!Array.isArray(patch.targets)) return out;
  const byTargetId = new Map<string, TargetAnimationTargetSpec>();
  for (const row of existing.targets ?? []) {
    if (row && typeof row.targetId === 'string') byTargetId.set(row.targetId, row);
  }
  out.targets = (patch.targets as TargetAnimationTargetSpec[]).map((row) => {
    if (!row || typeof row !== 'object') return row;
    const prev =
      typeof row.targetId === 'string'
        ? byTargetId.get(row.targetId)
        : undefined;
    if (!prev) return row;
    const merged: TargetAnimationTargetSpec = { ...prev, ...row };
    if (
      row.parametricPath &&
      typeof row.parametricPath === 'object' &&
      prev.parametricPath &&
      typeof prev.parametricPath === 'object'
    ) {
      merged.parametricPath = { ...prev.parametricPath, ...row.parametricPath };
    }
    return merged;
  });
  return out;
}
