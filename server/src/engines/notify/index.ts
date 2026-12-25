import { noneNotifier } from './none';
import { slackNotifier, slackReady, slackSettings } from './slack';
import type { Notifier } from './types';

export * from './types';

/** The way to reach the approver for a place ("slack", "email", "editor"). Email is not built yet. */
export function notifierFor(via: string): Notifier {
  if (via === 'slack' && slackReady(slackSettings())) return slackNotifier();
  return noneNotifier(via);
}

/** Which approval places can deliver by themselves right now. */
export const notifyConnections = (): { slack: boolean; email: boolean } => ({ slack: slackReady(slackSettings()), email: false });
