import { create } from 'zustand';
import { fingerprintSceneDiskPayload } from '@/lib/sceneFingerprint';
import { concatMp4Files, isRenderStopped } from '@/services/measureClient';
import { shortManimError } from '@/services/realFrame';
import { downloadBlob, renderSceneVideo, sceneVideoDuration } from '@/services/sceneVideo';
import { useProjectScenesStore } from '@/store/useProjectScenesStore';
import { useSceneStore, type SceneDiskPayload } from '@/store/useSceneStore';

/**
 * The project video: every scene rendered in tab order, then joined.
 *
 * The last video of each scene is kept for the session, so a scene that has not changed since is
 * reused instead of rendered again. That also makes a stopped or failed run continue where it was.
 * The run lives here and not in the Export panel, so closing the panel does not lose it.
 */

/** The last video of a scene; current while the scene's fingerprint and the quality match. */
export interface SceneVideo {
  fingerprint: string;
  quality: string;
  blob: Blob;
}

export type SceneRunState = 'waiting' | 'reused' | 'rendering' | 'done';

export interface ProjectRun {
  scenes: Record<string, SceneRunState>;
  label: string;
  detail?: string;
  /** 0–100 for the whole run. */
  percent: number;
}

interface ProjectRenderStore {
  quality: string;
  /** Render unchanged scenes again too. */
  renderUnchanged: boolean;
  videos: Record<string, SceneVideo>;
  run: ProjectRun | null;
  /** How the last run ended, or null. */
  outcome: { kind: 'done' | 'stopped' | 'failed'; message: string; log?: string } | null;

  setQuality: (quality: string) => void;
  setRenderUnchanged: (on: boolean) => void;
  keepVideo: (sceneId: string, video: SceneVideo) => void;
  start: () => Promise<void>;
  stop: () => void;
}

export function isCurrentVideo(
  video: SceneVideo | undefined,
  fingerprint: string,
  quality: string,
): video is SceneVideo {
  return video?.fingerprint === fingerprint && video.quality === quality;
}

/** Share of the bar for rendering; joining the scenes has the rest. */
const RENDER_SHARE = 95;

let controller: AbortController | null = null;

export const useProjectRenderStore = create<ProjectRenderStore>((set, get) => ({
  quality: 'm',
  renderUnchanged: false,
  videos: {},
  run: null,
  outcome: null,

  setQuality: (quality) => set({ quality }),
  setRenderUnchanged: (renderUnchanged) => set({ renderUnchanged }),

  keepVideo: (sceneId, video) => {
    set((s) => ({ videos: { ...s.videos, [sceneId]: video } }));
    useProjectScenesStore.getState().updateRenderMeta(sceneId, {
      fingerprint: video.fingerprint,
      quality: video.quality,
      renderedAt: new Date().toISOString(),
    });
  },

  start: async () => {
    if (get().run) return;
    const ctrl = new AbortController();
    controller = ctrl;
    const { quality, renderUnchanged, videos } = get();
    const measureUrl = useSceneStore.getState().measureConfig.url;
    const file = useProjectScenesStore.getState().toMultiSceneProjectFile();
    const scenes = file.scenes.map((sc) => {
      const payload: SceneDiskPayload = sc;
      const fingerprint = fingerprintSceneDiskPayload(payload);
      const kept = renderUnchanged ? undefined : videos[sc.id];
      return {
        id: sc.id,
        name: sc.name,
        payload,
        fingerprint,
        blob: isCurrentVideo(kept, fingerprint, quality) ? kept.blob : null,
        // A short scene still costs Manim's start, so it does not count as nothing.
        work: 3 + sceneVideoDuration(payload),
      };
    });
    const toRender = scenes.filter((sc) => !sc.blob);
    const totalWork = toRender.reduce((sum, sc) => sum + sc.work, 0);
    let current: string | null = null;

    const patch = (p: Partial<ProjectRun>) => set((s) => (s.run ? { run: { ...s.run, ...p } } : s));
    const mark = (id: string, state: SceneRunState) =>
      set((s) => (s.run ? { run: { ...s.run, scenes: { ...s.run.scenes, [id]: state } } } : s));

    set({
      outcome: null,
      run: {
        scenes: Object.fromEntries(scenes.map((sc) => [sc.id, sc.blob ? 'reused' : 'waiting'])),
        label: 'Preparing',
        percent: 0,
      },
    });
    try {
      let doneWork = 0;
      for (const [i, sc] of toRender.entries()) {
        current = sc.id;
        mark(sc.id, 'rendering');
        const at = (percent: number) => (RENDER_SHARE * (doneWork + (sc.work * percent) / 100)) / totalWork;
        const label = `Rendering ${sc.name} (${i + 1} of ${toRender.length})`;
        patch({ label, detail: undefined, percent: at(0) });
        sc.blob = await renderSceneVideo(measureUrl, sc.payload, {
          quality,
          signal: ctrl.signal,
          onProgress: (detail, percent) => patch({ detail, ...(percent == null ? {} : { percent: at(percent) }) }),
        });
        // Kept at once, so a later failure or Stop does not cost this scene.
        get().keepVideo(sc.id, { fingerprint: sc.fingerprint, quality, blob: sc.blob });
        mark(sc.id, 'done');
        doneWork += sc.work;
        current = null;
      }

      const parts = scenes.map((sc) => sc.blob!);
      let video = parts[0]!;
      if (parts.length > 1) {
        patch({ label: 'Joining the scenes', detail: undefined, percent: RENDER_SHARE });
        video = await concatMp4Files(
          measureUrl,
          parts.map((b, i) => new File([b], `scene_${i}.mp4`, { type: 'video/mp4' })),
          ctrl.signal,
        );
      }
      downloadBlob(video, 'full_project.mp4');
      const reused = scenes.length - toRender.length;
      set({
        outcome: {
          kind: 'done',
          message:
            `full_project.mp4 is downloaded. Rendered ${toRender.length}` +
            (reused > 0 ? `, reused ${reused} unchanged.` : ` of ${scenes.length}.`),
        },
      });
    } catch (err) {
      const name = scenes.find((sc) => sc.id === current)?.name;
      const text = err instanceof Error ? err.message : String(err);
      const short = shortManimError(text);
      set({
        outcome: isRenderStopped(err)
          ? { kind: 'stopped', message: 'Stopped. Finished scenes are kept for the next time.' }
          : {
              kind: 'failed',
              message: name ? `${name}: ${short}` : short,
              ...(text.trim() === short ? {} : { log: text }),
            },
      });
    } finally {
      set({ run: null });
      controller = null;
    }
  },

  stop: () => controller?.abort(),
}));

/** Let go of videos whose scene is gone (removed, or another project was opened). */
useProjectScenesStore.subscribe((s, prev) => {
  if (s.sceneIds === prev.sceneIds) return;
  const { videos } = useProjectRenderStore.getState();
  const kept = Object.entries(videos).filter(([id]) => s.sceneIds.includes(id));
  if (kept.length < Object.keys(videos).length) {
    useProjectRenderStore.setState({ videos: Object.fromEntries(kept) });
  }
});
