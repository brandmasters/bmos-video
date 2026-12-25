import { useEffect } from 'react';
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

  return (
    <div className="ve-app">
      <TopBar route={route} />
      {route.name === 'home' && <Home />}
      {route.name === 'workflows' && <Workflows />}
      {route.name === 'editor' && <Editor id={route.id} step={route.step} />}
      <Toast />
    </div>
  );
}
