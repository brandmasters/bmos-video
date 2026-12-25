import { useEffect, useState } from 'react';
import {
  draftPostText, exportShape, plannedTime, postPlan, postText, scheduleChannels, whenDay, whenLong, POST_CHANNELS, WEEK_DAYS,
  type PlannedPost, type Project, type Schedule,
} from '@bmv/shared';
import { api, saidBy } from '../../api';
import { ConnectNeeds, ConnectState } from '../../components/Connect';
import { Icon } from '../../components/Icon';
import { Pill, Switch } from '../../components/parts';
import type { StepView } from '../../lib/steps';
import { isConnected, loadConnections, useConnections } from '../../state/connections';
import { saveNow } from '../../state/autosave';
import { adoptServer, apply } from '../../state/editor';
import { go } from '../../state/router';
import { showToast } from '../../state/toast';

const OFFLINE = 'Check that the editor is running, then try again.';
const edit = (patch: Partial<Schedule>, say?: string, run?: string) =>
  apply(p => ({ ...p, schedule: { ...p.schedule, ...patch }, updatedAt: new Date().toISOString() }), say, 'schedule', run);

/** One line of "what goes where": the channel, when, how it stands, and for a post that did not go out, the reason and the one button that puts it right. */
function PostRow({ project, post }: { project: Project; post: PlannedPost }) {
  const connected = useConnections(s => s.connected);
  const [busy, setBusy] = useState(false);
  const [explain, setExplain] = useState(false);
  const linked = isConnected(connected, post.channel);
  const at = post.at ? new Date(post.at) : null;
  const act = async (run: () => Promise<Project>, said: string) => {
    setBusy(true);
    try { await saveNow(); adoptServer(await run()); showToast(said); }
    catch (err) { showToast(saidBy(err) ?? `That did not work. ${OFFLINE}`); }
    finally { setBusy(false); }
  };
  const when = post.state === 'posted' ? (at ? `Posted ${whenLong(at)}` : 'Posted')
    : post.state === 'waiting' ? (at ? `${whenLong(at)}, once it is approved` : 'As soon as it is approved')
    : at ? whenLong(at) : 'As soon as it can';
  return (
    <li className="ve-post" data-channel={post.channel} data-state={post.state}>
      <b>{post.channel}</b>
      <span className="ve-post-w ve-num">{when}</span>
      {post.state === 'waiting' && <Pill icon="clock">Waiting for the yes</Pill>}
      {post.state === 'scheduled' && <Pill tone="violet" icon="cal">Scheduled</Pill>}
      {post.state === 'posted' && <Pill tone="green" icon="tick">Posted</Pill>}
      {post.state === 'failed' && <Pill tone="red" icon="warn">Did not post</Pill>}
      {post.state === 'posted' && post.url && <a className="ve-link" href={post.url} target="_blank" rel="noreferrer">See the post</a>}
      {post.state === 'failed' && (
        <p className="ve-post-n ve-post-n--bad">
          <span>{post.error || 'The post did not go out.'} Nothing was posted.</span>
          {post.fix === 'export' && <button className="ve-btn ve-btn--s" onClick={() => go({ name: 'editor', id: project.id, step: 'export' })}>Make the video again</button>}
          {post.fix === 'connect' && <button className="ve-btn ve-btn--s" aria-expanded={explain} onClick={() => setExplain(x => !x)}>What connecting needs</button>}
          {(!post.fix || post.fix === 'retry') && <button className="ve-btn ve-btn--s" disabled={busy} onClick={() => void act(() => api.retryPost(project.id, post.channel), `${post.channel} will be tried again`)}>Try again</button>}
        </p>
      )}
      {post.state === 'failed' && post.fix === 'connect' && explain && <p className="ve-post-n"><ConnectNeeds place={post.channel} /></p>}
      {post.state === 'scheduled' && connected !== null && !linked && (
        <p className="ve-post-n">
          <span>{post.channel} is not connected yet, so this waits here. Download the video on the Export step and post it by hand, then say so.</span>
          <button className="ve-btn ve-btn--s" disabled={busy} onClick={() => void act(() => api.markPosted(project.id, post.channel), `Marked as posted to ${post.channel}`)}>I posted it myself</button>
        </p>
      )}
    </li>
  );
}

function PostWords({ project }: { project: Project }) {
  const words = postText(project);
  const draft = draftPostText(project);
  const typed = project.schedule.title !== undefined || project.schedule.description !== undefined;
  const own = typed && (words.title !== draft.title || words.description !== draft.description);
  return (
    <div className="ve-sec">
      <div className="ve-lab ve-lab--row">
        Post text, written from the video
        {own && <button className="ve-link" onClick={() => edit({ title: undefined, description: undefined }, 'Post text written again from the video')}>Write it again from the video</button>}
      </div>
      <input className="ve-in ve-post-title" value={words.title} placeholder="Title" aria-label="Post title" onChange={e => edit({ title: e.target.value }, undefined, 'post-title')} />
      <textarea className="ve-in ve-post-desc" rows={4} value={words.description} placeholder="Description" aria-label="Post description" onChange={e => edit({ description: e.target.value }, undefined, 'post-description')} />
    </div>
  );
}

export function ScheduleBench({ project, step }: { project: Project; step: StepView }) {
  useEffect(() => { void loadConnections(); }, []);
  const s = project.schedule;
  const now = new Date();
  const picked = scheduleChannels(s);
  const plan = postPlan(project, now);
  const weekly = s.when === 'weekly';
  const planned = plannedTime(s, now);
  const at = s.state !== 'none' && s.at ? new Date(s.at) : planned;
  const approved = project.approval.state === 'approved';
  const hasFile = !!(project.export.files?.[exportShape(project)] ?? project.export.file);
  const every = [...new Set([...POST_CHANNELS, ...picked])];
  const owner = project.approval.approver.trim().split(/\s+/)[0] || 'the owner';

  const toggle = (channel: string, on: boolean) => {
    const next = on ? [...picked, channel] : picked.filter(c => c !== channel);
    edit({ channels: next, channel: next[0] ?? '' }, on ? `Posts to ${channel}` : `No longer posts to ${channel}`);
  };

  const title = s.state === 'posted' ? 'Posted'
    : s.state === 'failed' ? 'A post did not go out'
    : s.state === 'scheduled' ? (at ? `Scheduled for ${whenDay(at)}` : 'Scheduled')
    : !picked.length ? 'Pick where it posts'
    : planned ? `Posts ${whenDay(planned)}` : 'Posts as soon as it is approved';
  const line = s.state === 'posted' ? `It went out to ${picked.join(' and ')}.`
    : s.state === 'failed' ? 'The reason is below, with the button that puts it right.'
    : s.state === 'scheduled' ? `${at ? `${whenLong(at)}, on` : 'On'} ${picked.join(' and ')}.`
    : approved ? 'It is approved. Pick a channel and it is scheduled at once.'
    : 'Waiting for the yes. It is scheduled the moment it is approved.';

  return (
    <div className="ve-b" data-b="schedule" data-schedule={s.state}>
      <div className="ve-bh">
        <div className="ve-eyebrow">Step 9 · Schedule
          {step.state === 'sched' && <span className="ve-who"><Icon name="cal" size={14} />Scheduled</span>}
          {step.state === 'failed' && <span className="ve-who"><Icon name="warn" size={14} />Needs you</span>}
        </div>
        <h2 className="ve-h">{title}</h2>
        <p className="ve-hs">{line}</p>
      </div>
      <div className="ve-bb">
        <div className="ve-two ve-two--schedule ve-sec">
          <div>
            <div className="ve-lab">Posts to</div>
            {every.map(channel => (
              <div className="ve-opt ve-chan" key={channel} data-channel={channel}>
                <Switch on={picked.includes(channel)} label={`Post to ${channel}`} onChange={on => toggle(channel, on)} disabled={s.state === 'posted'} />
                <b>{channel}</b>
                <span className="ve-sp" />
                <ConnectState place={channel} />
              </div>
            ))}
          </div>
          <div>
            <div className="ve-lab" id="ve-sch-when">Day and time</div>
            <div className="ve-chips" role="group" aria-labelledby="ve-sch-when">
              <button className="ve-chip" aria-pressed={!weekly} onClick={() => weekly && edit({ when: 'approved' }, 'Posts as soon as it is approved')}>As soon as approved</button>
              <button className="ve-chip" aria-pressed={weekly} onClick={() => !weekly && edit({ when: 'weekly', day: s.day ?? 'tue', time: s.time ?? '09:00' }, 'Posts on a set day')}>On a set day</button>
            </div>
            {weekly && (
              <div className="ve-row ve-wfday ve-sch-day">
                <div className="ve-chips" role="group" aria-label="Day">
                  {WEEK_DAYS.map(d => <button key={d.id} className="ve-chip ve-chip--day" aria-pressed={(s.day ?? 'tue') === d.id} aria-label={d.name} title={d.name} onClick={() => edit({ day: d.id }, `Posts on ${d.name}`)}>{d.name.slice(0, 3)}</button>)}
                </div>
                <input className="ve-in ve-num" type="time" value={s.time ?? '09:00'} aria-label="Time" onChange={e => e.target.value && edit({ time: e.target.value }, undefined, 'post-time')} />
              </div>
            )}
          </div>
        </div>
        <div className="ve-sec">
          <div className="ve-lab">What goes where</div>
          {plan.length
            ? <ul className="ve-posts">{plan.map(post => <PostRow key={post.channel} project={project} post={post} />)}</ul>
            : <p className="ve-hs ve-posts-none">Nothing yet. Switch on a channel above.</p>}
          {!hasFile && plan.length > 0 && <p className="ve-hs ve-ap-hint"><Icon name="warn" size={14} />The finished video is not made yet. <button className="ve-link" onClick={() => go({ name: 'editor', id: project.id, step: 'export' })}>Go to Export</button></p>}
        </div>
        <PostWords project={project} />
        <p className="ve-hs ve-ap-hint">Once Slack is connected, {owner} gets one note when it is scheduled: “Your video is scheduled.”</p>
      </div>
    </div>
  );
}
