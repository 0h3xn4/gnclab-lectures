// Settings (the button at the top right of every screen). Each change works at once.
import { ctx, screen } from "./app.js";
import { el } from "./util.js";
import * as prefs from "./prefs.js";
import * as store from "./store.js";
import * as backup from "./backup.js";

const note = (id, text) => (text ? el("span", { class: "set-note", id }, text) : null);

// One row: name and note on the left, the control on the right.
function row(id, name, text, control) {
  control.id = id;
  if (text) control.setAttribute("aria-describedby", `${id}-note`);
  return el("div", { class: "set" },
    el("div", { class: "grow" }, el("label", { class: "set-name", for: id }, name), note(`${id}-note`, text)), control);
}

function pick(values, label, value, change) {
  const s = el("select", {}, values.map((v) => el("option", { value: String(v) }, label(v))));
  s.value = String(value);
  s.onchange = () => change(values.find((v) => String(v) === s.value));
  return s;
}

function onOff(id, name, text, on, change) {
  const box = el("input", { type: "checkbox", role: "switch", class: "switch", id, checked: on });
  if (text) box.setAttribute("aria-describedby", `${id}-note`);
  box.onchange = () => change(box.checked);
  return el("label", { class: "set" }, el("span", { class: "grow" }, el("span", { class: "set-name" }, name), note(`${id}-note`, text)), box);
}

function themeRow(now) {
  const names = { system: "As the phone", light: "Light", dark: "Dark" };
  return el("div", { class: "set stack", role: "radiogroup", "aria-labelledby": "set-theme" },
    el("span", { class: "set-name", id: "set-theme" }, "Theme"),
    el("div", { class: "segments" }, prefs.OPTIONS.theme.map((t) => {
      const r = el("input", { type: "radio", name: "theme", value: t, checked: t === now });
      r.onchange = () => prefs.set({ theme: t });
      return el("label", {}, r, el("span", {}, names[t]));
    })));
}

function goalRow() {
  const input = el("input", { type: "number", min: "0", max: "3000", step: "10", inputmode: "numeric", class: "goal-input",
    value: String(store.getGoal() || ""), placeholder: "none" });
  const r = row("set-goal", "Weekly goal", store.goalText(), input);
  input.onchange = () => {
    const n = Math.round(Number(input.value || 0));
    if (!(n >= 0 && n <= 3000)) { input.value = String(store.getGoal() || ""); return; }
    store.setGoal(n);
    r.querySelector(".set-note").textContent = store.goalText();
  };
  input.after(el("span", { class: "unit" }, "min"));
  return r;
}

export function show() {
  const v = screen({ title: "Settings", back: "" });
  const s = prefs.get();
  const part = (name, ...rows) => el("section", { class: "pad" }, el("h2", { class: "kicker" }, name), el("div", { class: "sets" }, rows));
  const text = row("set-text", "Text size", "On top of the font size of the phone.",
    pick(prefs.OPTIONS.text, (n) => `${n} %`, s.text, (n) => {
      prefs.set({ text: n });
      text.scrollIntoView({ block: "nearest" });     // the page above it grew: the row stays in view
    }));
  const status = el("p", { class: "small muted", role: "status" });
  // after a load or an undo: the settings of the file work at once, and the card says what happened
  const saved = backup.card(() => { prefs.apply(); show(); document.getElementById("set-backup").scrollIntoView({ block: "center" }); });
  saved.id = "set-backup";
  const appVersion = window.AcademySystem?.version?.();
  v.append(
    part("Appearance", themeRow(s.theme), text,
      row("set-code", "Code size", "In the code editor.", pick(prefs.OPTIONS.code, (n) => (n === 13 ? "13 (normal)" : String(n)), s.code, (n) => prefs.set({ code: n }))),
      el("pre", { class: "code-sample", "aria-hidden": "true" }, "def norm(v):\n    return np.sqrt(v @ v)")),
    part("Lectures",
      row("set-speed", "Speed", null, pick(prefs.SPEEDS, (x) => (x === "1" ? "1 (normal)" : x), prefs.speed(), (x) => store.put(prefs.SPEED_KEY, x))),
      onOff("set-subs", "Subtitles", null, prefs.subtitles(), (on) => store.put(prefs.SUBS_KEY, on ? "on" : "off"))),
    part("Practice",
      row("set-review", "Problems in one review", "The rest stays due for your next review.",
        pick(prefs.OPTIONS.review, (n) => (n ? `Up to ${n}` : "All due"), s.review, (n) => prefs.set({ review: n }))),
      goalRow(),
      prefs.canKeepAwake() ? onOff("set-awake", "Keep the screen on", "In lessons, practice, code and exams. Uses more battery.", s.awake, (on) => prefs.set({ awake: on })) : null),
    saved,
    el("section", { class: "pad" },
      el("button", { class: "btn", id: "set-reset", onclick: () => {
        prefs.reset();
        show();
        document.getElementById("set-reset").focus();
        document.getElementById("set-status").textContent = "The settings are back to the start values.";
      } }, "Reset settings"),
      el("p", { class: "small muted" }, "Your progress, your goal and your code stay."),
      status),
    el("p", { class: "foot muted small" }, `Course ${ctx.course.course_version || ""}${appVersion ? ` · app ${appVersion}` : ""}`));
  status.id = "set-status";
}
