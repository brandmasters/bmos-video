import type { Notifier } from './types';

/** Nothing is connected: nothing is sent, and the editor shows the link for the person to pass on. */
export const noneNotifier = (via: string): Notifier => ({
  id: 'none',
  connected: () => false,
  sendApproval: async () => ({ sent: false, via: 'none', reason: `${via === 'email' ? 'Email' : 'Slack'} is not connected, so the request was not sent there. Copy the link and pass it on.` }),
});
