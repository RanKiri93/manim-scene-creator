import { useEffect, useState } from 'react';
import { Button, CloseIcon, IconButton, Segmented } from '@/components/ui';
import { triggerFileDownload } from '@/codegen/scriptExport';
import { safeSceneClassName } from '@/lib/pythonIdent';
import type { RenderProgress } from '@/services/measureClient';
import { shortManimError } from '@/services/realFrame';
import { useSceneStore } from '@/store/useSceneStore';
import type { RealFrameState } from './hooks/useRealFrame';

function progressText(p: RenderProgress | null): string {
  if (p?.phase === 'building' && p.textTotal) {
    return `building text ${Math.min(p.textBuilt ?? 0, p.textTotal)} of ${p.textTotal}`;
  }
  if (p?.phase === 'rendering') return `at ${(p.sceneTime ?? 0).toFixed(1)} s`;
  return 'starting';
}

function savePng(pngBase64: string, time: number) {
  const bytes = Uint8Array.from(atob(pngBase64), (c) => c.charCodeAt(0));
  const name = safeSceneClassName(useSceneStore.getState().defaults.sceneName ?? '');
  triggerFileDownload(new Blob([bytes], { type: 'image/png' }), `${name}_${time.toFixed(1)}s.png`);
}

/** The real Manim frame over the stage, with a bar to compare it with the preview. */
export default function RealFrameOverlay({
  state,
  stageSize,
  onDraw,
  onClose,
}: {
  state: RealFrameState;
  stageSize: { width: number; height: number };
  onDraw: () => void;
  onClose: () => void;
}) {
  const [shown, setShown] = useState<'manim' | 'preview'>('manim');
  const open = state.status !== 'idle';

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const at = `${state.time.toFixed(1)} s`;

  return (
    <>
      {state.status === 'ready' && shown === 'manim' && (
        <div className="absolute inset-0 z-10 flex cursor-default items-center justify-center bg-ink">
          <img
            src={`data:image/png;base64,${state.pngBase64}`}
            alt={`Manim's frame at ${at}`}
            draggable={false}
            style={stageSize}
          />
        </div>
      )}
      <div
        role="status"
        className="absolute top-2 left-1/2 z-20 flex max-w-[calc(100%-1rem)] -translate-x-1/2 cursor-default items-center gap-2 rounded-pop border border-rule bg-panel py-1 pr-1 pl-3 text-ctl text-chalk shadow-lg"
      >
        {state.status === 'drawing' && (
          <>
            <span className="tabular-nums">
              Manim is drawing {at}: {progressText(state.progress)}…
            </span>
            <Button size="sm" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
          </>
        )}
        {state.status === 'error' && (
          <>
            <span className="min-w-0 truncate text-danger" title={state.message}>
              No frame: {shortManimError(state.message)}
            </span>
            <Button size="sm" onClick={onDraw}>
              Try again
            </Button>
            <IconButton size="sm" label="Close" onClick={onClose}>
              <CloseIcon />
            </IconButton>
          </>
        )}
        {state.status === 'ready' && (
          <>
            <Segmented
              size="sm"
              aria-label="Picture shown on the stage"
              value={shown}
              onChange={setShown}
              options={[
                { value: 'manim', label: 'Manim' },
                { value: 'preview', label: 'Preview' },
              ]}
            />
            {state.stale ? (
              <span className="text-warn">Scene changed</span>
            ) : (
              <span className="text-chalk-dim tabular-nums">{at}</span>
            )}
            <Button size="sm" variant={state.stale ? 'primary' : 'ghost'} onClick={onDraw}>
              Redraw
            </Button>
            <Button size="sm" variant="ghost" onClick={() => savePng(state.pngBase64, state.time)}>
              Save PNG
            </Button>
            <IconButton size="sm" label="Close" onClick={onClose}>
              <CloseIcon />
            </IconButton>
          </>
        )}
      </div>
    </>
  );
}
