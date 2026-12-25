import { projectDurations, STEP_KEYS, STEP_NAMES, type Job, type Project, type StepKey } from '@bmv/shared';
import { CAPTION_STYLES } from './captionStyles';
import { removedShort } from './words';

/** How a step looks on the rail, in the approved design's own words. */
export type RailState = 'done' | 'you' | 'needs' | 'review' | 'work' | 'wait';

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

/** Steps that work in this stage. The others open a bench that says what is coming. */
export const BUILT: ReadonlySet<StepKey> = new Set<StepKey>(['cut', 'captions', 'export', 'approval']);

const MEANING: Record<RailState, string> = {
  done: 'done', you: 'changed by you', needs: 'needs you', review: 'worth a look', work: 'in progress', wait: 'waiting',
};

function view(p: Project, key: StepKey, exportJob: Job | undefined): Pick<StepView, 'state' | 'summary' | 'off'> {
  const changed = p.steps.find(s => s.key === key)?.status === 'changed';
  switch (key) {
    case 'cut': {
      const removed = Math.round(projectDurations(p).removed);
      if (!p.cuts.length) return { state: 'wait', summary: 'Nothing cut', off: false };
      return { state: changed || p.cuts.some(c => c.by === 'you') ? 'you' : 'done', summary: `${removedShort(removed)} removed`, off: false };
    }
    case 'captions':
      if (!p.captions.on) return { state: 'wait', summary: 'Off', off: true };
      return { state: changed ? 'you' : 'done', summary: CAPTION_STYLES[p.captions.style], off: false };
    case 'export':
      if (exportJob && (exportJob.state === 'queued' || exportJob.state === 'running')) return { state: 'work', summary: 'Making it', off: false };
      return p.export.file ? { state: 'done', summary: 'Ready', off: false } : { state: 'wait', summary: 'Not made yet', off: false };
    case 'approval':
      if (p.approval.state === 'approved') return { state: 'you', summary: 'Approved', off: false };
      if (p.approval.state === 'changes-asked') return { state: 'review', summary: 'Changes asked', off: false };
      return { state: 'needs', summary: 'Needs you', off: false };
    default:
      return { state: 'wait', summary: 'Next stage', off: false };
  }
}

export function stepViews(p: Project, exportJob?: Job): StepView[] {
  return STEP_KEYS.map((key, i) => {
    const v = view(p, key, exportJob);
    return { key, number: i + 1, name: STEP_NAMES[key], meaning: MEANING[v.state], ...v };
  });
}
