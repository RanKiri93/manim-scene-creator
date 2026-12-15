import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROJECT_VERSION } from '@/lib/constants';
import { packMtprojToBlob, parseMtprojFromUint8Array } from '@/lib/mtprojBundle';
import { createImageItem, defaultFrames, defaultSceneDefaults } from '@/store/factories';
import { useProjectScenesStore } from '@/store/useProjectScenesStore';
import { useSceneStore } from '@/store/useSceneStore';
import { MULTISCENE_PROJECT_KIND, type MultiSceneProjectFile } from '@/types/scene';

/** Sounds and pictures of an opened project live in `blob:` URLs; nothing else holds their bytes. */

const made: string[] = [];
function blobUrl(text: string): string {
  const url = URL.createObjectURL(new Blob([text]));
  made.push(url);
  return url;
}

async function readUrl(url: string): Promise<string> {
  return (await fetch(url)).text();
}

function image(id: string, text: string) {
  return {
    ...createImageItem({ srcUrl: blobUrl(text), fileName: `${id}.png`, mimeType: 'image/png', width: 1, height: 1, startTime: 0 }),
    id,
  };
}

function twoSceneProject(): MultiSceneProjectFile {
  const scene = (id: string) => ({
    id,
    name: id,
    defaults: { ...defaultSceneDefaults(), sceneName: id },
    ...defaultFrames(),
    items: [image(`img-${id}`, `picture ${id}`)],
    audioItems: [{ id: `aud-${id}`, text: id, audioUrl: blobUrl(`sound ${id}`), startTime: 0, duration: 1, boundaries: [] }],
    audioBed: { audioUrl: blobUrl(`bed ${id}`), gainDb: -24, kind: 'music' as const },
  });
  return {
    kind: MULTISCENE_PROJECT_KIND,
    version: PROJECT_VERSION,
    savedAt: '2026-01-01T00:00:00.000Z',
    measureConfig: { url: 'http://127.0.0.1:1', enabled: false, includePreview: false },
    activeSceneId: 'one',
    scenes: [scene('one'), scene('two')],
  };
}

describe('sounds and pictures held only in the browser', () => {
  beforeEach(() => useProjectScenesStore.getState().loadFromAnyDiskProject(twoSceneProject()));
  afterEach(() => {
    for (const u of made.splice(0)) URL.revokeObjectURL(u);
  });

  it('survive switching scenes, so the project can still be saved', async () => {
    const store = useProjectScenesStore.getState();
    store.switchToScene('two');
    store.switchToScene('one');
    const s = useSceneStore.getState();
    expect(await readUrl(s.audioItems[0]!.audioUrl)).toBe('sound one');
    expect(await readUrl(s.audioBed!.audioUrl)).toBe('bed one');

    const zip = await packMtprojToBlob(useProjectScenesStore.getState().toMultiSceneProjectFile());
    const back = parseMtprojFromUint8Array(new Uint8Array(await zip.arrayBuffer())) as MultiSceneProjectFile;
    expect(await readUrl(back.scenes[1]!.audioItems![0]!.audioUrl)).toBe('sound two');
  });

  it('come back when deleting a picture is undone', async () => {
    useSceneStore.getState().removeItem('img-one');
    useSceneStore.temporal.getState().undo();
    const img = useSceneStore.getState().items.get('img-one');
    expect(img?.kind === 'image' && (await readUrl(img.srcUrl))).toBe('picture one');
  });

  it('are released when another project replaces this one', async () => {
    const old = [...made];
    useProjectScenesStore.getState().loadFromAnyDiskProject(twoSceneProject());
    for (const url of old) await expect(readUrl(url)).rejects.toThrow();
    expect(await readUrl(useSceneStore.getState().audioItems[0]!.audioUrl)).toBe('sound one');
  });
});
