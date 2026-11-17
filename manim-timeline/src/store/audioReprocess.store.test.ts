import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioTrackItem } from '@/types/scene';

const server = vi.hoisted(() => ({
  processAudio: vi.fn(),
  normalizeAudio: vi.fn(),
}));
vi.mock('@/services/measureClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/measureClient')>()),
  processAudio: server.processAudio,
  normalizeAudio: server.normalizeAudio,
}));

import { defaultFrames, defaultSceneDefaults } from './factories';
import { useSceneStore } from './useSceneStore';

const RAW = 'assets/audio/raw.wav';
let n = 0;
const processed = (prefix: string) => ({
  file_path: `assets/audio/${prefix}_${++n}.wav`,
  duration: 17.024,
  measured_input_lufs: -28,
  measured_output_lufs: -16,
});

function reset() {
  const config = defaultFrames();
  const clip: AudioTrackItem = {
    id: 'n',
    text: 'n',
    audioUrl: `http://127.0.0.1:8765/${RAW}`,
    assetRelPath: RAW,
    boundaries: [],
    startTime: 0,
    duration: 16.495, // trimmed before the stop-button click at the end of the file
  };
  useSceneStore.getState().loadSceneDocument(
    {
      defaults: defaultSceneDefaults(),
      frames: config.frames,
      startFrameId: config.startFrameId,
      items: [],
      audioItems: [clip],
    },
    42,
  );
}

const clip = () => useSceneStore.getState().audioItems[0]!;

describe('re-processing a narration clip', () => {
  beforeEach(() => {
    server.processAudio.mockReset().mockImplementation(async () => processed('cleaned'));
    server.normalizeAudio.mockReset().mockImplementation(async () => processed('normalized'));
    reset();
  });

  it('keeps the trim', async () => {
    await useSceneStore.getState().processAudioTrack('n');
    expect(clip().duration).toBe(16.495);
    expect(clip().sourceDuration).toBe(17.024);
  });

  it('cleaning twice starts from the recording both times', async () => {
    await useSceneStore.getState().processAudioTrack('n');
    await useSceneStore.getState().processAudioTrack('n', { denoise: true });
    expect(server.processAudio.mock.calls.map((c) => c[1].sourcePath)).toEqual([RAW, RAW]);
    expect(clip().audioProcessing?.originalAssetRelPath).toBe(RAW);
    expect(clip().audioProcessing?.cleaned?.denoise).toBe(true);
  });

  it('normalizing a cleaned clip re-cleans it from the recording at the new level', async () => {
    await useSceneStore.getState().processAudioTrack('n', { denoise: true });
    await useSceneStore.getState().normalizeAudioTrack('n', { targetLufs: -19 });
    expect(server.normalizeAudio).not.toHaveBeenCalled();
    const second = server.processAudio.mock.calls[1]![1];
    expect([second.sourcePath, second.targetLufs, second.denoise]).toEqual([RAW, -19, true]);
    expect(clip().audioProcessing?.cleaned?.targetLufs).toBe(-19);
    expect(clip().duration).toBe(16.495);
  });

  it('cleaning after normalizing starts from the recording and drops the old step', async () => {
    await useSceneStore.getState().normalizeAudioTrack('n');
    await useSceneStore.getState().processAudioTrack('n');
    expect(server.processAudio.mock.calls[0]![1].sourcePath).toBe(RAW);
    expect(clip().audioProcessing?.normalized).toBeUndefined();
    expect(clip().audioProcessing?.cleaned).toBeDefined();
  });

  it('falls back to the current file when the recording is not on the server', async () => {
    await useSceneStore.getState().processAudioTrack('n');
    const current = clip().assetRelPath;
    server.processAudio.mockImplementationOnce(async () => {
      throw new Error(`Audio file not found: ${RAW}`);
    });
    await useSceneStore.getState().processAudioTrack('n');
    expect(server.processAudio.mock.calls.map((c) => c[1].sourcePath)).toEqual([RAW, RAW, current]);
    expect(clip().audioProcessing?.originalAssetRelPath).toBe(RAW);
  });
});
