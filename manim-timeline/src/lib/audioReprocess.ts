/**
 * Re-processing a narration clip (clean / normalize / match EQ) replaces its file with a processed
 * copy of the same length. Two rules keep that safe:
 * - each step starts from the clip's raw recording, never from an already-processed file, so
 *   running "Clean" twice or "Clean" then "Normalize" does not stack compressors and noise;
 * - the clip keeps its trims (the processed file has the same timing as the original).
 */
import type { AudioClipPiece, AudioProcessingMeta, AudioTrackItem } from '@/types/scene';

/**
 * The raw recording (`assets/audio/...`) the clip's processing started from; null when the clip was
 * never processed. Older projects did not store it: the input of the earliest step is used then.
 */
export function originalAudioAssetPath(meta: AudioProcessingMeta | undefined): string | null {
  if (!meta) return null;
  if (meta.originalAssetRelPath) return meta.originalAssetRelPath;
  const steps = [meta.normalized, meta.cleaned, meta.matchedEq]
    .filter((s): s is NonNullable<typeof s> => Boolean(s?.sourceAssetRelPath))
    .sort((a, b) => a.processedAt.localeCompare(b.processedAt));
  return steps[0]?.sourceAssetRelPath ?? null;
}

/** Trim fields of a clip whose file was replaced by a processed copy `fileDuration` seconds long. */
export function trimOnProcessedFile(
  clip: Pick<AudioTrackItem, 'duration' | 'sourceIn' | 'pieces'>,
  fileDuration: number,
): Pick<AudioTrackItem, 'duration' | 'sourceIn' | 'sourceDuration' | 'pieces'> {
  const len = Math.max(0.01, fileDuration);
  if (clip.pieces && clip.pieces.length >= 2) {
    const pieces: AudioClipPiece[] = [];
    for (const p of clip.pieces) {
      const sourceIn = Math.min(Math.max(0, p.sourceIn), len);
      const duration = Math.min(p.duration, len - sourceIn);
      if (duration > 1e-3) pieces.push({ sourceIn, duration });
    }
    if (pieces.length >= 2) {
      return {
        pieces,
        sourceIn: pieces[0]!.sourceIn,
        duration: pieces.reduce((sum, p) => sum + p.duration, 0),
        sourceDuration: len,
      };
    }
    if (pieces.length === 1) {
      return { pieces: undefined, sourceIn: pieces[0]!.sourceIn, duration: pieces[0]!.duration, sourceDuration: len };
    }
  }
  const sourceIn = Math.min(Math.max(0, clip.sourceIn ?? 0), Math.max(0, len - 0.01));
  return {
    pieces: clip.pieces,
    sourceIn: clip.sourceIn == null ? undefined : sourceIn,
    duration: Math.max(0.01, Math.min(clip.duration, len - sourceIn)),
    sourceDuration: len,
  };
}

/** True when a measure-server error says the requested source file is not on the server. */
export function isMissingAudioSourceError(err: unknown): boolean {
  return err instanceof Error && /audio file not found/i.test(err.message);
}
