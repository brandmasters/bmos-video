import type { Brand, Job, Project, ProjectStatus, SavedLook, StepState, Workflow } from '@bmv/shared';

/** One row of `GET /api/projects`. */
export interface ProjectSummary {
  id: string;
  title: string;
  status: ProjectStatus;
  duration: number;
  updatedAt: string;
  /** Picture for the card, relative to the media folder. */
  thumb?: string | null;
  steps: StepState[];
}

export interface Health { ok: boolean; version: string; ffmpeg: boolean | string; engine: string }
/** `brand` is the team's brand kit (the logo, as a data URL). Older servers leave it out. */
export interface Library { workflows: Workflow[]; looks: SavedLook[]; brand?: Brand }
export interface Created { project: Project; job?: Job }

export interface Upload {
  done: Promise<Created>;
  cancel(): void;
}

export interface ApiEvents {
  onJob(job: Job): void;
  onProject(project: { id: string }): void;
}

/** The server said its copy is newer than the one we tried to save (HTTP 409). */
export class ConflictError extends Error {
  constructor() { super('The server has a newer copy'); this.name = 'ConflictError'; }
}

/** Everything the web app asks of the server. Follows the table in docs/ARCHITECTURE.md. */
export interface Api {
  health(): Promise<Health>;
  listProjects(): Promise<ProjectSummary[]>;
  upload(file: File, opts: { title?: string; workflowId?: string }, onProgress: (fraction: number) => void): Upload;
  createSample(): Promise<Created>;
  getProject(id: string): Promise<Project>;
  saveProject(project: Project): Promise<void>;
  deleteProject(id: string, opts?: { keepalive?: boolean }): Promise<void>;
  transcribe(id: string): Promise<{ job: Job }>;
  exportProject(id: string): Promise<{ job: Job }>;
  getJob(id: string): Promise<Job>;
  getLibrary(): Promise<Library>;
  saveLibrary(library: Library): Promise<void>;
  /** Live job and project updates. Returns a function that stops listening. */
  events(handlers: ApiEvents): () => void;
  /** Address of a file in the media folder. */
  mediaUrl(path: string): string;
}
