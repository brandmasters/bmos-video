/**
 * Brand graphics: the intro card, the name title and the logo.
 * Their times are OUTPUT time: they sit on the finished cut, over the picture. None of them adds length.
 */
import type { Graphic, GraphicKind, Project } from './model';
import { newId } from './edit';
import { projectDurations } from './time';

/** The shortest a graphic may be, in seconds. */
export const SHORTEST_GRAPHIC = 0.5;

const round = (n: number): number => Math.round(n * 1000) / 1000;
const touch = (p: Project, graphics: Graphic[]): Project => ({ ...p, graphics, updatedAt: new Date().toISOString() });

/** "Emma Clarke, CEO" is a name and a role; the first comma divides them. */
export function titleParts(typed: string): { text: string; sub: string | undefined } {
  const i = typed.indexOf(',');
  if (i < 0) return { text: typed.trim(), sub: undefined };
  return { text: typed.slice(0, i).trim(), sub: typed.slice(i + 1).trim() || undefined };
}

export function titleLine(g: Pick<Graphic, 'text' | 'sub'>): string {
  return [g.text, g.sub].filter(Boolean).join(', ');
}

/**
 * What a graphic is when it is first switched on:
 * intro card 0 to 3 s with the video's title; name title 4 to 9 s with the speaker; logo for the whole video, top right.
 * The logo's end is the full source length, so it still covers the whole video when cuts are put back.
 */
export function defaultGraphic(p: Project, kind: GraphicKind): Graphic {
  const { out, source } = projectDurations(p);
  const id = newId('gfx');
  if (kind === 'intro') return { id, kind, startOut: 0, endOut: round(Math.min(3, out)), text: p.title };
  if (kind === 'title') {
    const startOut = Math.max(0, Math.min(4, out - 5));
    return { id, kind, startOut: round(startOut), endOut: round(Math.min(out, startOut + 5)), text: p.speaker.name, ...(p.speaker.role ? { sub: p.speaker.role } : {}) };
  }
  return { id, kind, startOut: 0, endOut: round(Math.max(out, source)), position: 'top-right' };
}

/** Switch a kind of graphic on (with its defaults) or off. */
export function setGraphicOn(p: Project, kind: GraphicKind, on: boolean): Project {
  const has = p.graphics.some(g => g.kind === kind);
  if (on === has) return p;
  return touch(p, on ? [...p.graphics, defaultGraphic(p, kind)] : p.graphics.filter(g => g.kind !== kind));
}

/** Change a graphic's words or corner. */
export function updateGraphic(p: Project, id: string, patch: Partial<Pick<Graphic, 'text' | 'sub' | 'position'>>): Project {
  const g = p.graphics.find(x => x.id === id);
  if (!g) return p;
  const next: Graphic = { ...g, ...patch };
  if ('sub' in patch && !patch.sub) delete next.sub;
  if (next.text === g.text && next.sub === g.sub && next.position === g.position) return p;
  return touch(p, p.graphics.map(x => (x.id === id ? next : x)));
}

/** Move or resize a graphic. It stays inside the finished video and never gets shorter than SHORTEST_GRAPHIC. */
export function placeGraphic(p: Project, id: string, startOut: number, endOut: number): Project {
  const g = p.graphics.find(x => x.id === id);
  if (!g) return p;
  const { out } = projectDurations(p);
  const start = round(Math.max(0, Math.min(startOut, out - SHORTEST_GRAPHIC)));
  const end = round(Math.min(out, Math.max(endOut, start + SHORTEST_GRAPHIC)));
  if (start === g.startOut && end === g.endOut) return p;
  return touch(p, p.graphics.map(x => (x.id === id ? { ...x, startOut: start, endOut: end } : x)));
}

/** True while the graphic is on screen at output time `tOut`. A graphic that runs to the end stays on the last frame. */
export function graphicOn(g: Graphic, tOut: number, outDuration: number): boolean {
  return tOut >= g.startOut - 0.0005 && (tOut < g.endOut || g.endOut >= outDuration - 0.0005);
}

/**
 * Whether a graphic eases in. One that is up on the very first frame is simply there: an intro card that faded in would
 * let the recording flash through. The preview and the export both ask here. `fps` is the finished video's frame rate.
 */
export function graphicEasesIn(g: Pick<Graphic, 'startOut'>, fps: number): boolean {
  return Math.round(g.startOut * (fps > 0 ? fps : 30)) > 0;
}
