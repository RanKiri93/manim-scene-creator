import { create } from 'zustand';
import { frameDisplayName } from '@/lib/frameGrid';
import { clipObjects, planPaste, type ObjectClip, type PastePlan } from '@/lib/objectClipboard';
import { useSceneStore } from '@/store/useSceneStore';

/*
 * The object clipboard. It is not part of the project or of undo history, and it stays when
 * switching scenes or opening another project, so objects can be carried between them.
 */

interface ObjectClipboardState {
  clip: ObjectClip | null;
  /** What the last copy, cut or paste did. `id` changes with every message. */
  notice: { id: number; text: string } | null;
}

export const useObjectClipboard = create<ObjectClipboardState>(() => ({ clip: null, notice: null }));

export function showClipboardNotice(text: string | null): void {
  useObjectClipboard.setState((s) => ({ notice: text ? { id: (s.notice?.id ?? 0) + 1, text } : null }));
}

const countLabel = (n: number) => (n === 1 ? '1 item' : `${n} items`);

/** Copy the selected objects and animations. Returns whether there was anything to copy. */
export function copySelectedObjects(): boolean {
  const s = useSceneStore.getState();
  const clip = clipObjects(s.selectedIds, s);
  if (!clip) return false;
  useObjectClipboard.setState({ clip });
  const narration = s.audioItems.some((a) => s.selectedIds.has(a.id)) ? ' Narration clips were not copied.' : '';
  showClipboardNotice(`Copied ${countLabel(clip.ids.length)}. Ctrl+V pastes at the playhead, in any scene.${narration}`);
  return true;
}

/** Copy the selected objects, then remove them as one undo step. */
export function cutSelectedObjects(): boolean {
  const s = useSceneStore.getState();
  const clip = clipObjects(s.selectedIds, s);
  if (!clip) return false;
  const history = useSceneStore.temporal.getState();
  const wasTracking = history.isTracking;
  try {
    // The first removal is the recorded step; the others join it.
    for (const id of clip.ids) {
      if (!useSceneStore.getState().items.has(id)) continue;
      useSceneStore.getState().removeItem(id);
      if (wasTracking) useSceneStore.temporal.getState().pause();
    }
  } finally {
    if (wasTracking) useSceneStore.temporal.getState().resume();
  }
  // Removing an object also removes its animations, so they move along with it.
  const left = useSceneStore.getState().items;
  const gone = [...s.items.keys()].filter((id) => !left.has(id));
  useObjectClipboard.setState({ clip: clipObjects(gone, s) });
  showClipboardNotice(`Cut ${countLabel(gone.length)}. Ctrl+V pastes at the playhead, in any scene.`);
  return true;
}

function pasteMessage(plan: PastePlan, frameName: string | null): string {
  const parts = [`Pasted ${countLabel(plan.copied)}${frameName ? ` in ${frameName}` : ''}.`];
  const brought = plan.items.slice(plan.copied);
  if (brought.length > 0) {
    parts.push(brought.every((it) => it.kind === 'axes') ? 'The axes came along.' : 'The axes and graphs they need came along.');
  }
  if (plan.untransformed > 0) parts.push('Text that transformed from another line now writes itself in.');
  if (plan.skipped > 0) {
    parts.push(`${countLabel(plan.skipped)} left out: copy the animated object too.`);
  }
  return parts.join(' ');
}

/** Paste the copied objects at the playhead as one undo step. Returns whether a paste was handled. */
export function pasteObjects(): boolean {
  const { clip } = useObjectClipboard.getState();
  if (!clip) return false;
  const s = useSceneStore.getState();
  const plan = planPaste(clip, {
    items: s.items,
    frames: s.frames,
    startFrameId: s.startFrameId,
    activeFrameId: s.activeFrameId,
    time: s.currentTime,
  });
  if (plan.items.length === 0) {
    showClipboardNotice('Nothing pasted: the animated object is not in this scene. Copy it together with its animation.');
    return true;
  }
  s.addPastedItems(plan.items);
  const frameIds = new Set(plan.items.flatMap((it) => ('frameId' in it && it.frameId ? [it.frameId] : [])));
  const frame = s.frames.length > 1 && frameIds.size === 1 ? s.frames.find((f) => frameIds.has(f.id)) : undefined;
  showClipboardNotice(pasteMessage(plan, frame ? frameDisplayName(frame, s.frames) : null));
  return true;
}

/**
 * Another project is about to replace this one. Copied pictures lose the file name they have in the
 * old project's bundle (the new one may use it for another picture). Returns the picture URLs
 * the clipboard still needs, so they are not released with the old project.
 */
export function keepCopiedObjectsForNextProject(): string[] {
  const { clip } = useObjectClipboard.getState();
  if (!clip) return [];
  const urls: string[] = [];
  const items = new Map(clip.items);
  for (const id of clip.ids) {
    const it = items.get(id);
    if (it?.kind !== 'image' || !it.srcUrl.startsWith('blob:')) continue;
    urls.push(it.srcUrl);
    items.set(id, { ...it, assetRelPath: undefined });
  }
  if (urls.length > 0) useObjectClipboard.setState({ clip: { ...clip, items } });
  return urls;
}
