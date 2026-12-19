import { beforeEach, describe, expect, it } from 'vitest';
import { PROJECT_VERSION } from '@/lib/constants';
import { fingerprintSceneDiskPayload } from '@/lib/sceneFingerprint';
import { previewOfferForOpen, previewOfferPatch } from '@/lib/previewOffer';
import { createAxes, createTextLine, defaultFrames, defaultSceneDefaults } from '@/store/factories';
import { currentProjectContentKey, snapshotEditorToDiskPayload, useProjectScenesStore } from '@/store/useProjectScenesStore';
import { useSceneStore } from '@/store/useSceneStore';
import { MULTISCENE_PROJECT_KIND, type MeasureResult, type MultiSceneProjectFile } from '@/types/scene';

function project(): MultiSceneProjectFile {
  const scene = (id: string) => {
    const defaults = { ...defaultSceneDefaults(), sceneName: id };
    // No frameId, as older files have it: loading the scene writes the start frame.
    return { id, name: id, defaults, ...defaultFrames(), items: [{ ...createTextLine(defaults, 0), id: `line-${id}`, frameId: null as never }] };
  };
  return {
    kind: MULTISCENE_PROJECT_KIND,
    version: PROJECT_VERSION,
    savedAt: '2026-01-01T00:00:00.000Z',
    measureConfig: { url: 'http://127.0.0.1:1', enabled: false, includePreview: false },
    activeSceneId: 'one',
    scenes: [scene('one'), scene('two')],
  };
}

describe('currentProjectContentKey', () => {
  let opened: string;
  beforeEach(() => {
    useProjectScenesStore.getState().loadFromAnyDiskProject(project());
    opened = currentProjectContentKey();
  });

  it('stays the same when looking at the project: another tab, playback, a measurement', () => {
    useProjectScenesStore.getState().switchToScene('two');
    expect(currentProjectContentKey()).toBe(opened);
    useProjectScenesStore.getState().switchToScene('one');
    useSceneStore.getState().setCurrentTime(3);
    useSceneStore.getState().setMeasureResult('line-one', null, 'server is off');
    expect(currentProjectContentKey()).toBe(opened);
  });

  it('stays the same when the project is written out', () => {
    useProjectScenesStore.getState().toMultiSceneProjectFile();
    expect(currentProjectContentKey()).toBe(opened);
  });

  it('changes with an edit and returns with undo', () => {
    useSceneStore.getState().updateItem('line-one', { startTime: 4 });
    expect(currentProjectContentKey()).not.toBe(opened);
    useSceneStore.temporal.getState().undo();
    expect(currentProjectContentKey()).toBe(opened);
  });

  it('notices the background bed, tab names and edits left in another tab', () => {
    const seen = new Set([opened]);
    useSceneStore.setState({ audioBed: { audioUrl: 'http://x/bed.wav', gainDb: -24, kind: 'music' } });
    seen.add(currentProjectContentKey());
    useProjectScenesStore.getState().renameSceneTab('two', 'Proof');
    seen.add(currentProjectContentKey());
    useSceneStore.getState().updateItem('line-one', { startTime: 4 });
    useProjectScenesStore.getState().switchToScene('two');
    seen.add(currentProjectContentKey());
    expect(seen.size).toBe(4);
  });

  it('wrap evidence alone changes neither the content key nor the video fingerprint', () => {
    // Measured geometry is part of the video; only the evidence differs between these two.
    useSceneStore.getState().setMeasureResult('line-one', { ...measured, autoWrapped: null }, null);
    const before = sceneVideoFingerprint();
    useSceneStore.getState().setMeasureResult('line-one', { ...measured, autoWrapped: true }, null);
    expect(currentProjectContentKey()).toBe(opened);
    expect(sceneVideoFingerprint()).toBe(before);
  });

  it('only consent to the preview offer changes the settings, and that counts as an unsaved change', () => {
    const offer = previewOfferForOpen({ kind: 'project', data: project() });
    expect(offer?.kind).toBe('serverOff');
    // Keep off / dismiss: nothing to apply.
    expect(previewOfferPatch(offer, 'keepOff')).toBeNull();
    expect(currentProjectContentKey()).toBe(opened);
    const before = useSceneStore.getState().measureConfig;
    useSceneStore.getState().setMeasureConfig(previewOfferPatch(offer, 'enable')!);
    expect(useSceneStore.getState().measureConfig).toEqual({ ...before, enabled: true, includePreview: true });
    expect(currentProjectContentKey()).not.toBe(opened);
  });

  it('v49 rendering choices are edits', () => {
    const axes = createAxes(defaultSceneDefaults(), 0);
    useSceneStore.getState().addItem(axes);
    const withAxes = currentProjectContentKey();
    const videoBefore = sceneVideoFingerprint();
    useSceneStore.getState().updateItem(axes.id, { axisVisibility: 'x' });
    expect(currentProjectContentKey()).not.toBe(withAxes);
    expect(sceneVideoFingerprint()).not.toBe(videoBefore);
  });
});

const measured = {
  width: 2, height: 1, widthInk: 2, heightInk: 1, offsetInkX: 0, offsetInkY: 0, inkLeftX: -1, inkRightX: 1,
  inkTopY: 0.5, inkBottomY: -0.5, bboxLeft: -1, bboxRight: 1, bboxTop: 0.5, bboxBottom: -0.5,
  pngBase64: null, pngWidth: null, pngHeight: null, segmentMeasures: null, mathChildMeasures: null,
} satisfies MeasureResult;

function sceneVideoFingerprint(): string {
  return fingerprintSceneDiskPayload(snapshotEditorToDiskPayload());
}
