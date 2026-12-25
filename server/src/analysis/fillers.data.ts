/**
 * Every filler the editor knows, in one place. All lower case, no punctuation.
 *  always        - a filler wherever it is said
 *  whenIsolated  - a filler only when set off on both sides by a comma or a short pause ("it was, like, hard")
 *  sentenceStart - a filler only as the first word of a sentence ("So, most founders...")
 *  phrases       - several words that are a filler when set off on both sides ("you know")
 */
export interface FillerList {
  lang: string;
  always: string[];
  whenIsolated: string[];
  sentenceStart: string[];
  phrases: string[][];
}

export const FILLERS: FillerList[] = [
  {
    lang: 'en',
    always: ['um', 'umm', 'uh', 'uhh', 'uhm', 'erm', 'er', 'hmm', 'hm', 'mm', 'mhm', 'basically', 'actually'],
    whenIsolated: ['like'],
    sentenceStart: ['so'],
    phrases: [['you', 'know'], ['i', 'mean']],
  },
  {
    lang: 'hi',
    always: [],
    whenIsolated: ['matlab', 'toh', 'haan', 'accha', 'achha', 'acha'],
    sentenceStart: [],
    phrases: [],
  },
];
