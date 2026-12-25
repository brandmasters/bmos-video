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
- `MEDIA_DIR/projects/<id>/source.<ext>`, `proxy.mp4`, `waveform.json`, `thumbs.jpg`, `audio.wav` (16 kHz mono, for speech-to-text; deleted after), `export-<n>.mp4`, `music-<id>.<ext>` + `music-<id>.<ext>.waveform.json` (uploaded music).
- `MEDIA_DIR/library.json` — workflows, saved looks and the brand kit.
- No database in stage 1. One folder per project keeps it easy to back up, move to a drive, or delete.

## API (JSON unless noted)

| Method and path | Does |
|---|---|
| `GET /api/health` | `{ ok, version, ffmpeg, engine }` |
| `GET /api/projects` | List of project summaries (id, title, status, duration, updatedAt, thumb, steps) |
| `POST /api/projects` (multipart: `file`, optional `title`, `workflowId`) | Stores the upload (streamed to disk, any size), creates the project, starts the import job. Returns `{ project, job }` |
| `POST /api/projects/sample` | Creates a project from the built-in spoken sample clip (for tests and first run) |
| `GET /api/projects/:id` | The `Project` |
| `PUT /api/projects/:id` | Saves the `Project` (the client is the editor; last write wins; `updatedAt` checked to refuse an older copy with 409). Everything sent is kept, including fields the server does not know; only `media` and the last export's file stay the server's own |
| `DELETE /api/projects/:id` | Deletes the project and its files |
| `POST /api/projects/:id/transcribe` | Starts speech-to-text again. Returns `{ job }` |
| `POST /api/projects/:id/export` | Renders the finished video with ffmpeg from the document. Returns `{ job }`. When `look.correct` is on and `look.correction` is missing, the server measures it and stores it on the project |
| `GET /api/jobs/:id` | The `Job` |
| `GET /api/events` (Server-Sent Events) | Job and project updates: `event: job` / `event: project`, data = JSON |
| `POST /api/projects/:id/audio` (multipart: `file`; mp3, wav, m4a, aac or ogg) | Stores a music file in the project's folder (streamed to disk) and draws its sound. Returns `{ file, name, duration, waveform }`: `file` and `waveform` are paths under `/media`, the waveform JSON has the same shape as the video's. The document is not changed: the browser adds the clip to `project.audio` itself |
| `DELETE /api/projects/:id/audio/:name` | Deletes that music file and its waveform (`name` is the last part of `file`). Returns `{ ok }` |
| `GET /api/library` · `PUT /api/library` | `{ workflows, looks, brand? }`. `brand` is the brand kit (`Brand` in shared: the logo as a data URL, a name, a colour). Fields the server does not know are kept as sent |
| `GET /media/...` | Files from `MEDIA_DIR`, with HTTP Range support (the video element needs it) |

Import job, in order: probe (ffprobe) → proxy (H.264 720p, AAC, keyframe every 1 s so seeking is quick, `+faststart`) → waveform (peaks, 50 per second) → thumbnails sprite → audio.wav → speech-to-text → silences from word gaps → fillers marked → retakes found → captions lines made → project status `needs-you` (or the workflow carries on, stage 3).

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
6. Audio: `loudnorm`. Music and sound effects are not mixed in yet; their place is marked "MUSIC SLOT" in `server/src/export/graph.ts`, and the numbers will come from `shared/src/audio.ts`.
7. H.264 + AAC MP4. Progress comes from ffmpeg's `-progress` output.

## Testing

- `shared`: unit tests for every editing rule (vitest).
- `server`: tests against a tiny generated clip (ffmpeg `testsrc` + spoken audio made with the macOS `say` command), so no video files are stored in git.
- `web`: Playwright checks in Chromium and WebKit: the flows on the board, screenshots compared by eye against the approved design.
- A card is done only when its checks pass and the screen has been looked at.
