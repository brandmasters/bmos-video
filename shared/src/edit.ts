import type { Cut, CutReason, Id, Project, Silence, TakeGroup, Word } from './model';

let counter = 0;
export function newId(prefix = 'id'): Id {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Every edit returns a NEW project; the old one is untouched, so undo is a list of old projects. */
function touch(p: Project, patch: Partial<Project>): Project {
  return { ...p, ...patch, updatedAt: new Date().toISOString() };
}

/**
 * Cut a run of words. Consecutive selected words become one cut that runs from the first word's start
 * to the next kept word's start (so the pause after the removed words goes with them), or to the last word's end.
 */
export function cutWords(p: Project, wordIds: Id[], reason: CutReason = 'manual', by: Cut['by'] = 'you'): Project {
  const words = p.transcript?.words ?? [];
  if (!words.length || !wordIds.length) return p;
  const pick = new Set(wordIds);
  const cuts: Cut[] = [];
  let i = 0;
  while (i < words.length) {
    if (!pick.has(words[i]!.id)) { i++; continue; }
    let j = i;
    while (j + 1 < words.length && pick.has(words[j + 1]!.id)) j++;
    const first = words[i]!, last = words[j]!, next = words[j + 1];
    // Take the gap after the run only when it is short; a long pause is a Silence and is handled on its own.
    const gap = next ? next.start - last.end : 0;
    const end = next && gap <= 0.35 ? next.start : last.end;
    cuts.push({ id: newId('cut'), start: first.start, end, reason, by, wordIds: words.slice(i, j + 1).map(w => w.id) });
    i = j + 1;
  }
  return touch(p, { cuts: [...p.cuts, ...cuts] });
}

/** Put words back: remove any cut that lists one of them. A cut that covers other words too is split around them. */
export function restoreWords(p: Project, wordIds: Id[]): Project {
  const pick = new Set(wordIds);
  const words = p.transcript?.words ?? [];
  const byId = new Map(words.map(w => [w.id, w] as const));
  const next: Cut[] = [];
  for (const c of p.cuts) {
    if (!c.wordIds || !c.wordIds.some(id => pick.has(id))) { next.push(c); continue; }
    const remaining = c.wordIds.filter(id => !pick.has(id));
    if (!remaining.length) continue;
    // Rebuild cuts for the remaining runs.
    let run: Word[] = [];
    const flush = () => {
      if (!run.length) return;
      const first = run[0]!, last = run[run.length - 1]!;
      next.push({ ...c, id: newId('cut'), start: first.start, end: last.end, wordIds: run.map(w => w.id) });
      run = [];
    };
    for (const id of c.wordIds) {
      const w = byId.get(id);
      if (!w) continue;
      if (pick.has(id)) flush(); else run.push(w);
    }
    flush();
  }
  return touch(p, { cuts: next });
}

export function removeCut(p: Project, cutId: Id): Project {
  return touch(p, { cuts: p.cuts.filter(c => c.id !== cutId) });
}

export function removeCutsByReason(p: Project, reason: CutReason): Project {
  return touch(p, { cuts: p.cuts.filter(c => c.reason !== reason) });
}

/** Cut an arbitrary stretch of source time (timeline trim or split-and-delete). */
export function cutRange(p: Project, start: number, end: number, reason: CutReason = 'trim', by: Cut['by'] = 'you'): Project {
  if (end - start < 0.01) return p;
  const words = p.transcript?.words ?? [];
  const wordIds = words.filter(w => (w.start + w.end) / 2 >= start && (w.start + w.end) / 2 < end).map(w => w.id);
  return touch(p, { cuts: [...p.cuts, { id: newId('cut'), start, end, reason, by, wordIds }] });
}

export function fillerWords(p: Project): Word[] {
  return (p.transcript?.words ?? []).filter(w => w.kind === 'filler');
}

/** Remove every filler word. Returns the project and how many were newly removed. */
export function removeFillers(p: Project, by: Cut['by'] = 'you'): { project: Project; count: number } {
  const already = new Set(p.cuts.flatMap(c => c.wordIds ?? []));
  const ids = fillerWords(p).filter(w => !already.has(w.id)).map(w => w.id);
  return { project: cutWords(p, ids, 'filler', by), count: ids.length };
}

/** Shorten every silence longer than `over` seconds down to `keep` seconds (kept half before, half after). */
export function shortenSilences(p: Project, over = 1, keep = 0.35, by: Cut['by'] = 'you'): { project: Project; count: number } {
  const silences: Silence[] = p.transcript?.silences ?? [];
  const done = new Set(p.cuts.map(c => c.silenceId).filter(Boolean));
  const cuts: Cut[] = [];
  for (const s of silences) {
    if (done.has(s.id) || s.end - s.start <= over) continue;
    cuts.push({ id: newId('cut'), start: s.start + keep / 2, end: s.end - keep / 2, reason: 'silence', by, silenceId: s.id });
  }
  return { project: touch(p, { cuts: [...p.cuts, ...cuts] }), count: cuts.length };
}

/** Keep one take of a group: every other take becomes a "retake" cut. */
export function keepTake(p: Project, groupId: Id, takeId: Id, by: Cut['by'] = 'you'): Project {
  const group = p.takeGroups.find(g => g.id === groupId);
  if (!group || !group.takes.some(t => t.id === takeId)) return p;
  const others = p.cuts.filter(c => c.takeGroupId !== groupId);
  const ordered = [...group.takes].sort((a, b) => a.start - b.start);
  const cuts: Cut[] = ordered.filter(t => t.id !== takeId).map(t => {
    // Extend to the start of the following take so no dead air is left between takes.
    const following = ordered[ordered.indexOf(t) + 1];
    const end = following && following.start - t.end < 2 ? following.start : t.end;
    return { id: newId('cut'), start: t.start, end, reason: 'retake' as const, by, wordIds: t.wordIds, takeGroupId: groupId };
  });
  const takeGroups: TakeGroup[] = p.takeGroups.map(g => (g.id === groupId ? { ...g, keptTakeId: takeId } : g));
  return touch(p, { cuts: [...others, ...cuts], takeGroups });
}

/** Keep the best-scoring take in every group. */
export function keepBestTakes(p: Project, by: Cut['by'] = 'you'): Project {
  let out = p;
  for (const g of p.takeGroups) {
    const best = [...g.takes].sort((a, b) => b.score - a.score)[0];
    if (best) out = keepTake(out, g.id, best.id, by);
  }
  return out;
}

/** Undo/redo as a plain history of whole documents. Documents are small (JSON), so this is cheap and safe. */
export interface History { past: Project[]; present: Project; future: Project[] }

export function historyOf(p: Project): History { return { past: [], present: p, future: [] }; }

export function commit(h: History, next: Project, limit = 100): History {
  if (next === h.present) return h;
  return { past: [...h.past, h.present].slice(-limit), present: next, future: [] };
}

export function undo(h: History): History {
  const prev = h.past[h.past.length - 1];
  if (!prev) return h;
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
}

export function redo(h: History): History {
  const next = h.future[0];
  if (!next) return h;
  return { past: [...h.past, h.present], present: next, future: h.future.slice(1) };
}
