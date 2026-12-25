import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { Icon } from './Icon';

const useSheet = create<{ open: boolean }>(() => ({ open: false }));
export const openShortcuts = () => useSheet.setState({ open: true });
const close = () => useSheet.setState({ open: false });

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = MAC ? '⌘' : 'Ctrl';

/** Every key the editor answers to, where it works. Kept next to the handlers' own list: when a key is added there, add it here. */
const GROUPS: { name: string; where: string; keys: [string[], string][] }[] = [
  {
    name: 'Play', where: 'In the editor',
    keys: [
      [['Space'], 'Play or pause'], [['K'], 'Play or pause'], [['J'], 'Back 5 seconds'], [['L'], 'Forward 5 seconds'],
      [['←', '→'], 'One frame back or forward'], [['Shift', '←', '→'], 'One second back or forward'],
    ],
  },
  {
    name: 'Edit', where: 'In the editor',
    keys: [
      [['Delete'], 'Cut the selected words, or the stretch chosen on the timeline'], [['S'], 'Split the video at the playhead'],
      [[MOD, 'Z'], 'Undo'], [['Shift', MOD, 'Z'], 'Redo'], [[MOD, 'Y'], 'Redo'],
    ],
  },
  {
    name: 'Script', where: 'With the script in focus',
    keys: [
      [['←', '→'], 'Move one word'], [['↑', '↓'], 'Move eight words'], [['Shift', 'arrows'], 'Select more or fewer words'], [['Esc'], 'Let go of the selection'],
    ],
  },
  {
    name: 'Timeline', where: 'With a graphic, a sound or the playhead in focus',
    keys: [
      [['←', '→'], 'Move it half a second (the playhead: one second)'], [['Shift', '←', '→'], 'Move it a tenth of a second'],
      [['Enter'], 'Choose it'], [['Delete'], 'Remove a sound'],
    ],
  },
  {
    name: 'On the video', where: 'With the control in focus',
    keys: [
      [['←', '→'], 'Colour: move the before and after line'], [['←', '→'], 'Export: move the picture inside a tall or square frame'],
    ],
  },
  {
    name: 'Everywhere', where: '',
    keys: [
      [['?'], 'Show this list'], [['Esc'], 'Close this list, or leave a name you were typing unchanged'], [['Enter'], 'Keep a name you typed'],
      [['↑', '↓'], 'Home: move between workflows'], [[MOD, 'Enter'], 'Approval page: add the note you typed'],
    ],
  },
];

const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.matches('input, textarea, select') || el.isContentEditable);

/** The keyboard shortcuts sheet. Press ? anywhere to open it. */
export function Shortcuts() {
  const open = useSheet(s => s.open);
  const sheet = useRef<HTMLDivElement>(null);
  const before = useRef<Element | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '?' && !typing(e.target) && !e.metaKey && !e.ctrlKey) { e.preventDefault(); useSheet.setState(s => ({ open: !s.open })); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    before.current = document.activeElement;
    sheet.current?.querySelector('button')?.focus();
    // While the sheet is up, keys stay inside it: Escape closes, Tab goes round its one button.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === 'Tab') { e.preventDefault(); sheet.current?.querySelector('button')?.focus(); return; }
      if (e.key !== '?') e.stopPropagation();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      if (before.current instanceof HTMLElement) before.current.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="ve-sheet-w" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <div className="ve-sheet" ref={sheet} role="dialog" aria-modal="true" aria-labelledby="ve-sheet-h">
        <div className="ve-sheet-h">
          <h2 id="ve-sheet-h">Keyboard shortcuts</h2>
          <button className="ve-btn ve-btn--s ve-btn--icon" aria-label="Close" onClick={close}><Icon name="x" size={14} /></button>
        </div>
        <div className="ve-sheet-b">
          {GROUPS.map(g => (
            <section key={g.name}>
              <h3>{g.name}{g.where && <span>{g.where}</span>}</h3>
              <dl>
                {g.keys.map(([keys, does], i) => (
                  <div key={i}><dt>{keys.map(k => <kbd key={k} className="ve-kbd">{k}</kbd>)}</dt><dd>{does}</dd></div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
