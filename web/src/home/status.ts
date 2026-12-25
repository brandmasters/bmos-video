import type { ProjectStatus } from '@bmv/shared';
import type { IconName } from '../components/Icon';
import type { Tone } from '../components/parts';

/** How each state of a video reads: its colour, its icon and its two words. Colour always comes with the words. */
export const STATUS: Record<ProjectStatus, { tone?: Tone; icon: IconName; text: string }> = {
  importing: { tone: 'blue', icon: 'dots', text: 'Getting ready' },
  'editing-itself': { tone: 'blue', icon: 'dots', text: 'Editing itself' },
  'needs-you': { tone: 'orange', icon: 'dot', text: 'Needs you' },
  scheduled: { tone: 'violet', icon: 'cal', text: 'Scheduled' },
  posted: { tone: 'green', icon: 'tick', text: 'Posted' },
  draft: { icon: 'clock', text: 'Draft' },
  failed: { tone: 'red', icon: 'warn', text: 'Did not work' },
};
