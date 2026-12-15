import { beforeEach, describe, expect, it } from 'vitest';
import { abandonedCopies, createRecoveryWriter, reviveProject } from '@/services/recovery';
import type { RecoveryCopy, RecoveryDb } from '@/services/recoveryDb';
import { createImageItem, defaultFrames, defaultSceneDefaults } from '@/store/factories';
import { MULTISCENE_PROJECT_KIND, type MultiSceneProjectFile } from '@/types/scene';

function projectWith(audioUrl: string, imageUrl: string): MultiSceneProjectFile {
  return {
    kind: MULTISCENE_PROJECT_KIND,
    version: 1,
    savedAt: '',
    measureConfig: { url: '', enabled: false, includePreview: false },
    activeSceneId: 's',
    scenes: [
      {
        id: 's',
        name: 's',
        defaults: defaultSceneDefaults(),
        ...defaultFrames(),
        items: [createImageItem({ srcUrl: imageUrl, fileName: 'a.png', mimeType: 'image/png', width: 1, height: 1 })],
        audioItems: [
          { id: 'a', text: '', audioUrl, startTime: 0, duration: 1, takes: [{ id: 't', text: '', audioUrl: 'blob:take', duration: 1 }] },
          { id: 'b', text: '', audioUrl, startTime: 1, duration: 1 },
        ],
      },
    ],
  };
}

describe('createRecoveryWriter', () => {
  let copies: Map<string, RecoveryCopy>;
  let files: Map<string, Blob>;
  let reads: string[];
  let content: string;
  let saved: string | null;
  let project: MultiSceneProjectFile;
  let full: boolean;

  beforeEach(() => {
    copies = new Map();
    files = new Map();
    reads = [];
    content = 'v0';
    saved = 'v0';
    project = projectWith('blob:sound', 'http://server/picture.png');
    full = false;
  });

  const db: RecoveryDb = {
    list: async () => [...copies.values()],
    put: async (copy, fresh, used) => {
      if (full) throw new Error('QuotaExceededError');
      copies.set(copy.id, copy);
      for (const [u, b] of fresh) files.set(u, b);
      for (const u of files.keys()) if (!used.has(u)) files.delete(u);
    },
    assets: async () => files,
    remove: async (id) => {
      copies.delete(id);
      files.clear();
    },
  };
  const make = () =>
    createRecoveryWriter({
      db,
      id: 'me',
      contentKey: () => content,
      savedKey: () => saved,
      project: () => project,
      fileName: () => 'lesson.mtproj',
      readBlob: async (url) => {
        reads.push(url);
        if (url === 'blob:gone') throw new Error('gone');
        return new Blob([url]);
      },
    });

  it('keeps nothing while there is nothing unsaved', async () => {
    const w = make();
    await w.flush();
    expect(copies.size).toBe(0);
    expect(w.isBehind()).toBe(false);
  });

  it('keeps the project with the files that live only in the page, reading each once', async () => {
    const w = make();
    content = 'v1';
    expect(w.isBehind()).toBe(true);
    await w.flush();
    expect(copies.get('me')).toMatchObject({ fileName: 'lesson.mtproj', missingAssets: 0 });
    expect([...files.keys()].sort()).toEqual(['blob:sound', 'blob:take']);
    expect(w.isBehind()).toBe(false);

    content = 'v2';
    project = projectWith('blob:new', 'http://server/picture.png');
    await w.flush();
    expect([...files.keys()].sort()).toEqual(['blob:new', 'blob:take']);
    expect(reads.sort()).toEqual(['blob:new', 'blob:sound', 'blob:take']);
  });

  it('drops the copy after a save or an undo back to it, and starts again with the next edit', async () => {
    const w = make();
    content = 'v1';
    await w.flush();
    saved = 'v1';
    await w.flush();
    expect(copies.size).toBe(0);
    content = 'v2';
    await w.flush();
    expect(files.has('blob:sound')).toBe(true);
    content = 'v1';
    await w.flush();
    expect(copies.size).toBe(0);
  });

  it('keeps the rest when a file cannot be read, and says so', async () => {
    const w = make();
    project = projectWith('blob:gone', 'blob:picture');
    content = 'v1';
    await w.flush();
    expect(copies.get('me')!.missingAssets).toBe(1);
    expect(files.has('blob:picture')).toBe(true);
  });

  it('stays behind when the browser refuses, and recovers on the next try', async () => {
    const w = make();
    content = 'v1';
    full = true;
    await expect(w.flush()).rejects.toThrow('Quota');
    expect(w.isBehind()).toBe(true);
    full = false;
    await w.flush();
    expect(files.has('blob:sound')).toBe(true);
    expect(w.isBehind()).toBe(false);
  });
});

describe('finding and reviving copies', () => {
  const copy = (id: string, savedAt: string): RecoveryCopy => ({
    id, savedAt, fileName: null, missingAssets: 0, project: projectWith('blob:sound', 'blob:picture'),
  });

  it('offers only copies of windows that are gone, newest first', () => {
    const all = [copy('old', '2026-01-01'), copy('open', '2026-01-03'), copy('new', '2026-01-02')];
    expect(abandonedCopies(all, new Set(['open'])).map((c) => c.id)).toEqual(['new', 'old']);
  });

  it('gives files live URLs again, shared where they were shared', async () => {
    const back = reviveProject(copy('x', ''), new Map([['blob:sound', new Blob(['hello'])]]));
    const [a, b] = back.scenes[0]!.audioItems!;
    expect(await (await fetch(a!.audioUrl)).text()).toBe('hello');
    expect(b!.audioUrl).toBe(a!.audioUrl);
    expect(a!.takes![0]!.audioUrl).toBe('blob:take');
    URL.revokeObjectURL(a!.audioUrl);
  });
});
