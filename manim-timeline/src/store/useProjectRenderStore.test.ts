import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_VERSION } from '@/lib/constants';
import { fingerprintSceneDiskPayload } from '@/lib/sceneFingerprint';
import { createTextLine, defaultFrames, defaultSceneDefaults } from '@/store/factories';
import { snapshotEditorToDiskPayload, useProjectScenesStore } from '@/store/useProjectScenesStore';
import { useProjectRenderStore } from '@/store/useProjectRenderStore';
import { useSceneStore } from '@/store/useSceneStore';
import { MULTISCENE_PROJECT_KIND, type MultiSceneProjectFile } from '@/types/scene';

const { renderScene, concat, download } = vi.hoisted(() => ({
  renderScene: vi.fn(),
  concat: vi.fn(),
  download: vi.fn(),
}));
vi.mock('@/services/sceneVideo', async (original) => ({
  ...(await original<typeof import('@/services/sceneVideo')>()),
  renderSceneVideo: renderScene,
  downloadBlob: download,
}));
vi.mock('@/services/measureClient', async (original) => ({
  ...(await original<typeof import('@/services/measureClient')>()),
  concatMp4Files: concat,
}));

function project(): MultiSceneProjectFile {
  const scene = (id: string) => {
    const defaults = { ...defaultSceneDefaults(), sceneName: id };
    return { id, name: id, defaults, ...defaultFrames(), items: [{ ...createTextLine(defaults, 0), id: `line-${id}`, frameId: null as never }] };
  };
  return {
    kind: MULTISCENE_PROJECT_KIND,
    version: PROJECT_VERSION,
    savedAt: '2026-01-01T00:00:00.000Z',
    measureConfig: { url: 'http://127.0.0.1:1', enabled: false, includePreview: false },
    activeSceneId: 'one',
    scenes: [scene('one'), scene('two'), scene('three')],
  };
}

const render = () => useProjectRenderStore.getState();
const scenes = () => useProjectScenesStore.getState();
/** Scenes sent to Manim since the last call, by class name. */
const rendered = () => {
  const names = renderScene.mock.calls.map(([, sc]) => (sc as { defaults: { sceneName: string } }).defaults.sceneName);
  renderScene.mockClear();
  return names;
};

beforeEach(() => {
  vi.clearAllMocks();
  let n = 0;
  renderScene.mockImplementation(async (_url, sc) => new Blob([`${sc.defaults.sceneName}#${++n}`]));
  concat.mockImplementation(async (_url, files: File[]) => new Blob(files));
  useProjectRenderStore.setState({ videos: {}, run: null, outcome: null, quality: 'l', renderUnchanged: false });
  scenes().loadFromAnyDiskProject(project());
});

describe('project video', () => {
  it('renders every scene once, then only the one that changed, joined in tab order', async () => {
    await render().start();
    expect(rendered()).toEqual(['one', 'two', 'three']);

    scenes().switchToScene('two');
    useSceneStore.getState().updateItem('line-two', { startTime: 2 });
    scenes().switchToScene('three');
    await render().start();
    expect(rendered()).toEqual(['two']);
    expect(await (download.mock.calls.at(-1)![0] as Blob).text()).toBe('one#1two#4three#3');
    expect(render().outcome).toMatchObject({ kind: 'done', message: expect.stringContaining('reused 2') });

    // A new order needs joining, not rendering.
    scenes().moveScene('three', -1);
    await render().start();
    expect(rendered()).toEqual([]);
    expect(await (download.mock.calls.at(-1)![0] as Blob).text()).toBe('one#1three#3two#4');
  });

  it('renders again for another quality or when asked to', async () => {
    await render().start();
    rendered();
    render().setQuality('h');
    await render().start();
    expect(rendered()).toHaveLength(3);
    render().setRenderUnchanged(true);
    await render().start();
    expect(rendered()).toHaveLength(3);
  });

  it('names the scene that failed and continues from it the next time', async () => {
    renderScene.mockImplementationOnce(async () => new Blob(['a'])).mockRejectedValueOnce(new Error('LaTeX error'));
    await render().start();
    expect(render().run).toBeNull();
    expect(render().outcome).toEqual({ kind: 'failed', message: 'two: LaTeX error' });
    expect(download).not.toHaveBeenCalled();
    rendered();
    await render().start();
    expect(rendered()).toEqual(['two', 'three']);
  });

  it('stops, keeps what is finished, and can start again', async () => {
    renderScene
      .mockImplementationOnce(async () => new Blob(['a']))
      .mockImplementationOnce(
        (_u, _s, o: { signal: AbortSignal }) =>
          new Promise((_, reject) => {
            o.signal.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')));
          }),
      );
    const running = render().start();
    await vi.waitFor(() => expect(render().run?.scenes.two).toBe('rendering'));
    render().stop();
    await running;
    expect(render().outcome?.kind).toBe('stopped');
    rendered();
    await render().start();
    expect(rendered()).toEqual(['two', 'three']);
  });

  it('an edit during the run leaves that scene out of date', async () => {
    renderScene.mockImplementationOnce(async () => {
      useSceneStore.getState().updateItem('line-one', { startTime: 5 });
      return new Blob(['old']);
    });
    await render().start();
    rendered();
    await render().start();
    expect(rendered()).toEqual(['one']);
  });

  it('lets go of the videos of a project that was closed', async () => {
    await render().start();
    scenes().removeScene('two');
    expect(Object.keys(render().videos)).toEqual(['one', 'three']);
  });
});

describe('scene fingerprint', () => {
  const now = () => fingerprintSceneDiskPayload(snapshotEditorToDiskPayload());

  it('ignores what the video does not show and notices what it does', () => {
    const before = now();
    useSceneStore.getState().addTimelineMarker(1);
    useSceneStore.getState().updateItem('line-one', { previewDataUrl: 'data:image/png;base64,AA==' });
    expect(now()).toBe(before);
    const seen = new Set([before]);
    useSceneStore.setState({ audioBed: { audioUrl: 'http://x/bed.wav', gainDb: -24, kind: 'music' } });
    seen.add(now());
    useSceneStore.getState().setDefaults({ sceneName: 'Other' });
    seen.add(now());
    useSceneStore.getState().updateItem('line-one', { x: 2 });
    seen.add(now());
    expect(seen.size).toBe(4);
  });

  it('an edited scene does not count as rendered after a look at another tab', async () => {
    await render().start();
    const isSynced = () => scenes().sceneRenderMeta.one!.fingerprint === now();
    expect(isSynced()).toBe(true);
    useSceneStore.getState().updateItem('line-one', { startTime: 3 });
    scenes().switchToScene('two');
    scenes().switchToScene('one');
    expect(isSynced()).toBe(false);
  });
});
