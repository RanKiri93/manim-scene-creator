import type { MultiSceneProjectFile } from '@/types/scene';

/** Unsaved work of one editor window, kept in the browser until it is saved or discarded. */
export interface RecoveryCopy {
  /** The window that wrote it (a new id per page load). */
  id: string;
  /** ISO time of the last write. */
  savedAt: string;
  /** File the work belongs to; null when it was never saved. */
  fileName: string | null;
  /** `blob:` URLs in here are dead after a reload; their bytes are stored beside the copy. */
  project: MultiSceneProjectFile;
  /** Sounds and pictures whose bytes could not be read. */
  missingAssets: number;
}

export interface RecoveryDb {
  list: () => Promise<RecoveryCopy[]>;
  /** Write a copy and its new files, and drop its files that are not in `usedUrls`, all or nothing. */
  put: (copy: RecoveryCopy, newAssets: Map<string, Blob>, usedUrls: Set<string>) => Promise<void>;
  assets: (id: string) => Promise<Map<string, Blob>>;
  remove: (id: string) => Promise<void>;
}

const DB_NAME = 'manim-timeline-recovery';
const COPIES = 'copies';
/** Files by `[copy id, blob URL]`. */
const ASSETS = 'assets';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Recovery copy was not written'));
  });
}

function open(): Promise<IDBDatabase> {
  const req = indexedDB.open(DB_NAME, 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore(COPIES, { keyPath: 'id' });
    req.result.createObjectStore(ASSETS);
  };
  return request(req);
}

/** Keys `[id, …anything]`: an array sorts after every string. */
function assetsOf(id: string): IDBKeyRange {
  return IDBKeyRange.bound([id], [id, []]);
}

export function indexedDbRecovery(): RecoveryDb {
  let opening: Promise<IDBDatabase> | null = null;
  const db = () => {
    opening ??= open().catch((e: unknown) => {
      opening = null; // try again on the next write
      throw e;
    });
    return opening;
  };

  return {
    list: async () => {
      const tx = (await db()).transaction(COPIES);
      return request(tx.objectStore(COPIES).getAll() as IDBRequest<RecoveryCopy[]>);
    },

    put: async (copy, newAssets, usedUrls) => {
      const tx = (await db()).transaction([COPIES, ASSETS], 'readwrite');
      const done = finished(tx);
      const assets = tx.objectStore(ASSETS);
      tx.objectStore(COPIES).put(copy);
      for (const [url, blob] of newAssets) assets.put(blob, [copy.id, url]);
      const keys = assets.getAllKeys(assetsOf(copy.id));
      keys.onsuccess = () => {
        for (const key of keys.result as [string, string][]) if (!usedUrls.has(key[1])) assets.delete(key);
      };
      await done;
    },

    assets: async (id) => {
      const store = (await db()).transaction(ASSETS).objectStore(ASSETS);
      const [keys, blobs] = await Promise.all([
        request(store.getAllKeys(assetsOf(id)) as IDBRequest<IDBValidKey[]>),
        request(store.getAll(assetsOf(id)) as IDBRequest<Blob[]>),
      ]);
      return new Map(keys.map((key, i) => [(key as [string, string])[1], blobs[i]!]));
    },

    remove: async (id) => {
      const tx = (await db()).transaction([COPIES, ASSETS], 'readwrite');
      const done = finished(tx);
      tx.objectStore(COPIES).delete(id);
      tx.objectStore(ASSETS).delete(assetsOf(id));
      await done;
    },
  };
}
