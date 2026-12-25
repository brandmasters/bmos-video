import type { Project, SavedLook, StepState, Workflow } from './model';
import { STEP_KEYS } from './model';

export const BUILT_IN_LOOKS: SavedLook[] = [
  { id: 'clean-daylight', name: 'Clean daylight', by: 'Built in', warmth: -0.05, contrast: 0.08, saturation: 0.05, tint: 0, fade: 0, builtIn: true },
  { id: 'warm-studio', name: 'Warm studio', by: 'Built in', warmth: 0.25, contrast: 0.1, saturation: 0.1, tint: 0.03, fade: 0, builtIn: true },
  { id: 'soft-film', name: 'Soft film', by: 'Built in', warmth: 0.1, contrast: -0.1, saturation: -0.2, tint: 0.02, fade: 0.25, builtIn: true },
  { id: 'cool-boardroom', name: 'Cool boardroom', by: 'Built in', warmth: -0.25, contrast: 0.15, saturation: -0.1, tint: -0.03, fade: 0, builtIn: true },
];

export const STEP_NAMES: Record<(typeof STEP_KEYS)[number], string> = {
  cut: 'Cut', voice: 'Voice', colour: 'Colour', graphics: 'Graphics', captions: 'Captions',
  music: 'Music', export: 'Export', approval: 'Approval', schedule: 'Schedule', repurpose: 'Repurpose',
};

export function defaultSteps(): StepState[] {
  return STEP_KEYS.map(key => ({ key, status: 'waiting', summary: '' }));
}

export function emptyProject(id: string, title: string): Project {
  const now = new Date().toISOString();
  return {
    version: 1, id, title, createdAt: now, updatedAt: now, status: 'importing',
    speaker: { name: 'Speaker' },
    media: null, transcript: null, cuts: [], takeGroups: [],
    voice: { clean: false },
    look: { correct: false, lookId: 'none', strength: 1, warmth: 0, contrast: 0, saturation: 0 },
    captions: { on: false, style: 'clean-line', language: 'source', lines: [] },
    graphics: [], audio: [],
    export: { aspect: 'source', height: 1080 },
    approval: { approver: '', state: 'not-sent' },
    schedule: { channel: '', state: 'none' },
    steps: defaultSteps(),
  };
}

export function defaultWorkflows(): Workflow[] {
  const mk = (id: string, name: string, look: string, style: string, music: string, aspect: string, channel: string, usedOn: number): Workflow => ({
    id, name, usedOn,
    steps: [
      { key: 'cut', on: true, choice: { fillers: true, silences: true, silenceOver: 1, retakes: true } },
      { key: 'voice', on: true, choice: { clean: 'light' } },
      { key: 'colour', on: true, choice: { correct: true, look } },
      { key: 'graphics', on: true, choice: { intro: true, title: true, logo: true } },
      { key: 'captions', on: true, choice: { style, language: 'en' } },
      { key: 'music', on: true, choice: { style: music, duck: true, sfx: true } },
      { key: 'export', on: true, choice: { aspect, height: 1080 } },
      { key: 'approval', on: true, choice: { approver: '', via: 'slack' } },
      { key: 'schedule', on: true, choice: { channel, when: 'next-slot' } },
      { key: 'repurpose', on: true, choice: { targets: '' } },
    ],
  });
  return [
    mk('wf-linkedin', 'LinkedIn talking head', 'warm-studio', 'clean-line', 'Warm, light', '16:9', 'LinkedIn', 0),
    mk('wf-youtube', 'YouTube long form', 'clean-daylight', 'clean-line', 'Calm, steady', '16:9', 'YouTube', 0),
    mk('wf-reels', 'Reels 9:16', 'warm-studio', 'bold-pop', 'Bright, quick', '9:16', 'Instagram', 0),
  ];
}
