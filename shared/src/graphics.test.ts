import { describe, expect, it } from 'vitest';
import { cutRange, defaultGraphic, emptyProject, graphicEasesIn, graphicOn, placeGraphic, setGraphicOn, titleLine, titleParts, updateGraphic } from './index';
import type { Project } from './index';

function sample(duration = 40): Project {
  const p = emptyProject('p1', 'Why nobody replies');
  p.speaker = { name: 'Emma Clarke', role: 'CEO' };
  p.media = { id: 'm', name: 'a.mp4', file: 'a.mp4', proxy: 'a.proxy.mp4', waveform: 'a.json', thumbs: 'a.jpg', thumbEvery: 1, thumbCols: 10, thumbW: 160, thumbH: 90, duration, width: 1920, height: 1080, fps: 30, hasAudio: true, bytes: 1 };
  return p;
}

describe('graphics', () => {
  it('switches each kind on with its defaults', () => {
    let p = setGraphicOn(sample(), 'intro', true);
    p = setGraphicOn(p, 'title', true);
    p = setGraphicOn(p, 'logo', true);
    const [intro, title, logo] = p.graphics;
    expect(intro).toMatchObject({ kind: 'intro', startOut: 0, endOut: 3, text: 'Why nobody replies' });
    expect(title).toMatchObject({ kind: 'title', startOut: 4, endOut: 9, text: 'Emma Clarke', sub: 'CEO' });
    expect(logo).toMatchObject({ kind: 'logo', startOut: 0, endOut: 40, position: 'top-right' });
    expect(setGraphicOn(p, 'logo', true)).toBe(p);
  });
  it('switches a kind off', () => {
    const p = setGraphicOn(setGraphicOn(sample(), 'title', true), 'title', false);
    expect(p.graphics).toEqual([]);
  });
  it('fits the defaults into a short video', () => {
    const p = sample(6);
    expect(defaultGraphic(p, 'title')).toMatchObject({ startOut: 1, endOut: 6 });
    expect(defaultGraphic(sample(2), 'intro')).toMatchObject({ startOut: 0, endOut: 2 });
  });
  it('keeps the logo on to the end when cuts are put back', () => {
    const cut = cutRange(sample(), 10, 20, 'manual');
    const logo = defaultGraphic(cut, 'logo');
    expect(logo.endOut).toBe(40);
    expect(graphicOn(logo, 29.9, 30)).toBe(true);
    expect(graphicOn(logo, 30, 30)).toBe(true);
  });
  it('says when a graphic is on screen', () => {
    const g = defaultGraphic(sample(), 'title');
    expect(graphicOn(g, 3.9, 40)).toBe(false);
    expect(graphicOn(g, 4, 40)).toBe(true);
    expect(graphicOn(g, 8.99, 40)).toBe(true);
    expect(graphicOn(g, 9, 40)).toBe(false);
  });
  it('moves and resizes inside the finished video', () => {
    const p = setGraphicOn(sample(), 'title', true);
    const id = p.graphics[0]!.id;
    expect(placeGraphic(p, id, 10, 15).graphics[0]).toMatchObject({ startOut: 10, endOut: 15 });
    expect(placeGraphic(p, id, -3, 2).graphics[0]).toMatchObject({ startOut: 0, endOut: 2 });
    expect(placeGraphic(p, id, 38, 60).graphics[0]).toMatchObject({ startOut: 38, endOut: 40 });
    expect(placeGraphic(p, id, 12, 12.1).graphics[0]).toMatchObject({ startOut: 12, endOut: 12.5 });
    expect(placeGraphic(p, id, 4, 9)).toBe(p);
    expect(placeGraphic(p, 'nope', 1, 2)).toBe(p);
  });
  it('changes words and corner', () => {
    const p = setGraphicOn(sample(), 'title', true);
    const id = p.graphics[0]!.id;
    const q = updateGraphic(p, id, titleParts('Emma Clarke, Founder and CEO'));
    expect(q.graphics[0]).toMatchObject({ text: 'Emma Clarke', sub: 'Founder and CEO' });
    expect(updateGraphic(q, id, titleParts('Emma')).graphics[0]!.sub).toBeUndefined();
    expect(updateGraphic(p, id, { text: 'Emma Clarke', sub: 'CEO' })).toBe(p);
  });
  it('reads a title line both ways', () => {
    expect(titleParts('Emma Clarke, CEO')).toEqual({ text: 'Emma Clarke', sub: 'CEO' });
    expect(titleParts('Emma Clarke, CEO, Acme')).toEqual({ text: 'Emma Clarke', sub: 'CEO, Acme' });
    expect(titleParts('Emma Clarke,')).toEqual({ text: 'Emma Clarke' });
    expect(titleLine({ text: 'Emma Clarke', sub: 'CEO' })).toBe('Emma Clarke, CEO');
    expect(titleLine({ text: 'Emma Clarke' })).toBe('Emma Clarke');
  });
});

describe('graphicEasesIn', () => {
  it('a graphic on the very first frame is simply there; any later one eases in', () => {
    expect(graphicEasesIn({ startOut: 0 }, 30)).toBe(false);
    expect(graphicEasesIn({ startOut: 0.01 }, 30)).toBe(false);
    expect(graphicEasesIn({ startOut: 0.02 }, 30)).toBe(true);
    expect(graphicEasesIn({ startOut: 4 }, 25)).toBe(true);
  });
});
