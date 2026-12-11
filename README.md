# gnclab lectures

An Android app for the gnclab video lectures. Every lecture is inside the
.apk, so it works fully offline and needs no website.

Install: download `gnclab-lectures.apk` from the
[app release](../../releases/tag/app) on the phone, open it, and allow
installs from that source when Android asks.

What it does:

- Lists the lectures by module, with poster, duration and a "watched" mark.
- Plays a lecture with English subtitles, chapters (tap to jump), speed
  control, and a "Next lecture" button.
- Remembers where you stopped and shows "Continue" at the top.
- Progress stays on the phone. Nothing is sent anywhere.

## How it is built

The lecture scripts live in the public course repository
[`0h3xn4/adcs-gnc-self-study`](https://github.com/0h3xn4/adcs-gnc-self-study)
(`lectures/mNN/LN_*.py`). Nothing in this repository is rendered by hand.

| Part | Where |
| --- | --- |
| App (HTML, CSS, JS, service worker, icons, module list) | `site/` |
| Rendered files (`mNN-LN.mp4`, `.vtt`, `.jpg`, `.json`) | assets of the release `media` |
| Catalogue `lectures.json` | built into the .apk by `tools/build_catalog.py` |
| Android wrapper (WebView, in-app file server with byte ranges for seeking) | `android/` |

Videos are kept as release assets, not in git, so the repository stays small
when lectures are rendered again.

Workflows (standard GitHub runners are free in a public repository):

- **render** (run by hand: Actions → render → Run workflow). Input
  `lectures`: `new-or-changed` (default: lectures without a render, or whose
  script changed since the last render), `all`, or ids such as
  `m08 m07.L2`. Each lecture renders in its own job (about one hour), up to 20
  in parallel. The job installs the renderer (`tools/setup-render.sh`), renders
  with `python -m gnclab.lecture_anim`, runs the audio audit, and uploads the
  files to the `media` release. Then it builds the .apk.
- **apk** (after `render`, by hand, and on pull requests): puts `site/` and
  the `media` release into the APK assets, builds a release and a debug
  .apk, installs the debug one on an Android emulator and checks list,
  playback, seeking and subtitles (screenshots in the run's artifacts), then
  attaches `gnclab-lectures.apk` to the `app` release (not on pull requests).
- **check** (pull requests): syntax, JSON, tool tests.

Signing: without secrets the .apk is signed with the runner's debug key,
which changes per run, so Android refuses to install a new build over an
old one: uninstall first (this resets the watch progress). For in-place
updates, add the secrets `APK_KEYSTORE_B64`, `APK_KEYSTORE_PASSWORD`,
`APK_KEY_ALIAS` and `APK_KEY_PASSWORD` (a keystore made with `keytool`,
base64-encoded); the build then signs with that key.

## Local test

```bash
python3 -m unittest discover -s tests -v
tools/assemble_site.sh <folder with mNN-LN.* files> _site
python3 -m http.server -d _site 8000   # the same app in a desktop browser
```

## Credits

Narration voice: Phonon 31M by Gradium (Apache-2.0), voice "Preston".
Lecture sources are cited in each lecture's "Sources" list.
