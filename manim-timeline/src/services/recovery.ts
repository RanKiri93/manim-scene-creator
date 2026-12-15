import { create } from 'zustand';
import { newId } from '@/lib/ids';
import { collectBlobUrls, mapAssetUrls } from '@/lib/projectAssetUrls';
import { indexedDbRecovery, type RecoveryCopy, type RecoveryDb } from '@/services/recoveryDb';
import { useProjectFileStore } from '@/store/useProjectFileStore';
import { currentProjectContentKey, useProjectScenesStore } from '@/store/useProjectScenesStore';
import { useSceneStore } from '@/store/useSceneStore';
import type { MultiSceneProjectFile } from '@/types/scene';

/**
 * Recovery copies: while the project has unsaved changes, a copy (with its sounds and pictures) is
 * kept in the browser's IndexedDB. Saving, or undoing back to the saved state, removes it. After a
 * crash, a reload or a closed window the next start offers it (`RecoveryBanner`).
 */

/** Write this long after the last edit… */
const IDLE_MS = 1500;
/** …and at least this often while edits keep coming. */
const MAX_WAIT_MS = 10_000;
/** Copies nobody asked for in this long are dropped. */
const KEEP_DAYS = 30;

interface WriterDeps {
  db: RecoveryDb;
  id: string;
  /** Key of the project now, and of the last save (null = not known yet). */
  contentKey: () => string;
  savedKey: () => string | null;
  project: () => MultiSceneProjectFile;
  fileName: () => string | null;
  readBlob: (url: string) => Promise<Blob>;
}

/** Keeps one window's recovery copy in step with its project. */
export function createRecoveryWriter({ db, id, contentKey, savedKey, project, fileName, readBlob }: WriterDeps) {
  /** Key of the copy in the database; null = no copy. */
  let keptKey: string | null = null;
  const storedUrls = new Set<string>();
  let queue: Promise<void> = Promise.resolve();

  const isUnsaved = () => {
    const saved = savedKey();
    return saved != null && saved !== contentKey();
  };

  const write = async () => {
    if (savedKey() == null) return;
    const key = contentKey();
    if (!isUnsaved()) {
      if (keptKey == null) return;
      await db.remove(id);
      keptKey = null;
      storedUrls.clear();
      return;
    }
    if (key === keptKey) return;

    const file = project();
    const urls = collectBlobUrls(file.scenes);
    const fresh = new Map<string, Blob>();
    let missingAssets = 0;
    for (const url of urls) {
      if (storedUrls.has(url)) continue;
      try {
        fresh.set(url, await readBlob(url));
      } catch {
        missingAssets++;
      }
    }
    await db.put(
      { id, savedAt: new Date().toISOString(), fileName: fileName(), project: file, missingAssets },
      fresh,
      urls,
    );
    for (const url of storedUrls) if (!urls.has(url)) storedUrls.delete(url);
    for (const url of fresh.keys()) storedUrls.add(url);
    keptKey = key;
  };

  return {
    /** Bring the copy up to date. Rejects when the browser refuses to store it. */
    flush: (): Promise<void> => {
      const run = queue.then(write);
      queue = run.catch(() => undefined);
      return run;
    },
    /** Closing the window now would lose something. */
    isBehind: () => isUnsaved() && keptKey !== contentKey(),
  };
}

/** Copies left by windows that are gone, newest first. */
export function abandonedCopies(copies: RecoveryCopy[], openWindows: ReadonlySet<string>): RecoveryCopy[] {
  return copies
    .filter((c) => !openWindows.has(c.id))
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

/** The copy's project with its sounds and pictures readable again in this page. */
export function reviveProject(copy: RecoveryCopy, assets: Map<string, Blob>): MultiSceneProjectFile {
  const project = structuredClone(copy.project);
  const urls = new Map<string, string>();
  mapAssetUrls(project.scenes, (url) => {
    const blob = assets.get(url);
    if (!blob) return url;
    // Clips cut from one recording share its URL, and keep sharing it.
    if (!urls.has(url)) urls.set(url, URL.createObjectURL(blob));
    return urls.get(url)!;
  });
  return project;
}

// ── This window ──

interface RecoveryState {
  /** Unsaved work from earlier windows, newest first. */
  found: RecoveryCopy[];
  /** The browser refused to store the last copy. */
  failed: boolean;
}

export const useRecoveryStore = create<RecoveryState>(() => ({ found: [], failed: false }));

const windowId = newId();
const LOCK_PREFIX = 'manim-timeline-window-';
const db = indexedDbRecovery();
const writer = createRecoveryWriter({
  db,
  id: windowId,
  contentKey: currentProjectContentKey,
  savedKey: () => useProjectFileStore.getState().savedContentKey,
  project: () => useProjectScenesStore.getState().toMultiSceneProjectFile(),
  fileName: () => {
    const f = useProjectFileStore.getState();
    return f.activeHandle?.name ?? f.activeTauriPath?.replace(/^.*[/\\]/, '') ?? f.recoveredName;
  },
  readBlob: async (url) => (await fetch(url)).blob(),
});

async function flush(): Promise<boolean> {
  try {
    await writer.flush();
    useRecoveryStore.setState({ failed: false });
    return true;
  } catch (e) {
    console.warn('[recovery] could not keep a copy of unsaved work', e);
    useRecoveryStore.setState({ failed: true });
    return false;
  }
}

/**
 * Every window holds a lock for as long as it lives, however it ends, so a copy whose lock is free
 * belongs to a window that is gone (and not to a second open one).
 */
async function openWindows(): Promise<Set<string>> {
  if (!navigator.locks) return new Set([windowId]);
  const { held = [] } = await navigator.locks.query();
  const ids = held.flatMap((l) => (l.name?.startsWith(LOCK_PREFIX) ? [l.name.slice(LOCK_PREFIX.length)] : []));
  return new Set([windowId, ...ids]);
}

async function findAbandoned(): Promise<void> {
  const copies = abandonedCopies(await db.list(), await openWindows());
  const oldest = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString();
  useRecoveryStore.setState({ found: copies.filter((c) => c.savedAt >= oldest) });
  for (const c of copies) if (c.savedAt < oldest) await db.remove(c.id);
}

let started = false;

/** Start keeping copies and look for abandoned ones. Runs once per page; call after bootstrap. */
export function startRecovery(): void {
  if (started || typeof indexedDB === 'undefined') return;
  started = true;

  void navigator.locks?.request(LOCK_PREFIX + windowId, () => new Promise<never>(() => {}));
  findAbandoned().catch((e: unknown) => console.warn('[recovery] could not look for unsaved work', e));

  let idle: ReturnType<typeof setTimeout> | undefined;
  let firstEditAt: number | null = null;
  const writeNow = () => {
    clearTimeout(idle);
    firstEditAt = null;
    void flush();
  };
  const schedule = () => {
    const now = Date.now();
    firstEditAt ??= now;
    clearTimeout(idle);
    idle = setTimeout(writeNow, Math.min(IDLE_MS, Math.max(0, firstEditAt + MAX_WAIT_MS - now)));
  };

  useSceneStore.subscribe((s, p) => {
    // Playback changes the store every frame; only content matters here.
    if (
      s.items !== p.items || s.frames !== p.frames || s.startFrameId !== p.startFrameId ||
      s.defaults !== p.defaults || s.audioItems !== p.audioItems || s.audioBed !== p.audioBed ||
      s.measureConfig !== p.measureConfig
    ) schedule();
  });
  useProjectScenesStore.subscribe(schedule);
  useProjectFileStore.subscribe(schedule);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && writer.isBehind()) writeNow();
  });
  window.addEventListener('beforeunload', (e) => {
    if (!writer.isBehind()) return;
    writeNow();
    e.preventDefault(); // the browser asks; by the time it is answered the copy is usually written
  });
}

function forget(id: string): void {
  useRecoveryStore.setState((s) => ({ found: s.found.filter((c) => c.id !== id) }));
}

/** Replace the open project with a recovered one. It stays unsaved until the user saves it. */
export async function restoreCopy(copy: RecoveryCopy): Promise<void> {
  const project = reviveProject(copy, await db.assets(copy.id));
  useProjectScenesStore.getState().loadFromAnyDiskProject(project);
  useProjectFileStore.getState().markRecovered(copy.fileName);
  forget(copy.id);
  // The old copy goes only once this window has its own.
  if (await flush()) await db.remove(copy.id);
}

export async function discardCopy(copy: RecoveryCopy): Promise<void> {
  forget(copy.id);
  await db.remove(copy.id);
}

/** Hide the offer until the next start; the copies stay. */
export function postponeRecovery(): void {
  useRecoveryStore.setState({ found: [] });
}
