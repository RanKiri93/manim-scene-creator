import { computeSceneDurationSec, exportManimCode } from '@/codegen/manimExporter';
import { prepareSceneMasterAudio } from '@/lib/audioRenderHelpers';
import { graphFollowExportBlock } from '@/lib/exportReadiness';
import { embedImagesForServerRender } from '@/lib/imageExportAssets';
import { safeSceneClassName } from '@/lib/pythonIdent';
import type { SceneDiskPayload } from '@/store/useSceneStore';
import { renderSceneMp4, throwIfStopped, type RenderProgress } from './measureClient';

function formatSceneTime(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}

/** What the measure server says it is doing, in words. */
export function describeRenderProgress(p: RenderProgress): string {
  switch (p.phase) {
    case 'starting':
      return 'Starting Manim.';
    case 'building':
      return p.textTotal
        ? `Building text ${Math.min(p.textBuilt ?? 0, p.textTotal)} of ${p.textTotal} (LaTeX).`
        : 'Building text (LaTeX).';
    case 'rendering':
      return p.duration
        ? `Writing frames: ${formatSceneTime(p.sceneTime ?? 0)} of ${formatSceneTime(p.duration)}.`
        : `Writing frames: ${formatSceneTime(p.sceneTime ?? 0)} so far.`;
    case 'combining':
      return 'Joining the rendered parts into one video.';
    case 'audio':
      return 'Adding the mixed audio track.';
    case 'done':
      return 'Sending the video.';
    default:
      return 'Manim is running on the measure server.';
  }
}

/** Scene length in the video. */
export function sceneVideoDuration(scene: SceneDiskPayload): number {
  return computeSceneDurationSec(scene.items, {
    audioItems: scene.audioItems,
    frames: scene.frames,
    startFrameId: scene.startFrameId,
  });
}

export interface SceneVideoOptions {
  quality: string;
  /** Default: the scene's own Manim class. */
  className?: string;
  /** Stops the render, on the measure server too. */
  signal?: AbortSignal;
  /** What is happening, and 0–100 for this scene (null when unknown). */
  onProgress?: (detail: string, percent: number | null) => void;
}

/** Render one scene to an MP4 on the measure server: audio, pictures, then Manim. */
export async function renderSceneVideo(
  measureUrl: string,
  scene: SceneDiskPayload,
  { quality, className, signal, onProgress }: SceneVideoOptions,
): Promise<Blob> {
  const blocked = graphFollowExportBlock(scene.items);
  if (blocked) throw new Error(blocked);
  throwIfStopped(signal);
  onProgress?.('Preparing pictures and sound.', 0);
  const items = await embedImagesForServerRender(scene.items);
  throwIfStopped(signal);
  const audioItems = scene.audioItems ?? [];
  const masterPath = await prepareSceneMasterAudio(measureUrl, {
    items,
    defaults: scene.defaults,
    frames: scene.frames,
    startFrameId: scene.startFrameId,
    audioItems,
    audioBed: scene.audioBed,
  });
  throwIfStopped(signal);
  const code = exportManimCode(items, {
    fullFile: true,
    defaults: scene.defaults,
    frames: scene.frames,
    startFrameId: scene.startFrameId,
    audioItems,
  });
  // A failed export is an empty ExportErrorScene, which Manim would only report as a missing class.
  if (code.includes('class ExportErrorScene(')) {
    throw new Error(/# EXPORT ERROR: (.*)/.exec(code)?.[1] ?? 'The scene could not be exported.');
  }
  onProgress?.('Starting Manim.', 5);
  return renderSceneMp4(
    measureUrl,
    code,
    quality,
    className ?? safeSceneClassName(scene.defaults.sceneName ?? ''),
    masterPath,
    {
      expectedDurationSec: sceneVideoDuration(scene),
      signal,
      onProgress: (p) =>
        onProgress?.(describeRenderProgress(p), p.percent == null ? null : 5 + (95 * p.percent) / 100),
    },
  );
}

export function downloadBlob(blob: Blob, filename: string): string {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
  return url;
}
