import type { AudioBed, AudioTrackItem, SceneItem } from '@/types/scene';

/** The parts of a scene that point at sound and picture files. */
export interface SceneAssets {
  items: SceneItem[];
  audioItems?: AudioTrackItem[];
  audioBed?: AudioBed;
}

/**
 * Replace, in place, every sound and picture URL of the scenes (narration, its other takes, the
 * background bed, images) by what `map` returns for it.
 */
export function mapAssetUrls(scenes: Iterable<SceneAssets>, map: (url: string) => string): void {
  for (const sc of scenes) {
    for (const clip of (sc.audioItems ?? []).flatMap((a) => [a, ...(a.takes ?? [])])) {
      clip.audioUrl = map(clip.audioUrl);
    }
    if (sc.audioBed) sc.audioBed.audioUrl = map(sc.audioBed.audioUrl);
    for (const it of sc.items) {
      if (it.kind === 'image') it.srcUrl = map(it.srcUrl);
    }
  }
}

/** Distinct `blob:` URLs of the scenes: files whose bytes exist only in this page. */
export function collectBlobUrls(scenes: Iterable<SceneAssets>): Set<string> {
  const urls = new Set<string>();
  const add = (url: string | undefined) => {
    if (url?.startsWith('blob:')) urls.add(url);
  };
  for (const sc of scenes) {
    for (const a of sc.audioItems ?? []) {
      add(a.audioUrl);
      for (const t of a.takes ?? []) add(t.audioUrl);
    }
    add(sc.audioBed?.audioUrl);
    for (const it of sc.items) if (it.kind === 'image') add(it.srcUrl);
  }
  return urls;
}
