import { produce } from 'immer';
import { create } from 'zustand';
import { sceneContentKey } from '@/lib/projectContentKey';
import { remapSegmentRefsInPlace } from '@/lib/remapSegmentRefs';
import { reconcileSegmentStyles } from '@/lib/segmentReconcile';
import { parseSegments } from '@/lib/textSegments';
import { findMatches, replaceSpans, setItemTextField, type SearchOptions, type TextHit } from '@/lib/textSearch';
import { effectiveStart, holdEnd } from '@/lib/time';
import { measureLine } from '@/services/measureClient';
import { createSegmentStyle } from '@/store/factories';
import { useProjectScenesStore } from '@/store/useProjectScenesStore';
import { useSceneStore, type SceneDiskPayload } from '@/store/useSceneStore';
import type { ItemId, SceneDefaults, SceneItem, TextLineItem } from '@/types/scene';

/*
 * Replace text in every scene of the project at once. The open scene gets one undo step; the other
 * scenes have no undo history, so the last replace is kept here and can be taken back as a whole.
 */

interface ReplacedScene {
  id: string;
  before: SceneDiskPayload;
  /** Content keys (measurements left out), to tell whether the scene was edited since. */
  beforeKey: string;
  afterKey: string;
}

interface FindReplaceStore {
  last: ReplacedScene[] | null;
}

export const useFindReplace = create<FindReplaceStore>(() => ({ last: null }));

function scenePayload(id: string): SceneDiskPayload | undefined {
  const project = useProjectScenesStore.getState();
  return id === project.activeSceneId ? useSceneStore.getState().toSceneDiskPayload() : project.idleScenes[id];
}

function setIdleScene(id: string, payload: SceneDiskPayload): void {
  useProjectScenesStore.setState((s) => ({ idleScenes: { ...s.idleScenes, [id]: payload } }));
}

/** Like the store's `setTextLineSource`: styles follow their text and references follow their segment. */
function setLineSource(line: TextLineItem, raw: string, all: Iterable<SceneItem>, defaults: SceneDefaults): void {
  const { segments, remap } = reconcileSegmentStyles(line.id, line.segments, parseSegments(raw, line.baseDir ?? 'rtl'), (p) =>
    createSegmentStyle(p.text, p.isMath, defaults),
  );
  line.raw = raw;
  line.segments = segments;
  // The old picture shows the old text; the line is measured again.
  line.measure = null;
  line.measureError = null;
  line.previewDataUrl = null;
  line.segmentMeasures = null;
  line.mathChildMeasures = null;
  if (remap) for (const other of all) remapSegmentRefsInPlace(other, remap);
}

/** Edits the items in place (store drafts). */
function replaceInItems(
  items: ReadonlyMap<ItemId, SceneItem>,
  hits: readonly TextHit[],
  replacement: string,
  query: string,
  opts: SearchOptions,
  defaults: SceneDefaults,
): void {
  const matrices = new Set<ItemId>();
  for (const hit of hits) {
    const item = items.get(hit.itemId);
    if (!item) continue;
    const { text } = replaceSpans(hit.field.value, hit.matches, replacement);
    if (item.kind === 'textLine') setLineSource(item, text, items.values(), defaults);
    else setItemTextField(item, hit.field.key, text);
    if (item.kind === 'matrix') matrices.add(item.id);
    if (item.kind === 'target_animation' && item.targets[0]) matrices.add(item.targets[0].targetId);
  }
  // A result typed by hand remembers the matrix it was typed for; keep the two in step, or the
  // step would be reported as out of date.
  for (const item of items.values()) {
    if (item.kind !== 'target_animation') continue;
    for (const t of item.targets) {
      if (!t.step?.basis || !matrices.has(t.targetId)) continue;
      t.step.basis = t.step.basis.map((row) =>
        row.map((value) => replaceSpans(value, findMatches({ value, isMath: true }, query, opts), replacement).text),
      );
    }
  }
}

/** Measure the changed lines of scenes that are not open (the open one is measured by the canvas). */
async function measureIdleLines(lines: { sceneId: string; itemId: ItemId }[]): Promise<void> {
  const { enabled, url, includePreview } = useSceneStore.getState().measureConfig;
  if (!enabled) return;
  const lineNow = (sceneId: string, itemId: ItemId) => {
    const item = useProjectScenesStore.getState().idleScenes[sceneId]?.items.find((it) => it.id === itemId);
    return item?.kind === 'textLine' && !item.measure ? item : null;
  };
  for (const { sceneId, itemId } of lines) {
    const line = lineNow(sceneId, itemId);
    if (!line?.raw.trim()) continue;
    try {
      const { result, error } = await measureLine(url, line, includePreview);
      // Opened, edited or undone meanwhile: the result is not for this line any more.
      if (lineNow(sceneId, itemId) !== line) continue;
      setIdleScene(
        sceneId,
        produce(useProjectScenesStore.getState().idleScenes[sceneId]!, (d) => {
          const it = d.items.find((x) => x.id === itemId) as TextLineItem;
          it.measure = result;
          it.measureError = error ?? null;
          it.previewDataUrl = result?.pngBase64 ? `data:image/png;base64,${result.pngBase64}` : null;
          it.segmentMeasures = result?.segmentMeasures ?? null;
          it.mathChildMeasures = result?.mathChildMeasures ?? null;
        }),
      );
    } catch {
      return; // Server not reachable: the lines are measured when their scene is opened.
    }
  }
}

/** Replace the matches of `hits` (fresh results of `searchScenes` for `query`). */
export function replaceHits(hits: readonly TextHit[], query: string, replacement: string, opts: SearchOptions): void {
  const { activeSceneId } = useProjectScenesStore.getState();
  const last: ReplacedScene[] = [];
  const idleLines: { sceneId: string; itemId: ItemId }[] = [];
  for (const id of new Set(hits.map((h) => h.sceneId))) {
    const before = scenePayload(id);
    if (!before) continue;
    const own = hits.filter((h) => h.sceneId === id);
    if (id === activeSceneId) {
      useSceneStore.setState((s) => {
        replaceInItems(s.items as Map<ItemId, SceneItem>, own, replacement, query, opts, s.defaults);
      });
    } else {
      setIdleScene(
        id,
        produce(before, (d) => {
          replaceInItems(new Map((d.items as SceneItem[]).map((it) => [it.id, it])), own, replacement, query, opts, d.defaults);
        }),
      );
      for (const h of own) if (h.field.key === 'raw') idleLines.push({ sceneId: id, itemId: h.itemId });
    }
    last.push({ id, before, beforeKey: sceneContentKey(before), afterKey: sceneContentKey(scenePayload(id)!) });
  }
  if (last.length) useFindReplace.setState({ last });
  void measureIdleLines(idleLines);
}

/** Take back the last replace. Scenes edited since stay as they are; returns how many. */
export function undoLastReplace(): { editedSince: number } {
  const { last } = useFindReplace.getState();
  const { activeSceneId } = useProjectScenesStore.getState();
  let editedSince = 0;
  for (const { id, before, beforeKey, afterKey } of last ?? []) {
    const now = scenePayload(id);
    if (!now) continue; // the scene was deleted
    const key = sceneContentKey(now);
    if (key === beforeKey) continue; // taken back with Ctrl+Z
    if (key !== afterKey) editedSince++;
    else if (id === activeSceneId) {
      useSceneStore.setState((s) => {
        s.items = new Map(before.items.map((it) => [it.id, it]));
      });
    } else setIdleScene(id, before);
  }
  useFindReplace.setState({ last: null });
  return { editedSince };
}

/** Open the scene, select the item and put the playhead where its text is fully shown. */
export function goToHit(hit: Pick<TextHit, 'sceneId' | 'itemId'>): void {
  const project = useProjectScenesStore.getState();
  if (project.activeSceneId !== hit.sceneId) project.switchToScene(hit.sceneId);
  const { items, pause, select, setCurrentTime } = useSceneStore.getState();
  const item = items.get(hit.itemId);
  if (!item) return;
  pause();
  select(item.id);
  // Just before the end of its entrance: a line that turns into the next one may be gone after it.
  setCurrentTime(Math.max(effectiveStart(item, items), holdEnd(item, items) - 0.01));
}
