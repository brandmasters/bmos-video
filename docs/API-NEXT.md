# What the web app needs next from the server

The web app's Export shapes, Approval, Schedule, Repurpose and live Home cards are built and checked against a mock
(`web/src/api/mock/mockApi.ts`). This page is the contract that mock follows. The real client
(`web/src/api/http.ts`) already calls exactly these routes, so the screens work as soon as the server answers them.

All types named here are in `shared/src/model.ts` and `shared/src/publish.ts`. All pure rules the server needs are in
`shared/src/publish.ts` and have tests: use them, do not write them again.

Bodies are JSON. Errors are a status of 400 or above with `{ "error": "plain sentence" }`.

## 1. Who owns which part of the document

The browser saves the whole `Project` with `PUT /api/projects/:id`. Some parts belong to the server alone.
On PUT the server keeps its own value for these and ignores what the browser sent
(`withServerParts(incoming, stored)` does exactly this):

- `media`, `status`, `parentId`, `channel`
- `export.file`, `export.renderedAt`, `export.files`
- `approval.state`, `approval.token`, `approval.sentAt`, `approval.at`, `approval.notes`, `approval.note`
- `schedule.state`, `schedule.at`, `schedule.posts`
- the `steps` entries for `export`, `approval`, `schedule`, `repurpose`

Everything else is the user's: `approval.approver`, `approval.via`, `schedule.channels`, `schedule.when`, `schedule.day`,
`schedule.time`, `schedule.title`, `schedule.description`, `export.aspect`, `export.height`, `export.cropX`,
`export.cropY`, `export.followFace`, and all the editing.

Whenever the server changes one of its parts it sends `event: project` with `{ "id": "<projectId>" }` on
`GET /api/events`. The editor then reads the project again and takes the server's parts without touching the user's edits.

## 2. New fields (all optional, old projects stay valid)

| Field | Meaning |
|---|---|
| `export.cropX`, `export.cropY` | 0..1, where the kept part sits inside the recording, for shapes that crop it. 0.5 is the middle. Missing means 0.5. |
| `export.followFace` | The "Keep the face centred" switch. For now on means "use the middle" (`exportCrop` returns the middle crop). When face tracking exists it replaces that rule; the field does not change. |
| `export.files` | One finished file per shape: `{ "16:9": { file, renderedAt, height }, "9:16": … }`. `export.file` stays, as the newest one. |
| `approval.via` | `"editor" \| "slack" \| "email"`. |
| `approval.token`, `approval.sentAt` | The open request. A new token on every send. |
| `approval.notes` | `ApprovalNote[]`: `{ id, text, tOut? }`. `tOut` is seconds in the finished video. |
| `schedule.channels` | The places to post to. Missing means `[schedule.channel]`. |
| `schedule.when`, `.day`, `.time` | `"approved"` or `"weekly"` with a day (`mon`…`sun`) and `HH:MM`. |
| `schedule.title`, `.description` | Post text. Missing means the draft (`draftPostText`: first sentence, first paragraph). |
| `schedule.posts` | `SchedulePost[]`: `{ channel, state: "scheduled" \| "posted" \| "failed", at?, error?, fix?, url? }`. |
| `project.parentId`, `project.channel` | Set on a version made by Repurpose: the original's id and the channel it is for. |
| `job.aspect` | Which shape an export job is making. |

`ProjectSummary` (the list on Home) gains `workflowId`, `parentId`, `channel` and `postAt`
(the planned time while scheduled; the time the last post went out once posted).

## 3. Export one shape

`POST /api/projects/:id/export`

Request: `{ "aspect"?: "16:9" | "9:16" | "1:1", "height"?: 720 | 1080 | 2160 }`. Missing values come from `project.export`.

Response: `{ "job": Job }` with `job.kind = "export"` and `job.aspect` set. Progress goes out as `event: job`, as today.

What to render:

- Size: `exportSize(media, aspect, height)`. `height` is the short side. Refuse (400) a size `exportSizeAllowed` refuses.
- Crop: `exportCrop(project, aspect)` gives `{ x, y, w, h }` in source pixels.
- Captions and graphics are laid out for the shape, not scaled with the crop. The browser draws them with a scale of
  1 (wide), 1.35 (square), 1.85 (tall) on sizes relative to the frame width, and the caption line sits 7%, 9% and 15%
  above the bottom. See `--k` in `web/src/graphics/templates.css` and `.ve-frame[data-shape]` in `web/src/styles/publish.css`.

When done: write `export.files[aspect] = { file, renderedAt, height }`, set `export.file` and `export.renderedAt` to the
same file, set the `export` step to `done`, send `event: project`. Other shapes' files stay.

## 4. Approval

### Send

`POST /api/projects/:id/approval/send`

Request: `{ "approver": "Emma Clarke", "via": "editor" | "slack" | "email" }`

Response: the `Project`, with `approval = { approver, via, state: "sent", token: <new>, sentAt, at }`, `status: "needs-you"`,
the `approval` step `working` with summary `Sent`. Earlier notes are dropped. 400 when there is no finished file for the
project's shape.

If Slack or email is connected, the server also delivers the message below. If not, it delivers nothing and says
nothing: the editor shows the link for the user to pass on.

### Take it back

`POST /api/projects/:id/approval/cancel` → `Project` with `approval.state: "not-sent"`, no token, `schedule.state: "none"`,
no posts, `status: "needs-you"`. Works from `sent`, `approved` (nothing posted yet) and `changes-asked`.

### The approver's page

The page lives at `#/approve/<projectId>/<token>`. The token is the only key: these three routes need no sign-in and
must give away nothing else.

`GET /api/approvals/:projectId/:token` → `ApprovalView`

```ts
{
  projectId, title, approver,
  state: "sent" | "approved" | "changes-asked",
  video: string | null,        // the finished file, relative to the media folder
  poster?: string | null,
  aspect: "16:9" | "9:16" | "1:1",
  duration: number,            // seconds, after cuts
  done: DoneLine[],            // whatWasDone(project, { looks })
  posts: (PlannedPost & { connected?: boolean })[],   // postPlan(project, now)
  notes: ApprovalNote[]
}
```

404 when the project does not exist, the token is not the current one, or the request was taken back. The page then says
"This request is not open any more".

`POST /api/approvals/:projectId/:token/approve` → `ApprovalView`

Sets `approval.state: "approved"`, `approval.at`, the `approval` step `done` (`Approved`), then plans the posts (section 5).
Approving twice is fine and changes nothing.

`POST /api/approvals/:projectId/:token/changes`

Request: `{ "notes": [{ "text": "make the title bigger", "tOut"?: 3.2 }] }` (at least one note with text; 400 otherwise).

Response: `ApprovalView` with `state: "changes-asked"`. Sets `approval.notes` (the server gives each an `id`),
`status: "needs-you"`, the `approval` step `needs-you` (`Changes asked`). Only an open request (`sent`) can be
answered; answering one that is already answered changes nothing and returns it as it is. The token stays valid for
reading until the next send.

All three send `event: project`.

### The Slack message

`approvalMessage(project, now)` is the message, and the editor shows a picture of exactly that:

```ts
{
  channel: "#video-approvals",
  from: "Brandmasters Video",
  text: "Emma, a video is ready for your yes.",
  title: "why nobody replies",                 // attachment title
  detail: "0:30 · posts to LinkedIn, Tuesday 9:00",
  actions: ["Approve", "Ask for changes"]      // both are links to the approval page
}
```

The attachment's picture is the video's poster. Email uses the same text, title, detail and link.

## 5. Schedule

There is no "schedule" call. The plan follows from the document:

- **On approve:** one post per `scheduleChannels(schedule)`, each `{ channel, state: "scheduled", at }` where `at` is
  `plannedTime(schedule, now)` (`when: "approved"` means now). `schedule.at` is that time.
- **On PUT while approved:** if `channels`, `when`, `day` or `time` changed, plan again. Posts already `posted` or
  `failed` stay as they are; a channel that was removed loses its `scheduled` post.
- **Rolling up:** any post `failed` → `schedule.state: "failed"`, `status: "needs-you"`, step `failed` (`Did not post`).
  All `posted` → `schedule.state: "posted"`, `status: "posted"`, step `done` (`Posted`). Otherwise `scheduled`,
  `status: "scheduled"`, step `done` (`Scheduled`). No channels at all → `schedule.state: "none"`, `status: "needs-you"`.
- **When a post's time comes:** connected channel → post it, set `state: "posted"`, `at` to the real time, `url` if the
  channel gives one. Not connected → leave it `scheduled`. The screen already says "LinkedIn is not connected yet, so
  this waits here". Never mark a post `posted` that did not go out.
- **A real failed attempt** sets `state: "failed"`, `error` (one plain sentence, shown as written, followed by
  "Nothing was posted.") and `fix`, which picks the one button: `"retry"` (Try again), `"export"` (Make the video again),
  `"connect"` (What connecting needs).

`POST /api/projects/:id/schedule/retry` with `{ "channel": "LinkedIn" }` → `Project`. Puts that post back to `scheduled`
and tries again when due (at once if its time has passed).

`POST /api/projects/:id/schedule/posted` with `{ "channel": "LinkedIn" }` → `Project`. The user posted it by hand: that
post becomes `posted` with `at: now`.

`GET /api/connections` → `{ "connections": [{ "id": "LinkedIn", "connected": false, "account"?: "Emma Clarke" }] }`

Ids are the ones in `CONNECTIONS` (`LinkedIn`, `Instagram`, `YouTube`, `slack`, `email`); `connectionFor(channel)` maps a
channel name to one. The web app has no way to connect anything yet: its "Connect" button only says what connecting will
need. A connect flow is a later page of this document.

## 6. Repurpose

`POST /api/projects/:id/repurpose`

Request: `{ "workflowId": "wf-reels", "channel": "Reels 9:16" }`

Response: `{ "project": Project }`, a new project that:

- shares the original's `media` (the same recording, not a copy), `transcript` and `speaker`;
- has `parentId` = the original's id (`versionRoot`, so a version of a version still points at the first video) and `channel`;
- starts with `status: "editing-itself"` and is edited by the workflow exactly like an upload (section 7).

On the original, the `repurpose` step becomes `done` with summary `1 version` / `2 versions`, and `event: project` goes out
for both. 400 when the workflow does not exist. Asking twice for the same channel makes a second version; the web app
does not offer that.

Deleting the original must not delete the recording while a version still uses it.

## 7. The workflow run, live

After an upload (and after Repurpose) the server runs the picked workflow step by step. For each step it sends, on
`GET /api/events`:

```
event: step
data: { "projectId": "p_…", "key": "cut", "status": "working", "summary": "" }

event: step
data: { "projectId": "p_…", "key": "cut", "status": "done", "summary": "21s removed" }
```

`key` is a `StepKey`, `status` a `StepStatus` (`working`, `done`, `review`, `needs-you`, `failed`, `waiting`), `summary`
the few words the Home card shows after the step's name ("Cut: 21s removed"). This is `StepEvent` in the model. The same
values are written to `project.steps`, so a page that loads later shows the same thing.

While it runs `status` is `editing-itself`. A step the workflow is unsure of (captions when the speech mixes languages,
say) ends as `review`. The run stops at the first step that needs a person and sets `status: "needs-you"`; Home then
shows "Review", which opens `firstReviewStep(steps, status)`.

Edits the run makes carry `by: "workflow"`, so the rail can say "done by the workflow" until the user changes that step.
