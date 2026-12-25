import { clock, graphicOn, outToSource, placeGraphic, projectDurations, setGraphicOn, sourceToOut, type Graphic, type GraphicKind, type Project } from '@bmv/shared';
import { player } from '../player/player';
import { apply, pickGraphic, undoEdit, useEditor } from '../state/editor';
import { go } from '../state/router';
import { showToast } from '../state/toast';

export const GRAPHIC_NAMES: Record<GraphicKind, string> = { intro: 'Brand intro', title: 'Name title', logo: 'Logo' };

const present = (): Project | null => useEditor.getState().history?.present ?? null;

export const whenOf = (g: Pick<Graphic, 'startOut' | 'endOut'>, out: number): string => `${clock(g.startOut)} to ${clock(Math.min(g.endOut, out))}`;

/** Moves the playhead onto a graphic, unless it is on screen already. */
export function showGraphic(p: Project, g: Graphic): void {
  const { source, out } = projectDurations(p);
  const tOut = sourceToOut(player.t, p.cuts, source);
  if (graphicOn(g, tOut, out) && tOut < Math.min(g.endOut, out) - 0.05) return;
  const end = Math.min(g.endOut, out);
  player.pause();
  player.seek(outToSource(g.startOut + Math.min(0.6, (end - g.startOut) / 2), p.cuts, source) + 0.001);
}

/** A graphic was clicked on the video or the timeline: choose it, open its bench, and show it. */
export function chooseGraphic(p: Project, id: string, onGraphicsStep: boolean): void {
  pickGraphic(id);
  if (!onGraphicsStep) go({ name: 'editor', id: p.id, step: 'graphics' });
  const g = p.graphics.find(x => x.id === id);
  if (g) showGraphic(p, g);
}

export function switchGraphic(kind: GraphicKind, on: boolean): void {
  if (!apply(p => setGraphicOn(p, kind, on), `${GRAPHIC_NAMES[kind]} ${on ? 'on' : 'off'}`, 'graphics')) return;
  const p = present();
  const g = p?.graphics.find(x => x.kind === kind);
  pickGraphic(g?.id ?? null);
  if (p && g) showGraphic(p, g);
}

/** A graphic was dragged or resized on the timeline. */
export function moveGraphic(g: Graphic, startOut: number, endOut: number, run?: string): void {
  let placed: Graphic | undefined;
  let out = 0;
  const changed = apply(p => {
    const next = placeGraphic(p, g.id, startOut, endOut);
    placed = next.graphics.find(x => x.id === g.id);
    out = projectDurations(next).out;
    return next;
  }, undefined, 'graphics', run);
  if (changed && placed) showToast(`${GRAPHIC_NAMES[placed.kind]} now ${whenOf(placed, out)}`, { label: 'Undo', run: undoEdit });
}
