/**
 * Music and sound effects. Their times are OUTPUT time: they sit on the finished cut.
 * The preview (Web Audio) and the export (ffmpeg) both take their numbers from here:
 * where speech is, how the music is lowered under it, how a clip fades, and where in its file a clip is.
 */
import type { AudioClip, Project } from './model';
import { newId } from './edit';
import { sfxRecipe, SFX, type SfxId } from './sfx';
import { isRemoved, mergeRanges, projectDurations, removedRanges, sourceToOut, type Range } from './time';

/** "Lower under speech": the numbers both the preview and the export use. */
export const DUCK = {
  /** Seconds added before and after each run of words. */
  pad: 0.25,
  /** The music's level under speech, as a share of its own level. */
  low: 0.25,
  /** Seconds the music takes to go down, and to come back up. */
  down: 0.15,
  up: 0.4,
} as const;

/** The shortest a music clip may be, in seconds. */
export const SHORTEST_AUDIO = 0.5;
/** A new music clip's level and fades. */
export const MUSIC_DEFAULTS = { volume: 0.5, fadeIn: 0.5, fadeOut: 1.5 } as const;
export const SFX_VOLUME = 0.7;

/** One corner of a level line: at output time `t` the level is `gain` (0..1); straight lines run between corners. */
export interface EnvelopePoint { t: number; gain: number }

const round = (n: number): number => Math.round(n * 1000) / 1000;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const touch = (p: Project, audio: AudioClip[]): Project => ({ ...p, audio, updatedAt: new Date().toISOString() });

/**
 * Where someone is speaking, in OUTPUT time: every kept word, widened by `pad` on both sides, joined where they touch.
 * Words that were cut are left out, so the music comes back up over a removed stretch only if the cut leaves a real gap.
 */
export function speechRegionsOut(p: Project, pad: number = DUCK.pad): Range[] {
  const words = p.transcript?.words ?? [];
  const { source, out } = projectDurations(p);
  if (!words.length || out <= 0) return [];
  const removed = removedRanges(p.cuts, source);
  const ranges: Range[] = [];
  for (const w of words) {
    if (isRemoved(w.start, w.end, removed)) continue;
    const start = sourceToOut(w.start, p.cuts, source), end = sourceToOut(w.end, p.cuts, source);
    if (end - start < 0.005) continue;
    ranges.push({ start: Math.max(0, start - pad), end: Math.min(out, end + pad) });
  }
  return mergeRanges(ranges).map(r => ({ start: round(r.start), end: round(r.end) }));
}

/**
 * The level line for music that is lowered under speech.
 * The music is fully down (`low`) from the start to the end of each speech region: it starts going down `down` seconds
 * before the region and is back up `up` seconds after it. Two regions closer together than `down + up` are treated as one,
 * so the music does not pump up and down between sentences.
 * Outside the first and last corner the level stays what it is there.
 */
export function duckEnvelope(regions: Range[], opts: { low?: number; down?: number; up?: number } = {}): EnvelopePoint[] {
  const low = opts.low ?? DUCK.low, down = opts.down ?? DUCK.down, up = opts.up ?? DUCK.up;
  const joined: Range[] = [];
  for (const r of [...regions].sort((a, b) => a.start - b.start)) {
    const last = joined[joined.length - 1];
    if (last && r.start - last.end < down + up) last.end = Math.max(last.end, r.end);
    else joined.push({ start: r.start, end: r.end });
  }
  if (!joined.length) return [{ t: 0, gain: 1 }];
  const points: EnvelopePoint[] = [];
  for (const r of joined) {
    if (r.start - down <= 0) points.push({ t: 0, gain: low });
    else points.push({ t: round(r.start - down), gain: 1 }, { t: round(r.start), gain: low });
    points.push({ t: round(r.end), gain: low }, { t: round(r.end + up), gain: 1 });
  }
  if (points[0]!.t > 0) points.unshift({ t: 0, gain: 1 });
  return points;
}

/** The level at time `t` on a level line. */
export function envelopeAt(points: EnvelopePoint[], t: number): number {
  const first = points[0];
  if (!first) return 1;
  if (t <= first.t) return first.gain;
  let lo = 0, hi = points.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (points[mid]!.t <= t) lo = mid; else hi = mid - 1; }
  const a = points[lo]!, b = points[lo + 1];
  if (!b || b.t <= a.t) return a.gain;
  return a.gain + ((b.gain - a.gain) * (t - a.t)) / (b.t - a.t);
}

/** The clip's own end in output time: never past the finished video. */
export const clipEnd = (clip: AudioClip, out: number): number => Math.min(clip.endOut, out);

/**
 * The clip's fade at output time `tOut`, 0..1: up over `fadeIn` from its start, down over `fadeOut` to its end, 0 outside it.
 * When the two fades meet, the lower one counts.
 */
export function fadeAt(clip: AudioClip, tOut: number, out: number = Infinity): number {
  const end = clipEnd(clip, out);
  if (tOut < clip.startOut || tOut >= end) return 0;
  const up = clip.fadeIn && clip.fadeIn > 0 ? (tOut - clip.startOut) / clip.fadeIn : 1;
  const down = clip.fadeOut && clip.fadeOut > 0 ? (end - tOut) / clip.fadeOut : 1;
  return clamp(Math.min(up, down), 0, 1);
}

/** The same fade as corners of a level line, for the export. */
export function fadeEnvelope(clip: AudioClip, out: number = Infinity): EnvelopePoint[] {
  const start = clip.startOut, end = clipEnd(clip, out), length = Math.max(0, end - start);
  const fi = Math.max(0, clip.fadeIn ?? 0), fo = Math.max(0, clip.fadeOut ?? 0);
  if (fi + fo <= length) {
    return [{ t: start, gain: fi > 0 ? 0 : 1 }, { t: round(start + fi), gain: 1 }, { t: round(end - fo), gain: 1 }, { t: end, gain: fo > 0 ? 0 : 1 }];
  }
  // The fades meet before either is finished: one corner where the rising and the falling line cross.
  const meet = (length * fi) / (fi + fo);
  return [{ t: start, gain: 0 }, { t: round(start + meet), gain: round(fi > 0 ? meet / fi : 1) }, { t: end, gain: 0 }];
}

/** Seconds into the clip's file that sound at output time `tOut`, or null when the clip is silent there. */
export function audioFilePos(clip: AudioClip, tOut: number, out: number = Infinity): number | null {
  if (tOut < clip.startOut || tOut >= clipEnd(clip, out)) return null;
  const pos = (clip.offset ?? 0) + (tOut - clip.startOut);
  if (!clip.duration) return pos;
  if (clip.loop) return pos % clip.duration;
  return pos < clip.duration ? pos : null;
}

/** A music clip's whole level at `tOut`: its own level, its fade, and the lowering under speech when that is on. */
export function musicGainAt(clip: AudioClip, tOut: number, duck: EnvelopePoint[], out: number = Infinity): number {
  return clip.volume * fadeAt(clip, tOut, out) * (clip.duck ? envelopeAt(duck, tOut) : 1);
}

export const musicClip = (p: Project): AudioClip | undefined => p.audio.find(c => c.kind === 'music');
export const sfxClips = (p: Project): AudioClip[] => p.audio.filter(c => c.kind === 'sfx').sort((a, b) => a.startOut - b.startOut);

/** How long a clip can be before its file runs out. */
function longest(clip: AudioClip): number {
  return clip.loop || !clip.duration ? Infinity : Math.max(SHORTEST_AUDIO, clip.duration - (clip.offset ?? 0));
}

/**
 * Puts a track on the Music track, in place of the one that was there. It starts with the video
 * and runs to the end of the video or of the file, whichever comes first.
 */
export function setMusic(p: Project, track: { name: string; file: string; duration: number }): Project {
  const { out } = projectDurations(p);
  const clip: AudioClip = {
    id: newId('aud'), kind: 'music', name: track.name, file: track.file, duration: round(track.duration),
    startOut: 0, endOut: round(Math.min(out, track.duration)), offset: 0,
    volume: MUSIC_DEFAULTS.volume, duck: true, fadeIn: MUSIC_DEFAULTS.fadeIn, fadeOut: MUSIC_DEFAULTS.fadeOut, loop: false,
  };
  return touch(p, [...p.audio.filter(c => c.kind !== 'music'), clip]);
}

export function removeAudio(p: Project, id: string): Project {
  return p.audio.some(c => c.id === id) ? touch(p, p.audio.filter(c => c.id !== id)) : p;
}

/** Change a clip's level, fades, lowering under speech, or looping. */
export function updateAudio(p: Project, id: string, patch: Partial<Pick<AudioClip, 'volume' | 'duck' | 'fadeIn' | 'fadeOut' | 'loop' | 'name'>>): Project {
  const clip = p.audio.find(c => c.id === id);
  if (!clip) return p;
  const { out } = projectDurations(p);
  const next: AudioClip = { ...clip, ...patch };
  if (patch.volume !== undefined) next.volume = round(clamp(patch.volume, 0, 1));
  if (patch.fadeIn !== undefined) next.fadeIn = round(clamp(patch.fadeIn, 0, 10));
  if (patch.fadeOut !== undefined) next.fadeOut = round(clamp(patch.fadeOut, 0, 10));
  if (patch.loop !== undefined && patch.loop !== !!clip.loop) {
    // Looping on: the music runs to the end of the video. Off: it ends where the file does.
    next.endOut = patch.loop ? round(out) : round(Math.min(clipEnd(clip, out), clip.startOut + longest({ ...clip, loop: false })));
  }
  if ((Object.keys(next) as (keyof AudioClip)[]).every(k => next[k] === clip[k])) return p;
  return touch(p, p.audio.map(c => (c.id === id ? next : c)));
}

/**
 * Move a clip, or drag its end. It stays inside the finished video. Music is never shorter than SHORTEST_AUDIO
 * and, unless it loops, never longer than its file. A sound effect keeps its own length.
 */
export function placeAudio(p: Project, id: string, startOut: number, endOut: number): Project {
  const clip = p.audio.find(c => c.id === id);
  if (!clip) return p;
  const { out } = projectDurations(p);
  let start: number, end: number;
  if (clip.kind === 'sfx') {
    const length = clip.endOut - clip.startOut;
    start = round(clamp(startOut, 0, Math.max(0, out - 0.05)));
    end = round(start + length);
  } else {
    start = round(clamp(startOut, 0, Math.max(0, out - SHORTEST_AUDIO)));
    end = round(clamp(endOut, start + SHORTEST_AUDIO, Math.min(out, start + longest(clip))));
  }
  if (start === clip.startOut && end === clip.endOut) return p;
  return touch(p, p.audio.map(c => (c.id === id ? { ...c, startOut: start, endOut: end } : c)));
}

/**
 * Drag a music clip's start. The sound stays where it was on the video: what is before the new start is trimmed away
 * (or, dragging outwards, given back as far as the file goes).
 */
export function trimAudioStart(p: Project, id: string, startOut: number): Project {
  const clip = p.audio.find(c => c.id === id);
  if (!clip || clip.kind !== 'music') return p;
  const { out } = projectDurations(p);
  const end = clipEnd(clip, out), offset = clip.offset ?? 0;
  const earliest = clip.loop ? 0 : Math.max(0, clip.startOut - offset);
  const start = round(clamp(startOut, earliest, end - SHORTEST_AUDIO));
  if (start === clip.startOut) return p;
  let nextOffset = offset + (start - clip.startOut);
  if (clip.loop && clip.duration) nextOffset = ((nextOffset % clip.duration) + clip.duration) % clip.duration;
  return touch(p, p.audio.map(c => (c.id === id ? { ...c, startOut: start, endOut: end, offset: round(Math.max(0, nextOffset)) } : c)));
}

function sfxClip(sfx: SfxId, atOut: number): AudioClip {
  const recipe = SFX[sfx];
  const start = round(Math.max(0, atOut));
  return { id: newId('aud'), kind: 'sfx', sfx, name: recipe.name, startOut: start, endOut: round(start + recipe.duration), volume: SFX_VOLUME };
}

/** Put a built-in sound effect at output time `atOut`. */
export function addSfx(p: Project, sfx: SfxId, atOut: number): Project {
  const { out } = projectDurations(p);
  return touch(p, [...p.audio, sfxClip(sfx, clamp(atOut, 0, Math.max(0, out - 0.05)))]);
}

/** Two sound effects of one kind closer than this count as the same one. */
const SAME_PLACE = 0.25;

/**
 * "Add where it fits": a whoosh as the intro ends, and a soft pop as each other graphic comes on.
 * A graphic that is there from the very start gets none, and nothing is added twice.
 */
export function sfxWhereItFits(p: Project): { project: Project; count: number } {
  const { out } = projectDurations(p);
  const wanted: { sfx: SfxId; at: number }[] = [];
  for (const g of [...p.graphics].sort((a, b) => a.startOut - b.startOut)) {
    if (g.kind === 'intro') { if (g.endOut < out - 0.05) wanted.push({ sfx: 'whoosh', at: g.endOut }); }
    else if (g.startOut > 0.05 && g.startOut < out - 0.05) wanted.push({ sfx: 'soft-pop', at: g.startOut });
  }
  const added: AudioClip[] = [];
  for (const w of wanted) {
    const taken = [...p.audio, ...added].some(c => c.kind === 'sfx' && c.sfx === w.sfx && Math.abs(c.startOut - w.at) < SAME_PLACE);
    if (!taken) added.push(sfxClip(w.sfx, w.at));
  }
  return { project: added.length ? touch(p, [...p.audio, ...added]) : p, count: added.length };
}

/** How long a sound effect clip sounds: its recipe's length. */
export function sfxLength(clip: AudioClip): number {
  return sfxRecipe(clip.sfx)?.duration ?? Math.max(0.05, clip.endOut - clip.startOut);
}
