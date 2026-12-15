import { create } from 'zustand';
import type { ProjectSaveKind } from '@/lib/projectIO';

/**
 * Writable path for the current session (File System Access API).
 * Not persisted; survives only in-memory (handles are not serializable).
 */
interface ProjectFileSessionState {
  activeHandle: FileSystemFileHandle | null;
  activeKind: ProjectSaveKind | null;
  /** Tauri: absolute path — overwrites on save without browser download */
  activeTauriPath: string | null;
  /** Stable content key for the last successful save/load in this session. */
  savedContentKey: string | null;
  lastSavedAt: string | null;
  /** File name that recovered work came from, until it is saved again (it has no open file). */
  recoveredName: string | null;
  setActiveProjectFile: (handle: FileSystemFileHandle, kind: ProjectSaveKind) => void;
  setActiveTauriPath: (path: string | null) => void;
  clearActiveProjectFile: () => void;
  markSaved: (contentKey: string, savedAt?: string) => void;
  /** A new project nobody has touched yet has nothing to save. No effect once something was saved or opened. */
  markUntouched: (contentKey: string) => void;
  /** Recovered work is unsaved whatever it contains, and Save asks where to put it. */
  markRecovered: (fileName: string | null) => void;
}

export const useProjectFileStore = create<ProjectFileSessionState>((set) => ({
  activeHandle: null,
  activeKind: null,
  activeTauriPath: null,
  savedContentKey: null,
  lastSavedAt: null,
  recoveredName: null,
  setActiveProjectFile: (handle, kind) =>
    set({ activeHandle: handle, activeKind: kind, activeTauriPath: null }),
  setActiveTauriPath: (path) =>
    set(
      path
        ? { activeTauriPath: path, activeHandle: null, activeKind: null }
        : { activeTauriPath: null },
    ),
  clearActiveProjectFile: () =>
    set({ activeHandle: null, activeKind: null, activeTauriPath: null }),
  markSaved: (contentKey, savedAt = new Date().toISOString()) =>
    set({ savedContentKey: contentKey, lastSavedAt: savedAt, recoveredName: null }),
  markUntouched: (contentKey) =>
    set((s) => (s.savedContentKey == null ? { savedContentKey: contentKey } : s)),
  markRecovered: (fileName) =>
    set({
      activeHandle: null,
      activeKind: null,
      activeTauriPath: null,
      savedContentKey: '',
      lastSavedAt: null,
      recoveredName: fileName,
    }),
}));
