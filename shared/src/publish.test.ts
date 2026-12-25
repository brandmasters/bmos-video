import { describe, expect, it } from 'vitest';
import {
  sameUserParts,
  approvalMessage, connectionFor, cropAxis, cropPosition, cropRect, draftPostText, emptyProject, exportCrop, exportShape, exportSize, exportSizeAllowed,
  firstReviewStep, keepBestTakes, nextSlot, noteLine, plannedTime, postPlan, postPlanWords, postText, removeFillers, runProgress, sameServerParts,
  scheduleChannels, scheduleFromChoice, setGraphicOn, shortenSilences, siblingsOf, whatWasDone, whenDay, whenLong, whenShort, withServerParts, cutWords, defaultSteps,
} from './index';
import type { Media, Project, Word } from './index';

const media = (width = 1920, height = 1080): Media => ({
  id: 'm', name: 'a.mov', file: 'a.mov', proxy: 'p.mp4', waveform: 'w.json', thumbs: 't.jpg', thumbEvery: 2, thumbCols: 8, thumbW: 160, thumbH: 90,
  duration: 20, width, height, fps: 30, hasAudio: true, bytes: 1,
});

/** "So most founders post. um Nobody replies." then a pause, then a retake said twice, then a second paragraph. */
function sample(): Project {
  const said: [string, number, Word['kind']?][] = [
    ['So', 0, 'filler'], ['most', 0], ['founders', 0], ['post.', 0], ['um', 0, 'filler'], ['nobody', 0], ['replies.', 0],
    ['The', 1], ['reason', 1], ['is,', 1], ['The', 1], ['reason', 1], ['is', 1], ['simple.', 1],
    ['Pick', 2], ['one', 2], ['buyer.', 2],
  ];
  let t = 0.5;
  const words: Word[] = said.map(([text, para, kind], i) => {
    if (i === 7) t += 2; // a long pause before the retake
    const w: Word = { id: `w${i}`, text, start: t, end: t + 0.4, kind: kind ?? 'word', para };
    t += 0.5;
    return w;
  });
  const take = (id: string, from: number, to: number, score: number) => ({ id, start: words[from]!.start, end: words[to]!.end, wordIds: words.slice(from, to + 1).map(w => w.id), score, note: '' });
  return {
    ...emptyProject('p1', 'Why nobody replies'), status: 'needs-you', media: media(),
    transcript: { engine: 'sample', language: 'en', words, silences: [{ id: 's1', start: words[6]!.end, end: words[7]!.start }] },
    takeGroups: [{ id: 'tg', takes: [take('t1', 7, 9, 0.3), take('t2', 10, 13, 0.9)], keptTakeId: 't2' }],
    approval: { approver: 'Emma Clarke', state: 'not-sent' },
  };
}

describe('shape and framing', () => {
  it('uses the chosen shape, or the nearest one for "as recorded"', () => {
    const p = sample();
    expect(exportShape({ ...p, export: { ...p.export, aspect: '9:16' } })).toBe('9:16');
    expect(exportShape(p)).toBe('16:9');
    expect(exportShape({ ...p, media: media(1080, 1920) })).toBe('9:16');
    expect(exportShape({ ...p, media: media(1000, 1100) })).toBe('1:1');
  });

  it('keeps the largest part that fits, where it was put', () => {
    expect(cropRect(1920, 1080, 9 / 16)).toEqual({ x: 656.25, y: 0, w: 607.5, h: 1080 });
    expect(cropRect(1920, 1080, 1, 0)).toEqual({ x: 0, y: 0, w: 1080, h: 1080 });
    expect(cropRect(1920, 1080, 1, 1)).toEqual({ x: 840, y: 0, w: 1080, h: 1080 });
    expect(cropRect(1920, 1080, 16 / 9, 0.2)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
    // A tall recording made wide: the room is above and below.
    expect(cropRect(1080, 1920, 16 / 9, 0.5, 0)).toEqual({ x: 0, y: 0, w: 1080, h: 607.5 });
    expect(cropRect(1920, 1080, 1, 7).x).toBe(840);
  });

  it('says which way the picture can move', () => {
    expect(cropAxis(media(), '16:9')).toBeNull();
    expect(cropAxis(media(), '9:16')).toBe('x');
    expect(cropAxis(media(1080, 1920), '1:1')).toBe('y');
  });

  it('holds the middle while "Keep the face centred" is on', () => {
    const p = sample();
    const moved = { ...p, export: { ...p.export, cropX: 0.1 } };
    expect(cropPosition(moved)).toEqual({ x: 0.1, y: 0.5 });
    expect(cropPosition({ ...moved, export: { ...moved.export, followFace: true } })).toEqual({ x: 0.5, y: 0.5 });
    expect(exportCrop(moved, '1:1')).toEqual({ x: 84, y: 0, w: 1080, h: 1080 });
    expect(exportCrop({ ...p, media: null }, '1:1')).toBeNull();
  });

  it('sizes the file by its short side, and offers 4K only when the kept picture is that large', () => {
    expect(exportSize('16:9', 1080)).toEqual({ width: 1920, height: 1080 });
    expect(exportSize('9:16', 1080)).toEqual({ width: 1080, height: 1920 });
    expect(exportSize('1:1', 720)).toEqual({ width: 720, height: 720 });
    expect(exportSizeAllowed(media(), '16:9', 1080)).toBe(true);
    expect(exportSizeAllowed(media(640, 360), '9:16', 720)).toBe(true);
    expect(exportSizeAllowed(media(), '16:9', 2160)).toBe(false);
    expect(exportSizeAllowed(media(3840, 2160), '16:9', 2160)).toBe(true);
    expect(exportSizeAllowed(media(3840, 2160), '1:1', 2160)).toBe(true);
    expect(exportSizeAllowed(media(3840, 2160), '9:16', 2160)).toBe(false);
    expect(exportSizeAllowed(null, '16:9', 2160)).toBe(false);
  });
});

describe('what was done', () => {
  const line = (p: Project, key: string) => whatWasDone(p).find(l => l.key === key)!;

  it('reads an untouched video plainly', () => {
    const lines = whatWasDone(sample());
    expect(lines.map(l => l.key)).toEqual(['cut', 'voice', 'colour', 'graphics', 'captions', 'music', 'export']);
    expect(lines.map(l => l.text)).toEqual(['Nothing removed', 'As recorded', 'As recorded', 'None', 'Off', 'No music', 'Not made yet']);
    expect(lines.every(l => l.by === 'workflow')).toBe(true);
  });

  it('counts what the workflow cut, in seconds and by kind', () => {
    let p = removeFillers(sample(), 'workflow').project;
    p = shortenSilences(p, 1, 0.35, 'workflow').project;
    p = keepBestTakes(p, 'workflow');
    const cut = line(p, 'cut');
    expect(cut.text).toMatch(/^\d+ seconds removed: 2 fillers, 1 silence, 1 retake$/);
    expect(cut.by).toBe('workflow');
    const byHand = line(cutWords(p, ['w15']), 'cut');
    expect(byHand.text).toMatch(/1 retake, 1 cut by hand$/);
    expect(byHand.by).toBe('you');
  });

  it('names the look, graphics, captions, music and the finished file', () => {
    let p = sample();
    p = { ...p, voice: { clean: true }, look: { ...p.look, correct: true, lookId: 'warm-studio' }, captions: { ...p.captions, on: true, language: 'en', style: 'bold-pop' } };
    p = setGraphicOn(setGraphicOn(p, 'intro', true), 'logo', true);
    p = { ...p, audio: [{ id: 'a', kind: 'music', name: 'Warm, light', startOut: 0, endOut: 10, volume: 0.5, duck: true }, { id: 'b', kind: 'sfx', name: 'Soft pop', startOut: 1, endOut: 2, volume: 0.7 }] };
    p = { ...p, export: { ...p.export, aspect: '9:16', files: { '9:16': { file: 'x.mp4', renderedAt: 'now', height: 1080 } } }, steps: p.steps.map(s => (s.key === 'colour' ? { ...s, status: 'changed' } : s)) };
    expect(line(p, 'voice').text).toBe('Cleaned and evened');
    expect(line(p, 'colour')).toEqual({ key: 'colour', text: 'Corrected, then Warm studio', by: 'you' });
    expect(line(p, 'graphics').text).toBe('Brand intro, logo');
    expect(line(p, 'captions').text).toBe('English, Bold pop');
    expect(line(p, 'music').text).toBe('Warm, light, lowered under speech, 1 sound effect');
    expect(line(p, 'export').text).toBe('Tall 9:16, 1080p, 0:20');
    for (const l of whatWasDone(p)) expect(l.text).not.toMatch(/undefined|NaN|!/);
  });
});

describe('the words that go with the post', () => {
  it('drafts the title from the first sentence and the description from the first paragraph', () => {
    expect(draftPostText(sample())).toEqual({ title: 'Most founders post', description: 'Most founders post. nobody replies.' });
  });
  it('leaves out what was cut', () => {
    const p = cutWords(sample(), ['w1', 'w2', 'w3']);
    expect(draftPostText(p).title).toBe('Nobody replies');
  });
  it('falls back to the video title when nothing is said', () => {
    expect(draftPostText({ ...sample(), transcript: null })).toEqual({ title: 'Why nobody replies', description: '' });
  });
  it('keeps what someone typed, even when it is empty', () => {
    const p = sample();
    expect(postText({ ...p, schedule: { ...p.schedule, title: 'My own', description: '' } })).toEqual({ title: 'My own', description: '' });
  });
});

describe('when and where it posts', () => {
  // Friday 25 December 2026, 10:00.
  const now = new Date(2026, 11, 25, 10, 0);

  it('finds the next weekly slot, strictly after now', () => {
    expect(whenLong(nextSlot(now, 'tue', '09:00'))).toBe('Tuesday 29 December, 9:00');
    expect(whenLong(nextSlot(now, 'fri', '17:30'))).toBe('Friday 25 December, 17:30');
    expect(whenLong(nextSlot(now, 'fri', '10:00'))).toBe('Friday 1 January, 10:00');
    expect(whenDay(nextSlot(now, 'thu', '9:05'))).toBe('Thursday 9:05');
    expect(whenShort(nextSlot(now, 'sun', '12:30'))).toBe('Sun 12:30');
  });

  it('plans one post per channel before approval', () => {
    const p = sample();
    const weekly = { ...p, schedule: { ...p.schedule, ...scheduleFromChoice({ channel: 'LinkedIn', when: 'weekly', day: 'tue', time: '09:00' }) } };
    expect(scheduleChannels(weekly.schedule)).toEqual(['LinkedIn']);
    expect(plannedTime(weekly.schedule, now)?.getDate()).toBe(29);
    expect(postPlan(weekly, now)).toEqual([{ channel: 'LinkedIn', state: 'waiting', at: new Date(2026, 11, 29, 9, 0).toISOString() }]);
    expect(postPlanWords(weekly, now)).toBe('LinkedIn on Tuesday 9:00');
    const two = { ...p, schedule: { ...p.schedule, channel: 'LinkedIn', channels: ['LinkedIn', 'YouTube', 'LinkedIn'] } };
    expect(postPlanWords(two, now)).toBe('LinkedIn and YouTube as soon as it is approved');
    expect(postPlanWords(p, now)).toBe('');
    expect(scheduleFromChoice({ channel: '', when: 'next-slot' })).toEqual({ channel: '', channels: [], when: 'approved', day: 'tue', time: '09:00' });
  });

  it('shows the server’s own record once it is scheduled', () => {
    const p = sample();
    const at = new Date(2026, 11, 29, 9, 0).toISOString();
    const scheduled = { ...p, schedule: { ...p.schedule, channel: 'LinkedIn', state: 'failed' as const, at, posts: [{ channel: 'LinkedIn', state: 'failed' as const, error: 'LinkedIn is not connected yet.', fix: 'connect' as const }] } };
    expect(postPlan(scheduled, now)).toEqual([{ channel: 'LinkedIn', state: 'failed', at, error: 'LinkedIn is not connected yet.', fix: 'connect' }]);
  });

  it('knows which account a channel posts through', () => {
    expect(connectionFor('Reels 9:16')).toBe('Instagram');
    expect(connectionFor('YouTube Shorts')).toBe('YouTube');
    expect(connectionFor('LinkedIn')).toBe('LinkedIn');
  });
});

describe('the request for a yes', () => {
  const now = new Date(2026, 11, 25, 10, 0);
  it('writes the message the approver gets', () => {
    const p = sample();
    const weekly = { ...p, schedule: { ...p.schedule, ...scheduleFromChoice({ channel: 'LinkedIn', when: 'weekly', day: 'tue', time: '09:00' }) } };
    expect(approvalMessage(weekly, now)).toEqual({
      channel: '#video-approvals', from: 'Brandmasters Video', text: 'Emma, a video is ready for your yes.', title: 'Why nobody replies',
      detail: '0:20 · posts to LinkedIn, Tuesday 9:00', actions: ['Approve', 'Ask for changes'],
    });
    const nobody = approvalMessage({ ...p, approval: { ...p.approval, approver: ' ' } }, now);
    expect(nobody.text).toBe('A video is ready for your yes.');
    expect(nobody.detail).toBe('0:20');
    expect(approvalMessage({ ...p, schedule: { ...p.schedule, channel: 'YouTube' } }, now).detail).toBe('0:20 · posts to YouTube once approved');
  });
  it('pins a note to its moment', () => {
    expect(noteLine({ text: 'make the title bigger', tOut: 18.4 })).toBe('0:18 · make the title bigger');
    expect(noteLine({ text: 'Lovely' })).toBe('Lovely');
  });
});

describe('Home and versions', () => {
  it('opens a video at the first step that wants a look', () => {
    const steps = defaultSteps();
    expect(firstReviewStep(steps)).toBe('cut');
    const run = steps.map(s => (s.key === 'approval' ? { ...s, status: 'needs-you' as const } : s));
    expect(firstReviewStep(run)).toBe('approval');
    expect(firstReviewStep(run.map(s => (s.key === 'captions' ? { ...s, status: 'review' as const } : s)))).toBe('captions');
    expect(firstReviewStep(run, 'scheduled')).toBe('schedule');
  });
  it('says how far a video that is editing itself has got', () => {
    const steps = defaultSteps().map((s, i) => ({ ...s, status: i < 3 ? 'done' as const : i === 3 ? 'working' as const : i === 9 ? 'off' as const : 'waiting' as const }));
    expect(runProgress(steps)).toMatchObject({ at: 4, of: 9, current: { key: 'graphics' } });
    expect(runProgress(steps.map(s => ({ ...s, status: 'done' as const }))).at).toBe(10);
  });
  it('finds the other versions of one video', () => {
    const all = [{ id: 'a' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'a' }, { id: 'd' }];
    expect(siblingsOf(all, all[0]!).map(x => x.id)).toEqual(['b', 'c']);
    expect(siblingsOf(all, all[1]!).map(x => x.id)).toEqual(['a', 'c']);
    expect(siblingsOf(all, all[3]!)).toEqual([]);
  });
});

describe('who owns which part of the document', () => {
  it('lays the server’s parts over the editor’s copy and keeps every edit', () => {
    const mine = { ...sample(), title: 'My title', approval: { approver: 'Raj', state: 'not-sent' as const, via: 'email' }, schedule: { channel: 'YouTube', state: 'none' as const, title: 'Typed' } };
    const server: Project = {
      ...sample(), status: 'scheduled', export: { aspect: 'source', height: 1080, file: 'e.mp4', renderedAt: 't', files: { '16:9': { file: 'e.mp4', renderedAt: 't' } } },
      approval: { approver: 'Emma Clarke', state: 'approved', token: 'tok', sentAt: 's', at: 'a', notes: [] },
      schedule: { channel: 'LinkedIn', state: 'scheduled', at: 'when', posts: [{ channel: 'YouTube', state: 'scheduled', at: 'when' }] },
    };
    mine.steps = mine.steps.map(s => ({ ...s, status: 'changed' as const }));
    server.steps = server.steps.map(s => (s.key === 'approval' ? { ...s, status: 'done' as const, summary: 'Approved' } : s));
    const out = withServerParts(mine, server);
    expect(out.steps.find(s => s.key === 'cut')?.status).toBe('changed');
    expect(out.steps.find(s => s.key === 'approval')).toEqual({ key: 'approval', status: 'done', summary: 'Approved' });
    expect(out.steps.find(s => s.key === 'export')?.status).toBe('waiting');
    expect(out.title).toBe('My title');
    expect(out.status).toBe('scheduled');
    expect(out.export.files?.['16:9']?.file).toBe('e.mp4');
    expect(out.approval).toMatchObject({ approver: 'Raj', via: 'email', state: 'approved', token: 'tok' });
    expect(out.schedule).toMatchObject({ channel: 'YouTube', title: 'Typed', state: 'scheduled', at: 'when' });
    expect(sameServerParts(out, server)).toBe(true);
    expect(sameServerParts(mine, server)).toBe(false);
  });
});

describe('sameUserParts', () => {
  const base = (): Project => ({ ...emptyProject('p_same', 'One'), updatedAt: '2026-01-01T00:00:00.000Z' });

  it('is true when only the server\'s parts and the save time differ', () => {
    const mine = base();
    const theirs: Project = { ...base(), updatedAt: '2026-01-02T00:00:00.000Z', status: 'scheduled', approval: { ...mine.approval, state: 'approved', token: 't', delivery: { sent: false, via: 'editor', link: 'x' } }, export: { ...mine.export, file: 'a.mp4', files: { '16:9': { file: 'a.mp4', renderedAt: 'now' } } } };
    expect(sameUserParts(mine, theirs)).toBe(true);
  });

  it('does not mind the order of keys or a key that is undefined', () => {
    const mine = base();
    const { title, id, ...rest } = mine;
    const shuffled = { ...rest, id, title, parentId: undefined } as Project;
    expect(sameUserParts(mine, shuffled)).toBe(true);
  });

  it('is false when someone edited: a cut, a title, who approves', () => {
    const mine = base();
    expect(sameUserParts(mine, { ...base(), title: 'Two' })).toBe(false);
    expect(sameUserParts(mine, { ...base(), cuts: [{ id: 'c1', start: 1, end: 2, reason: 'manual', by: 'you' }] })).toBe(false);
    expect(sameUserParts(mine, { ...base(), approval: { ...mine.approval, approver: 'Someone else' } })).toBe(false);
  });
});
