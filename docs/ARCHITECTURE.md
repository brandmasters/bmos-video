# Architecture

Brandmasters Video Editor runs on one computer: a small server and a web app in the browser.

```
shared/   The project document (types) and every pure editing rule, with tests. No I/O.
server/   Node + TypeScript. Files, ffmpeg, speech-to-text, jobs, export. Serves the built web app.
web/      Vite + React + TypeScript. The approved design: design/4-assembly-line.html.
design/   The approved design, the brief and house rules, the research.
scripts/  Progress and helper scripts.
```

## Rules that hold everything together

1. **One document.** `Project` in `shared/src/model.ts` describes everything done to a video. The browser preview and the ffmpeg export both read it. If a feature needs new data, add it to the model first.
2. **Nothing is destroyed.** A cut is a stretch of source time that is skipped. The original file is never changed.
3. **Editing rules live in `shared/`** as pure functions that return a new project (`cutWords`, `removeFillers`, `keepTake`, ...). The web app calls them; the server calls the same ones when a workflow runs. Never re-implement one in `web/` or `server/`.
4. **Times are seconds of source time** unless the name says `Out` (time in the finished video). Convert with `sourceToOut` / `outToSource`.
5. **Video files never enter git.** They live in `MEDIA_DIR` (default `./media`, ignored). Keep only what is needed: original, proxy, waveform, thumbnails, last export.
6. **The design is fixed.** `design/4-assembly-line.html` is approved by Gokul. Match its layout, sizes, colours, words and motion. `design/BRIEF.md` holds the house rules. A change in look needs his yes.
7. **Engines are swappable.** Speech-to-text, translation, music, posting each sit behind one small interface in `server/src/engines/`, chosen by `.env`. No key, no problem: the local engine or a clear "needs a key" state is used.

## Ports and running

- Server: `http://127.0.0.1:4890` (API under `/api`, media under `/media`, built web app at `/`).
- Web dev server: `http://127.0.0.1:4891`, proxies `/api` and `/media` to 4890.
- `npm run dev` runs both. `npm run build && npm start` serves the built app from the server alone.

## Storage

- `MEDIA_DIR/projects/<id>/project.json` — the document (written atomically: temp file, then rename).
- `MEDIA_DIR/projects/<id>/source.<ext>`, `proxy.mp4`, `waveform.json`, `thumbs.jpg`, `poster.jpg`, `audio.wav` (16 kHz mono, for speech-to-text; deleted after), `export-<n>.mp4` (one per shape that was made: `export.files`), `music-<id>.<ext>` + `music-<id>.<ext>.waveform.json` (uploaded music).
- `waveform.json` is `{ perSecond, peaks, peak }`: `peaks` are 0..1 of the file's own loudest moment (a quiet recording draws as tall as a loud one), `peak` is that moment's true level.
- A version made by Repurpose has a folder with its own `project.json`, exports and music only. Its `media` points at the first video's recording, which is kept until the last video that uses it is deleted.
- `MEDIA_DIR/library.json` — workflows, saved looks and the brand kit.
- No database in stage 1. One folder per project keeps it easy to back up, move to a drive, or delete.

## API (JSON unless noted)

| Method and path | Does |
|---|---|
| `GET /api/health` | `{ ok, version, ffmpeg, engine }` |
| `GET /api/projects` | List of project summaries (id, title, status, duration, updatedAt, thumb, steps, workflowId, parentId, channel, postAt) |
| `POST /api/projects` (multipart: `file`, optional `title`, `workflowId`) | Stores the upload (streamed to disk, any size), creates the project, starts the import job. Returns `{ project, job }`. With a `workflowId` the library knows, the video goes on to edit itself (below) |
| `POST /api/projects/sample` | Creates a project from the built-in spoken sample clip (for tests and first run) |
| `GET /api/projects/:id` | The `Project` |
| `PUT /api/projects/:id` (header `x-base`: the save time of the copy the window started from) | Saves the `Project` (the client is the editor). Refused with 409 when the stored copy has moved on since `x-base`, or when the sent copy is older than the stored one, so two windows never overwrite each other silently. Everything sent is kept, including fields the server does not know, except the server's own parts (`withServerParts` in shared: files, status, the yes, the posts, the last four steps). On an approved video a change of channels, day or time plans the posts again |
| `DELETE /api/projects/:id` | Deletes the project and its files. A recording another version still plays is kept until the last one goes |
| `POST /api/projects/:id/transcribe` | Starts speech-to-text again. Returns `{ job }` |
| `POST /api/projects/:id/export` (`{ aspect?, height? }`) | Renders one shape of the finished video with ffmpeg from the document. Returns `{ job }` with `job.aspect`. `aspect: "source"` keeps the recording's own frame, filed under the nearest shape. One export per project at a time, and none while it edits itself (409 with a plain sentence). Size, crop and what is allowed come from shared (`exportSize`, `exportCrop`, `exportSizeAllowed`; 400 otherwise). Keeps one file per shape in `export.files`; `export.file` is the newest. When `look.correct` is on and `look.correction` is missing, the server measures it and stores it on the project |
| `POST /api/projects/:id/approval/send` (`{ approver, via }`) | A new approval token, request `sent`. Returns the `Project`, whose `approval.delivery` (`{ sent, via, link, note? }`) says whether the request reached Slack, and why not when it did not |
| `POST /api/projects/:id/approval/cancel` | Takes the request or the yes back (409 once a post has gone out). Returns the `Project` |
| `GET /api/approvals/:projectId/:token` | The approver's page: `ApprovalView`. 404 for a wrong, old or withdrawn key |
| `POST /api/approvals/:projectId/:token/approve` | The yes; plans one post per channel. Returns `ApprovalView` |
| `POST /api/approvals/:projectId/:token/changes` (`{ notes: [{ text, tOut? }] }`) | Asks for changes with notes pinned to moments. Returns `ApprovalView` |
| `POST /api/projects/:id/schedule/retry` · `.../schedule/posted` (`{ channel }`) | Puts a failed post back and tries it when due · marks a post as posted by hand. Return the `Project` |
| `GET /api/connections` | `{ connections: [{ id, connected, account? }] }` for LinkedIn, Instagram, YouTube, slack, email |
| `POST /api/projects/:id/repurpose` (`{ workflowId, channel }`) | A new project that plays the same recording (nothing copied), with `parentId` and `channel`, edited by that workflow. Returns `{ project }` |
| `POST /api/slack/actions` | Slack's Approve button, when `SLACK_SIGNING_SECRET` is set. Checked against Slack's signature |
| `GET /api/jobs/:id` | The `Job` |
| `GET /api/events` (Server-Sent Events) | `event: job` (a `Job`; `kind` is `import`, `transcribe`, `export` or `workflow`), `event: project` (`{ id, updatedAt }`, or `{ id, deleted }`; never the document), `event: step` (`{ projectId, key, status, summary }` while a video edits itself) |
| `POST /api/projects/:id/audio` (multipart: `file`; mp3, wav, m4a, aac or ogg) | Stores a music file in the project's folder (streamed to disk) and draws its sound. Returns `{ file, name, duration, waveform }`: `file` and `waveform` are paths under `/media`, the waveform JSON has the same shape as the video's. The document is not changed: the browser adds the clip to `project.audio` itself |
| `DELETE /api/projects/:id/audio/:name` | Deletes that music file and its waveform (`name` is the last part of `file`). Returns `{ ok }`. 409 while the stored video still plays it |
| `POST /api/library/audio` · `DELETE /api/library/audio/:name` | The same for a workflow's own track, kept in `MEDIA_DIR/library`. Deleting is refused (409) while a saved workflow or video uses it. Music files nothing points at are cleared away once a day old |
| `GET /api/library` · `PUT /api/library` | `{ workflows, looks, brand? }`. `brand` is the brand kit (`Brand` in shared: the logo as a data URL, a name, a colour). Each workflow comes back with `usedOn`, the number of videos that use it. Fields the server does not know are kept as sent |
| `GET /media/...` | Files from `MEDIA_DIR`, with HTTP Range support (the video element needs it) |
| `GET /` and anything else | The built web app, read from `web/dist` (or `WEB_DIST`) on every request (a new build needs no restart). `index.html` is never cached; files under `assets/` with a hash in their name are cached for a year |

The contract for export shapes, approval, schedule, repurpose and the live workflow run is `docs/API-NEXT.md`.

Import job, in order: probe (ffprobe) → proxy (H.264 720p, AAC, keyframe every 1 s so seeking is quick, `+faststart`) → waveform (peaks, 50 per second) → thumbnails sprite → audio.wav → speech-to-text → silences from word gaps → fillers marked → retakes found → captions lines made → project status `needs-you`, or `editing-itself` when the video was added with a workflow.

Workflow job (`server/src/workflow/run.ts`), in order, each step a shared pure function applied to the document and told to the screens as `event: step`:

| Step | Does | Ends as |
|---|---|---|
| cut | `removeFillers`, `shortenSilences` (the workflow's own length), `keepBestTakes`, all `by: 'workflow'`; captions laid out again | `done` "21s removed"; `review` when over 40% went, two takes scored close, the speech was hard to hear or very few words were found |
| voice | `voice.clean` on | `done` "Cleaned" |
| colour | correction measured (`measureCorrection`), the look set | `done` with the look's name; `review` when the correction sits on a safety limit; `failed` when the look is no longer saved |
| graphics | `setGraphicOn` for each chosen kind | `done` "3 added" |
| captions | style and language, `makeCaptionLines` | `done` with the style's name; `review` for two languages, or Hindi without a speech key (words stay as spoken) |
| music | the workflow's own track when it is a file on the server (`setMusic`), `sfxWhereItFits` | `done`; `waiting` "No music yet" for music by style (no music service yet); `review` when the track is not on the server |
| export | the workflow's shape and size, through the same code as `POST …/export` | `done` "1080p ready" |
| approval, schedule, repurpose | set up from the workflow's choices; a person does them | `needs-you` "Needs you" · `waiting` with the channel · `waiting` |

A step switched off in the workflow is `off`. A step that fails says why in plain words, the run stops there, and the project is left `needs-you` with the earlier steps intact.

## Preview (browser)

- A `<video>` plays `proxy.mp4`. A `requestAnimationFrame` loop reads `currentTime`; when it enters a removed range (`skipTarget`) it seeks to the end of the range. Cuts closer than 80 ms to the playhead are jumped slightly early to hide the seek.
- Captions, titles and logo are HTML laid over the video, positioned in a box with the video's aspect ratio, sized in container units so they scale with the preview.
- The look is drawn with CSS/SVG filters in stage 1 (and matched in ffmpeg at export); stage 2 may move it to WebGL for accuracy.
- Music and sound effects play through Web Audio, scheduled against output time.

## Export (server)

One ffmpeg run built from the document, in this order:

1. `trim`/`atrim` + `concat` for the kept ranges.
2. Size, and bright-range (HDR) to ordinary colour.
3. The look: `lookCube(resolveLook(project.look, library.looks))` from `shared/src/look.ts` written to a `.cube` file and applied by `lut3d` on full-range red, green and blue. It is the same formula the preview's shader runs, so the two cannot differ by more than the video format's own rounding.
4. Graphics: a headless browser draws each one from the preview's own files (`web/src/graphics/templates.tsx` and `.css`, `web/public/kit/kit.css`) on a page the size of the finished video, as transparent PNGs, one per frame of the 300 ms ease in and out (the CSS transition itself, held at each frame). ffmpeg lays them over with `overlay` at the graphic's output time.
5. Captions (ASS file through `subtitles`/libass), on top of everything.
6. Audio (`server/src/export/sound.ts`): the voice, cleaned when `voice.clean` is on (the preview's chain plus mild noise reduction); music, each clip multiplied by its level line (`musicGainAt` from `shared/src/audio.ts`, written out 2,000 times a second); sound effects, the shared `renderSfx` samples at their moment; then the whole mix is measured and brought to -16 LUFS with one steady gain, and a limiter only when peaks would pass -2.2 dBTP.
7. H.264 + AAC MP4. Progress comes from ffmpeg's `-progress` output.

## Testing

- `shared`: unit tests for every editing rule (vitest).
- `server`: tests against a tiny generated clip (ffmpeg `testsrc` + spoken audio made with the macOS `say` command), so no video files are stored in git.
- `web`: Playwright checks in Chromium and WebKit: the flows on the board, screenshots compared by eye against the approved design.
- A card is done only when its checks pass and the screen has been looked at.
