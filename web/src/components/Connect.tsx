import { useState } from 'react';
import { connectionFor, CONNECTIONS } from '@bmv/shared';
import { isConnected, useConnections } from '../state/connections';
import { Pill } from './parts';

/**
 * Whether one outside place is connected, and for one that is not, a "Connect" button that says what it will need.
 * Nothing here can connect anything: that opens when the server can.
 */
export function ConnectState({ place }: { place: string }) {
  const connected = useConnections(s => s.connected);
  const [open, setOpen] = useState(false);
  const id = connectionFor(place);
  const known = CONNECTIONS.find(c => c.id === id);
  const name = known?.name ?? id;
  if (connected === null) return <span className="ve-conn"><Pill icon="dots">Checking</Pill></span>;
  if (isConnected(connected, place)) {
    const account = connected[id];
    return <span className="ve-conn"><Pill tone="green" icon="tick">{typeof account === 'string' ? `Connected as ${account}` : 'Connected'}</Pill></span>;
  }
  return (
    <span className="ve-conn">
      <Pill icon="clock">Not connected yet</Pill>
      <button className="ve-btn ve-btn--s" aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Close' : `Connect ${name}`}</button>
      {open && <ConnectNeeds place={place} />}
    </span>
  );
}

/** The one sentence that says what connecting a place will need, and that nothing has been connected. */
export function ConnectNeeds({ place }: { place: string }) {
  const id = connectionFor(place);
  const known = CONNECTIONS.find(c => c.id === id);
  return <span className="ve-conn-needs" role="note">{known?.needs ?? `${known?.name ?? id} will ask you to sign in once.`} Connecting is not open yet, so nothing has been connected.</span>;
}
