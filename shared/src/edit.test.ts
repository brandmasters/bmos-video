import { describe, expect, it } from 'vitest';
import { clock, commit, cutRange, cutWords, emptyProject, historyOf, keepBestTakes, keepTake, keptRanges, outToSource, outputDuration, redo, removeFillers, removedWordIds, restoreWords, shortenSilences, skipTarget, removedRanges, sourceToOut, undo, wordIndexAt, mergeRanges } from './index';
import type { Project, Word } from './index';

function sample(): Project {
  const p = emptyProject('p1', 'Test');
  const texts = ['So', 'most', 'founders', 'post', 'um', 'weekly', 'and', 'nobody', 'replies'];
  const words: Word[] = texts.map((text, i) => ({ id: `w${i}`, text, start: 1 + i * 0.5, end: 1.4 + i * 0.5, kind: text === 'So' || text === 'um' ? 'filler' : 'word', para: 0 }));
  p.media = { id: 'm', name: 'a.mp4', file: 'a.mp4', proxy: 'a.proxy.mp4', waveform: 'a.json', thumbs: 'a.jpg', thumbEvery: 1, thumbCols: 10, thumbW: 160, thumbH: 90, duration: 20, width: 1920, height: 1080, fps: 30, hasAudio: true, bytes: 1 };
  p.transcript = { engine: 'sample', language: 'en', words, silences: [{ id: 's1', start: 5.4, end: 8.4 }] };
  p.takeGroups = [{ id: 'g1', keptTakeId: 't2', takes: [
    { id: 't1', start: 10, end: 12, wordIds: [], score: 0.4, note: 'Stumbles' },
    { id: 't2', start: 12.5, end: 15, wordIds: [], score: 0.9, note: 'Clean' },
  ] }];
  return p;
}

describe('time', () => {
  it('merges ranges', () => {
    expect(mergeRanges([{ start: 3, end: 4 }, { start: 1, end: 2 }, { start: 1.5, end: 3 }])).toEqual([{ start: 1, end: 4 }]);
  });
  it('kept ranges and durations', () => {
    const p = cutRange(cutRange(sample(), 2, 4), 10, 12);
    expect(keptRanges(p.cuts, 20)).toEqual([{ start: 0, end: 2 }, { start: 4, end: 10 }, { start: 12, end: 20 }]);
    expect(outputDuration(p.cuts, 20)).toBeCloseTo(16);
  });
  it('maps source to output and back', () => {
    const p = cutRange(sample(), 2, 4);
    expect(sourceToOut(1, p.cuts, 20)).toBeCloseTo(1);
    expect(sourceToOut(3, p.cuts, 20)).toBeCloseTo(2);
    expect(sourceToOut(5, p.cuts, 20)).toBeCloseTo(3);
    expect(outToSource(3, p.cuts, 20)).toBeCloseTo(5);
    expect(outToSource(1, p.cuts, 20)).toBeCloseTo(1);
    for (const t of [0, 0.5, 1.9, 4.1, 12, 19.9]) expect(outToSource(sourceToOut(t, p.cuts, 20), p.cuts, 20)).toBeCloseTo(t);
  });
  it('skips over cuts in playback', () => {
    const removed = removedRanges(cutRange(sample(), 2, 4).cuts, 20);
    expect(skipTarget(2.5, removed)).toBe(4);
    expect(skipTarget(1.9, removed)).toBeNull();
    expect(skipTarget(4, removed)).toBeNull();
  });
  it('finds the word at a time', () => {
    const w = sample().transcript!.words;
    expect(wordIndexAt(w, 0)).toBe(-1);
    expect(wordIndexAt(w, 1.2)).toBe(0);
    expect(wordIndexAt(w, 2.1)).toBe(2);
    expect(wordIndexAt(w, 99)).toBe(8);
  });
  it('formats clocks', () => {
    expect(clock(252)).toBe('4:12');
    expect(clock(5)).toBe('0:05');
    expect(clock(3725)).toBe('1:02:05');
  });
});

describe('editing', () => {
  it('cuts a run of words as one cut and takes the short gap after', () => {
    const p = cutWords(sample(), ['w2', 'w3']);
    expect(p.cuts).toHaveLength(1);
    expect(p.cuts[0]!.start).toBeCloseTo(2);
    expect(p.cuts[0]!.end).toBeCloseTo(3); // start of w4
    expect([...removedWordIds(p.transcript!.words, p.cuts, 20)].sort()).toEqual(['w2', 'w3']);
  });
  it('cuts separate runs as separate cuts', () => {
    expect(cutWords(sample(), ['w1', 'w5']).cuts).toHaveLength(2);
  });
  it('restores words, splitting a cut when needed', () => {
    const p = cutWords(sample(), ['w1', 'w2', 'w3']);
    const r = restoreWords(p, ['w2']);
    expect([...removedWordIds(r.transcript!.words, r.cuts, 20)].sort()).toEqual(['w1', 'w3']);
    expect(restoreWords(r, ['w1', 'w3']).cuts).toHaveLength(0);
  });
  it('removes fillers once', () => {
    const a = removeFillers(sample());
    expect(a.count).toBe(2);
    expect(removeFillers(a.project).count).toBe(0);
  });
  it('shortens long silences and keeps a breath', () => {
    const a = shortenSilences(sample());
    expect(a.count).toBe(1);
    const c = a.project.cuts[0]!;
    expect(c.end - c.start).toBeCloseTo(3 - 0.35);
    expect(shortenSilences(a.project).count).toBe(0);
  });
  it('keeps one take and cuts the others, closing the gap', () => {
    const p = keepBestTakes(sample());
    expect(p.cuts).toHaveLength(1);
    expect(p.cuts[0]!.start).toBe(10);
    expect(p.cuts[0]!.end).toBe(12.5);
    const q = keepTake(p, 'g1', 't1');
    expect(q.cuts).toHaveLength(1);
    expect(q.cuts[0]!.start).toBe(12.5);
    expect(q.takeGroups[0]!.keptTakeId).toBe('t1');
  });
  it('never changes the original project', () => {
    const p = sample();
    cutWords(p, ['w1']);
    expect(p.cuts).toHaveLength(0);
  });
  it('undo and redo', () => {
    const p = sample();
    let h = historyOf(p);
    h = commit(h, cutWords(p, ['w1']));
    expect(h.present.cuts).toHaveLength(1);
    h = undo(h);
    expect(h.present.cuts).toHaveLength(0);
    h = redo(h);
    expect(h.present.cuts).toHaveLength(1);
    expect(undo(undo(h)).present.cuts).toHaveLength(0);
  });
});
