import { makeCaptionLines, type Project } from '@bmv/shared';

/** Lays the caption lines out again with the shared rule. Called whenever the cuts change, and when a hand-typed line is handed back. */
export function reflowCaptions(p: Project): Project {
  if (!p.transcript?.words.length) return p;
  return { ...p, captions: { ...p.captions, lines: makeCaptionLines(p) } };
}
