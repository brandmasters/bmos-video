import path from 'node:path';
import type { Job, Media, Project, Workflow } from '@bmv/shared';
import { mediaPath, projectDir } from '../config';
import { PlainError } from '../errors';
import { makeProxy, makeThumbs, makeWaveform } from '../media/derive';
import { probe, probeSource } from '../media/probe';
import { POSTER, failed, readProject, updateProject, writeProject } from '../store/projects';
import { listen } from './listen';
import { readLibrary } from '../store/library';
import { startWorkflow, stepsAtStart } from '../workflow/run';
import { enqueue, type Report } from './queue';

/** Runs one step; a failure that was not written for people gets these plain words instead. */
async function step<T>(words: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    throw err instanceof PlainError ? err : new PlainError(words, 500, { cause: err });
  }
}

async function run(id: string, sourceName: string, originalName: string, report: Report): Promise<void> {
  const dir = projectDir(id);
  const source = path.join(dir, sourceName);
  const file = (name: string) => path.join(dir, name);

  report(0.01, 'Reading the video');
  const { info, hdr, matrix } = await probeSource(source);


  report(0.03, 'Making a light copy');
  await step('A light copy of this video could not be made. The file may be damaged.', () =>
    makeProxy(source, file('proxy.mp4'), info, f => report(0.03 + f * 0.47), hdr, matrix));

  // Some files say they are longer than they are (seen: a second too long). The light copy holds what is really there,
  // and it is what the browser plays, so its length is the video's length.
  const real = await step('A light copy of this video could not be made. The file may be damaged.', () => probe(file('proxy.mp4')));
  if (Math.abs(real.duration - info.duration) > 0.05) info.duration = real.duration;

  report(0.5, 'Drawing the sound');
  await step('The sound of this video could not be read.', () => makeWaveform(source, file('waveform.json'), info.hasAudio));

  report(0.55, 'Making small pictures for the timeline');
  const thumbs = await step('Pictures for the timeline could not be made.', () => makeThumbs(file('proxy.mp4'), file('thumbs.jpg'), file(POSTER), info));

  const media: Media = {
    id: `m_${id}`, name: originalName, file: mediaPath(id, sourceName), proxy: mediaPath(id, 'proxy.mp4'),
    waveform: mediaPath(id, 'waveform.json'), thumbs: mediaPath(id, 'thumbs.jpg'), ...thumbs, ...info,
  };
  // From here the video can be opened and played, whatever happens to the speech step.
  await updateProject(id, p => ({ ...p, media }));

  // A video added with a workflow goes straight on to edit itself: the workflow takes its turn in the line of jobs.
  const workflow = await workflowOf(id);
  await listen(id, media, (f, label) => report(0.6 + f * 0.4, label), workflow ? 'editing-itself' : 'needs-you', workflow ? stepsAtStart(workflow) : undefined);
  if (workflow) startWorkflow(id);
}

/** The video's workflow when it is one the library still has. */
async function workflowOf(id: string): Promise<Workflow | null> {
  const { workflowId } = await readProject(id);
  if (!workflowId) return null;
  return (await readLibrary()).workflows.find(w => w.id === workflowId) ?? null;
}

const markFailed = (id: string) => async (message: string): Promise<void> => {
  await writeProject(failed(await readProject(id), message));
};

/** Starts the import of an uploaded file that already sits in the project's folder. */
export function startImport(project: Project, sourceName: string, originalName: string): Job {
  return enqueue(project.id, 'import', 'Waiting its turn', report => run(project.id, sourceName, originalName, report), markFailed(project.id));
}

/** Speech-to-text again, on a video that is already in. */
export function startTranscribe(project: Project): Job {
  const media = project.media;
  if (!media) throw new PlainError('This video has not finished coming in yet.', 409);
  return enqueue(project.id, 'transcribe', 'Waiting its turn', async report => { await listen(project.id, media, report); }, markFailed(project.id));
}

