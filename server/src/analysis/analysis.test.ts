import { describe, expect, it } from 'vitest';
import { analyse } from './index';
import { markFillers } from './fillers';
import { assignParagraphs } from './paragraphs';
import { findSilences } from './silences';
import { similarity } from './takes';
import type { TimedWord } from './text';

/** "word" takes 0.3 s; "[1.5]" is a pause of that many seconds. */
function say(script: string): TimedWord[] {
  let t = 0;
  const out: TimedWord[] = [];
  for (const part of script.split(/\s+/)) {
    const pause = /^\[([\d.]+)\]$/.exec(part);
    if (pause) { t += Number(pause[1]); continue; }
    out.push({ text: part, start: t, end: t + 0.25 });
    t += 0.3;
  }
  return out;
}

const fillersIn = (script: string) => { const w = say(script); const f = markFillers(w); return w.filter((_, i) => f[i]).map(x => x.text); };

describe('fillers', () => {
  it('marks um and uh anywhere', () => {
    expect(fillersIn('We um ship uh every week.')).toEqual(['um', 'uh']);
  });
  it('marks "basically" and "actually" only when they stand alone', () => {
    expect(fillersIn('Basically, it works. It is, actually, fine. It is actually quite rare to see what actually happened.')).toEqual(['Basically,', 'actually,']);
  });
  it('marks "like" only when it stands alone', () => {
    expect(fillersIn('It was, like, hard. I like apples and people like us.')).toEqual(['like,']);
  });
  it('marks "you know" and "I mean" only when set off', () => {
    expect(fillersIn('It works, you know, every time. You know what I mean. I mean, it is fine.')).toEqual(['you', 'know,', 'I', 'mean,']);
  });
  it('marks "so" only at the start of a sentence', () => {
    expect(fillersIn('So we tried it, so nobody was lost. So it worked.')).toEqual(['So', 'So']);
  });
  it('marks Hinglish fillers when they stand alone', () => {
    expect(fillersIn('Pehle, matlab, ek buyer chuno. Haan, toh, phir likho. Matlab kya hai.')).toEqual(['matlab,', 'Haan,', 'toh,']);
  });
});

describe('paragraphs', () => {
  it('starts a paragraph after a long pause', () => {
    expect(assignParagraphs(say('One two. [1.5] Three four.'))).toEqual([0, 0, 1, 1]);
  });
  it('starts a paragraph after four sentences', () => {
    expect(assignParagraphs(say('A. B. C. D. E. F.'))).toEqual([0, 0, 0, 0, 1, 1]);
  });
});

describe('silences', () => {
  it('records gaps over 0.6 s, including the start and the end', () => {
    const words = say('[1] one two [0.5] three [2] four');
    const s = findSilences(words, words[3]!.end + 3);
    expect(s.map(x => Number((x.end - x.start).toFixed(2)))).toEqual([1, 2.05, 3]);
    expect(s[0]).toMatchObject({ start: 0, end: 1 });
  });
  it('finds nothing in steady speech', () => {
    const words = say('one two three');
    expect(findSilences(words, words[2]!.end)).toEqual([]);
  });
});

describe('retakes', () => {
  const script = 'So most founders post every week, um, and nobody replies. [1.6] The reason is simple. You are writing for, uh, for everyone. '
    + 'The reason is simple. You are writing for everyone, you know, and the reason is simple. '
    + 'You are writing for everyone, so nobody feels it is for them. Basically, do this for four weeks and watch who starts writing back.';

  it('groups a sentence started three times and keeps the clean one', () => {
    const a = analyse(say(script), 30);
    expect(a.takeGroups).toHaveLength(1);
    const takes = a.takeGroups[0]!.takes;
    const text = (ids: string[]) => ids.map(id => a.words.find(w => w.id === id)!.text).join(' ');
    expect(takes.map(t => text(t.wordIds))).toEqual([
      'The reason is simple. You are writing for, uh, for everyone.',
      'The reason is simple. You are writing for everyone, you know, and',
      'the reason is simple. You are writing for everyone, so nobody feels it is for them.',
    ]);
    expect(takes.map(t => t.note)).toEqual(["Stumbles on 'for'", 'Trails off at the end', 'Clean and finished']);
    expect(a.takeGroups[0]!.keptTakeId).toBe(takes[2]!.id);
    expect(takes[2]!.score).toBeGreaterThan(takes[0]!.score);
    expect(takes[1]!.start).toBeGreaterThanOrEqual(takes[0]!.end);
  });

  it('groups a sentence said twice nearly word for word', () => {
    const a = analyse(say('We help founders write posts that buyers answer. So we help founders write posts buyers answer. Then we stop.'), 20);
    expect(a.takeGroups).toHaveLength(1);
    expect(a.takeGroups[0]!.takes).toHaveLength(2);
  });

  it('leaves ordinary speech alone, even when sentences open the same way', () => {
    const a = analyse(say('We need to pick one buyer. We need to name one problem. Then write one post. A lot of people skip this and lose a lot of time.'), 20);
    expect(a.takeGroups).toEqual([]);
  });

  it('does not take sentences that open the same way on purpose for retakes (seen on a real 19-minute talk)', () => {
    for (const talk of [
      'You do not have to wonder. We have the technology even in the most inexpensive cell phones, we have the ability to view video. The problem is culture.',
      "It is hard. There's still a lot of conversions back and forth. There's still a lot of technical knowledge you need to understand bit rates. So we wait.",
      'I have a dream that one day this nation will rise up. I have a dream that one day on the red hills former enemies will sit down together.',
    ]) expect(analyse(say(talk), 60).takeGroups).toEqual([]);
  });

  it('still finds a start that was given up on', () => {
    const a = analyse(say('It is easy now. I think the [1.2] I think the most important thing is the phone in your pocket. Use it.'), 30);
    expect(a.takeGroups).toHaveLength(1);
    expect(a.takeGroups[0]!.takes.map(t => t.wordIds.length)).toEqual([3, 12]);
    const b = analyse(say('We want to make it so that and [0.4] we want to make it simple for everyone. Then ship.'), 30);
    expect(b.takeGroups).toHaveLength(1);
  });

  it('cuts nothing and numbers every word', () => {
    const heard = say(script);
    const a = analyse(heard, heard[heard.length - 1]!.end);
    expect(a.words.map(w => w.id)).toEqual(a.words.map((_, i) => `w${i + 1}`));
    expect(a.words.filter(w => w.kind === 'filler').map(w => w.text)).toEqual(['So', 'um,', 'uh,', 'you', 'know,', 'Basically,']);
    expect(a.silences).toHaveLength(1);
  });
});

describe('similarity', () => {
  it('is 1 for the same words and low for different ones', () => {
    expect(similarity(['a', 'b', 'c'], ['a', 'b', 'c'])).toBe(1);
    expect(similarity(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'd'])).toBe(0.75);
    expect(similarity(['a', 'b'], ['x', 'y'])).toBe(0);
  });
});
