import { clock, removeCut, shortenSilences, type Cut, type Project, type Silence } from '@bmv/shared';
import type { WordSel } from '../state/editor';

/** Silences longer than this are worth shortening with one click. */
export const LONG_PAUSE = 1;

/** Words of takes that were not kept. They are folded away in the script and cannot be selected. */
export function retiredWordIds(p: Project): Set<string> {
  const out = new Set<string>();
  for (const c of p.cuts) if (c.reason === 'retake') for (const id of c.wordIds ?? []) out.add(id);
  return out;
}

export function selectedWordIds(p: Project, sel: WordSel | null): string[] {
  if (!sel || !p.transcript) return [];
  const lo = Math.min(sel.anchor, sel.focus), hi = Math.max(sel.anchor, sel.focus);
  const retired = retiredWordIds(p);
  return p.transcript.words.slice(lo, hi + 1).filter(w => !retired.has(w.id)).map(w => w.id);
}

export function cutOfSilence(p: Project, silenceId: string): Cut | undefined {
  return p.cuts.find(c => c.silenceId === silenceId);
}

/** Shortens one pause with the shared rule, by showing the rule a transcript that holds only that pause. */
export function shortenOneSilence(p: Project, silence: Silence): Project {
  if (!p.transcript) return p;
  const { project } = shortenSilences({ ...p, transcript: { ...p.transcript, silences: [silence] } }, 0.4);
  return { ...project, transcript: p.transcript };
}

export function toggleSilence(p: Project, silence: Silence): Project {
  const cut = cutOfSilence(p, silence.id);
  return cut ? removeCut(p, cut.id) : shortenOneSilence(p, silence);
}

export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** How much was removed, in words for the bench header: "42 seconds", or "5:33" once it is minutes. */
export const removedLong = (seconds: number) => (seconds < 120 ? plural(seconds, 'second') : clock(seconds));
/** The same for the narrow step rail: "42s" or "5:33". */
export const removedShort = (seconds: number) => (seconds < 120 ? `${seconds}s` : clock(seconds));
