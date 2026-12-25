import fs from 'node:fs/promises';
import path from 'node:path';
import { makeCaptionLines, type Cut, type Project, type Transcript } from '@bmv/shared';
import { analyse } from '../analysis';
import { snapWords } from '../analysis/snap';
import { config, projectDir } from '../config';
import { sttEngine } from '../engines/stt';
import { PlainError } from '../errors';
import { makeSpeechAudio } from '../media/derive';
import { envelopeOf } from '../media/envelope';
import { updateProject } from '../store/projects';
import type { Report } from './queue';

/** Cuts made on the timeline are stretches of time and still hold; cuts tied to the old words do not. */
const stillHolds = (c: Cut): boolean => c.reason === 'trim' || (c.reason === 'manual' && !c.wordIds?.length);

function found(p: Project): string {
  const words = p.transcript?.words ?? [];
  if (!words.length) return 'No speech found';
  const fillers = words.filter(w => w.kind === 'filler').length;
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  return `${plural(fillers, 'filler')}, ${plural(p.transcript!.silences.length, 'pause')}, ${plural(p.takeGroups.length, 'retake')} found`;
}

/**
 * Sound to script: pulls the sound out, turns speech into words with times, then finds pauses, fillers and retakes
 * and lays out caption lines. Finds things and cuts nothing. `report` gets 0..1 for this part alone.
 */
export async function listen(id: string, media: NonNullable<Project['media']>, report: Report, then: Project['status'] = 'needs-you', steps?: Project['steps']): Promise<Project> {
  let transcript: Transcript = { engine: 'none', language: 'en', words: [], silences: [] };
  let takeGroups: Project['takeGroups'] = [];
  if (media.hasAudio) {
    const engine = sttEngine(config.sttEngine);
    const wav = path.join(projectDir(id), 'audio.wav');
    try {
      report(0, 'Listening to the speech');
      await makeSpeechAudio(path.join(config.mediaDir, media.file), wav, media.duration, f => report(f * 0.1));
      const heard = await engine.transcribe(wav, (f, label) => report(0.1 + f * 0.8, label ?? 'Listening to the speech'));
      report(0.92, 'Finding pauses, fillers and retakes');
      // Word edges are moved to quiet moments in the sound, so a cut on a word never clips the word next to it.
      const words = snapWords(heard.words, await envelopeOf(wav));
      const a = analyse(words, media.duration, heard.language);
      transcript = { engine: heard.engine, language: heard.language, words: a.words, silences: a.silences };
      takeGroups = a.takeGroups;
    } catch (err) {
      throw err instanceof PlainError ? err : new PlainError('The speech could not be turned into words. The video is here; try the speech step again.', 500, { cause: err });
    } finally {
      await fs.rm(wav, { force: true });
    }
  }
  return updateProject(id, p => {
    const inside = (c: Cut) => transcript.words.filter(w => (w.start + w.end) / 2 >= c.start && (w.start + w.end) / 2 < c.end).map(w => w.id);
    const cuts = p.cuts.filter(stillHolds).map(c => ({ ...c, wordIds: inside(c) }));
    const next: Project = { ...p, transcript, takeGroups, cuts, status: then };
    next.captions = { ...p.captions, lines: makeCaptionLines({ ...next, captions: { ...p.captions, lines: [] } }) };
    // A video that goes on to edit itself gets its workflow's own steps at once (`steps`), so the count on its card
    // ("Step 1 of 9") is right from the first moment. Otherwise Cut says what was found, for the person to look at.
    next.steps = steps ?? p.steps.map(s => (s.key === 'cut' ? { ...s, status: 'review', summary: found(next) } : s));
    return next;
  });
}
