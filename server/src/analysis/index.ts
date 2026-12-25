import type { Silence, TakeGroup, Word } from '@bmv/shared';
import { markFillers } from './fillers';
import { assignParagraphs } from './paragraphs';
import { findSilences } from './silences';
import { findTakeGroups } from './takes';
import type { TimedWord } from './text';

export interface Analysis { words: Word[]; silences: Silence[]; takeGroups: TakeGroup[] }

/** Turns the engine's plain words into the transcript the editor works on. Finds things; cuts nothing. */
export function analyse(heard: (TimedWord & { confidence?: number })[], duration: number, lang?: string): Analysis {
  const fillers = markFillers(heard);
  const paras = assignParagraphs(heard);
  const words: Word[] = heard.map((w, i) => ({
    id: `w${i + 1}`,
    text: w.text,
    start: w.start,
    end: w.end,
    kind: fillers[i] ? 'filler' : 'word',
    para: paras[i]!,
    ...(lang ? { lang } : {}),
    ...(w.confidence === undefined ? {} : { confidence: w.confidence }),
  }));
  return { words, silences: findSilences(words, duration), takeGroups: findTakeGroups(words) };
}
