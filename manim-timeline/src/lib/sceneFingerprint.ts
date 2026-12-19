import * as SparkMd5Pkg from 'spark-md5';
import { contentKeyer } from '@/lib/projectContentKey';
import type { SceneDiskPayload } from '@/store/useSceneStore';

function sparkMd5ArrayBuffer(): {
  hash(buf: ArrayBuffer, raw?: boolean): string;
} {
  const p = SparkMd5Pkg as unknown as {
    default?: { ArrayBuffer: { hash(buf: ArrayBuffer, raw?: boolean): string } };
    ArrayBuffer?: { hash(buf: ArrayBuffer, raw?: boolean): string };
  };
  if (p.default?.ArrayBuffer && typeof p.default.ArrayBuffer.hash === 'function') {
    return p.default.ArrayBuffer;
  }
  if (p.ArrayBuffer && typeof p.ArrayBuffer.hash === 'function') {
    return p.ArrayBuffer;
  }
  throw new Error('spark-md5 failed to load');
}

/**
 * Fields that cannot change the video: preview pictures, messages, markers, unused takes.
 * Measured sizes (also of axes) stay in, because the export places some objects by them.
 */
const NOT_IN_VIDEO = new Set([
  'previewDataUrl',
  'measureError',
  'measureKey',
  // Advisory evidence from the measure server (did TeX wrap the line); not geometry.
  'autoWrapped',
  'axisPreviewDataUrl',
  'axisPreviewError',
  'timelineMarkers',
  'takes',
]);

const { sceneKey } = contentKeyer(NOT_IN_VIDEO);

/**
 * Changes whenever the scene's video could change; tells whether a render is still current. The
 * same for a scene in the editor, in another tab and in the project file.
 */
export function fingerprintSceneDiskPayload(payload: SceneDiskPayload): string {
  const enc = new TextEncoder().encode(sceneKey(payload));
  const copy = new Uint8Array(enc.byteLength);
  copy.set(enc);
  return sparkMd5ArrayBuffer().hash(copy.buffer, false);
}
