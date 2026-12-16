import { beforeEach, describe, expect, it } from 'vitest';
import { newId } from '@/lib/ids';
import { FRAME_W, PROJECT_VERSION } from '@/lib/constants';
import type { MultiSceneProjectFile, ProjectSceneFile } from '@/types/scene';
import { MULTISCENE_PROJECT_KIND } from '@/types/scene';
import { createCameraMove, defaultFrames, defaultSceneDefaults, createTextLine } from '@/store/factories';
import { useSceneStore } from '@/store/useSceneStore';
import { currentProjectContentKey, useProjectScenesStore } from '@/store/useProjectScenesStore';
import { legacyProjectFileToMultiScene } from '@/lib/multisceneNormalize';
import type { ProjectFile } from '@/types/scene';

function resetProjectScenesStore() {
  useProjectScenesStore.setState({
    hydrated: false,
    sceneIds: [],
    sceneTabNames: {},
    idleScenes: {},
    activeSceneId: null,
    sceneRenderMeta: {},
  });
}

function resetSceneStoreMinimal() {
  const def = defaultSceneDefaults();
  const frameConfig = defaultFrames();
  const line = createTextLine(def, 0);
  line.frameId = frameConfig.startFrameId;
  useSceneStore.getState().loadSceneDocument(
    {
      defaults: def,
      frames: frameConfig.frames,
      startFrameId: frameConfig.startFrameId,
      items: [line],
      audioItems: undefined,
    },
    PROJECT_VERSION,
  );
}

function buildTwoSceneProject(): MultiSceneProjectFile {
  const sid1 = newId();
  const sid2 = newId();
  const d1 = { ...defaultSceneDefaults(), sceneName: 'First' };
  const d2 = { ...defaultSceneDefaults(), sceneName: 'Second' };
  const f1 = defaultFrames();
  const f2 = defaultFrames();
  const l1 = createTextLine(d1, 0);
  l1.frameId = f1.startFrameId;
  l1.raw = 'alpha-marker';
  const l2 = createTextLine(d2, 0);
  l2.frameId = f2.startFrameId;
  l2.raw = 'beta-marker';
  const cam1 = createCameraMove(f1.startFrameId, 2, 1);
  cam1.id = 'camera-one';
  cam1.targetWidth = 4.5;
  const cam2 = createCameraMove(f2.startFrameId, 3, 1);
  cam2.id = 'camera-two';
  cam2.targetWidth = FRAME_W;
  const sc1: ProjectSceneFile = {
    id: sid1,
    name: 'Tab1',
    defaults: d1,
    frames: f1.frames,
    startFrameId: f1.startFrameId,
    items: [l1, cam1],
    audioItems: undefined,
  };
  const sc2: ProjectSceneFile = {
    id: sid2,
    name: 'Tab2',
    defaults: d2,
    frames: f2.frames,
    startFrameId: f2.startFrameId,
    items: [l2, cam2],
    audioItems: undefined,
  };
  return {
    kind: MULTISCENE_PROJECT_KIND,
    version: PROJECT_VERSION,
    savedAt: new Date().toISOString(),
    measureConfig: {
      url: 'http://127.0.0.1:8765',
      enabled: true,
      includePreview: false,
    },
    activeSceneId: sid1,
    scenes: [sc1, sc2],
  };
}

describe('useProjectScenesStore', () => {
  beforeEach(() => {
    resetProjectScenesStore();
    resetSceneStoreMinimal();
  });

  it('bootstrapIfNeeded ties the current editor to one tab', () => {
    useProjectScenesStore.getState().bootstrapIfNeeded();
    const st = useProjectScenesStore.getState();
    expect(st.hydrated).toBe(true);
    expect(st.sceneIds).toHaveLength(1);
    expect(st.activeSceneId).toBe(st.sceneIds[0]);
  });

  it('switchToScene snapshots the prior scene and loads the next document', () => {
    const multi = buildTwoSceneProject();
    const [sid1, sid2] = multi.scenes.map((s) => s.id);
    useProjectScenesStore.getState().loadFromNormalizedMulti(multi);
    const firstLine = useSceneStore.getState().items.values().next().value as { raw: string };
    expect(firstLine.raw).toBe('alpha-marker');
    expect(useSceneStore.getState().items.get('camera-one')).toMatchObject({ startTime: 2, targetWidth: 4.5 });

    useProjectScenesStore.getState().switchToScene(sid2);
    const secondLine = useSceneStore.getState().items.values().next().value as { raw: string };
    expect(secondLine.raw).toBe('beta-marker');
    expect(useSceneStore.getState().items.get('camera-two')).toMatchObject({ startTime: 3, targetWidth: FRAME_W });

    useProjectScenesStore.getState().switchToScene(sid1);
    const back = useSceneStore.getState().items.values().next().value as { raw: string };
    expect(back.raw).toBe('alpha-marker');
    expect(useProjectScenesStore.getState().idleScenes[sid2]).toBeDefined();
  });

  it('toMultiSceneProjectFile round-trips both idle and active scene payloads', () => {
    const multi = buildTwoSceneProject();
    useProjectScenesStore.getState().loadFromNormalizedMulti(multi);
    const sid2 = multi.scenes[1]!.id;
    useProjectScenesStore.getState().switchToScene(sid2);
    useSceneStore.getState().setDefaults({ sceneName: 'EditedSecond' });

    const disk = useProjectScenesStore.getState().toMultiSceneProjectFile();
    expect(disk.scenes).toHaveLength(2);
    const active = disk.scenes.find((s) => s.id === disk.activeSceneId);
    expect(active?.defaults.sceneName).toBe('EditedSecond');
  });

  it('loadFromLegacyProjectFile wraps into a single-scene project', () => {
    resetProjectScenesStore();
    const legacy: ProjectFile = {
      ...defaultFrames(),
      version: PROJECT_VERSION,
      savedAt: '2020-01-01',
      defaults: { ...defaultSceneDefaults(), sceneName: 'Legacy' },
      items: [createTextLine({ ...defaultSceneDefaults(), sceneName: 'Legacy' })],
      measureConfig: { url: 'http://x', enabled: false, includePreview: false },
    };
    useProjectScenesStore.getState().loadFromLegacyProjectFile(legacy);
    expect(useProjectScenesStore.getState().sceneIds).toHaveLength(1);
    expect(useSceneStore.getState().defaults.sceneName).toBe('Legacy');
  });

  it('legacyProjectFileToMultiScene used by load matches store scene count', () => {
    const legacy: ProjectFile = {
      ...defaultFrames(),
      version: PROJECT_VERSION,
      savedAt: '2020-01-01',
      defaults: defaultSceneDefaults(),
      items: [],
      measureConfig: { url: 'http://x', enabled: false, includePreview: false },
    };
    const wrapped = legacyProjectFileToMultiScene(legacy);
    expect(wrapped.scenes).toHaveLength(1);
  });

  describe('scene tabs', () => {
    const scenes = () => useProjectScenesStore.getState();
    const firstRaw = () => (useSceneStore.getState().items.values().next().value as { raw: string }).raw;
    const names = () => scenes().sceneIds.map((id) => scenes().sceneTabNames[id]);

    it('moveSceneTo puts a scene at an index, and the project file follows', () => {
      const multi = buildTwoSceneProject();
      scenes().loadFromNormalizedMulti(multi);
      scenes().addScene();
      const third = scenes().sceneIds[2]!;
      scenes().renameSceneTab(third, 'Tab3');
      scenes().moveSceneTo(third, 0);
      expect(names()).toEqual(['Tab3', 'Tab1', 'Tab2']);
      expect(scenes().activeSceneId).toBe(third);
      scenes().moveSceneTo(third, 1);
      scenes().moveSceneTo(third, 7);
      scenes().moveScene(third, 1);
      scenes().moveScene(third, 1);
      expect(names()).toEqual(['Tab1', 'Tab2', 'Tab3']);
      scenes().moveScene(third, -1);
      expect(scenes().toMultiSceneProjectFile().scenes.map((s) => s.name)).toEqual(['Tab1', 'Tab3', 'Tab2']);
    });

    it('duplicates the only scene, with its music bed', () => {
      const multi = buildTwoSceneProject();
      const bed: ProjectSceneFile['audioBed'] = { audioUrl: 'http://x/bed.wav', gainDb: -20, kind: 'music' };
      multi.scenes = [{ ...multi.scenes[0]!, audioBed: bed }];
      scenes().loadFromNormalizedMulti(multi);
      scenes().duplicateScene(scenes().activeSceneId!);
      expect(names()).toEqual(['Tab1', 'Tab1 copy']);
      expect(useSceneStore.getState().audioBed).toMatchObject({ audioUrl: 'http://x/bed.wav', gainDb: -20 });
      expect(scenes().toMultiSceneProjectFile().scenes.map((s) => s.audioBed?.gainDb)).toEqual([-20, -20]);
    });

    it('removing the open scene opens its neighbor, and it can be brought back unchanged', () => {
      scenes().loadFromNormalizedMulti(buildTwoSceneProject());
      scenes().addScene();
      const second = scenes().sceneIds[1]!;
      scenes().switchToScene(second);
      useSceneStore.getState().setDefaults({ sceneName: 'Edited' });
      const before = currentProjectContentKey();

      scenes().removeScene(second);
      expect(scenes().sceneIds).not.toContain(second);
      expect(scenes().activeSceneId).toBe(scenes().sceneIds[1]);
      expect(currentProjectContentKey()).not.toBe(before);
      expect(scenes().toMultiSceneProjectFile().scenes).toHaveLength(2);

      scenes().restoreRemovedScene();
      expect(scenes().sceneIds[1]).toBe(second);
      expect(scenes().activeSceneId).toBe(second);
      expect(scenes().removedScene).toBeNull();
      expect(firstRaw()).toBe('beta-marker');
      expect(useSceneStore.getState().defaults.sceneName).toBe('Edited');
      expect(currentProjectContentKey()).toBe(before);
    });

    it('a scene that comes back takes the video format the project has now', () => {
      const multi = buildTwoSceneProject();
      scenes().loadFromNormalizedMulti(multi);
      const [first, second] = scenes().sceneIds as [string, string];
      scenes().removeScene(second);
      scenes().setProjectVideoFormat('9:16');
      scenes().restoreRemovedScene();
      expect(scenes().activeSceneId).toBe(first);
      const back = scenes().toMultiSceneProjectFile().scenes[1]!;
      expect(back.defaults.videoFormat).toBe('9:16');
      const cam = back.items.find((it) => it.id === 'camera-two') as { targetWidth: number };
      expect(cam.targetWidth).toBeCloseTo(4.5);
      scenes().setProjectVideoFormat('16:9');
    });

    it('keeps the last scene, and forgets a removed one when another project opens', () => {
      scenes().loadFromNormalizedMulti(buildTwoSceneProject());
      scenes().removeScene(scenes().sceneIds[0]!);
      expect(firstRaw()).toBe('beta-marker');
      scenes().removeScene(scenes().sceneIds[0]!);
      expect(names()).toEqual(['Tab2']);
      expect(scenes().removedScene?.name).toBe('Tab1');
      scenes().loadFromNormalizedMulti(buildTwoSceneProject());
      expect(scenes().removedScene).toBeNull();
    });
  });
});
