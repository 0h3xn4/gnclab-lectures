// Error messages (UX audit AUX-14): one plain sentence on what did not work, the likely
// cause, and the next step. The technical text is folded under "Details". A "Try again"
// button where trying again can help.
import { el } from "./util.js";

// Cause and next step for an error from the Python engine (engine.js).
export function explain(e) {
  const m = String(e?.message ?? e ?? "");
  if (e?.timeout) return {
    cause: `It ran longer than the time limit of ${Math.round((e.limit || 0) / 1000)} s, so Python was stopped and started again.`,
    next: "Look for a loop that never ends in your code. Then try again." };
  if (e?.stopped) return { cause: "Python was stopped.", next: "Try again when you are ready." };
  if (/missing from the app|is not in this app/.test(m)) return {
    cause: "A Python package that this needs is missing from this version of the app.",
    next: "Install the newest version of the app." };
  if (e?.crashed || /^Python could not start/.test(m)) return {
    cause: "Python could not start, or it stopped working on this phone.",
    next: "Try again. If it happens again, close the app and open it again." };
  return { cause: "The course's Python code stopped with an error.", next: "Try again. If it happens again, close the app and open it again." };
}

// what: what did not work ("The problem could not be made."). error: the Error (for the
// cause and the details), or give cause/next yourself. retry: a function for "Try again".
// The box is made of spans so that it can also stand in a status line (<p>).
export function errorBox({ what, error = null, cause, next, retry = null, retryLabel = "Try again" }) {
  const ex = error ? explain(error) : {};
  const shown = cause ?? ex.cause;
  let detail = error ? String(error.message ?? error).trim() : "";
  const bare = (t) => String(t ?? "").trim().replace(/\.$/, "");
  if (error?.stopped || bare(detail) === bare(shown)) detail = "";   // nothing more to show
  const btn = retry ? el("button", { class: "btn", type: "button" }, retryLabel) : null;
  if (btn) btn.onclick = () => { btn.disabled = true; retry(); };
  return el("span", { class: "error-box", role: "alert" },
    el("strong", { class: "bad" }, what),
    el("span", {}, shown, " ", next ?? ex.next),
    btn,
    detail ? el("details", { class: "small muted" }, el("summary", {}, "Details"), el("pre", { class: "msg" }, detail)) : null);
}
