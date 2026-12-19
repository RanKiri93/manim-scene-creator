import { describe, expect, it } from 'vitest';
import { PROJECT_VERSION } from '@/lib/constants';
import { DuplicateItemIdError, parseLoadedFromFile } from '@/lib/projectIO';
import { assertUniqueSceneItemIds } from '@/lib/sceneItemIds';
import { createExitAnimation, createTextLine, defaultFrames, defaultSceneDefaults } from '@/store/factories';
import type {
  MultiSceneProjectFile,
  ProjectFile,
  ProjectFragmentFile,
  SceneItem,
} from '@/types/scene';
import { MULTISCENE_PROJECT_KIND, PROJECT_FRAGMENT_KIND } from '@/types/scene';

const defaults = defaultSceneDefaults();
const measureConfig = { url: 'http://127.0.0.1:8765', enabled: false, includePreview: false };

function line(id: string, raw = 'x'): SceneItem {
  return { ...createTextLine(defaults), id, raw };
}

function single(items: SceneItem[]): ProjectFile {
  return {
    version: PROJECT_VERSION,
    savedAt: '2026-01-01T00:00:00.000Z',
    defaults: { ...defaults, sceneName: 'Single' },
    ...defaultFrames(),
    items,
    measureConfig,
  };
}

function multi(scenes: { id: string; name: string; items: SceneItem[] }[]): MultiSceneProjectFile {
  return {
    kind: MULTISCENE_PROJECT_KIND,
    version: PROJECT_VERSION,
    savedAt: '2026-01-01T00:00:00.000Z',
    measureConfig,
    activeSceneId: scenes[0]!.id,
    scenes: scenes.map((s) => ({ ...s, defaults: { ...defaults }, ...defaultFrames() })),
  };
}

function fragment(items: SceneItem[]): ProjectFragmentFile {
  return { kind: PROJECT_FRAGMENT_KIND, version: PROJECT_VERSION, savedAt: '2026-01-01T00:00:00.000Z', items };
}

const jsonFile = (data: unknown, name = 'p.json') => new File([JSON.stringify(data)], name, { type: 'application/json' });

async function rejection(p: Promise<unknown>): Promise<DuplicateItemIdError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(DuplicateItemIdError);
    return e as DuplicateItemIdError;
  }
  throw new Error('expected a DuplicateItemIdError');
}

describe('duplicate scene item IDs', () => {
  it('rejects two lines with one ID in a JSON project, naming the ID and both positions', async () => {
    const e = await rejection(parseLoadedFromFile(jsonFile(single([line('a'), line('dup'), line('dup')]))));
    expect(e.itemId).toBe('dup');
    expect([e.firstIndex, e.secondIndex]).toEqual([1, 2]);
    expect(e.message).toContain('"dup"');
    expect(e.message).toBe(
      'Two items in scene "Single" have the ID "dup" (items[1] and items[2], counting from 0). Rename one of them, ' +
        'and check which one other items (exits, transforms, morphs) refer to by that ID.',
    );
  });

  it('rejects a line and an effect sharing an ID, and identical duplicates', async () => {
    const exit = { ...createExitAnimation(['a'], 1), id: 'shared' };
    let e = await rejection(parseLoadedFromFile(jsonFile(single([line('shared'), exit]))));
    expect([e.itemId, e.firstIndex, e.secondIndex]).toEqual(['shared', 0, 1]);
    const same = line('twin');
    e = await rejection(parseLoadedFromFile(jsonFile(single([same, same]))));
    expect(e.itemId).toBe('twin');
  });

  it('rejects a fragment with duplicates inside it and says it is the fragment', async () => {
    const e = await rejection(parseLoadedFromFile(jsonFile(fragment([line('f'), line('f')]))));
    expect(e.source).toBe('fragment');
    expect(e.message).toMatch(/^Two items in the imported fragment have the ID "f" \(items\[0\] and items\[1\], counting from 0\)\./);
  });

  it('checks each tab of a multi-scene project on its own, including an inactive one', async () => {
    const ok = multi([
      { id: 's1', name: 'One', items: [line('same')] },
      { id: 's2', name: 'Two', items: [line('same')] },
    ]);
    await expect(parseLoadedFromFile(jsonFile(ok))).resolves.toMatchObject({ kind: 'project' });
    const bad = multi([
      { id: 's1', name: 'One', items: [line('a')] },
      { id: 's2', name: 'Two', items: [line('b'), line('c'), line('b')] },
    ]);
    const e = await rejection(parseLoadedFromFile(jsonFile(bad)));
    expect([e.sceneName, e.sceneId, e.firstIndex, e.secondIndex]).toEqual(['Two', 's2', 0, 2]);
    expect(e.message).toContain('scene "Two" (id "s2")');
  });

  it('does not compare references, audio clips or other scenes', async () => {
    const exit = { ...createExitAnimation(['a'], 1), id: 'exit' };
    const project = single([line('a'), exit]);
    project.audioItems = [{ id: 'a', text: 't', audioUrl: 'https://example.com/a.webm', startTime: 0, duration: 1 }];
    await expect(parseLoadedFromFile(jsonFile(project))).resolves.toMatchObject({ kind: 'project' });
  });

  it('keeps an unrecognised file as "nothing opened"', async () => {
    await expect(parseLoadedFromFile(jsonFile({ hello: 1 }))).resolves.toBeNull();
  });

  it('keeps the message on one line, whatever the ID holds', () => {
    const id = `a\nb${String.fromCharCode(0x2028)}c`;
    try {
      assertUniqueSceneItemIds([{ id }, { id }], { sceneName: 'x\ny' });
      throw new Error('expected a throw');
    } catch (e) {
      expect(e).toBeInstanceOf(DuplicateItemIdError);
      const msg = (e as Error).message;
      expect(msg).not.toMatch(/[\r\n]/);
      expect(msg).not.toContain(String.fromCharCode(0x85));
      expect(msg).not.toContain(String.fromCharCode(0x2028));
      expect((e as DuplicateItemIdError).itemId).toBe(id);
    }
  });
});
