import { useEffect, useMemo, useState } from 'react';
import { firstReviewStep, repurposeTargets, repurposeUses, scheduleChannels, siblingsOf, stepOf, versionRoot, workflowLine, REPURPOSE_CHANNELS, type Project, type Workflow } from '@bmv/shared';
import { api, type ProjectSummary } from '../../api';
import { Icon } from '../../components/Icon';
import { Pill } from '../../components/parts';
import { STATUS } from '../../home/status';
import type { StepView } from '../../lib/steps';
import { thumbStyle } from '../../lib/thumb';
import { saveNow } from '../../state/autosave';
import { refreshProjects, useHome } from '../../state/home';
import { useJobs } from '../../state/jobs';
import { useLibrary } from '../../state/library';
import { go } from '../../state/router';
import { showToast } from '../../state/toast';

/** The workflow that makes a channel's version: the one this video's workflow names, else one called like the channel, else the first other one. */
function workflowFor(channel: string, own: Workflow | undefined, all: Workflow[]): Workflow | undefined {
  const step = own && stepOf(own, 'repurpose');
  const named = step && all.find(w => w.id === repurposeUses(step.choice, channel) && w.id !== own?.id);
  const word = channel.split(/\s+/)[0]!.toLowerCase();
  return named ?? all.find(w => w.id !== own?.id && w.name.toLowerCase().includes(word)) ?? all.find(w => w.id !== own?.id);
}

export function RepurposeBench({ project, step }: { project: Project; step: StepView }) {
  const workflows = useLibrary(s => s.workflows);
  const looks = useLibrary(s => s.looks);
  const all = useHome(s => s.projects);
  const failed = useHome(s => s.failed);
  const tick = useJobs(s => s.projectTick);
  useEffect(() => { void refreshProjects(); }, [tick]);

  const own = workflows.find(w => w.id === project.workflowId);
  const siblings = useMemo(() => siblingsOf(all ?? [], project), [all, project]);
  const made = (channel: string): ProjectSummary | undefined => siblings.find(sib => sib.channel === channel);
  // Channels to offer: the usual ones and whatever this video's workflow names, without the ones this version already goes to.
  const targets = own ? repurposeTargets(stepOf(own, 'repurpose')?.choice ?? {}) : [];
  const here = new Set([project.channel, ...scheduleChannels(project.schedule)].filter(Boolean));
  const channels = [...new Set([...targets, ...REPURPOSE_CHANNELS])].filter(c => !here.has(c));
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [use, setUse] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const isPicked = (c: string) => picked[c] ?? targets.includes(c);
  const uses = (c: string) => workflows.find(w => w.id === use[c]) ?? workflowFor(c, own, workflows);
  const toMake = channels.filter(c => !made(c) && isPicked(c) && uses(c));
  const approved = project.approval.state === 'approved';
  const original = project.parentId ? siblings.find(sib => sib.id === versionRoot(project)) : undefined;

  const make = async () => {
    setBusy(true);
    let count = 0;
    try {
      await saveNow();
      for (const channel of toMake) { await api.repurpose(project.id, { workflowId: uses(channel)!.id, channel }); count++; }
    } catch {
      showToast(count ? `${count} made. The others could not be started. Check that the editor is running, then try again.` : 'The new versions could not be started. Check that the editor is running, then try again.');
    } finally {
      if (count === toMake.length) showToast(count === 1 ? '1 new version is editing itself' : `${count} new versions are editing themselves`);
      await refreshProjects();
      setBusy(false);
    }
  };

  const anyMade = channels.some(c => made(c));
  return (
    <div className="ve-b" data-b="repurpose">
      <div className="ve-bh">
        <div className="ve-eyebrow">Step 10 · Repurpose {step.state === 'done' && <span className="ve-who"><Icon name="tick" size={14} />{step.summary} made</span>}</div>
        <h2 className="ve-h">Use it on another channel</h2>
        <p className="ve-hs">Pick a channel. That channel’s own workflow edits a new version from the same recording.</p>
      </div>
      <div className="ve-bb">
        {all === null && !failed && <p className="ve-hs ve-sec">Looking for other versions</p>}
        {all === null && failed && (
          <div className="ve-sec ve-opt"><div><b>The other versions could not be read</b><small>Check that the editor is running, then look again.</small></div><span className="ve-sp" /><button className="ve-btn ve-btn--s" onClick={() => void refreshProjects()}>Look again</button></div>
        )}
        {all !== null && (
          <>
            {original && (
              <div className="ve-sec ve-opt" data-original>
                <span className="ve-opt-ic ve-opt-ic--blue"><Icon name="film" size={18} /></span>
                <div><b>This is the {project.channel} version</b><small>Made from “{original.title}”. Both use the same recording.</small></div>
                <span className="ve-sp" />
                <Pill tone={STATUS[original.status].tone} icon={STATUS[original.status].icon}>{STATUS[original.status].text}</Pill>
                <button className="ve-btn ve-btn--s" onClick={() => go({ name: 'editor', id: original.id, step: firstReviewStep(original.steps, original.status) })}>Open the original</button>
              </div>
            )}
            <div className="ve-rep ve-sec">
              {channels.map(channel => {
                const version = made(channel);
                const workflow = uses(channel);
                const on = !!version || isPicked(channel);
                return (
                  <div className={`ve-repc${on ? ' is-on' : ''}`} key={channel} data-channel={channel}>
                    <span className="ve-shot ve-shot--pic"><i style={thumbStyle(project.media)} /></span>
                    <span className="ve-repc-t">
                      {version
                        ? <b>{channel}</b>
                        : <button className="ve-repc-pick" aria-pressed={on} disabled={busy || !workflow} onClick={() => setPicked(p => ({ ...p, [channel]: !on }))}><b>{channel}</b></button>}
                      <small>{workflow ? `Runs the ${workflow.name} workflow: ${workflowLine(workflow, { looks })}` : 'Save a second workflow first, so this channel has its own.'}</small>
                      <span className="ve-repc-m">
                        {version
                          ? <>
                              <Pill tone={STATUS[version.status].tone} icon={STATUS[version.status].icon}>{STATUS[version.status].text}</Pill>
                              <button className="ve-btn ve-btn--s" aria-label={`Open the ${channel} version`} onClick={() => go({ name: 'editor', id: version.id, step: firstReviewStep(version.steps, version.status) })}>Open<Icon name="arrow" size={13} /></button>
                            </>
                          : <>
                              {on ? <Pill tone="green" icon="tick">Picked</Pill> : <Pill>Not picked</Pill>}
                              {workflows.length > 2 && (
                                <select className="ve-in ve-in--s" aria-label={`Workflow for ${channel}`} value={workflow?.id ?? ''} disabled={busy} onChange={e => setUse(u => ({ ...u, [channel]: e.target.value }))}>
                                  {workflows.filter(w => w.id !== own?.id).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                                </select>
                              )}
                            </>}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="ve-acts">
              {toMake.length > 0
                ? <button className={`ve-btn${approved ? ' ve-btn--ink' : ''}`} disabled={busy} onClick={() => void make()}>{busy ? 'Starting' : `Make ${toMake.length} version${toMake.length === 1 ? '' : 's'}`}</button>
                : !anyMade && <button className="ve-btn" disabled>Pick a channel</button>}
              <span className="ve-hs ve-acts-s">{anyMade ? 'Each version is its own video with its own steps. Each one comes back to you for a yes.' : 'Each one comes back to you for a yes.'}</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
