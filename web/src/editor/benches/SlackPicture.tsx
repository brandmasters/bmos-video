import { approvalMessage, type Project } from '@bmv/shared';
import { thumbStyle } from '../../lib/thumb';

/** A small picture of the Slack message that asks for the yes: exactly the words `approvalMessage` gives the server to send. */
export function SlackPicture({ project }: { project: Project }) {
  const now = new Date();
  const m = approvalMessage(project, now);
  return (
    <div className="ve-slack" role="img" aria-label={`Picture of the Slack message: ${m.text} ${m.title}, ${m.detail}. Buttons: ${m.actions.join(', ')}.`}>
      <span className="ve-slack-av"><img src="/kit/flower.svg" alt="" /></span>
      <div>
        <b>{m.from}</b><i className="ve-num">{now.getHours()}:{String(now.getMinutes()).padStart(2, '0')}</i>
        <div>{m.text}</div>
        <div className="ve-slack-att">
          <span className="ve-shot ve-shot--pic"><i style={thumbStyle(project.media)} /></span>
          <div>
            <b className="ve-slack-t">{m.title}</b>
            <div className="ve-num ve-slack-d">{m.detail}</div>
            <div className="ve-slack-bt">{m.actions.map(a => <span key={a}>{a}</span>)}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
