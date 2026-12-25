import { PostError, type PostConnector } from './types';

export const NOT_CONNECTED = 'This channel is not connected yet.';

/** Stands in for every place that is not connected: it never posts, and says so. */
export const noneConnector = (id: string): PostConnector => ({
  id,
  connected: () => false,
  post: async () => { throw new PostError(NOT_CONNECTED, 'connect'); },
});
