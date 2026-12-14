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
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent / "pyodide" / "node_modules" / "pyodide"
PACKAGES = ["numpy", "scipy", "sympy", "pytest", "matplotlib"]
RUNTIME = ["pyodide.js", "pyodide.mjs", "pyodide.asm.js", "pyodide.asm.wasm", "python_stdlib.zip",
           "pyodide-lock.json", "package.json"]
CACHE = Path(os.environ.get("PYODIDE_CACHE", Path(tempfile.gettempdir()) / "pyodide-cache"))


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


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
            urllib.request.urlretrieve(base + entry["file_name"], cached)
        if sha256(cached) != entry["sha256"]:
            raise SystemExit(f"{entry['file_name']}: SHA-256 does not match pyodide-lock.json")
        shutil.copy(cached, out / entry["file_name"])
        size += cached.stat().st_size
    print(f"Pyodide {version}: {len(names)} packages ({', '.join(names)}), {size / 1e6:.0f} MB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
