import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { isMock, startApi } from './api';
import { mixer } from './audio/mixer';
import { App } from './App';
import { startAutosave } from './state/autosave';
import { startEvents } from './state/jobs';
import { loadLibrary } from './state/library';
import { parseRoute } from './state/router';
import { settleToast } from './state/toast';
import './styles/base.css';
import './styles/home.css';
import './styles/rail.css';
import './styles/editor.css';
import './styles/cut.css';
import './styles/bench.css';
import './styles/timeline.css';
import './styles/workflows.css';
import './styles/publish.css';
import './styles/approve.css';

await startApi();
// The approver's page asks for nothing but its own video: no library, no live events.
if (parseRoute(location.hash).name !== 'approve') {
  startEvents();
  startAutosave();
  void loadLibrary();
}
if (isMock || localStorage.getItem('bmv:audio-debug')) (window as unknown as { __bmvAudio: typeof mixer }).__bmvAudio = mixer;
addEventListener('pagehide', settleToast);

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
