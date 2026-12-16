import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useProjectScenesStore } from '@/store/useProjectScenesStore';
import { useSceneFingerprints } from '@/hooks/useSceneFingerprints';
import { cx } from '@/lib/cx';
import { tabDropIndex } from '@/lib/tabDrop';
import { CloseIcon, DuplicateIcon, IconButton, PencilIcon, PlusIcon, TextInput, focusRing } from '@/components/ui';

/** Pointer travel (px) before a press on a tab becomes a drag instead of a click. */
const DRAG_THRESHOLD_PX = 5;

/** Edits a tab's name in place: Enter or clicking away keeps it, Escape does not. */
function TabNameInput({ name, onDone }: { name: string; onDone: (name: string | null, refocus: boolean) => void }) {
  const [draft, setDraft] = useState(name);
  const done = useRef(false);
  const finish = (value: string | null, refocus: boolean) => {
    if (done.current) return; // Enter and Escape also blur the field.
    done.current = true;
    onDone(value, refocus);
  };
  return (
    <div className="flex w-40 shrink-0 items-center px-1">
      <TextInput
        size="sm"
        autoFocus
        aria-label="Scene name"
        value={draft}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => finish(draft, false)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') finish(draft, true);
          if (e.key === 'Escape') finish(null, true);
        }}
      />
    </div>
  );
}

/** Scene tabs and scene actions, rendered inside the app header row. */
export default function SceneTabsBar() {
  const sceneIds = useProjectScenesStore((s) => s.sceneIds);
  const activeSceneId = useProjectScenesStore((s) => s.activeSceneId);
  const tabs = useProjectScenesStore((s) => s.sceneTabNames);
  const meta = useProjectScenesStore((s) => s.sceneRenderMeta);
  const fingerprints = useSceneFingerprints(Object.values(meta).some((m) => m.renderedAt));

  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const [renamingId, setRenamingId] = useState<string | null>(null);
  /** The held tab; `to` is set once it is dragged. A ref, so a quick Escape or drop never waits for a render. */
  const press = useRef<{ id: string; startX: number; to: number | null } | null>(null);
  const suppressClick = useRef(false);
  /** For drawing: the dragged tab and the index it would get if dropped now. */
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null);

  // A new, moved or newly opened tab may be outside the scrolled part of the row.
  useEffect(() => {
    if (activeSceneId) tabRefs.current.get(activeSceneId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeSceneId, sceneIds]);

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || press.current?.to == null) return;
      e.stopPropagation();
      press.current = null;
      setDrag(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>, id: string) => {
    suppressClick.current = false;
    if (e.button !== 0 || sceneIds.length < 2) return;
    press.current = { id, startX: e.clientX, to: null };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const p = press.current;
    if (!p) return;
    if (p.to === null && Math.abs(e.clientX - p.startX) < DRAG_THRESHOLD_PX) return;
    suppressClick.current = true;
    const rects = sceneIds.map((id) => tabRefs.current.get(id)?.getBoundingClientRect() ?? { left: 0, right: 0 });
    p.to = tabDropIndex(rects, sceneIds.indexOf(p.id), e.clientX);
    setDrag({ id: p.id, to: p.to });
  };
  const onPointerUp = () => {
    const p = press.current;
    if (p && p.to !== null) useProjectScenesStore.getState().moveSceneTo(p.id, p.to);
    press.current = null;
    setDrag(null);
  };
  const onPointerCancel = () => {
    press.current = null;
    setDrag(null);
  };

  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, id: string) => {
    if (e.key === 'F2') {
      e.preventDefault();
      setRenamingId(id);
    } else if (e.ctrlKey && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const tab = e.currentTarget;
      useProjectScenesStore.getState().moveScene(id, e.key === 'ArrowLeft' ? -1 : 1);
      // Moving the tab in the page can drop the focus.
      requestAnimationFrame(() => tab.focus());
    }
  };

  const finishRename = (id: string, name: string | null, refocus: boolean) => {
    if (name !== null) useProjectScenesStore.getState().renameSceneTab(id, name);
    setRenamingId(null);
    if (refocus) requestAnimationFrame(() => tabRefs.current.get(id)?.focus());
  };

  const dragFrom = drag ? sceneIds.indexOf(drag.id) : -1;
  const dropSide = (i: number): 'left' | 'right' | null => {
    if (!drag || i !== drag.to || i === dragFrom) return null;
    return drag.to > dragFrom ? 'right' : 'left';
  };

  return (
    <div className="flex h-full min-w-0 items-stretch">
      <nav aria-label="Scenes" className="flex min-w-0 items-stretch overflow-x-auto overflow-y-hidden">
        {sceneIds.map((id, i) => {
          const m = meta[id];
          const synced = Boolean(m?.renderedAt) && m?.fingerprint === fingerprints[id];
          const active = activeSceneId === id;
          const name = tabs[id] ?? 'Scene';
          if (renamingId === id) {
            return <TabNameInput key={id} name={name} onDone={(v, refocus) => finishRename(id, v, refocus)} />;
          }
          const side = dropSide(i);

          return (
            <button
              key={id}
              ref={(el) => {
                if (el) tabRefs.current.set(id, el);
                else tabRefs.current.delete(id);
              }}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                if (!suppressClick.current) useProjectScenesStore.getState().switchToScene(id);
              }}
              onDoubleClick={() => setRenamingId(id)}
              onKeyDown={(e) => onTabKeyDown(e, id)}
              onPointerDown={(e) => onPointerDown(e, id)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              className={cx(
                'relative flex max-w-[180px] shrink-0 items-center gap-1.5 border-b-2 px-3 text-ctl transition-colors',
                active
                  ? 'border-highlight text-chalk'
                  : 'border-transparent text-chalk-dim hover:text-chalk',
                drag?.id === id && 'cursor-grabbing opacity-50',
                focusRing,
                'focus-visible:-outline-offset-2!', // inside, or the scrolling row cuts it off
              )}
              title={[
                synced
                  ? `${name}: last MP4 matches current edits`
                  : `${name}: not rendered, or edited since the last render`,
                sceneIds.length > 1
                  ? 'Drag to change the order in the video (Ctrl+Shift+Left or Right). Double-click to rename (F2).'
                  : 'Double-click to rename (F2).',
              ].join('\n')}
            >
              {side && (
                <span
                  aria-hidden="true"
                  className={cx('absolute inset-y-1 w-0.5 bg-highlight', side === 'left' ? 'left-0' : 'right-0')}
                />
              )}
              <span className="truncate" dir="auto">{name}</span>
              {synced && (
                <>
                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-kind-axes" />
                  <span className="sr-only">(rendered)</span>
                </>
              )}
            </button>
          );
        })}
      </nav>
      <div className="flex shrink-0 items-center gap-0.5 pl-1">
        <IconButton size="sm" label="Add scene" onClick={() => useProjectScenesStore.getState().addScene()}>
          <PlusIcon />
        </IconButton>
        <IconButton
          size="sm"
          label="Rename scene tab"
          title="Rename the active scene tab (the Manim class name is set separately)"
          onClick={() => setRenamingId(activeSceneId)}
        >
          <PencilIcon />
        </IconButton>
        <IconButton
          size="sm"
          label="Duplicate scene"
          onClick={() => {
            if (activeSceneId) useProjectScenesStore.getState().duplicateScene(activeSceneId);
          }}
        >
          <DuplicateIcon />
        </IconButton>
        <IconButton
          size="sm"
          danger
          label="Remove scene"
          disabled={sceneIds.length < 2}
          onClick={() => {
            if (activeSceneId) useProjectScenesStore.getState().removeScene(activeSceneId);
          }}
        >
          <CloseIcon />
        </IconButton>
      </div>
    </div>
  );
}
