import { renderFrameOfScene } from '@/services/realFrame';
import type { DraftSession } from './draft';
import type { LoopImage } from './types';

/** Export the draft scene and have the measure server render one frame of it. */
export async function renderDraftFrame(session: DraftSession, time: number, measureUrl: string): Promise<LoopImage> {
  const { defaults, startFrameId } = session.base;
  const frames = session.frames();
  const audioItems = session.audio();
  const frame = await renderFrameOfScene(
    measureUrl,
    {
      items: [...session.scene().values()],
      defaults,
      audioItems,
      frames,
      startFrameId: startFrameId ?? undefined,
    },
    time,
  );
  return { mediaType: 'image/png', base64: frame.pngBase64 };
}
