import { useCallback, useEffect, useRef, useState } from 'react';
import { useSceneStore } from '@/store/useSceneStore';
import { useProjectScenesStore } from '@/store/useProjectScenesStore';
import type { RenderProgress } from '@/services/measureClient';
import { renderFrameOfScene } from '@/services/realFrame';

/** The scene content a frame was drawn from; compared by reference to tell when it is out of date. */
function sceneContent() {
  const { items, frames, startFrameId, defaults } = useSceneStore.getState();
  return { items, frames, startFrameId, defaults };
}

export type RealFrameState =
  | { status: 'idle' }
  | { status: 'drawing'; time: number; progress: RenderProgress | null }
  | { status: 'ready'; time: number; pngBase64: string; stale: boolean }
  | { status: 'error'; time: number; message: string };

/**
 * The real Manim picture at the playhead. It belongs to one moment, so moving the playhead,
 * playing, or switching scenes drops it; editing the scene marks it out of date.
 */
export function useRealFrame() {
  const [state, setState] = useState<RealFrameState>({ status: 'idle' });
  const run = useRef<{ abort: AbortController; content: ReturnType<typeof sceneContent> } | null>(null);

  const close = useCallback(() => {
    run.current?.abort.abort();
    run.current = null;
    setState({ status: 'idle' });
  }, []);

  const draw = useCallback(async () => {
    run.current?.abort.abort();
    const store = useSceneStore.getState();
    const time = store.currentTime;
    const me = { abort: new AbortController(), content: sceneContent() };
    run.current = me;
    const isCurrent = () => run.current === me;
    setState({ status: 'drawing', time, progress: null });
    try {
      const frame = await renderFrameOfScene(
        store.measureConfig.url,
        {
          items: [...store.items.values()],
          defaults: store.defaults,
          audioItems: store.audioItems,
          frames: store.frames,
          startFrameId: store.startFrameId,
        },
        time,
        {
          quality: 'h',
          signal: me.abort.signal,
          onProgress: (progress) => {
            if (isCurrent()) setState((s) => (s.status === 'drawing' ? { ...s, progress } : s));
          },
        },
      );
      if (!isCurrent()) return;
      const now = sceneContent();
      const stale = (Object.keys(now) as (keyof typeof now)[]).some((k) => now[k] !== me.content[k]);
      setState({ status: 'ready', time, pngBase64: frame.pngBase64, stale });
    } catch (e) {
      if (isCurrent()) setState({ status: 'error', time, message: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  useEffect(() => {
    const stopScene = useSceneStore.subscribe((s, prev) => {
      if (!run.current) return;
      if (s.currentTime !== prev.currentTime || (s.isPlaying && !prev.isPlaying)) {
        close();
        return;
      }
      const { content } = run.current;
      if (
        s.items !== content.items || s.frames !== content.frames ||
        s.startFrameId !== content.startFrameId || s.defaults !== content.defaults
      ) {
        setState((f) => (f.status === 'ready' && !f.stale ? { ...f, stale: true } : f));
      }
    });
    const stopTabs = useProjectScenesStore.subscribe((s, prev) => {
      if (run.current && s.activeSceneId !== prev.activeSceneId) close();
    });
    return () => {
      stopScene();
      stopTabs();
      run.current?.abort.abort();
      run.current = null;
    };
  }, [close]);

  return { state, draw, close };
}
