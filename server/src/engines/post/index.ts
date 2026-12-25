import { connectionFor } from '@bmv/shared';
import { noneConnector } from './none';
import type { PostConnector } from './types';

export * from './types';
export { NOT_CONNECTED } from './none';

/**
 * The connectors that exist, by connection id. None does yet: every channel answers through the `none` connector.
 * A real one (LinkedIn, Instagram, YouTube) is added here with `registerConnector` when the server starts.
 */
const connectors = new Map<string, PostConnector>();

export function registerConnector(connector: PostConnector): () => void {
  connectors.set(connector.id, connector);
  return () => { if (connectors.get(connector.id) === connector) connectors.delete(connector.id); };
}

/** The connector for a connection id ("LinkedIn"). */
export const connectorFor = (id: string): PostConnector => connectors.get(id) ?? noneConnector(id);

/** The connector a channel name posts through: "Reels 9:16" goes to Instagram. */
export const connectorForChannel = (channel: string): PostConnector => connectorFor(connectionFor(channel));
