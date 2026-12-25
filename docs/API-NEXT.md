# The contract between the web app and the server

Export shapes, Approval, Schedule, Repurpose, live Home cards and music files. The mock
(`web/src/api/mock/mockApi.ts`), the real client (`web/src/api/http.ts`) and the server all follow this page.
It was brought in line with what the server really does on 2026-12-26, when the two were first run together;
`web/tests/live-full.mjs` walks the whole flow against the real server and `server/test/together.test.ts` holds the
server to the parts that needed deciding.

All types named here are in `shared/src/model.ts` and `shared/src/publish.ts`. All pure rules the server needs are in
`shared/src/publish.ts` and have tests: use them, do not write them again.

Bodies are JSON. Errors are a status of 400 or above with `{ "error": "plain sentence" }`.

## 1. Who owns which part of the document

The browser saves the whole `Project` with `PUT /api/projects/:id`. Some parts belong to the server alone.
On PUT the server keeps its own value for these and ignores what the browser sent
(`withServerParts(incoming, stored)` does exactly this):

- `media`, `status`, `parentId`, `channel`
- `export.file`, `export.renderedAt`, `export.files`
- `approval.state`, `approval.token`, `approval.sentAt`, `approval.at`, `approval.notes`, `approval.note`, `approval.delivery`
- `look.correction` (the measured correction), but only when the save has `look.correct` on and carries none of its own
- `schedule.state`, `schedule.at`, `schedule.posts`
- the `steps` entries for `export`, `approval`, `schedule`, `repurpose`

Everything else is the user's: `approval.approver`, `approval.via`, `schedule.channels`, `schedule.when`, `schedule.day`,
`schedule.time`, `schedule.title`, `schedule.description`, `export.aspect`, `export.height`, `export.cropX`,
`export.cropY`, `export.followFace`, and all the editing.

Whenever a stored video changes (the server changed one of its parts, or a window saved) the server sends
`event: project` on `GET /api/events` with `{ "id": "<projectId>", "updatedAt": "<the stored save time>" }`, or
`{ "id": "<projectId>", "deleted": true }` when it is gone. The event never carries the document. The editor reads the
project again and takes the server's parts without touching the user's edits.

### Two windows on one video

Every save carries the header `x-base`: the `updatedAt` of the copy that window started from (the last one it saved or
read). When the stored copy has a different `updatedAt`, the save is refused with **409**
`{ "error": "This video was changed somewhere else after you opened it. Open it again to carry on.", "updatedAt": "<stored>" }`
and nothing is written. A save without the header is still refused when its `updatedAt` is older than the stored one.

The editor then reads the video again. If only the server's parts differ from what the window holds, it takes them and
carries on. If the user's parts differ (another window edited), it shows the stored version and says so: "This video
was changed in another window. You now see that version, not yours.", with "Bring mine back" (the window's own version
is one Undo away, and bringing it back is a normal edit that saves on top). `sameUserParts` in `shared/src/publish.ts`
is the comparison.

## 2. New fields (all optional, old projects stay valid)

| Field | Meaning |
|---|---|
| `export.cropX`, `export.cropY` | 0..1, where the kept part sits inside the recording, for shapes that crop it. 0.5 is the middle. Missing means 0.5. |
| `export.followFace` | The "Keep the face centred" switch. For now on means "use the middle" (`exportCrop` returns the middle crop). When face tracking exists it replaces that rule; the field does not change. |
| `export.files` | One finished file per shape: `{ "16:9": { file, renderedAt, height }, "9:16": … }`. `export.file` stays, as the newest one. |
| `approval.via` | `"editor" \| "slack" \| "email"`. |
| `approval.token`, `approval.sentAt` | The open request. A new token on every send. |
| `approval.delivery` | `{ sent, via, link, note? }`: whether the request reached the place it was meant for (section 4). |
| `audio[].file` | A music clip's file as a media path the server keeps (`projects/<id>/music-….wav` or `library/music-….mp3`), section 8. `local:<key>` only in the mock. |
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

Request: `{ "aspect"?: "16:9" | "9:16" | "1:1" | "source", "height"?: 720 | 1080 | 2160 }`. Missing values come from `project.export`.

`"source"` ("as recorded") keeps the recording's own frame: nothing is cropped, and the file is kept under the nearest
shape (`recordedShape(media)`), so a 4:3 recording made "as recorded" is the project's wide file. Captions and graphics
are laid out for that nearest shape. The Export step sends `"source"` when `export.aspect` is `"source"`.

Response: `{ "job": Job }` with `job.kind = "export"` and `job.aspect` set. Progress goes out as `event: job`, as today.

One video is made at a time for each project. **409** with a plain sentence, and nothing changes, when:

- an export of this project is already running: "This video is already being exported."
- the video is still editing itself (a `workflow` job runs): "This video is still editing itself. Export it when that is done."
- the recording has not finished coming in: "This video has not finished coming in yet."

The editor disables the button while a job for the project is running; if a 409 still comes back (a second window), it
shows the server's sentence followed by "Nothing was lost." The editor saves the open video before it asks for an
export, an approval or a version, because the server works from its stored copy.

What to render:

- Size: `exportSize(media, aspect, height)`. `height` is the short side. Refuse (400) a size `exportSizeAllowed` refuses.
- Crop: `exportCrop(project, aspect)` gives `{ x, y, w, h }` in source pixels.
- Captions and graphics are laid out for the shape, not scaled with the crop. Graphics use a scale of 1 (wide),
  1.35 (square), 1.85 (tall) on sizes relative to the frame width (`--k` in `web/src/graphics/templates.css`; the server
  draws the same templates in a headless browser).
- Captions follow three shared rules, used by the preview and by the file alike (`shared/src/captions.ts`):
  `captionLayout(shape, width, height)` for size, side margin and height above the bottom; `captionGroups(words, style)`
  for which words are up together (the whole line, seven words, or two to three big words); rows are 1.78 em apart in
  a box 1.7 em tall.
- Order, bottom to top: the picture with its look, graphics, captions. The preview stacks them the same way.
- A graphic that starts on the very first frame is simply there, with no ease-in (`graphicEasesIn`); the preview does
  the same.

When done: write `export.files[aspect] = { file, renderedAt, height }`, set `export.file` and `export.renderedAt` to the
same file, set the `export` step to `done`, send `event: project`. Other shapes' files stay.

## 4. Approval

### Send

`POST /api/projects/:id/approval/send`

Request: `{ "approver": "Emma Clarke", "via": "editor" | "slack" | "email" }`

Response: the `Project`, with `approval = { approver, via, state: "sent", token: <new>, sentAt, at }`, `status: "needs-you"`,
the `approval` step `working` with summary `Sent`. Earlier notes are dropped. 400 when there is no finished file for the
project's shape.

If Slack is connected, the server also delivers the message below. Either way it writes what happened into the
document: `approval.delivery = { sent: boolean, via, link, note? }`. `link` is the approval page's address, `note` is a
plain sentence when it was not sent ("Slack is not connected, so the request was not sent there. Copy the link and pass
it on."). Nothing about delivery is in response headers. Email is never sent by the server today.

When `sent` is false and `via` is not `"editor"`, the editor says so plainly: the pill "Not sent to Slack", the heading
"Give Emma this link yourself", the link with "Copy the link", and the rail line "Pass the link on". It never says
"Sent to Emma" for a request nobody received.

### Take it back

`POST /api/projects/:id/approval/cancel` → `Project` with `approval.state: "not-sent"`, no token, `schedule.state: "none"`,
no posts, `status: "needs-you"`. Works from `sent`, `approved` (nothing posted yet) and `changes-asked`.
Once a post has gone out it is refused with **409** "This video has already been posted, so the yes cannot be taken
back.", and the editor shows that sentence.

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
  `failed` stay as they are; a channel that was removed loses its `scheduled` post. "As soon as approved" keeps the
  moment it was first planned for when a channel is added later; switching from a set day to "as soon as approved"
  means now.
- **Rolling up:** any post `failed` → `schedule.state: "failed"`, `status: "needs-you"`, step `failed` (`Did not post`).
  All `posted` → `schedule.state: "posted"`, `status: "posted"`, step `done` (`Posted`). Otherwise `scheduled`,
  `status: "scheduled"`, step `done` (`Scheduled`). No channels at all → `schedule.state: "none"`, `status: "needs-you"`.
- **When a post's time comes:** connected channel → post it, set `state: "posted"`, `at` to the real time, `url` if the
  channel gives one. Not connected → leave it `scheduled` and look again later. The screen says "LinkedIn is not
  connected yet, so this waits here", with "I posted it myself". Never mark a post `posted` that did not go out.
  (Starting the server with `POST_UNCONNECTED=fail` marks such a post `failed` with `fix: "connect"` instead. The
  default is to wait.)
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

The run is a job of its own: `event: job` carries `kind: "workflow"` for it (next to `import`, `transcribe` and
`export`), and the export a workflow makes is an `export` job inside it. The app needs nothing from the workflow job
beyond knowing the project is busy; the steps are what the screens show.

The steps of the picked workflow (which are on, which are off) are written to the project when the import ends, before
the first `step` event, so a card can say "Step 1 of 9" from the start and the count never changes during a run.

## 8. Music files

A track the user adds is uploaded, never kept only in the browser, so the finished video can play it.

`POST /api/projects/:id/audio` (a form upload, field `file`; MP3, WAV, M4A, AAC or OGG) →
`{ "file": "projects/<id>/music-<id>.wav", "name": "<the file's own name>", "duration": 40, "waveform": "projects/<id>/music-<id>.wav.waveform.json" }`.
The file plays from `/media/<file>`; the waveform is the same shape as a video's. 400 with a plain sentence when the
file is not sound.

`DELETE /api/projects/:id/audio/:name` removes the file and its waveform. **409** "That track is still used, so it was
kept." while the stored video still has a clip that plays it, so asking is always safe. The editor asks when a track
has been let go and the change is saved (and again when the editor closes).

`POST /api/library/audio` and `DELETE /api/library/audio/:name` are the same for a workflow's own track
(`library/music-….mp3`), guarded while a saved workflow or any saved video uses it.

Files nothing points at any more are cleared away by the server once they are a day old (at start, and when the
library is saved), so an Undo never finds its track gone.
