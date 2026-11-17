import { describe, expect, it } from 'vitest';
import { isMissingAudioSourceError, originalAudioAssetPath, trimOnProcessedFile } from './audioReprocess';

describe('originalAudioAssetPath', () => {
  it('is null for a clip that was never processed', () => {
    expect(originalAudioAssetPath(undefined)).toBeNull();
    expect(originalAudioAssetPath({})).toBeNull();
  });

  it('uses the stored original', () => {
    expect(
      originalAudioAssetPath({
        originalAssetRelPath: 'assets/audio/raw.wav',
        cleaned: { targetLufs: -16, sourceAssetRelPath: 'assets/audio/x.wav', processedAt: '2026-01-01' },
      }),
    ).toBe('assets/audio/raw.wav');
  });

  it('older projects: the input of the earliest step (clean, then normalize on the cleaned file)', () => {
    expect(
      originalAudioAssetPath({
        normalized: { targetLufs: -16, sourceAssetRelPath: 'assets/audio/cleaned_1.wav', processedAt: '2026-11-17T17:50:52Z' },
        cleaned: { targetLufs: -16, sourceAssetRelPath: 'assets/audio/raw.wav', processedAt: '2026-11-17T17:50:38Z' },
      }),
    ).toBe('assets/audio/raw.wav');
  });
});

describe('trimOnProcessedFile', () => {
  it('keeps the trimmed length instead of growing to the whole file', () => {
    expect(trimOnProcessedFile({ duration: 16.495 }, 17.024)).toEqual({
      pieces: undefined,
      sourceIn: undefined,
      duration: 16.495,
      sourceDuration: 17.024,
    });
  });

  it('keeps a start trim', () => {
    const r = trimOnProcessedFile({ duration: 5, sourceIn: 2 }, 10);
    expect([r.sourceIn, r.duration]).toEqual([2, 5]);
  });

  it('clamps to a shorter file', () => {
    const r = trimOnProcessedFile({ duration: 9, sourceIn: 2 }, 10);
    expect(r.duration).toBeCloseTo(8);
  });

  it('keeps an edit list', () => {
    const r = trimOnProcessedFile(
      {
        duration: 3,
        sourceIn: 0,
        pieces: [
          { sourceIn: 0, duration: 1 },
          { sourceIn: 4, duration: 2 },
        ],
      },
      10,
    );
    expect(r.pieces).toEqual([
      { sourceIn: 0, duration: 1 },
      { sourceIn: 4, duration: 2 },
    ]);
    expect(r.duration).toBe(3);
  });
});

it('recognizes the server error for a missing source file', () => {
  expect(isMissingAudioSourceError(new Error('Audio file not found: assets/audio/raw.wav'))).toBe(true);
  expect(isMissingAudioSourceError(new Error('loudness measure failed'))).toBe(false);
});
