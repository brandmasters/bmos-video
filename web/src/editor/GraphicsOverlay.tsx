import { graphicEasesIn, graphicOn, projectDurations, sourceToOut, type Project, type StepKey } from '@bmv/shared';
import { GraphicsFrame, GraphicView } from '../graphics/templates';
import { useTime } from '../player/player';
import { useEditor } from '../state/editor';
import { useLibrary } from '../state/library';
import { chooseGraphic } from './graphicActions';

const ORDER = { logo: 0, title: 1, intro: 2 } as const;

/** The brand graphics over the video, each shown while the playhead is inside its time on the finished cut. */
export function GraphicsOverlay({ project, step, shape }: { project: Project; step: StepKey; shape?: string }) {
  const { source, out } = projectDurations(project);
  const brand = useLibrary(s => s.brand);
  const picked = useEditor(s => s.graphic);
  const onNow = useTime(t => {
    const tOut = sourceToOut(t, project.cuts, source);
    return project.graphics.filter(g => graphicOn(g, tOut, out)).map(g => g.id).join(' ');
  });
  const on = new Set(onNow.split(' '));
  const editing = step === 'graphics';
  const pick = (id: string) => chooseGraphic(project, id, editing);
  // The intro card is drawn last, so it covers the logo and the title while it is up.
  const graphics = [...project.graphics].sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
  return (
    <GraphicsFrame shape={shape}>
      {graphics.map(g => (
        <GraphicView
          key={g.id} graphic={g} brand={brand} on={on.has(g.id)} instant={!graphicEasesIn(g, project.media?.fps ?? 30)} selected={editing && picked === g.id}
          // A click on the intro card would cover the whole video, so it can only be chosen on its own step.
          onPick={g.kind === 'intro' && !editing ? undefined : pick}
        />
      ))}
    </GraphicsFrame>
  );
}
