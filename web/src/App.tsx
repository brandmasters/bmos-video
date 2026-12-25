import { useEffect } from 'react';
import { ApprovePage } from './approve/ApprovePage';
import { Shortcuts } from './components/Shortcuts';
import { Toast } from './components/Toast';
import { TopBar } from './components/TopBar';
import { Editor } from './editor/Editor';
import { Home } from './home/Home';
import { rememberProject, useRoute } from './state/router';
import { Workflows } from './workflows/Workflows';

export function App() {
  const route = useRoute();
  const editorId = route.name === 'editor' ? route.id : null;
  useEffect(() => { if (editorId) rememberProject(editorId); }, [editorId]);

  // The approver's page stands alone: no editor around it, and it fits a phone.
  if (route.name === 'approve') return <><ApprovePage id={route.id} token={route.token} /><Toast /></>;

  return (
    <div className="ve-app">
      <TopBar route={route} />
      {route.name === 'home' && <Home />}
      {route.name === 'workflows' && <Workflows />}
      {route.name === 'editor' && <Editor id={route.id} step={route.step} />}
      <Toast />
      <Shortcuts />
    </div>
  );
}
