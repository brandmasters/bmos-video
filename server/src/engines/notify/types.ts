import type { ApprovalMessage } from '@bmv/shared';

/** A request for a yes, ready to be delivered somewhere. */
export interface ApprovalRequest {
  /** The shared `approvalMessage`: the editor shows a picture of exactly this. */
  message: ApprovalMessage;
  /** The approver's page. */
  link: string;
  /** What was done to the video, one plain line each. */
  done: string[];
  /** A picture of the video that the outside world can load, when there is one. */
  poster?: string;
  projectId: string;
  token: string;
}

/** `sent: false` always comes with the plain reason. */
export interface Delivery { sent: boolean; via: string; reason?: string }

/** One way of telling the approver. Chosen by what is in `.env`; with nothing there, `none`. */
export interface Notifier {
  id: 'slack' | 'email' | 'none';
  connected(): boolean;
  sendApproval(request: ApprovalRequest): Promise<Delivery>;
}
