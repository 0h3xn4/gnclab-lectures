"""A small stand-in for ipywidgets, for the adcs-academy app.

The lesson explorers (adcs_academy/viz*.py) call ``interact(show, name=slider)``.
In a notebook that draws sliders. In the app there is no notebook: this
module keeps the slider settings and hands them to the host, which draws its
own controls and calls ``show`` again when a value changes. Without a host
(the build of the lesson pages), ``interact`` calls ``show`` once with the
start values.

Only the parts that the course uses exist here: interact, FloatSlider,
FloatLogSlider, IntSlider, Checkbox, Layout.
"""

from __future__ import annotations

# The app sets this to a function (fn, controls) -> None. None: call fn once.
host = None


class Layout:
    def __init__(self, **kw):
        self.kw = kw


class _Control:
    kind = "float"

    def __init__(self, value=None, description="", **kw):
        self.description = description
        self.value = value
        self.kw = kw

    def spec(self, name: str) -> dict:
        d = {"name": name, "kind": self.kind, "label": self.description or name, "value": self.value}
        for k in ("min", "max", "step", "base"):
            if k in self.kw:
                d[k] = self.kw[k]
        return d


class FloatSlider(_Control):
    kind = "float"

    def __init__(self, value=None, min=0.0, max=10.0, step=0.1, **kw):
        super().__init__(value=min if value is None else value, min=min, max=max, step=step, **kw)


class IntSlider(_Control):
    kind = "int"

    def __init__(self, value=None, min=0, max=100, step=1, **kw):
        super().__init__(value=min if value is None else value, min=min, max=max, step=step, **kw)


class FloatLogSlider(_Control):
    """``min``/``max``/``step`` are exponents of ``base``; ``value`` is the value itself."""

    kind = "log"

    def __init__(self, value=None, base=10.0, min=0.0, max=4.0, step=0.1, **kw):
        super().__init__(value=base ** min if value is None else value, base=base, min=min,
                         max=max, step=step, **kw)


class Checkbox(_Control):
    kind = "bool"

    def __init__(self, value=False, **kw):
        super().__init__(value=bool(value), **kw)


def _control(name, v):
    if isinstance(v, _Control):
        return v
    if isinstance(v, bool):
        return Checkbox(value=v, description=name)
    if isinstance(v, tuple) and len(v) in (2, 3):
        lo, hi = v[0], v[1]
        step = v[2] if len(v) == 3 else (hi - lo) / 100
        ints = all(isinstance(x, int) for x in v)
        cls = IntSlider if ints else FloatSlider
        return cls(value=(lo + hi) / 2 if not ints else (lo + hi) // 2, min=lo, max=hi, step=step,
                   description=name)
    raise TypeError(f"the app cannot show a control for {name}={v!r}")


def interact(fn=None, **kw):
    if fn is None:                              # used as a decorator: @interact(x=...)
        return lambda f: interact(f, **kw)
    controls = {name: _control(name, v) for name, v in kw.items()}
    if host is not None:
        host(fn, controls)
    else:
        fn(**{name: c.value for name, c in controls.items()})
    return fn
