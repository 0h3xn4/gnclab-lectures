// The learner's settings: read, change, apply. The screen for them is settings.js. Stored as
// "adcs-academy:settings"; lecture speed and subtitles keep the keys that the player always used.
// scheme.js reads theme and text size from the same key before the first paint.
import { put } from "./store.js";

export const KEY = "adcs-academy:settings";
export const SPEED_KEY = "adcs-academy:speed", SUBS_KEY = "adcs-academy:subtitles";
export const SPEEDS = ["0.75", "1", "1.25", "1.5", "1.75", "2"];

// The allowed values. The first five names and values match the desktop app's Settings where both have one.
export const OPTIONS = {
  theme: ["system", "light", "dark"],
  text: [90, 100, 115, 130, 150],     // per cent, on top of the phone's own font size
  code: [11, 13, 15, 17],             // px, in the code editor
  review: [5, 10, 15, 20, 30, 0],     // problems in one review; 0 = all that are due
  awake: [false, true],               // keep the screen on (only in the Android app)
};
const DEFAULTS = { theme: "system", text: 100, code: 13, review: 15, awake: false };

// A value that is missing or not allowed (a file edited by hand) is the default.
export function get() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { /* not readable: the defaults */ }
  return Object.fromEntries(Object.entries(DEFAULTS).map(([k, d]) => [k, OPTIONS[k].includes(saved?.[k]) ? saved[k] : d]));
}

export function set(patch) { put(KEY, JSON.stringify({ ...get(), ...patch })); apply(); }

export function reset() {
  for (const k of [KEY, SPEED_KEY, SUBS_KEY]) localStorage.removeItem(k);
  apply();
}

export function speed() { const s = localStorage.getItem(SPEED_KEY); return SPEEDS.includes(s) ? s : "1"; }
export const subtitles = () => localStorage.getItem(SUBS_KEY) === "on";

// ---------- apply ----------
const app = () => window.AcademySystem;
export const canKeepAwake = () => typeof app()?.keepAwake === "function";

// The screens where a learner reads, thinks or writes for minutes without a touch.
const LONG = /^(m\d\d\.L\d+|m\d\d\/project|code\/.+|exam\/.+|practice)$/;
let screenNow = "";
export function keepAwake(hash = screenNow) {
  screenNow = hash;
  if (canKeepAwake()) app().keepAwake(get().awake && LONG.test(hash));
}

export function apply() {
  const s = get(), css = document.documentElement.style;
  if (typeof app()?.setTheme === "function") app().setTheme(s.theme);   // the system bars, and the colour before the next start
  window.academyLook?.();                                              // scheme.js: theme and text size
  css.setProperty("--code-fs", `${s.code}px`);
  keepAwake();
  window.dispatchEvent(new Event("resize"));                            // header and tab bar measure themselves again
}
