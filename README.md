# gnclab lectures

A phone app for the gnclab video lectures. It is a static web app (PWA) on
GitHub Pages: open it in the phone browser and use "Add to Home Screen".

What it does:

- Lists the lectures by module, with poster, duration and a "watched" mark.
- Plays a lecture with English subtitles, chapters (tap to jump), speed
  control, and a "Next lecture" button.
- Remembers where you stopped and shows "Continue" at the top.
- "Save offline" stores a lecture on the phone; it then plays without network.
- Progress stays on the phone (browser storage). Nothing is sent anywhere.

## How it is built

The lecture scripts live in the public course repository
[`0h3xn4/adcs-gnc-self-study`](https://github.com/0h3xn4/adcs-gnc-self-study)
(`lectures/mNN/LN_*.py`). Nothing in this repository is rendered by hand.

| Part | Where |
| --- | --- |
| App (HTML, CSS, JS, service worker, icons, module list) | `site/` |
| Rendered files (`mNN-LN.mp4`, `.vtt`, `.jpg`, `.json`) | assets of the release `media` |
| Catalogue `lectures.json` | built on deploy by `tools/build_catalog.py` |

Videos are kept as release assets, not in git, so the repository stays small
when lectures are rendered again.

Workflows (standard GitHub runners are free in a public repository):

- **render** (run by hand: Actions → render → Run workflow). Input
  `lectures`: `new-or-changed` (default: lectures without a render, or whose
  script changed since the last render), `all`, or ids such as
  `m08 m07.L2`. Each lecture renders in its own job (about one hour), up to 20
  in parallel. The job installs the renderer (`tools/setup-render.sh`), renders
  with `python -m gnclab.lecture_anim`, runs the audio audit, and uploads the
  files to the `media` release. Then it deploys the site.
- **site** (on every push to `main`): app + `media` release → Pages.
- **check** (pull requests): syntax, JSON, tool tests.

One-time settings (repository owner):

1. Settings → General → Danger zone: make the repository public.
2. Settings → Pages → Build and deployment → Source: **GitHub Actions**.

## Local test

```bash
python3 -m unittest discover -s tests -v
tools/assemble_site.sh <folder with mNN-LN.* files> _site
python3 -m http.server -d _site 8000
```

## Credits

Narration voice: Phonon 31M by Gradium (Apache-2.0), voice "Preston".
Lecture sources are cited in each lecture's "Sources" list.
