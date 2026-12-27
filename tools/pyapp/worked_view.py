"""Worked examples as HTML for the app (DID-06), one layout everywhere.

The course gives an example as plain data (``adcs_academy.worked.as_dict``):
Given, Find, numbered steps (title, work lines, result), Answer, Source.
This module lays that out as HTML. The lesson pages use it at build time
(tools/build_course.py, the full example) and the app's Python engine uses
it for the "Your turn" rounds (academy_app.worked_round), so both look the
same. A step left to the learner becomes an empty slot
``<li class="wx-step wx-ask" data-n=..>``: the page puts the answer field
into it.

Plain-text notation becomes typeset text: ``A_CN`` -> A with subscript CN,
``h^p`` -> h with superscript p, ``phi`` -> φ, ``q4`` -> q with subscript
4, and a minus sign before a number becomes a real minus sign.
"""

from __future__ import annotations

import html
import re

_SUB = re.compile(r"\b([A-Za-z])_([A-Za-z0-9]+)")
_SUP = re.compile(r"\^(\w+)")
_PHI = re.compile(r"\bphi\b")
_Q = re.compile(r"\bq([1-4])\b")
_MINUS = re.compile(r"(?<![\w.])-(?=\d)")


def fmt(text: str) -> str:
    """Escape ``text`` and typeset its notation (see the module text)."""
    s = html.escape(text, quote=False)
    s = _SUB.sub(r"\1<sub>\2</sub>", s)
    s = _SUP.sub(r"<sup>\1</sup>", s)
    s = _PHI.sub("φ", s)
    s = _Q.sub(r"q<sub>\1</sub>", s)
    return _MINUS.sub("\u2212", s)


def _attr(text: str) -> str:
    return html.escape(text, quote=True)


def _matrix(name: str, rows: list[list[str]]) -> str:
    n, m = len(rows), len(rows[0]) if rows else 0
    body = "".join("<tr>" + "".join(f"<td>{fmt(x)}</td>" for x in row) + "</tr>" for row in rows)
    return (f'<span class="wx-mat"><table class="wx-matrix" aria-label="{_attr(name)}: {n} by {m} matrix">'
            f"<tbody>{body}</tbody></table></span>")


def given_html(items: list[dict]) -> str:
    out = []
    for g in items:
        name = g.get("name") or ""
        head = f'<span class="wx-name">{fmt(name)}</span> = ' if name else ""
        value = _matrix(name, g["matrix"]) if "matrix" in g else fmt(g.get("value", ""))
        note = f' <span class="wx-note">({fmt(g["note"])})</span>' if g.get("note") else ""
        out.append(f"<li>{head}{value}{note}</li>")
    return f'<ul class="wx-given">{"".join(out)}</ul>'


def solution_html(step: dict) -> str:
    """The work lines, the result and the note of a step."""
    parts = [f'<p class="wx-work">{fmt(w)}</p>' for w in step.get("work", [])]
    parts.append(f'<p class="wx-result"><span class="wx-arrow" aria-hidden="true">→</span> '
                 f'{fmt(step["result"])}</p>')
    if step.get("note"):
        parts.append(f'<p class="wx-note">{fmt(step["note"])}</p>')
    return "".join(parts)


def step_html(step: dict) -> str:
    n = int(step["n"])
    head = (f'<p class="wx-step-title"><span class="wx-num" aria-hidden="true">{n}</span>'
            f'<span class="sr-only">Step {n}: </span>{fmt(step["title"])}</p>')
    if "ask" in step:
        return (f'<li class="wx-step wx-ask" data-n="{n}">{head}'
                f'<div class="wx-body"><p class="wx-q">Your turn: {fmt(step["ask"])}</p></div></li>')
    return f'<li class="wx-step" data-n="{n}">{head}<div class="wx-body">{solution_html(step)}</div></li>'


def example_html(d: dict, *, title: bool = True) -> str:
    """The whole example (or a round: then the answer is None and not shown)."""
    parts = ['<article class="wx">']
    if title:
        t = d["title"]
        parts.append(f'<h4 class="wx-title">{fmt(t[:1].upper() + t[1:])}</h4>')
    parts.append('<dl class="wx-task">'
                 f'<dt>Given</dt><dd>{given_html(d["given"])}</dd>'
                 f'<dt>Find</dt><dd>{fmt(d["find"])}</dd></dl>')
    parts.append('<ol class="wx-steps">' + "".join(step_html(s) for s in d["steps"]) + "</ol>")
    if d.get("answer"):
        parts.append(f'<p class="wx-answer"><span class="wx-label">Answer</span> {fmt(d["answer"])}</p>')
    if d.get("source"):
        parts.append(f'<p class="wx-source">Source: {fmt(d["source"])}</p>')
    parts.append("</article>")
    return "".join(parts)
