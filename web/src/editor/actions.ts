import {
  cutRange, cutWords, keepBestTakes, keepTake, keptRanges, removeCutsByReason, removedRanges, removedWordIds, removeFillers,
  restoreWords, shortenSilences, type CutReason, type Project, type Range, type Silence, type TakeGroup,
} from '@bmv/shared';
import { LONG_PAUSE, plural, selectedWordIds, toggleSilence, cutOfSilence } from '../lib/words';
import { player } from '../player/player';
import { apply, undoEdit, useEditor } from '../state/editor';
import { showToast } from '../state/toast';

const present = (): Project | null => useEditor.getState().history?.present ?? null;
const seconds = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)}s`;

/** The selected words, split into those still in the video and those already cut. */
export function selectionState(p: Project, sel = useEditor.getState().sel): { live: string[]; cut: string[] } {
  const gone = removedWordIds(p.transcript?.words ?? [], p.cuts, p.media?.duration ?? 0);
  const ids = selectedWordIds(p, sel);
  return { live: ids.filter(id => !gone.has(id)), cut: ids.filter(id => gone.has(id)) };
}

/** Delete, Backspace and both Cut buttons: cuts the selected words, or the stretch chosen on the timeline. */
export function cutSelection(): void {
  const p = present();
  if (!p) return;
  const { live } = selectionState(p);
  const { stretch } = useEditor.getState();
  if (live.length) apply(doc => cutWords(doc, live), `${plural(live.length, 'word')} cut`);
  else if (stretch) apply(doc => cutRange(doc, stretch.start, stretch.end, 'manual'), `${seconds(stretch.end - stretch.start)} cut`);
}

export function putBackSelection(): void {
  const p = present();
  if (!p) return;
  const { cut } = selectionState(p);
  if (cut.length) apply(doc => restoreWords(doc, cut), `${plural(cut.length, 'word')} put back`);
}

export function removeAllFillers(): void {
  let count = 0;
  apply(doc => { const r = removeFillers(doc); count = r.count; return count ? r.project : doc; });
  if (count) showUndo(`${plural(count, 'filler')} removed`);
}

export function shortenAllSilences(): void {
  let count = 0;
  apply(doc => { const r = shortenSilences(doc, LONG_PAUSE); count = r.count; return count ? r.project : doc; });
  if (count) showUndo(`${plural(count, 'silence')} shortened`);
}

export function removeRetakes(): void {
  apply(doc => keepBestTakes(doc), 'Best takes kept');
}

export function putBack(reason: CutReason, said: string): void {
  apply(doc => (doc.cuts.some(c => c.reason === reason) ? removeCutsByReason(doc, reason) : doc), said);
}

function showUndo(text: string): void {
  showToast(text, { label: 'Undo', run: undoEdit });
}

export function keepThisTake(group: TakeGroup, takeId: string, number: number): void {
  if (apply(doc => keepTake(doc, group.id, takeId), `Take ${number} kept`)) {
    const take = group.takes.find(t => t.id === takeId);
    if (take) { player.pause(); player.seek(take.start + 0.01); }
  }
}

export function togglePause(silence: Silence): void {
  const p = present();
  if (!p) return;
  apply(doc => toggleSilence(doc, silence), cutOfSilence(p, silence.id) ? 'Pause put back' : 'Pause shortened');
}

/** The kept stretches, divided again wherever the user split the video. */
export function segments(p: Project): Range[] {
  const d = p.media?.duration ?? 0;
  const splits = [...(p.splits ?? [])].sort((a, b) => a - b);
  const out: Range[] = [];
  for (const r of keptRanges(p.cuts, d)) {
    let start = r.start;
    for (const s of splits) if (s > start + 0.05 && s < r.end - 0.05) { out.push({ start, end: s }); start = s; }
    out.push({ start, end: r.end });
  }
  return out;
}

const MIN_PIECE = 0.15;

/** S: divides the kept stretch under the playhead in two. Nothing is removed. */
export function splitAtPlayhead(): void {
  const p = present();
  if (!p) return;
  const t = player.t;
  const piece = segments(p).find(r => t > r.start + MIN_PIECE && t < r.end - MIN_PIECE);
  if (!piece) { showToast('Move the playhead onto the video to split it'); return; }
  apply(doc => ({ ...doc, splits: [...(doc.splits ?? []), t].sort((a, b) => a - b), updatedAt: new Date().toISOString() }), 'Split here');
}

/** Click on a red stretch of the timeline: every cut in that stretch is put back. */
export function restoreStretch(range: Range): void {
  apply(doc => {
    const cuts = doc.cuts.filter(c => c.end <= range.start + 0.001 || c.start >= range.end - 0.001);
    return cuts.length === doc.cuts.length ? doc : { ...doc, cuts, updatedAt: new Date().toISOString() };
  }, `${seconds(range.end - range.start)} put back`);
}

export function removedStretches(p: Project): Range[] {
  return removedRanges(p.cuts, p.media?.duration ?? 0);
}
