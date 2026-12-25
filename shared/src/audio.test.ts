import { describe, expect, it } from 'vitest';
import {
  addSfx, audioFilePos, cutRange, cutWords, DUCK, duckEnvelope, emptyProject, envelopeAt, fadeAt, fadeEnvelope, musicClip, musicGainAt,
  placeAudio, removeAudio, setGraphicOn, setMusic, sfxClips, sfxWhereItFits, speechRegionsOut, trimAudioStart, updateAudio,
} from './index';
import type { Project, Word } from './index';

function sample(duration = 40): Project {
  const p = emptyProject('p1', 'Why nobody replies');
  p.media = { id: 'm', name: 'a.mp4', file: 'a.mp4', proxy: 'a.proxy.mp4', waveform: 'a.json', thumbs: 'a.jpg', thumbEvery: 1, thumbCols: 10, thumbW: 160, thumbH: 90, duration, width: 1920, height: 1080, fps: 30, hasAudio: true, bytes: 1 };
  const word = (id: string, start: number, end: number): Word => ({ id, text: id, start, end, kind: 'word', para: 0 });
  // Two sentences: 2 to 4 s and 10 to 12 s, each of four words back to back.
  p.transcript = { engine: 'sample', language: 'en', silences: [], words: [
    word('a1', 2, 2.5), word('a2', 2.5, 3), word('a3', 3, 3.5), word('a4', 3.5, 4),
    word('b1', 10, 10.5), word('b2', 10.5, 11), word('b3', 11, 11.5), word('b4', 11.5, 12),
  ] };
  return p;
}

describe('speech regions', () => {
  it('joins words into padded regions in output time', () => {
    expect(speechRegionsOut(sample())).toEqual([{ start: 1.75, end: 4.25 }, { start: 9.75, end: 12.25 }]);
  });
  it('moves with the cuts and leaves cut words out', () => {
    // Cutting 5 to 8 s pulls the second sentence 3 s earlier.
    const cut = cutRange(sample(), 5, 8);
    expect(speechRegionsOut(cut)[1]).toEqual({ start: 6.75, end: 9.25 });
    // Cutting the whole first sentence leaves one region, and the video is 2 s shorter.
    const gone = cutWords(sample(), ['a1', 'a2', 'a3', 'a4']);
    expect(speechRegionsOut(gone)).toEqual([{ start: 7.75, end: 10.25 }]);
  });
  it('is empty without words, and never leaves the video', () => {
    const p = sample();
    p.transcript = null;
    expect(speechRegionsOut(p)).toEqual([]);
    const edge = sample(12.1);
    expect(speechRegionsOut(edge)[1]!.end).toBe(12.1);
  });
});

describe('duck envelope', () => {
  const env = duckEnvelope([{ start: 2, end: 4 }, { start: 10, end: 12 }]);
  it('is down for the whole of each region, with short ramps', () => {
    expect(env).toEqual([
      { t: 0, gain: 1 }, { t: 1.85, gain: 1 }, { t: 2, gain: DUCK.low }, { t: 4, gain: DUCK.low }, { t: 4.4, gain: 1 },
      { t: 9.85, gain: 1 }, { t: 10, gain: DUCK.low }, { t: 12, gain: DUCK.low }, { t: 12.4, gain: 1 },
    ]);
    expect(envelopeAt(env, 1)).toBe(1);
    expect(envelopeAt(env, 3)).toBe(DUCK.low);
    expect(envelopeAt(env, 1.925)).toBeCloseTo((1 + DUCK.low) / 2, 5);
    expect(envelopeAt(env, 4.2)).toBeCloseTo((1 + DUCK.low) / 2, 5);
    expect(envelopeAt(env, 99)).toBe(1);
  });
  it('stays down across a gap too short to come up in', () => {
    expect(duckEnvelope([{ start: 2, end: 4 }, { start: 4.5, end: 6 }])).toEqual([{ t: 0, gain: 1 }, { t: 1.85, gain: 1 }, { t: 2, gain: DUCK.low }, { t: 6, gain: DUCK.low }, { t: 6.4, gain: 1 }]);
  });
  it('starts down when speech starts with the video, and is flat with no speech', () => {
    expect(duckEnvelope([{ start: 0.1, end: 1 }])[0]).toEqual({ t: 0, gain: DUCK.low });
    expect(duckEnvelope([])).toEqual([{ t: 0, gain: 1 }]);
  });
  it('never goes back in time', () => {
    const points = duckEnvelope(speechRegionsOut(sample()));
    for (let i = 1; i < points.length; i++) expect(points[i]!.t).toBeGreaterThanOrEqual(points[i - 1]!.t);
  });
});

describe('music', () => {
  const withMusic = (seconds = 20) => setMusic(sample(), { name: 'Our theme', file: 'local:t1', duration: seconds });
  it('starts with the video and ends with the file or the video', () => {
    expect(musicClip(withMusic())).toMatchObject({ kind: 'music', startOut: 0, endOut: 20, duck: true, volume: 0.5, offset: 0 });
    expect(musicClip(withMusic(90))!.endOut).toBe(40);
    const again = setMusic(withMusic(), { name: 'Other', file: 'local:t2', duration: 5 });
    expect(again.audio.filter(c => c.kind === 'music')).toHaveLength(1);
  });
  it('fades in and out, and is silent outside itself', () => {
    const clip = { ...musicClip(withMusic())!, fadeIn: 1, fadeOut: 2 };
    expect(fadeAt(clip, 0)).toBe(0);
    expect(fadeAt(clip, 0.5)).toBe(0.5);
    expect(fadeAt(clip, 10)).toBe(1);
    expect(fadeAt(clip, 19)).toBe(0.5);
    expect(fadeAt(clip, 20)).toBe(0);
    expect(fadeEnvelope(clip)).toEqual([{ t: 0, gain: 0 }, { t: 1, gain: 1 }, { t: 18, gain: 1 }, { t: 20, gain: 0 }]);
    const short = { ...clip, endOut: 1.5 };
    const points = fadeEnvelope(short);
    expect(points).toEqual([{ t: 0, gain: 0 }, { t: 0.5, gain: 0.5 }, { t: 1.5, gain: 0 }]);
    for (const t of [0.2, 0.5, 1, 1.4]) expect(envelopeAt(points, t)).toBeCloseTo(fadeAt(short, t), 5);
  });
  it('multiplies level, fade and the lowering under speech', () => {
    const clip = { ...musicClip(withMusic())!, fadeIn: 0, fadeOut: 0, volume: 0.8 };
    const env = duckEnvelope(speechRegionsOut(sample()));
    expect(musicGainAt(clip, 1, env)).toBeCloseTo(0.8, 5);
    expect(musicGainAt(clip, 3, env)).toBeCloseTo(0.8 * DUCK.low, 5);
    expect(musicGainAt({ ...clip, duck: false }, 3, env)).toBeCloseTo(0.8, 5);
  });
  it('knows where in the file it is, and loops', () => {
    const clip = { ...musicClip(withMusic(8))!, startOut: 2, endOut: 30, offset: 1 };
    expect(audioFilePos(clip, 1)).toBeNull();
    expect(audioFilePos(clip, 4)).toBe(3);
    expect(audioFilePos(clip, 12)).toBeNull();
    expect(audioFilePos({ ...clip, loop: true }, 12)).toBeCloseTo(3, 5);
  });
  it('moves and trims inside the video and the file', () => {
    let p = withMusic(20);
    const id = musicClip(p)!.id;
    p = placeAudio(p, id, 30, 50);
    expect(musicClip(p)).toMatchObject({ startOut: 30, endOut: 40 });
    p = placeAudio(p, id, 5, 99);
    expect(musicClip(p)).toMatchObject({ startOut: 5, endOut: 25 });
    p = trimAudioStart(p, id, 8);
    expect(musicClip(p)).toMatchObject({ startOut: 8, endOut: 25, offset: 3 });
    expect(audioFilePos(musicClip(p)!, 10)).toBe(5);
    p = trimAudioStart(p, id, 0);
    expect(musicClip(p)).toMatchObject({ startOut: 5, offset: 0 });
    expect(placeAudio(p, id, 5, 25)).toBe(p);
  });
  it('loops to the end of the video, and back', () => {
    let p = withMusic(8);
    const id = musicClip(p)!.id;
    p = updateAudio(p, id, { loop: true });
    expect(musicClip(p)).toMatchObject({ loop: true, endOut: 40 });
    p = updateAudio(p, id, { loop: false });
    expect(musicClip(p)).toMatchObject({ loop: false, endOut: 8 });
    expect(updateAudio(p, id, { volume: 2 }).audio[0]!.volume).toBe(1);
    expect(updateAudio(p, id, { volume: 0.5 })).toBe(p);
    expect(removeAudio(p, id).audio).toEqual([]);
  });
});

describe('sound effects', () => {
  it('are placed at a time and keep their length when moved', () => {
    let p = addSfx(sample(), 'whoosh', 3);
    const clip = sfxClips(p)[0]!;
    expect(clip).toMatchObject({ kind: 'sfx', sfx: 'whoosh', name: 'Whoosh', startOut: 3, endOut: 3.7 });
    p = placeAudio(p, clip.id, 99, 0);
    expect(sfxClips(p)[0]).toMatchObject({ startOut: 39.95, endOut: 40.65 });
  });
  it('fit where the graphics are, once', () => {
    let p = sample();
    p = setGraphicOn(setGraphicOn(setGraphicOn(p, 'intro', true), 'title', true), 'logo', true);
    const first = sfxWhereItFits(p);
    expect(first.count).toBe(2);
    expect(sfxClips(first.project).map(c => [c.sfx, c.startOut])).toEqual([['whoosh', 3], ['soft-pop', 4]]);
    const second = sfxWhereItFits(first.project);
    expect(second.count).toBe(0);
    expect(second.project).toBe(first.project);
    expect(sfxWhereItFits(sample()).count).toBe(0);
  });
});
