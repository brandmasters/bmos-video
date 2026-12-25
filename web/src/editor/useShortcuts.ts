import { useEffect } from 'react';
import { player } from '../player/player';
import { redoEdit, undoEdit, useEditor } from '../state/editor';
import { cutSelection, splitAtPlayhead } from './actions';

const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.matches('input, textarea, select') || el.isContentEditable);

/** The editor's keys. A control that handles a key itself (the script, the playhead) calls preventDefault and wins. */
export function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || typing(e.target)) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && key === 'z') { e.preventDefault(); if (e.shiftKey) redoEdit(); else undoEdit(); return; }
      if (mod && key === 'y') { e.preventDefault(); redoEdit(); return; }
      if (mod || e.altKey) return;
      const fps = useEditor.getState().history?.present.media?.fps || 30;
      switch (key) {
        case ' ':
          if (e.target instanceof HTMLElement && e.target.matches('button, a, [role=slider]')) return;
          e.preventDefault(); player.toggle(); break;
        case 'k': player.toggle(); break;
        case 'j': player.stepBy(-5); break;
        case 'l': player.stepBy(5); break;
        case 'ArrowLeft': e.preventDefault(); player.pause(); player.stepBy(e.shiftKey ? -1 : -1 / fps); break;
        case 'ArrowRight': e.preventDefault(); player.pause(); player.stepBy(e.shiftKey ? 1 : 1 / fps); break;
        case 'Delete': case 'Backspace': e.preventDefault(); cutSelection(); break;
        case 's': splitAtPlayhead(); break;
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}
