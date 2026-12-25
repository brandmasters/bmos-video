import {
  addSfx, clipEnd, clock, musicClip, newId, outToSource, placeAudio, projectDurations, removeAudio, setMusic, SFX, sfxWhereItFits, sourceToOut,
  trimAudioStart, updateAudio, wordIndexAt, removedWordIds, type AudioClip, type Project, type SfxId,
} from '@bmv/shared';
import { audioStore } from '../audio/audioStore';
import { decode, remember } from '../audio/buffers';
import { mixer } from '../audio/mixer';
import { player } from '../player/player';
import { apply, pickClip, undoEdit, useEditor } from '../state/editor';
import { go } from '../state/router';
import { showToast } from '../state/toast';

const present = (): Project | null => useEditor.getState().history?.present ?? null;

export const AUDIO_TYPES = '.mp3,.wav,.m4a,audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/aac';
const isAudioFile = (file: File): boolean => /\.(mp3|wav|m4a)$/i.test(file.name) || /^audio\/(mpeg|mp3|wav|x-wav|wave|mp4|x-m4a|aac)$/.test(file.type);

/** Reads a picked file, keeps it, and returns what a clip needs to point at it. Null (with a plain reason shown) when it is not audio. */
export async function keepTrack(file: File): Promise<{ name: string; file: string; duration: number } | null> {
  if (!isAudioFile(file)) { showToast('That is not an audio file we can use. Pick an MP3, WAV or M4A.'); return null; }
  let buffer: AudioBuffer;
  try {
    buffer = await decode(file);
  } catch {
    showToast('That file could not be read as audio. Try another MP3, WAV or M4A.');
    return null;
  }
  try {
    const ref = await audioStore.put(newId('trk'), file, file.name);
    remember(ref, buffer);
    return { name: file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Your track', file: ref, duration: buffer.duration };
  } catch {
    showToast('The track could not be kept in this browser. Free some space, then try again.');
    return null;
  }
}

/** "Use your own track": the picked file becomes the music. */
export async function useOwnTrack(file: File | undefined): Promise<void> {
  if (!file) return;
  mixer.wake();
  const track = await keepTrack(file);
  if (!track) return;
  if (apply(p => setMusic(p, track), `Music: ${track.name}`, 'music')) pickClip(musicClip(present()!)?.id ?? null);
}

export function removeClip(clip: AudioClip): void {
  if (apply(p => removeAudio(p, clip.id), clip.kind === 'music' ? 'Music removed' : `${clip.name} removed`, 'music')) pickClip(null);
}

type Patch = Parameters<typeof updateAudio>[2];
/** A switch (said in a toast) or a slider (a run of small changes that is one step of history). */
export function changeClip(clip: AudioClip, patch: Patch, say?: string): void {
  apply(p => updateAudio(p, clip.id, patch), say, 'music', say ? undefined : `audio-${clip.id}-${Object.keys(patch).join()}`);
}

export const whenOf = (c: Pick<AudioClip, 'startOut' | 'endOut'>, out: number): string => `${clock(c.startOut)} to ${clock(Math.min(c.endOut, out))}`;

function said(clip: AudioClip, out: number): string {
  return clip.kind === 'music' ? `Music now ${whenOf(clip, out)}` : `${clip.name} now at ${clock(clip.startOut)}`;
}

/** A clip was dragged, trimmed or nudged on the timeline. `edge` says which part moved. */
export function moveClip(clip: AudioClip, edge: 'move' | 'start' | 'end', startOut: number, endOut: number, run?: string): void {
  let placed: AudioClip | undefined;
  let out = 0;
  const changed = apply(p => {
    const next = edge === 'start' ? trimAudioStart(p, clip.id, startOut) : placeAudio(p, clip.id, startOut, endOut);
    placed = next.audio.find(c => c.id === clip.id);
    out = projectDurations(next).out;
    return next;
  }, undefined, 'music', run);
  if (changed && placed) showToast(said(placed, out), { label: 'Undo', run: undoEdit });
}

/** Where the playhead is, in the finished video. */
function playheadOut(p: Project): number {
  const { source } = projectDurations(p);
  return sourceToOut(player.t, p.cuts, source);
}

/** Puts a sound effect at the playhead and lets it be heard. */
export function placeSfx(id: SfxId): void {
  const p = present();
  if (!p) return;
  mixer.audition(id);
  const at = playheadOut(p);
  if (apply(q => addSfx(q, id, at), `${SFX[id].name} at ${clock(at)}`, 'music')) {
    pickClip(present()!.audio[present()!.audio.length - 1]?.id ?? null);
  }
}

export function fitSfx(): void {
  const p = present();
  if (!p) return;
  let count = 0;
  const changed = apply(q => { const r = sfxWhereItFits(q); count = r.count; return r.project; }, undefined, 'music');
  if (changed) showToast(`${count} sound effect${count === 1 ? '' : 's'} added`, { label: 'Undo', run: undoEdit });
  else showToast(p.graphics.some(g => g.kind !== 'logo') ? 'They are already where the graphics come on.' : 'Sound effects go where graphics come on. Add an intro or a name title first.');
}

/** Moves the playhead onto a clip, unless it is there already. */
export function showClip(p: Project, clip: AudioClip): void {
  const { source, out } = projectDurations(p);
  const tOut = playheadOut(p);
  if (tOut >= clip.startOut - 0.01 && tOut < clipEnd(clip, out)) return;
  player.pause();
  player.seek(outToSource(clip.startOut, p.cuts, source) + 0.001);
}

/** A clip was clicked on the timeline: choose it and open the Music step. */
export function chooseClip(p: Project, id: string, onMusicStep: boolean): void {
  pickClip(id);
  if (!onMusicStep) go({ name: 'editor', id: p.id, step: 'music' });
}

/** In a few words, what a sound effect lands on: the end of the intro, a graphic coming on, or the words being said. */
export function landsOn(p: Project, clip: AudioClip): string {
  const intro = p.graphics.find(g => g.kind === 'intro' && Math.abs(g.endOut - clip.startOut) < 0.15);
  if (intro) return 'as the intro ends';
  if (p.graphics.some(g => g.kind === 'title' && Math.abs(g.startOut - clip.startOut) < 0.15)) return 'as the name title comes on';
  if (p.graphics.some(g => g.kind === 'logo' && g.startOut > 0.05 && Math.abs(g.startOut - clip.startOut) < 0.15)) return 'as the logo comes on';
  const words = p.transcript?.words ?? [];
  const { source } = projectDurations(p);
  const t = outToSource(clip.startOut, p.cuts, source);
  const gone = removedWordIds(words, p.cuts, source);
  const i = wordIndexAt(words, t + 0.05);
  const here = words[i];
  if (!here || gone.has(here.id) || t > here.end + 0.3) return 'in a pause';
  const next = words[i + 1];
  const text = [here, next && !gone.has(next.id) && next.start - here.end < 0.4 ? next : null].filter(Boolean).map(w => w!.text.replace(/[.,;:?]+$/, '')).join(' ');
  return `on “${text}”`;
}
