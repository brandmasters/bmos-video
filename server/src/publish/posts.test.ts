import { describe, expect, it } from 'vitest';
import { emptyProject, nextSlot, type Project } from '@bmv/shared';
import { plan } from './posts';

const approved = (schedule: Partial<Project['schedule']>): Project => {
  const p = emptyProject('p_test', 'Test');
  return { ...p, approval: { ...p.approval, state: 'approved' }, schedule: { ...p.schedule, channels: ['LinkedIn'], ...schedule } };
};

describe('plan', () => {
  const now = new Date('2026-12-25T10:00:00.000Z');

  it('plans "as soon as approved" for now, and "on a set day" for the next slot', () => {
    expect(plan(approved({ when: 'approved' }), now).schedule.posts).toEqual([{ channel: 'LinkedIn', state: 'scheduled', at: now.toISOString() }]);
    const weekly = plan(approved({ when: 'weekly', day: 'tue', time: '09:00' }), now);
    expect(weekly.schedule.posts![0]!.at).toBe(nextSlot(now, 'tue', '09:00').toISOString());
    expect(weekly.status).toBe('scheduled');
  });

  it('keeps the first moment of "as soon as approved" when a channel is added later', () => {
    const first = plan(approved({ when: 'approved' }), now);
    const later = plan({ ...first, schedule: { ...first.schedule, channels: ['LinkedIn', 'YouTube'] } }, new Date(now.getTime() + 60000));
    expect(later.schedule.posts!.map(x => x.at)).toEqual([now.toISOString(), now.toISOString()]);
  });

  it('switching from a set day to "as soon as approved" means now, not the day that was set', () => {
    const weekly = plan(approved({ when: 'weekly', day: 'tue', time: '09:00' }), now);
    const soon = plan({ ...weekly, schedule: { ...weekly.schedule, when: 'approved' } }, now);
    expect(soon.schedule.posts).toEqual([{ channel: 'LinkedIn', state: 'scheduled', at: now.toISOString() }]);
    expect(soon.schedule.at).toBe(now.toISOString());
  });

  it('leaves a post that already went out as it is', () => {
    const first = plan(approved({ when: 'approved' }), now);
    const posted = { ...first, schedule: { ...first.schedule, posts: [{ channel: 'LinkedIn', state: 'posted' as const, at: now.toISOString(), postedAt: now.toISOString() }] } };
    expect(plan({ ...posted, schedule: { ...posted.schedule, when: 'weekly' } }, now).schedule.posts![0]!.state).toBe('posted');
  });
});
