#!/usr/bin/env python3
"""Compile the Python files in Pyodide's packages, so that Python starts faster on the phone.

Usage: python3.13 tools/compile_wheels.py <pyodide dir>

The packages come as source (.py). Python in the browser keeps no compiled files between
two starts, so it compiled numpy, scipy and sympy again each time: about 40 % of the start time.
This tool runs at build time, after tools/fetch_pyodide.py has checked every file. In each
wheel (also in extra/) it replaces x.py with its compiled x.pyc and leaves the packages' own tests
out, then writes the new SHA-256 into pyodide-lock.json (Pyodide checks it at load time).

Compiled files fit one Python version only: run it with the version that the lock file names.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor
from importlib._bootstrap_external import _code_to_hash_pyc
from pathlib import Path


def compiled(source: bytes, name: str) -> bytes:
    """A .pyc without a check against the source file (the source is not in the app)."""
    code = compile(source, name, "exec", dont_inherit=True, optimize=0)
    return bytes(_code_to_hash_pyc(code, importlib.util.source_hash(source), False))


def compile_wheel(path: Path) -> tuple[int, int]:
    """Rewrite one wheel in place. Returns (files compiled, files left out)."""
    done = dropped = 0
    new = path.with_name(path.name + ".new")
    with zipfile.ZipFile(path) as src, zipfile.ZipFile(new, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as out:
        names = {i.filename for i in src.infolist()}
        for info in src.infolist():
            name = info.filename
            if info.is_dir():
                continue
            if "/tests/" in name:
                dropped += 1
                continue
            data = src.read(info)
            # a name with a dash or a dot is a script or a template, not a module
            if name.endswith(".py") and name + "c" not in names and Path(name).stem.isidentifier():
                try:
                    data, name = compiled(data, name), name + "c"
                    done += 1
                except SyntaxError:          # a file for another Python version: keep it as it is
                    pass
            out.writestr(zipfile.ZipInfo(name, (1981, 1, 1, 1, 1, 2)), data, zipfile.ZIP_DEFLATED, 9)
    new.replace(path)
    return done, dropped


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    folder = Path(sys.argv[1])
    lock_file = folder / "pyodide-lock.json"
    lock = json.loads(lock_file.read_text())
    want = ".".join(lock["info"]["python"].split(".")[:2])
    have = ".".join(map(str, sys.version_info[:2]))
    if want != have:
        raise SystemExit(f"Pyodide has Python {want}, this is Python {have}: run with python{want}")
    wheels = sorted(folder.glob("*.whl")) + sorted((folder / "extra").glob("*.whl"))
    before = sum(w.stat().st_size for w in wheels)
    with ProcessPoolExecutor() as pool:
        counts = list(pool.map(compile_wheel, wheels))
    for entry in lock["packages"].values():
        wheel = folder / entry["file_name"]
        if wheel.exists():
            entry["sha256"] = hashlib.sha256(wheel.read_bytes()).hexdigest()
    lock_file.write_text(json.dumps(lock))
    after = sum(w.stat().st_size for w in wheels)
    print(f"{len(wheels)} packages: {sum(c for c, _ in counts)} files compiled, {sum(d for _, d in counts)} test files "
          f"left out, {before / 1e6:.0f} -> {after / 1e6:.0f} MB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
