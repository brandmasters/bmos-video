# Brief: five UI/UX designs for the video editor

Five designers each build one clickable design of the same product from this brief. Gokul (the founder, a non-engineer) compares them side by side and approves one. After that, the real product is built from the approved one. So each design must be a believable, finished-looking product screen, not a wireframe.

## The product

A web video editor that joins the best of two kinds of editor, plus automation:

- **Edit by text (as text-based editors do):** the video has a transcript; deleting words deletes that part of the video. Remove filler words and silences in one click. Remove retakes and keep the best take. Speakers, scenes, captions, translation.
- **Edit by hand on a timeline (as the best consumer timeline editors do):** fast, friendly, obvious. Drag to trim, split at the playhead, snap, tracks for video, captions, graphics, music and sound effects. Big clear tools, nothing hidden in menus, instant feedback.
- **One-click colour:** correct the footage, then apply a saved "look" (a colour template). Looks can be created, saved and reused. Before/after compare.
- **Captions in any language, and the superpower:** speech that mixes two languages (for example Hinglish, Hindi + English in one sentence) becomes clean captions in one language. Caption styles are saved.
- **Workflows:** a saved recipe of steps. Someone drops a video, picks a workflow, and the video is edited from start to finish. Steps, in order: 1 Cut (fillers, silences, retakes, best take) · 2 Clean voice · 3 Colour (look) · 4 Graphics (brand intro, name titles, logo) · 5 Captions (style, language) · 6 Music and sound effects (style) · 7 Export (per platform) · 8 Approval (goes to a person in Slack) · 9 Schedule (posts on approval, owner is told "Your video is scheduled") · 10 Repurpose (pick another channel, that channel's workflow runs).
- People approve every video before it goes out.

The user: a founder or a small marketing team. Not a professional video editor. It must feel simple on first sight and still hold everything a serious editor needs.

## Screens every design must include (all in one HTML file, switch without reloading)

1. **Home**: projects, and the drop zone: "drop a video, pick a workflow". Show 2–3 saved workflows (for example "LinkedIn talking head", "YouTube long form", "Reels 9:16") and a few videos in different states (Editing itself, Needs you, Scheduled, Posted).
2. **Editor**: the heart. Transcript editing AND timeline editing AND the video preview, arranged the way your direction says. This screen gets most of your effort.
3. **Colour**: one-click correct, the saved looks, before/after, "save as look". May be a mode or panel of the editor if that suits your direction.
4. **Workflow builder**: see and edit a workflow's ten steps and the choice made in each (which look, which caption style, which music style, who approves, where it posts).
5. **Approval**: what the approver sees and does: the video, what was done to it, Approve / Ask for changes, and where it will be posted and when. Also show a small picture of the Slack message.

## Interactions that must really work (vanilla JS, no libraries)

- Navigation between the five screens.
- Click a word in the transcript: the playhead on the timeline jumps there and the word is marked current.
- Select words (click, or shift-click a range) and press Delete or a "Cut" button: the words are struck through and the matching stretch of the timeline clip is visibly removed or greyed. Undo works at least one step.
- "Remove fillers" button: every filler word in the sample transcript is struck at once, with a count ("7 removed") and an undo.
- The retake: the sample has one sentence said three times. Show it as takes, with the best take kept and the others folded away; the user can switch which take is kept.
- Play/pause: the playhead moves along the timeline, the current word follows, the time counter runs.
- Colour: clicking a look changes the preview (CSS filter on the preview is enough); a before/after control works.
- Workflow builder: steps can be switched on and off and a choice changed in at least two steps.
- Approval: Approve changes the state to scheduled, with the day and time.
- Hover and focus states on everything clickable.

## Sample content (use exactly this, so the five designs can be compared)

Project: **"Why nobody replies to your posts"**, 4:12 long, 1080p, recorded on a phone, speaker **Emma Clarke**, CEO. Workflow: **LinkedIn talking head**.

Transcript (fillers are in [square brackets]; mark them as fillers, do not print the brackets):

> [So] most founders post every week [um] and nobody replies. [Matlab] you write, you publish, and it is quiet.
>
> *(retake, take 1)* The reason is simple. You are writing for, [uh], for everyone.
> *(retake, take 2)* The reason is simple. You are writing for everyone, [you know], and
> *(retake, take 3, best)* The reason is simple. You are writing for everyone, so nobody feels it is for them.
>
> Pehle ek buyer chuno. Phir uski ek problem. [Toh] one post, one buyer, one problem.
>
> [Basically] do this for four weeks and watch who starts writing back.

The third paragraph is Hinglish. Show the caption for it in clean English: "First choose one buyer. Then one problem of theirs. One post, one buyer, one problem." Make the Hinglish to English step visible and delightful somewhere in the editor.

Timeline tracks: Video (one clip, with cuts) · Captions · Graphics (intro card 0:00–0:03, name title "Emma Clarke, CEO" 0:04–0:09, logo) · Music ("Warm, light") · Sound effects (two small hits).

Looks: Clean daylight · Warm studio · Soft film · Cool boardroom · Brand look (saved by the team).
Caption styles: Clean line · Word by word · Bold pop.
Approver: Emma Clarke. Posts to LinkedIn, Tuesday 9:00. Repurpose targets: Reels 9:16, YouTube Shorts.

The video preview: no real footage and no photos. Draw the frame yourself in SVG/CSS: a friendly, simply drawn person at a desk, talking to camera, in a real-looking room with a caption on it. It should look like a paused video, and the colour looks must visibly change it.

## Look and feel: Brandmasters OS (brandmastersos.com)

Use `kit/kit.css` (link it as `kit/kit.css`; your file sits in the folder above `kit/`). It carries the fonts and every colour token. Logo files: `kit/flower.svg` (symbol), `kit/logo.svg` (with name, for light), `kit/logo-reversed.svg` (for dark). Never redraw or recolour the logo. Show it small in the top-left with the word "Video" beside it in Inter 600.

- **Light first.** Paper `--canvas`, white `--surface`, `--well`, hairlines `--line`, ink text. The house is warm, calm and mostly paper, white and ink. A dark stage behind the video preview is allowed (`--night`); a fully dark app is not.
- **No gradients. No colour as decoration. No glow, no glass blur, no drop-shadow-heavy cards.** Shadows are faint and rare.
- **Colour has a job.** It says what state something is in or what kind of thing it is: orange `--orange` = needs you, green `--green` = done / approved, violet `--violet` = scheduled, red = failed or cut. Track kinds get a colour each from the code (video blue, captions pink, graphics mint, music gold, sound effects violet) used as soft tints (`--blue-soft` etc.) with ink text. Bright colours are never text colours; text on a bright block is ink.
- **One primary button style: ink background, white text.** Radius 10–14px. Everything else is quiet.
- **Type:** Inter everywhere, 400 text, 600 emphasis, nothing lighter than 400, no capitals for headlines, sentence case, numbers as numerals. Headings are Inter 700 with letter-spacing -0.025em to -0.03em (Home headline 34px, page title 28px, panel title 24px). Zalando Sans Expanded is for the logo only; never type headings in it. Interface text 14px, buttons 13.5px 600, small text 12.5px, floor 11.5px. Equal-width digits (`font-variant-numeric:tabular-nums`) for times and counts. The transcript should be a pleasure to read: 17–19px, generous line height.
- **Motion:** small, 150–300ms, `var(--ease)`. Nothing loops for decoration. Only the playhead and things the user triggers move.
- **Words on screen:** plain, warm, short. No exclamation marks. Never these words: seamless, powerful, unlock, supercharge, revolutionary, magic, prompt, token, model, API, AI-powered. Say "needs you", "for your yes". Never promise results. Do not mention or imitate any other product by name, logo, icon set or screen layout detail; this is our own design.
- Icons: draw your own simple 1.75px-stroke line icons inline as SVG. No emoji. No icon fonts.

## House rules from the Brandmasters OS handover (they are fixed)

- **What Gokul values:** immensely simple, few words, easy at first glance ("extremely easy, breezy"). Premium and colourful at once: flat blocks of bright colour with dark text on warm paper. "Very basic" is a rejection, and so is grey-on-grey minimalism. Readability above style: never fade text to look refined; `--ink-3` is the lightest text colour allowed.
- **One question per screen, one ink button per view.** Exactly one black primary action visible at a time.
- **People first.** Work belongs to a person with a face: show a small drawn face circle (initials on a `*-soft` tint circle are fine) for Emma and for who did each step.
- **Shape:** buttons 34px high with 9px corners (small 28, large 40); cards white, flat, 1px `--line` edge, 16px corners; colour blocks 20px corners; pills and chips fully round, 22–32px high; inputs 36px high; switches 36×21. Inner corners are always smaller than outer ones.
- **States:** every interactive thing has rest, hover, focus (2px violet outline), pressed, selected. Reversible actions happen at once and offer Undo in a toast; never "Are you sure?".
- **Colour never carries meaning alone:** pair it with a word or icon. Never white text on a bright block. Never use a bright colour as text; use the matching `*-ink` on a `*-bg`/`*-soft` tint.
- **Prefix every class** with a short module prefix of your own (for example `ve-`), so nothing clashes later.
- **Judge your own work** before you finish: squint (is there one clear first thing to look at?); three seconds (would a tired founder know what this screen wants?); remove one thing; measure alignment, do not trust your eye; would this screen embarrass us next to Linear, Notion, Stripe or Figma? If yes, it is not finished.

## Quality bar

World-class product design: the calibre of Linear, Figma, Notion, Arc. Pixel-tidy alignment, a clear grid, consistent 4/8px spacing, real density where an editor needs it and calm everywhere else. Every label is real, final copy. No lorem ipsum, no "TODO", no placeholder boxes.

Designed for a laptop: 1440×900 first, must hold together at 1280×800 with no horizontal scroll and no overlapping. The editor fills the window (100vh, no page scroll); panels scroll inside themselves.

Accessibility: text contrast 4.5:1, visible focus, buttons are real `<button>`s, reduced motion respected (the kit does this).

## Deliverable

One self-contained file in this folder, named as your assignment says, plus nothing else. Inline CSS and JS in the file, only `kit/` referenced. No network requests of any kind. Keep it under about 1,800 lines.

Before you finish, open your file in a browser yourself (the `playwright-cli` command is installed; or `npx playwright`), at 1440×900 and 1280×800, look at screenshots of all five screens, and fix what is misaligned, overlapping, cramped or broken. Check the console has no errors. Test each interaction in the list. Save your screenshots to `shots/<your-number>/`. In your final report say plainly what works, what you did not finish, and anything you are unsure about.
