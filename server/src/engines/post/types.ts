import type { Project, SchedulePost } from '@bmv/shared';

/** What a channel needs to put one video out. */
export interface PostRequest {
  project: Project;
  /** The channel as the person named it, e.g. "LinkedIn" or "Reels 9:16". */
  channel: string;
  /** The finished file on this computer (full path), and the same file relative to the media folder. */
  file: string;
  mediaPath: string;
  title: string;
  description: string;
}

export interface PostResult {
  /** Where the post can be seen, when the channel says. */
  url?: string;
}

/**
 * One outside place a video can be posted to. `id` is the connection it posts through (`CONNECTIONS` in shared:
 * "LinkedIn", "Instagram", "YouTube"). A real connector signs in once, keeps its own tokens, and implements `post`.
 */
export interface PostConnector {
  id: string;
  /** True when this place is signed in and can post by itself. */
  connected(): boolean | Promise<boolean>;
  /** The account it posts as, to show on the screen. */
  account?(): string | undefined;
  /** Puts the video out. Throws `PostError` with plain words when it cannot. */
  post(request: PostRequest): Promise<PostResult>;
}

/** A post that did not go out. `message` is one plain sentence, shown as written; `fix` picks the button that puts it right. */
export class PostError extends Error {
  constructor(message: string, readonly fix: NonNullable<SchedulePost['fix']> = 'retry') {
    super(message);
    this.name = 'PostError';
  }
}
