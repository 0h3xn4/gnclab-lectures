// A question in a page dialog (not window.confirm, which some web views do not show).
// The safe choice is the primary button and has the focus; Escape and the phone's Back
// button choose it too. Resolves true only for the other (destructive) choice.
import { el } from "./util.js";

let open = null;   // the dialog on screen: { close(leave) }

export function confirmDialog({ title, text, keep, leave }) {
  if (open) open.close(false);
  return new Promise((resolve) => {
    const keepBtn = el("button", { class: "btn primary", type: "button" }, keep);
    const leaveBtn = el("button", { class: "btn", type: "button" }, leave);
    const d = el("dialog", { class: "confirm", "aria-labelledby": "confirm-title", "aria-describedby": "confirm-text" },
      el("h2", { id: "confirm-title" }, title),
      el("p", { id: "confirm-text" }, text),
      el("div", { class: "row confirm-buttons" }, leaveBtn, keepBtn));
    const close = (leaveIt) => {
      if (open?.d !== d) return;
      open = null;
      d.close(); d.remove();
      resolve(leaveIt);
    };
    keepBtn.onclick = () => close(false);
    leaveBtn.onclick = () => close(true);
    d.addEventListener("cancel", (e) => { e.preventDefault(); close(false); });   // Escape
    open = { d, close };
    document.body.append(d);
    d.showModal();
    keepBtn.focus();
  });
}

// The phone's Back button while a question shows: keep (the safe choice).
export function dismissDialog() {
  if (!open) return false;
  open.close(false);
  return true;
}
