import { emptyProject, setGraphicOn, type Project, type Silence, type Take, type Word } from '@bmv/shared';
import { reflowCaptions } from '../../lib/captionLines';

/** The brief's sample script. [square brackets] are fillers, {s} is a long pause. */
const SCRIPT: { para: number; take?: number; text: string }[] = [
  { para: 0, text: '[So] most founders post every week [um] and nobody replies. {s}' },
  { para: 0, text: '[Matlab] you write, you publish, and it is quiet. {s}' },
  { para: 1, take: 1, text: 'The reason is simple. You are writing for, [uh], for everyone.' },
  { para: 1, take: 2, text: 'The reason is simple. You are writing for everyone, [you know], and {s}' },
  { para: 1, take: 3, text: 'The reason is simple. You are writing for everyone, so nobody feels it is for them. {s}' },
  { para: 2, text: 'Pehle ek buyer chuno. Phir uski ek problem. [Toh] one post, one buyer, one problem. {s}' },
  { para: 3, text: '[Basically] do this for four weeks and watch who starts writing back.' },
];
const HINDI = new Set(['pehle', 'ek', 'chuno', 'phir', 'uski', 'toh', 'matlab']);
const TAKE_NOTES: Record<number, { score: number; note: string }> = {
  1: { score: 0.4, note: 'Stumbles on “for”' },
  2: { score: 0.5, note: 'Trails off at the end' },
  3: { score: 0.95, note: 'Clean and finished' },
};
const PAUSE = 1.4;
const LEAD_IN = 0.6;
const TAIL = 0.8;

export const MOCK_FILES = { proxy: 'mock/proxy.webm', thumbs: 'mock/thumbs.jpg', waveform: 'mock/waveform.json', poster: 'mock/poster.jpg' } as const;
export const MOCK_THUMBS = { every: 2, cols: 8, w: 160, h: 90 } as const;

interface Timed { words: Word[]; silences: Silence[]; takes: Take[]; duration: number }

function timeScript(): Timed {
  const words: Word[] = [], silences: Silence[] = [];
  const takeWords = new Map<number, Word[]>();
  let t = LEAD_IN;
  let n = 0;
  for (const line of SCRIPT) {
    for (const token of line.text.match(/\[[^\]]+\][,.]?|\{s\}|\S+/g) ?? []) {
      if (token === '{s}') {
        const last = words[words.length - 1]!;
        silences.push({ id: `s${silences.length + 1}`, start: last.end, end: last.end + PAUSE });
        t = last.end + PAUSE;
        continue;
      }
      const filler = token.startsWith('[');
      const text = token.replace(/[[\]]/g, '');
      const plain = text.toLowerCase().replace(/[^a-z ]/g, '');
      const length = filler ? 0.5 : Math.min(0.62, 0.2 + 0.045 * plain.length);
      const word: Word = {
        id: `w${++n}`, text, start: round(t), end: round(t + length), kind: filler ? 'filler' : 'word',
        para: line.para, speaker: 'Emma Clarke', lang: HINDI.has(plain) ? 'hi' : 'en', confidence: 0.94,
      };
      words.push(word);
      if (line.take) takeWords.set(line.take, [...(takeWords.get(line.take) ?? []), word]);
      t += length + (/[.]$/.test(text) ? 0.3 : 0.07);
    }
    t += 0.2;
  }
  const takes: Take[] = [...takeWords].map(([k, ws]) => ({
    id: `take${k}`, start: ws[0]!.start, end: ws[ws.length - 1]!.end, wordIds: ws.map(w => w.id), ...TAKE_NOTES[k]!,
  }));
  return { words, silences, takes, duration: round(words[words.length - 1]!.end + TAIL) };
}

const round = (x: number) => Math.round(x * 1000) / 1000;

export const SAMPLE = timeScript();

/** Speech loudness for the mock waveform: tall where a word is spoken, low in the pauses. */
export function sampleWaveform(perSecond = 50): { perSecond: number; peaks: number[] } {
  const peaks: number[] = [];
  let wi = 0;
  for (let i = 0; i < Math.ceil(SAMPLE.duration * perSecond); i++) {
    const t = i / perSecond;
    while (wi < SAMPLE.words.length - 1 && SAMPLE.words[wi]!.end < t) wi++;
    const w = SAMPLE.words[wi]!;
    const speaking = t >= w.start && t <= w.end;
    const wobble = ((i * 7919) % 97) / 97;
    peaks.push(speaking ? 0.45 + 0.5 * wobble : 0.03 + 0.04 * wobble);
  }
  return { perSecond, peaks };
}

/** The sample the way the server hands a video over after import: heard, marked, nothing cut yet. */
export function sampleProject(id: string, title = 'Why nobody replies to your posts', workflowId = 'wf-linkedin'): Project {
  const p = emptyProject(id, title);
  const made = reflowCaptions({
    ...p,
    status: 'needs-you',
    workflowId,
    speaker: { name: 'Emma Clarke', role: 'CEO' },
    media: {
      id: `${id}-media`, name: 'why-nobody-replies.mov', file: MOCK_FILES.proxy, proxy: MOCK_FILES.proxy,
      waveform: MOCK_FILES.waveform, thumbs: MOCK_FILES.thumbs,
      thumbEvery: MOCK_THUMBS.every, thumbCols: MOCK_THUMBS.cols, thumbW: MOCK_THUMBS.w, thumbH: MOCK_THUMBS.h,
      duration: SAMPLE.duration, width: 640, height: 360, fps: 15, hasAudio: false, bytes: 1_400_000,
    },
    transcript: { engine: 'sample', language: 'en', words: SAMPLE.words, silences: SAMPLE.silences },
    takeGroups: [{ id: 'tg1', takes: SAMPLE.takes, keptTakeId: 'take3' }],
    captions: { on: true, style: 'clean-line', language: 'en', lines: [] },
    // What the workflow does for colour: corrected, then Warm studio. The correction is measured when the video first opens.
    look: { ...p.look, correct: true, lookId: 'warm-studio' },
    approval: { approver: 'Emma Clarke', state: 'not-sent' },
  });
  // And for graphics: brand intro, name title and logo, with their usual times.
  const withGraphics = (['intro', 'title', 'logo'] as const).reduce((doc, kind) => setGraphicOn(doc, kind, true), made);
  return { ...withGraphics, updatedAt: made.updatedAt };
}

/** The sample as it arrives when a workflow is about to run on it: heard and marked, nothing done yet. */
export function rawSample(id: string, title?: string, workflowId?: string): Project {
  const p = sampleProject(id, title, workflowId);
  return { ...p, look: { ...p.look, correct: false, lookId: 'none' }, graphics: [], captions: { ...p.captions, on: false }, approval: { approver: '', state: 'not-sent' } };
}
