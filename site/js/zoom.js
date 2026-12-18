// Figures at full size. A phone shows a wide figure (two or three plots side by side) at a
// third of its size, too small to read. Tap a figure in a lesson or an explorer (or focus it
// and press Enter): it opens at its own pixel size in a view that scrolls both ways.
// "Close", Back or Escape leave it. With a keyboard (tablet, ChromeOS): the focus stays in
// the view, the arrow keys move the figure, "Fit to screen" shows all of it (UX audit AUX-19).
import { el } from "./util.js";

const SELECTOR = ".lesson img";

let open = null, before = null;

function remove() {
  if (!open) return;
  open.remove();
  open = null;
  if (before && before.isConnected) before.focus({ preventScroll: true });   // back where the learner was
  before = null;
}

function close() {
  if (!open) return;
  remove();
  if (history.state && history.state.zoom) history.back();
}

function show(img) {
  close();
  before = document.activeElement;
  const big = el("img", { src: img.currentSrc || img.src, alt: img.alt || "" });
  // the figure's own pixels, but never smaller than the screen width
  const full = `${Math.max(img.naturalWidth, document.documentElement.clientWidth - 16)}px`;
  big.style.width = full;
  const area = el("div", { class: "zoom-area", tabindex: "0", "aria-label": "Figure. Arrow keys move it." }, big);
  const fit = el("button", { class: "btn", type: "button", "aria-pressed": "false" }, "Fit to screen");
  fit.onclick = () => {
    const on = fit.getAttribute("aria-pressed") !== "true";
    fit.setAttribute("aria-pressed", String(on));
    big.style.width = on ? "100%" : full;
  };
  const closeBtn = el("button", { class: "btn", type: "button", onclick: close }, "Close");
  open = el("div", { class: "zoom", role: "dialog", "aria-modal": "true", "aria-label": "Figure, full size" },
    el("div", { class: "zoom-bar" },
      el("span", { class: "small muted grow" }, "Full size. Swipe to move around."), fit, closeBtn),
    area);
  open.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key !== "Tab") return;
    // keep the focus inside the view
    const stops = [fit, closeBtn, area];
    const i = stops.indexOf(document.activeElement);
    const next = stops[(i + (e.shiftKey ? stops.length - 1 : 1)) % stops.length] || stops[0];
    e.preventDefault();
    next.focus();
  });
  document.body.append(open);
  history.pushState({ zoom: true }, "");     // the phone's Back button closes the figure
  closeBtn.focus();
}

// Only figures that are shown smaller than their own size are worth opening.
function zoomable(img) {
  return img.matches(SELECTOR) && img.naturalWidth > img.clientWidth * 1.15;
}

export function install() {
  document.addEventListener("click", (e) => {
    const img = e.target.closest && e.target.closest(SELECTOR);
    if (img && zoomable(img)) show(img);
  });
  document.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches && e.target.matches(`${SELECTOR}.zoomable`)) { e.preventDefault(); show(e.target); }
  });
  // mark the zoomable figures (cursor, a corner sign, keyboard focus) once they have loaded
  const mark = (img) => {
    const z = zoomable(img);
    img.classList.toggle("zoomable", z);
    if (z) { img.tabIndex = 0; img.title = "Open at full size"; } else { img.removeAttribute("tabindex"); img.removeAttribute("title"); }
  };
  document.addEventListener("load", (e) => { if (e.target.matches && e.target.matches(SELECTOR)) mark(e.target); }, true);
  // explorer figures arrive already decoded (practice.js showOutputs): no load event here
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      for (const img of n.matches(SELECTOR) ? [n] : n.querySelectorAll(SELECTOR)) if (img.complete && img.naturalWidth) mark(img);
    }
  }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener("resize", () => document.querySelectorAll(SELECTOR).forEach(mark));
  window.addEventListener("popstate", () => { if (open) remove(); });
  window.addEventListener("hashchange", () => { if (open) remove(); });
}
