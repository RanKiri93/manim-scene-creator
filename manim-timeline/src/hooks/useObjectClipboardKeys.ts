import { useEffect } from 'react';
import {
  copySelectedObjects,
  cutSelectedObjects,
  pasteObjects,
  showClipboardNotice,
  useObjectClipboard,
} from '@/store/objectClipboard';
import { useSceneStore } from '@/store/useSceneStore';
import { useAudioEditSession } from '@/timeline/audioEditSession';

const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'range', 'color', 'button']);

function typingInField(): boolean {
  const el = document.activeElement;
  if (el instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(el.type);
  return el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);
}

/**
 * Ctrl+C / Ctrl+X / Ctrl+V for objects and animations. Text fields and text marked on the page keep
 * the normal clipboard. Over the timeline the narration keys come first (`Timeline`); whichever
 * was copied last, narration or objects, is what Ctrl+V pastes.
 */
export function useObjectClipboardKeys(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.repeat) return;
      if (e.code !== 'KeyC' && e.code !== 'KeyX' && e.code !== 'KeyV') return;
      if (typingInField()) return;

      if (e.defaultPrevented) {
        // Narration took the key.
        if (e.code === 'KeyV') return;
        useObjectClipboard.setState({ clip: null });
        const { selectedIds, items } = useSceneStore.getState();
        const objectsToo = [...selectedIds].some((id) => items.has(id));
        showClipboardNotice(
          objectsToo ? 'Only the narration was taken. For the objects, move the pointer off the timeline and press again.' : null,
        );
        return;
      }
      if (e.code === 'KeyV') {
        if (pasteObjects()) e.preventDefault();
        return;
      }
      if (window.getSelection()?.toString()) return;
      if (e.code === 'KeyC' ? copySelectedObjects() : cutSelectedObjects()) {
        useAudioEditSession.setState({ clipboard: [] });
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
