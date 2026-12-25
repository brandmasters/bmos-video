# Server

Node + TypeScript. Keeps the files, runs ffmpeg and speech-to-text, runs jobs one at a time, and exports the finished video.
The rules it follows are in [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md).

## Run it

Needs Node 22 or newer (built on Node 26). Nothing else: no Homebrew, no system ffmpeg, no keys.

```bash
npm install              # at the repo root; installs shared, server and web together
npm run dev -w server    # http://127.0.0.1:4890, restarts when a file changes
npm run start -w server  # the same, without restarting
npm run test -w server   # unit tests + the end-to-end test (about 90 seconds)
npx tsc -p server --noEmit
```

`npm install` prints "allow-scripts: packages have install scripts not yet covered". **Nothing needs approving.**
Every binary the server uses comes inside an npm package as a ready-made file for this computer
(`@ffmpeg-installer/darwin-arm64`, `@ffprobe-installer/darwin-arm64`, `onnxruntime-node`, `@esbuild/darwin-arm64`).
The skipped scripts only mark ffmpeg as runnable (the server does that itself on start) or fetch things this project does not use.

The first video you import fetches the speech model (about 260 MB) into `MEDIA_DIR/models`. After that the server works offline.

## Settings

Copy `.env.example` at the repo root to `.env`. All optional.

| Name | Default | What it does |
|---|---|---|
| `MEDIA_DIR` | `./media` | Videos, light copies, exports, the speech model, caption fonts |
| `PORT` | `4890` | The server listens on `127.0.0.1` only |
| `STT_ENGINE` | `local` | `local`, `sarvam` or `elevenlabs` |
| `STT_LOCAL_MODEL` | `onnx-community/whisper-small.en_timestamped` | Any Whisper model on Hugging Face with `_timestamped` in its name |
| `STT_LANGUAGE` | `en` | Only for models that know many languages |
| `MODELS_DIR` | `MEDIA_DIR/models` | Where the speech model is kept |
| `SARVAM_API_KEY`, `ELEVENLABS_API_KEY` | none | For the engines below |

## Speech engines (`src/engines/stt/`)

One small interface: a 16 kHz mono WAV file in, words with start and end times out.

- **local**: Whisper through ONNX (`@huggingface/transformers`). No key. On this Mac (M2), 60 seconds of speech takes about 11 seconds with the default model and about 4 with `whisper-base.en_timestamped`.
  Whisper normally leaves out "um" and "uh". The engine shows the model a line of earlier speech full of fillers before each stretch of sound, which makes it keep them (see `local.ts`).
  In a 63-second test clip read by the Mac's voice with 22 fillers, 18 came through (all 10 "um", 6 of 9 "uh", both "hmm", the one "er" was heard as "or"). Without the line, none of the "um"s or "uh"s did.
- **sarvam**, **elevenlabs**: placeholders. Without their key they answer "needs a key" in plain words; with a key they say they are not connected yet.

## ffmpeg

`@ffmpeg-installer/ffmpeg` gives ffmpeg 4.4 for Apple silicon with everything the editor needs: libx264, AAC, libass (`subtitles`, `ass`), `lut3d`, `loudnorm`, `sidechaincompress`, `colortemperature`, `eq`, `curves`.

## What is where

```
src/main.ts, app.ts, config.ts   start, routes wiring, settings
src/routes/                      the API from the architecture table
src/store/                       project.json (written safely) and library.json
src/jobs/                        the queue, import, listen (speech), export
src/media/                       ffmpeg runner, probe, light copy, waveform, pictures, the sample clip
src/engines/stt/                 speech-to-text engines
src/analysis/                    paragraphs, fillers (list in fillers.data.ts), pauses, retakes: pure functions
src/export/                      kept frames, picture size, look (look.ts), captions (ass.ts), the filter graph (graph.ts)
test/                            end-to-end: sample clip in, edited video out
```

## Export, in short

One ffmpeg run. Kept stretches are moved onto whole frames, picture is cut by frame number and sound at the same instants, then joined, so picture and sound cannot drift (the test checks this frame by frame after forty cuts).
Then size, look, captions, loudness, H.264 + AAC with `+faststart`. Graphics, voice clean-up and music have marked places in `graph.ts` and are not built yet.

Measured on this Mac with the 24-second 720p sample: import 6 seconds; export 3 seconds with captions; 10 seconds with "correct" and a look on.
The colour filters are the slow part (they work in RGB); baking the look into one `lut3d` table is the known way to speed that up.

Captions are drawn by libass from a file the server writes (`ass.ts`), in the design's sizes and colours.
The design's Inter file is one variable font, which libass can only draw at regular weight, so the two caption weights (600, 800) come from the same Inter release in `@fontsource/inter`, unpacked once into `MEDIA_DIR/fonts`. Latin letters only for now.

Beyond the architecture table, each project folder also gets `poster.jpg`, the picture for its card on the home screen.
