# ADCS Academy

ADCS Academy is a course on ADCS, GNC and flight dynamics. This is its Android
app. The whole course and every lecture are inside the .apk, so it works
fully offline and needs no website.

Install: download `ADCS-Academy.apk` from the
[app release](../../releases/tag/app) on the phone, open it, and allow
installs from that source when Android asks. Each release of the
[course](https://github.com/0h3xn4/adcs-academy/releases/latest) has
the same file attached.

As for every new build, uninstall the old app first (see "Signing" below):
save your progress to a file before, and load it again in the new app. After
course version 0.29 the app has a new package name, so Android shows it as a
second app: save your progress in the old one, load it in the new one, then
uninstall the old one.

What it does:

- **Learn**: every module and lesson of the course, with the lesson text,
  maths, figures, objectives, "Check yourself" questions and the module
  project brief. A lesson links to its lecture. The "See it" explorers run
  live in the app.
- **Lectures**: plays a lecture with English subtitles, chapters (tap to
  jump), speed control, and a "Next lecture" button. Remembers where you
  stopped. Works in landscape too. The introduction to the course (`m00`)
  comes first. The nine videos of the hardware project
  (the drone labs, series `h01`) have their own group at the end; a module
  page links to the video for its drone lab.
- **Practice**: numeric drills with fresh numbers, the daily review queue
  and derivation checks. The app runs the course's own Python (Pyodide), so
  the answers are checked with the same rules as `adcs-academy drill` and
  `adcs-academy derive`.
- **Code**: the module's workspace file in an editor, graded by the lesson's
  checks, as `adcs-academy check` does. The code stays on the phone.
- **Exams**: the offline module exam, the same as `adcs-academy exam` on a
  computer: 10 questions, no feedback until the end, 7 out of 10 opens the
  next module.
- **Progress**: lessons read, lectures watched, code, drills and derivations
  per module. Save the progress to a file and load it again (needed after an
  uninstall, see "Signing" below).
- **Settings** (the button at the top right): light or dark theme, text and
  code size, lecture speed and subtitles, problems in one review, the weekly
  goal, and a screen that stays on while you learn.
- Progress stays on the phone. Nothing is sent anywhere. It does not sync
  with the course on a computer.

<p>
<img src="https://raw.githubusercontent.com/0h3xn4/adcs-academy/main/docs/img/screenshots/phone-learn.png" alt="Learn tab: next step and the module list" width="160">
<img src="https://raw.githubusercontent.com/0h3xn4/adcs-academy/main/docs/img/screenshots/phone-lesson.png" alt="A lesson with its maths" width="160">
<img src="https://raw.githubusercontent.com/0h3xn4/adcs-academy/main/docs/img/screenshots/phone-player.png" alt="Lecture player with chapters" width="160">
<img src="https://raw.githubusercontent.com/0h3xn4/adcs-academy/main/docs/img/screenshots/phone-drill.png" alt="A numeric drill in a lesson" width="160">
<img src="https://raw.githubusercontent.com/0h3xn4/adcs-academy/main/docs/img/screenshots/phone-exam.png" alt="The module exam, first question" width="160">
<img src="https://raw.githubusercontent.com/0h3xn4/adcs-academy/main/docs/img/screenshots/phone-settings.png" alt="The settings" width="160">
</p>

(The pictures are the ones of the course's guide, so they change there.)

## How it is built

The lecture scripts live in the public course repository
[`0h3xn4/adcs-academy`](https://github.com/0h3xn4/adcs-academy)
(`lectures/mNN/LN_*.py`, and `lectures/h01/` for the hardware project). Nothing in this repository is rendered by hand.

| Part | Where |
| --- | --- |
| App (HTML, CSS, JS modules in `site/js/`, icons, module list) | `site/` |
| Course bundle (`course/course.json`, lesson pages, figures) | built into the .apk by `tools/build_course.py` from the course repository |
| Finished videos, subtitles, posters, chapters and sources | in the course repository (`videos/`, `adcs_academy/app/videos.txt`); the .apk build takes them from there |
| Output of a render (`mNN-LN.mp4`, `.vtt`, `.jpg`, `.video.txt`) | assets of the release `media` |
| Catalogue `lectures.json` | built into the .apk by `tools/build_catalog.py` |
| Android wrapper (WebView, in-app file server with byte ranges for seeking) | `android/` |
| Logo and app icons (adaptive Android icon, web icons, header logo) | drawn by `tools/make_icons.py --png` (edit the script, not the files) |

A render writes to the release `media`. When the video is final, it goes into the
course repository with `lectures/pipeline/add_video.py` and a pull request there.
Learners and the app get it from the course repository.

The renderer also writes a `.json` file with the whole narration and its check
results. It is never published: no workflow may upload it.

Workflows (standard GitHub runners are free in a public repository):

- **render** (run by hand: Actions → render → Run workflow). Input
  `lectures`: `new-or-changed` (default: lectures without a render, or whose
  script changed since the last render), `all`, or ids such as
  `m08 m07.L2`. Each lecture renders in its own job (about half an hour), up to 20
  in parallel. The job installs the renderer (`tools/setup-render.sh`), renders
  with `python -m adcs_academy.lecture_anim`, runs the audio audit, and uploads the
  files to the `media` release. With `app` switched on, it then builds the .apk.
  A lecture with a script file (`LN_*.script.md` in the course repository) gets
  its voice from a narration pack: one audio file per passage plus word times.
  Input `voice_ref` names the branch with new packs in `voice/mNN-LN/`. The
  render stores the pack as `mNN-LN.voice.zip` in the `media` release and uses
  it again when `voice_ref` is empty, so the branch is never merged.
- **apk** (after `render`, by hand, on pushes to `main` that change the app,
  and on pull requests): checks out the course repository (input
  `course_ref`, default `main`), builds the course bundle (lesson Markdown to
  HTML, maths rendered with KaTeX at build time, "See it" figures run with
  matplotlib), puts `site/`, the course and its videos into the APK
  assets, builds a release and a debug
  .apk, installs the debug one on an Android emulator and checks list,
  playback, seeking, subtitles, the page layout, the landscape player and
  figure zoom (screenshots in the run's artifacts), then
  attaches `ADCS-Academy.apk` and `app-info.json` (app version, course
  release it was built from) to the `app` release (not on pull requests).
  Every hour it also checks the course's latest release: when the app was
  built from an older one, it builds the app from the new release. The
  course repository copies the .apk to its latest release (its workflow
  `android-app.yml`, hourly and after each release).
- **youtube** (by hand; input `lectures`: `all` or ids): makes the YouTube
  versions from the videos in the course repository with `tools/youtube.py` and stores them in
  the release `youtube`: louder sound, a note that the narrator is an AI voice,
  an end card, a thumbnail and subtitles. It uploads nothing to YouTube. The
  titles and descriptions come from `tools/youtube.py texts`: with every source
  in full (`tools/youtube-sources.json`) and the disclaimers. Texts and
  thumbnail pictures (a second of the lecture and a part of the frame) are in
  `tools/youtube.json`: when a lecture changes, check its entry there.
- **listen** (a push of new narration packs, `voice/mNN-LN/`, to a branch):
  a second listening. Two recognisers check if the words of the script are
  understood. The result is in the log; it changes nothing.
- **check** (pull requests): syntax, JSON, an old progress file, the code
  editor, tool tests.

Signing: without secrets the .apk is signed with the runner's debug key,
which changes per run, so Android refuses to install a new build over an
old one: uninstall first (this resets the watch progress). For in-place
updates, add the secrets `APK_KEYSTORE_B64`, `APK_KEYSTORE_PASSWORD`,
`APK_KEY_ALIAS` and `APK_KEY_PASSWORD` (a keystore made with `keytool`,
base64-encoded); the build then signs with that key.

## Local test

```bash
pip install "markdown-it-py==4.4.0" && python3 -m unittest discover -s tests -v
node tests/test_backup.mjs && node tests/test_code.mjs
npm ci --prefix tools/katex && npm ci --prefix tools/pyodide
# with the course repository checked out (with its videos) and installed (pip install -e <course>):
tools/assemble_site.sh _site <course repo>   # needs python3.13, the Python version of Pyodide
npx http-server _site -p 8000   # the same app in a desktop browser (needs byte ranges for seeking)
```

`NO_PYODIDE=1` in front of `tools/assemble_site.sh` leaves Python out. That is
faster, but the app then has no practice, code checks or exams.

## Credits and disclaimer

Narration: Chatterbox Turbo by Resemble AI (MIT), an AI voice modelled on the
author's own voice with the author's consent; cleaned with DeepFilterNet (MIT
or Apache-2.0). Pictures: our own code with Manim (MIT), LaTeX and the font
Inter (SIL OFL). Map outlines: Natural Earth (public domain).

Each lecture shows its sources on screen and in its "Sources" list. The full
references of all sources are in `tools/youtube-sources.json`.
The app shows the course's own pages on the Learn tab, under "About the course":
[Sources](https://github.com/0h3xn4/adcs-academy/blob/main/docs/sources.md) and
[Disclaimer](https://github.com/0h3xn4/adcs-academy/blob/main/docs/disclaimer.md).

The videos and the app are for learning only. They can contain errors and come
without any warranty. Do not use them as the only basis for decisions about
real hardware, flights or safety. The authors, publishers, agencies and
companies named as sources have not checked, approved or endorsed them, and
ADCS Academy is not connected with them. Names and trademarks belong to their
owners.

## Licence of the videos

The videos, subtitles and thumbnails in the releases of this repository and in
the app have the licence
[CC BY-NC-ND 4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/): share
them unchanged and with credit to ADCS Academy, but not for money.
