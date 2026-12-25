import { exportShape, findLook, musicClip, plannedTime, projectDurations, scheduleChannels, sfxClips, sizeName, STEP_KEYS, STEP_NAMES, whenShort, type Job, type Project, type SavedLook, type StepKey } from '@bmv/shared';
import { CAPTION_STYLES } from './captionStyles';
import { removedShort } from './words';

/** How a step looks on the rail, in the approved design's own words. */
export type RailState = 'done' | 'you' | 'needs' | 'review' | 'work' | 'wait' | 'sched' | 'failed';

export interface StepView {
  key: StepKey;
  number: number;
  name: string;
  state: RailState;
  summary: string;
  /** Said to screen readers and shown on hover. */
  meaning: string;
  off: boolean;
}

const MEANING: Record<RailState, string> = {
  done: 'done by the workflow', you: 'changed by you', needs: 'needs you', review: 'worth a look', work: 'in progress', wait: 'waiting', sched: 'scheduled', failed: 'did not work',
};

type View = Pick<StepView, 'state' | 'summary' | 'off'> & { meaning?: string };

function view(p: Project, key: StepKey, exportJob: Job | undefined, looks: SavedLook[]): View {
  const status = p.steps.find(s => s.key === key)?.status;
  const changed = status === 'changed';
  switch (key) {
    case 'cut': {
      const removed = Math.round(projectDurations(p).removed);
      if (!p.cuts.length) return { state: 'wait', summary: 'Nothing cut', off: false };
      return { state: changed || p.cuts.some(c => c.by === 'you') ? 'you' : 'done', summary: `${removedShort(removed)} removed`, off: false };
    }
    case 'voice':
      if (!p.voice.clean) return { state: 'wait', summary: 'As recorded', off: false };
      return { state: changed ? 'you' : 'done', summary: 'Cleaned', off: false };
    case 'music': {
      const music = musicClip(p), effects = sfxClips(p).length;
      if (!music && !effects) return { state: 'wait', summary: 'No music', off: false };
      return { state: changed ? 'you' : 'done', summary: music ? music.name : `${effects} sound effect${effects === 1 ? '' : 's'}`, off: false };
    }
    case 'colour': {
      const look = findLook(p.look.lookId, looks);
      if (!look && !p.look.correct) return { state: 'wait', summary: 'No look yet', off: false };
      return { state: changed ? 'you' : 'done', summary: look?.name ?? 'Corrected', off: false };
    }
    case 'graphics': {
      const n = new Set(p.graphics.map(g => g.kind)).size;
      if (!n) return { state: 'wait', summary: 'None', off: false };
      return { state: changed ? 'you' : 'done', summary: `${n} added`, off: false };
    }
    case 'captions':
      if (!p.captions.on) return { state: 'wait', summary: 'Off', off: true };
      // The workflow was not sure (speech in two languages, say): worth a look until someone changes it.
      if (status === 'review') return { state: 'review', summary: 'Review', off: false };
      return { state: changed ? 'you' : 'done', summary: CAPTION_STYLES[p.captions.style], off: false };
    case 'export': {
      if (exportJob && (exportJob.state === 'queued' || exportJob.state === 'running')) return { state: 'work', summary: 'Making it', off: false };
      const file = p.export.files?.[exportShape(p)] ?? (p.export.file ? { height: p.export.height } : null);
      return file ? { state: 'done', summary: `${sizeName(file.height ?? p.export.height)} ready`, off: false, meaning: 'ready' } : { state: 'wait', summary: 'Not made yet', off: false };
    }
    case 'approval': {
      const first = p.approval.approver.trim().split(/\s+/)[0];
      if (p.approval.state === 'approved') return { state: 'done', summary: 'Approved', off: false, meaning: 'approved' };
      // Meant for Slack or email, but it did not get there: the link still has to be passed on by hand.
      if (p.approval.state === 'sent' && (p.approval.via ?? 'editor') !== 'editor' && !p.approval.delivery?.sent) return { state: 'needs', summary: 'Pass the link on', off: false, meaning: 'not sent anywhere yet' };
      if (p.approval.state === 'sent') return { state: 'work', summary: first ? `Sent to ${first}` : 'Sent', off: false, meaning: 'waiting for a yes' };
      if (p.approval.state === 'changes-asked') return { state: 'needs', summary: 'Changes asked', off: false };
      return { state: 'needs', summary: 'Needs you', off: false };
    }
    case 'schedule': {
      const s = p.schedule;
      if (s.state === 'posted') return { state: 'done', summary: 'Posted', off: false, meaning: 'posted' };
      if (s.state === 'failed') return { state: 'failed', summary: 'Did not post', off: false, meaning: 'did not post' };
      if (s.state === 'scheduled') return { state: 'sched', summary: s.at ? whenShort(new Date(s.at)) : 'Scheduled', off: false };
      if (!scheduleChannels(s).length) return { state: 'wait', summary: 'Nowhere yet', off: false };
      const at = plannedTime(s, new Date());
      return { state: 'wait', summary: at ? whenShort(at) : 'Once approved', off: false };
    }
    case 'repurpose': {
      // The server keeps count of the versions made from this video.
      const made = p.steps.find(s => s.key === 'repurpose');
      return made?.status === 'done' && made.summary ? { state: 'done', summary: made.summary, off: false, meaning: 'made' } : { state: 'wait', summary: 'No versions yet', off: false };
    }
  }
}

export function stepViews(p: Project, exportJob?: Job, looks: SavedLook[] = []): StepView[] {
  return STEP_KEYS.map((key, i) => {
    const v = view(p, key, exportJob, looks);
    return { key, number: i + 1, name: STEP_NAMES[key], ...v, meaning: v.meaning ?? MEANING[v.state] };
  });
}
