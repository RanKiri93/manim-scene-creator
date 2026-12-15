import { exportManimCode } from '@/codegen/manimExporter';
import { graphFollowExportBlock } from '@/lib/exportReadiness';
import { embedImagesForServerRender } from '@/lib/imageExportAssets';
import { safeSceneClassName } from '@/lib/pythonIdent';
import type { AudioTrackItem, FrameDef, ItemId, SceneDefaults, SceneItem } from '@/types/scene';
import { renderSceneFrame, type RenderFrameOptions } from './measureClient';

export interface FrameScene {
  items: SceneItem[];
  defaults: SceneDefaults;
  audioItems: AudioTrackItem[];
  frames: FrameDef[];
  startFrameId: ItemId | undefined;
}

/** Export a scene and have Manim draw the one frame the video shows at `time`. */
export async function renderFrameOfScene(
  measureUrl: string,
  scene: FrameScene,
  time: number,
  opts: RenderFrameOptions = {},
): Promise<{ pngBase64: string; time: number }> {
  const blocked = graphFollowExportBlock(scene.items);
  if (blocked) throw new Error(blocked);
  const { defaults, audioItems, frames, startFrameId } = scene;
  const code = exportManimCode(await embedImagesForServerRender(scene.items), {
    fullFile: true,
    defaults,
    audioItems,
    frames,
    startFrameId,
  });
  // A failed export is an empty ExportErrorScene; other EXPORT ERROR lines name single clips the
  // render leaves out, and the frame still renders.
  const exportError = /# EXPORT ERROR: (.*)/.exec(code)?.[1];
  if (exportError && code.includes('class ExportErrorScene(')) throw new Error(`Export failed: ${exportError}`);
  return renderSceneFrame(measureUrl, code, safeSceneClassName(defaults.sceneName ?? ''), time, opts);
}

/** The line of a Manim error that says what went wrong: the exception, else the last line with words. */
export function shortManimError(message: string): string {
  const lines = message.split(/\r?\n/).map((l) => l.trim());
  return (
    lines.findLast((l) => /^[\w.]*(Error|Exception): /.test(l)) ??
    lines.findLast((l) => /[\p{L}\p{N}]/u.test(l)) ??
    'Unknown error'
  );
}
