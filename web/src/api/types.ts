import type { Approval, ApprovalNote, Brand, DoneLine, Job, PlannedPost, Project, ProjectStatus, SavedLook, StepEvent, StepState, Workflow } from '@bmv/shared';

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
  workflowId?: string;
  /** A version made by Repurpose: the project it was made from, and the channel it is for. */
  parentId?: string;
  channel?: string;
  /** When it posts or posted (ISO), once it is scheduled. */
  postAt?: string | null;
}

/** What the approval page shows. It is all the approver's browser ever gets: never the whole project. */
export interface ApprovalView {
  projectId: string;
  title: string;
  approver: string;
  state: Approval['state'];
  /** The finished file, relative to the media folder. */
  video: string | null;
  poster?: string | null;
  /** "16:9" | "9:16" | "1:1" */
  aspect: string;
  /** Seconds, after cuts. */
  duration: number;
  done: DoneLine[];
  /** One line per channel. `connected` says whether that channel can post by itself yet. */
  posts: (PlannedPost & { connected?: boolean })[];
  notes: ApprovalNote[];
}

export interface NewNote { text: string; tOut?: number }

/** Which outside places are connected. Ids are the ones in `CONNECTIONS` (shared). */
export interface Connections { connections: { id: string; connected: boolean; account?: string }[] }

/** The link was wrong, or the request was taken back (HTTP 404). */
export class GoneError extends Error {
  constructor() { super('This request is not open any more'); this.name = 'GoneError'; }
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
  /** A step of a video that is editing itself. */
  onStep?(step: StepEvent): void;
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
  /** Makes the finished file for one shape. Without options, the shape and size kept in the project. */
  exportProject(id: string, opts?: { aspect?: string; height?: number }): Promise<{ job: Job }>;
  sendForApproval(id: string, body: { approver: string; via: string }): Promise<Project>;
  /** Takes the request, or the yes, back. */
  cancelApproval(id: string): Promise<Project>;
  getApproval(id: string, token: string): Promise<ApprovalView>;
  approve(id: string, token: string): Promise<ApprovalView>;
  askForChanges(id: string, token: string, notes: NewNote[]): Promise<ApprovalView>;
  getConnections(): Promise<Connections>;
  retryPost(id: string, channel: string): Promise<Project>;
  markPosted(id: string, channel: string): Promise<Project>;
  repurpose(id: string, body: { workflowId: string; channel: string }): Promise<Created>;
  getJob(id: string): Promise<Job>;
  getLibrary(): Promise<Library>;
  saveLibrary(library: Library): Promise<void>;
  /** Live job and project updates. Returns a function that stops listening. */
  events(handlers: ApiEvents): () => void;
  /** Address of a file in the media folder. */
  mediaUrl(path: string): string;
}
