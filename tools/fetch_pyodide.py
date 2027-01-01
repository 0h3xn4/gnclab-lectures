#!/usr/bin/env python3
"""Put Pyodide (Python in WebAssembly) and the packages the app needs into a folder.

Usage: python3 tools/fetch_pyodide.py <out dir>
Needs: npm ci --prefix tools/pyodide (the runtime, pinned with its npm integrity hash).

The runtime files come from the npm package `pyodide`. Its pyodide-lock.json
lists every package with its SHA-256. This script downloads the packages in
PACKAGES and their dependencies from the Pyodide CDN and checks each file
against that SHA-256, so every byte is pinned by tools/pyodide/package-lock.json.

The app runs the course's own Python code with it: drill generators, answer
and derivation checks, lesson graders (pytest) and the explorer figures.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent / "pyodide" / "node_modules" / "pyodide"
PACKAGES = ["numpy", "scipy", "sympy", "pytest", "matplotlib", "cvxpy-base"]     # cvxpy: M09 L3
RUNTIME = ["pyodide.js", "pyodide.mjs", "pyodide.asm.js", "pyodide.asm.wasm", "python_stdlib.zip",
           "pyodide-lock.json", "package.json"]
# Pure-Python wheels from PyPI that Pyodide does not ship (graders of M04 L4 and M07).
EXTRA = {
    "control": ("https://files.pythonhosted.org/packages/f2/0a/9f4c2a811b065c92f2483f26657dca373699388c959193ef27a644af1805/control-0.10.2-py3-none-any.whl",
                "8f7b5c58f5ccd761a6c070e3dedceca4c53c7a9cf105fcc22caba7a67f99025a"),
    "sgp4": ("https://files.pythonhosted.org/packages/78/cd/06dc91b31f2b919e788396c2cb5ad313d5ce0754321165343fd585c4be53/sgp4-2.27-py3-none-any.whl",
             "5f3f5716649988b638fbe7fcda592830e0956f548ca273b93cfa5f75917b9087"),
}
CACHE = Path(os.environ.get("PYODIDE_CACHE", Path(tempfile.gettempdir()) / "pyodide-cache"))


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def fetch(url: str, dest: Path, tries: int = 4, wait: float = 2.0) -> None:
    """Download url to dest. A dropped connection (CDN TLS reset, timeout) is tried again
    up to `tries` times with a growing wait; a partial file never stays at dest."""
    part = dest.with_name(dest.name + ".part")
    for attempt in range(1, tries + 1):
        try:
            urllib.request.urlretrieve(url, part)
            part.replace(dest)
            return
        except (urllib.error.URLError, OSError) as exc:
            part.unlink(missing_ok=True)
            if attempt == tries:
                raise
            print(f"download of {url} failed ({exc}); try {attempt + 1} of {tries} in {wait * attempt:.0f} s", file=sys.stderr)
            time.sleep(wait * attempt)


def closure(lock: dict, names: list[str]) -> list[str]:
    pkgs, seen, todo = lock["packages"], [], list(names)
    while todo:
        n = todo.pop(0).lower()
        if n in seen:
            continue
        if n not in pkgs:
            raise SystemExit(f"package {n} is not in this Pyodide")
        seen.append(n)
        todo.extend(pkgs[n]["depends"])
    return sorted(seen)


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    out = Path(sys.argv[1])
    if not (ROOT / "pyodide-lock.json").exists():
        raise SystemExit("run `npm ci --prefix tools/pyodide` first")
    version = json.loads((ROOT / "package.json").read_text())["version"]
    base = os.environ.get("PYODIDE_BASE_URL", f"https://cdn.jsdelivr.net/pyodide/v{version}/full/")
    lock = json.loads((ROOT / "pyodide-lock.json").read_text())
    names = closure(lock, PACKAGES)
    out.mkdir(parents=True, exist_ok=True)
    CACHE.mkdir(parents=True, exist_ok=True)
    for f in RUNTIME:
        shutil.copy(ROOT / f, out / f)
    size = sum((out / f).stat().st_size for f in RUNTIME)
    for n in names:
        entry = lock["packages"][n]
        cached = CACHE / entry["file_name"]
        if not cached.exists() or sha256(cached) != entry["sha256"]:
            fetch(base + entry["file_name"], cached)
        if sha256(cached) != entry["sha256"]:
            raise SystemExit(f"{entry['file_name']}: SHA-256 does not match pyodide-lock.json")
        shutil.copy(cached, out / entry["file_name"])
        size += cached.stat().st_size
    (out / "extra").mkdir(exist_ok=True)
    index = {}
    for name, (url, digest) in EXTRA.items():
        fname = url.rsplit("/", 1)[1]
        cached = CACHE / fname
        if not cached.exists() or sha256(cached) != digest:
            fetch(url, cached)
        if sha256(cached) != digest:
            raise SystemExit(f"{fname}: SHA-256 does not match the pinned value")
        shutil.copy(cached, out / "extra" / fname)
        index[name] = f"extra/{fname}"
        size += cached.stat().st_size
    (out / "extra" / "index.json").write_text(json.dumps(index, indent=1) + "\n")
    print(f"Pyodide {version}: {len(names)} packages ({', '.join(names)}) + {', '.join(EXTRA)}, {size / 1e6:.0f} MB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
