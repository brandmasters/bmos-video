import { useEffect, useState } from 'react';
import {
  clock, exportShape, outToSource, postPlan, postPlanWords, projectDurations, whatWasDone, whenLong, APPROVAL_CHANNEL, APPROVAL_PLACES, STEP_NAMES,
  type ApprovalNote, type Project, type StepKey,
} from '@bmv/shared';
import { api, saidBy } from '../../api';
import { ConnectState } from '../../components/Connect';
import { Icon } from '../../components/Icon';
import { Face, Pill, WorkflowFace, YouFace } from '../../components/parts';
import type { StepView } from '../../lib/steps';
import { player } from '../../player/player';
import { loadConnections } from '../../state/connections';
import { saveNow } from '../../state/autosave';
import { adoptServer, apply } from '../../state/editor';
import { useLibrary } from '../../state/library';
import { go, hrefOf } from '../../state/router';
import { showToast } from '../../state/toast';
import { SlackPicture } from './SlackPicture';

const OFFLINE = 'Check that the editor is running, then try again.';
const timeOf = (iso: string | undefined) => (iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
const first = (name: string) => name.trim().split(/\s+/)[0] ?? '';

/**
 * The address of the approval page, for sharing by hand. When the server was given an address the outside world can
 * reach (PUBLIC_URL), its link is the one to pass on; otherwise the address this window itself is open at.
 */
export function approvalLink(project: Project): string {
  const fromServer = project.approval.delivery?.link;
  if (fromServer && fromServer.endsWith(`/${project.approval.token ?? ''}`) && !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(fromServer)) return fromServer;
  return `${location.origin}${location.pathname}${location.search}${hrefOf({ name: 'approve', id: project.id, token: project.approval.token ?? '' })}`;
}

/** True when the request was meant for Slack or email and did not get there: nobody has been told yet. */
export const notDelivered = (project: Project): boolean =>
  project.approval.state === 'sent' && (project.approval.via ?? 'editor') !== 'editor' && !project.approval.delivery?.sent;

function Notes({ project, notes }: { project: Project; notes: ApprovalNote[] }) {
  const jump = (n: ApprovalNote) => {
    if (n.tOut === undefined) return;
    player.pause();
    player.seek(outToSource(n.tOut, project.cuts, project.media?.duration ?? 0));
  };
  return (
    <ul className="ve-notes" aria-label="What should change">
      {notes.map(n => (
        <li key={n.id}>
          {n.tOut === undefined
            ? <div className="ve-noteb"><span className="ve-notet">Whole video</span><span>{n.text}</span></div>
            : <button className="ve-noteb" title="Jump to this moment" onClick={() => jump(n)}><span className="ve-notet ve-num"><Icon name="play" size={11} />{clock(n.tOut)}</span><span>{n.text}</span></button>}
        </li>
      ))}
    </ul>
  );
}

function WhoApproves({ project, locked }: { project: Project; locked: boolean }) {
  const { approver } = project.approval;
  const via = project.approval.via ?? 'editor';
  const setName = (name: string) => apply(p => ({ ...p, approval: { ...p.approval, approver: name }, updatedAt: new Date().toISOString() }), undefined, undefined, 'approver');
  const setVia = (id: string, name: string) => via !== id && apply(p => ({ ...p, approval: { ...p.approval, via: id }, updatedAt: new Date().toISOString() }), `Asked: ${name.toLowerCase()}`);
  return (
    <div className="ve-sec">
      <div className="ve-lab" id="ve-ap-who">Who approves</div>
      <div className="ve-row ve-apwho">
        {approver.trim() ? <Face name={approver} /> : <span className="ve-face ve-face--in ve-face--none"><Icon name="person" size={16} /></span>}
        <input
          className="ve-in" value={approver} placeholder="Their name" aria-labelledby="ve-ap-who" disabled={locked}
          onChange={e => setName(e.target.value)} onBlur={e => e.target.value !== e.target.value.trim() && setName(e.target.value.trim())}
        />
        <div className="ve-chips" role="group" aria-label="Where they are asked">
          {APPROVAL_PLACES.map(pl => <button key={pl.id} className="ve-chip" aria-pressed={via === pl.id} disabled={locked} onClick={() => setVia(pl.id, pl.name)}>{pl.name}</button>)}
        </div>
      </div>
      {locked && <p className="ve-hs ve-ap-hint">Take the request back to change who is asked.</p>}
    </div>
  );
}

function WhatWasDone({ project }: { project: Project }) {
  const looks = useLibrary(s => s.looks);
  const open = (key: StepKey) => go({ name: 'editor', id: project.id, step: key });
  return (
    <div>
      <div className="ve-lab">What was done</div>
      <ul className="ve-done">
        {whatWasDone(project, { looks }).map(l => (
          <li key={l.key} title={l.by === 'you' ? 'Changed by you' : 'Done by the workflow'}>
            <span className="ve-st">{l.by === 'you' ? <YouFace small /> : <Icon name="tick" size={13} />}</span>
            <b>{STEP_NAMES[l.key]}</b><span>{l.text}</span>
            <button className="ve-link" aria-label={`Review ${STEP_NAMES[l.key]}`} onClick={() => open(l.key)}>Review</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ApprovalBench({ project }: { project: Project; step: StepView }) {
  const [busy, setBusy] = useState(false);
  useEffect(() => { void loadConnections(); }, []);
  const { approval } = project;
  const name = first(approval.approver);
  const who = name || 'the approver';
  const via = approval.via ?? 'editor';
  const now = new Date();
  const plan = postPlan(project, now);
  const where = postPlanWords(project, now);
  const at = plan[0]?.at ? new Date(plan[0].at) : null;
  const hasFile = !!(project.export.files?.[exportShape(project)] ?? project.export.file);
  const open = (key: StepKey) => go({ name: 'editor', id: project.id, step: key });
  const length = clock(projectDurations(project).out);

  const act = async (run: () => Promise<Project>, said: string | ((p: Project) => string), failed: string) => {
    setBusy(true);
    try {
      await saveNow();
      const next = await run();
      adoptServer(next);
      showToast(typeof said === 'string' ? said : said(next));
    } catch (err) {
      // The server's own sentence when it said no for a reason ("already posted"); otherwise it was not reached.
      showToast(saidBy(err) ?? `${failed} ${OFFLINE}`);
    } finally {
      setBusy(false);
    }
  };
  const place = APPROVAL_PLACES.find(p => p.id === via)?.name ?? 'That place';
  const send = () => act(
    () => api.sendForApproval(project.id, { approver: approval.approver.trim(), via }),
    next => (notDelivered(next) ? `Not sent to ${place}: it is not connected. Copy the link for ${who} below.`
      : via === 'editor' ? `The link for ${who} is ready` : name ? `Sent to ${name} for a yes` : 'Sent for a yes'),
    'The request could not be sent.',
  );
  const unsent = notDelivered(project);
  const takeBack = (said: string) => act(() => api.cancelApproval(project.id), said, 'That could not be taken back.');
  const copy = async () => {
    try { await navigator.clipboard.writeText(approvalLink(project)); showToast('Link copied'); }
    catch { showToast('The link could not be copied. Select it and copy it by hand.'); }
  };

  const state = approval.state;
  const posted = project.schedule.state === 'posted', postFailed = project.schedule.state === 'failed';
  const title = state === 'approved' ? (plan.length ? (posted ? 'Approved and posted' : 'Approved and scheduled') : 'Approved')
    : state === 'sent' ? `Waiting for ${name ? `${name}’s` : 'a'} yes`
    : state === 'changes-asked' ? `${name || 'The approver'} asked for changes`
    : name ? `Ask ${name} for a yes` : 'Ask for a yes';

  return (
    <div className="ve-b" data-b="approval" data-approval={state}>
      <div className="ve-bh">
        <div className="ve-eyebrow">Step 8 · Approval
          <span className="ve-who">
            {state === 'approved' ? <>{approval.approver.trim() ? <Face name={approval.approver} small /> : <WorkflowFace />}Approved{name ? ` by ${name}` : ''}</>
              : state === 'sent' ? <><Icon name="clock" size={14} />Waiting for {who}</>
              : <><YouFace small />Waiting for you</>}
          </span>
        </div>
        <h2 className="ve-h">{title}</h2>
        <p className="ve-hs">{state === 'approved' && at ? `${whenLong(at)}, on ${plan.map(p => p.channel).join(' and ')}.` : `Nothing goes out until ${name || 'someone'} says yes.`}</p>
      </div>
      <div className="ve-bb" aria-busy={busy}>
        <div className="ve-two ve-two--approval ve-sec">
          <div>
            {state === 'not-sent' && (
              <div className="ve-when">
                <Pill tone="orange" icon="dot">Needs you</Pill>
                <h4>{where ? `Posts to ${where}` : 'Nowhere to post yet'}</h4>
                <p>{!where ? 'You can ask for the yes now and pick a channel on the Schedule step.' : at ? `${whenLong(at)}, once ${who} approves.` : `It goes out the moment ${who} says yes.`}</p>
                <div className="ve-acts">
                  {hasFile
                    ? <button className="ve-btn ve-btn--ink ve-btn--l" disabled={busy} onClick={() => void send()}>Send for approval</button>
                    : <button className="ve-btn ve-btn--ink ve-btn--l" onClick={() => open('export')}>Make the video first</button>}
                  <span className="ve-hs ve-acts-s">{hasFile ? `${who === 'the approver' ? 'They see' : `${name} sees`} the finished video, ${length} long.` : `${who === 'the approver' ? 'They' : name} can only approve a finished video.`}</span>
                </div>
              </div>
            )}
            {state === 'sent' && (
              <div className="ve-when is-wait" data-delivery={via === 'editor' ? 'editor' : unsent ? 'none' : via}>
                {unsent ? <Pill tone="orange" icon="warn">Not sent to {place}</Pill> : <Pill icon="clock">Waiting for {who}</Pill>}
                <h4>{unsent ? `Give ${who} this link yourself` : via === 'editor' ? `The link was made at ${timeOf(approval.sentAt)}` : `Sent${name ? ` to ${name}` : ''} at ${timeOf(approval.sentAt)}`}</h4>
                <p>{unsent ? `${approval.delivery?.note ?? `${place} is not connected, so the request was not sent there.`} Nobody has been told yet.`
                  : via === 'editor' ? 'Give them this link. It opens the video and the two buttons, nothing else.'
                  : `${place} has the request. This link opens the same page.`}</p>
                <input className="ve-in ve-ap-link" readOnly value={approvalLink(project)} aria-label="Approval link" onFocus={e => e.target.select()} />
                <div className="ve-acts">
                  <button className="ve-btn ve-btn--ink ve-btn--l" onClick={() => void copy()}>Copy the link</button>
                  <a className="ve-btn ve-btn--l" href={approvalLink(project)} target="_blank" rel="noreferrer">Open the approval page</a>
                  <button className="ve-btn ve-btn--bare" disabled={busy} onClick={() => void takeBack('The request was taken back')}>Take it back</button>
                </div>
              </div>
            )}
            {state === 'changes-asked' && (
              <div className="ve-when">
                <Pill tone="orange" icon="dot">Needs you</Pill>
                <h4>{(approval.notes?.length ?? 0) === 1 ? '1 thing to change' : `${approval.notes?.length ?? 0} things to change`}</h4>
                <p>Click a note to jump to that moment. Make the changes, make the video again, then send it again.</p>
                <Notes project={project} notes={approval.notes ?? []} />
                <div className="ve-acts">
                  <button className="ve-btn ve-btn--ink ve-btn--l" disabled={busy} onClick={() => void send()}>Send again for approval</button>
                  <button className="ve-btn ve-btn--l" onClick={() => open('export')}>Go to Export</button>
                </div>
              </div>
            )}
            {state === 'approved' && (
              <div className={`ve-when${!plan.length || postFailed ? '' : posted ? ' is-yes' : ' is-ok'}`}>
                {!plan.length ? <Pill tone="orange" icon="dot">Needs you</Pill> : postFailed ? <Pill tone="red" icon="warn">Did not post</Pill> : posted ? <Pill tone="green" icon="tick">Posted</Pill> : <Pill tone="violet" icon="cal">Scheduled</Pill>}
                <h4>{!plan.length ? 'Approved, with nowhere to post yet' : postFailed ? 'A post did not go out' : at ? whenLong(at) : 'Approved'}</h4>
                <p>{!plan.length ? 'Pick a channel and it is scheduled at once.' : `${posted ? 'Posted to' : 'Posts to'} ${plan.map(p => p.channel).join(' and ')}. ${name || 'They'} approved it at ${timeOf(approval.at)}.`}</p>
                <div className="ve-acts">
                  <button className="ve-btn" onClick={() => open(!plan.length || postFailed ? 'schedule' : 'repurpose')}>{!plan.length ? 'Pick a channel' : postFailed ? 'See what happened' : 'Repurpose it'}</button>
                  {!posted && <button className="ve-btn ve-btn--bare" disabled={busy} onClick={() => void takeBack('The yes was taken back. Nothing will post.')}>Take back the yes</button>}
                </div>
              </div>
            )}
            <WhoApproves project={project} locked={state === 'sent' || state === 'approved'} />
            {via === 'slack' && (
              <div className="ve-sec">
                <div className="ve-lab ve-lab--row">What Slack will say in {APPROVAL_CHANNEL}<ConnectState place="slack" /></div>
                <SlackPicture project={project} />
              </div>
            )}
            {via === 'email' && <div className="ve-sec"><div className="ve-lab ve-lab--row">Asked by email<ConnectState place="email" /></div></div>}
          </div>
          <WhatWasDone project={project} />
        </div>
      </div>
    </div>
  );
}
