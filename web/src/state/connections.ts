import { create } from 'zustand';
import { connectionFor } from '@bmv/shared';
import { api } from '../api';

interface ConnectionsState {
  /** null until the server answers; then every connected place by id, with its account name when there is one. */
  connected: Record<string, string | true> | null;
}

export const useConnections = create<ConnectionsState>(() => ({ connected: null }));

/** Asks the server which outside places are connected. A server that cannot say yet means none are. */
export async function loadConnections(): Promise<void> {
  try {
    const { connections } = await api.getConnections();
    useConnections.setState({ connected: Object.fromEntries(connections.filter(c => c.connected).map(c => [c.id, c.account || true])) });
  } catch {
    useConnections.setState({ connected: {} });
  }
}

/** Whether the place a channel posts through ("Reels 9:16" goes through Instagram) is connected. */
export const isConnected = (connected: ConnectionsState['connected'], channel: string): boolean => !!connected?.[connectionFor(channel)];
