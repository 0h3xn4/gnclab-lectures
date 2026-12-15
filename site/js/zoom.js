// Figures at full size. A phone shows a wide figure (two or three plots side by side) at a
// third of its size, too small to read. Tap a figure in a lesson or an explorer: it opens
// at its own pixel size in a view that scrolls both ways. Tap "Close" or press Back to leave.
import { el } from "./util.js";

const SELECTOR = ".lesson img";

let open = null;

function close() {
  if (!open) return;
  open.remove();
  open = null;
  if (history.state && history.state.zoom) history.back();
}

function show(img) {
  close();
  const big = el("img", { src: img.currentSrc || img.src, alt: img.alt || "" });
  // the figure's own pixels, but never smaller than the screen width
  big.style.width = `${Math.max(img.naturalWidth, document.documentElement.clientWidth - 16)}px`;
  open = el("div", { class: "zoom", role: "dialog", "aria-modal": "true", "aria-label": "Figure, full size" },
    el("div", { class: "zoom-bar" },
      el("span", { class: "small muted" }, "Full size. Swipe to move around."),
      el("button", { class: "btn", type: "button", onclick: close }, "Close")),
    el("div", { class: "zoom-area" }, big));
  document.body.append(open);
  history.pushState({ zoom: true }, "");     // the phone's Back button closes the figure
  open.querySelector("button").focus();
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
  // mark the zoomable figures (cursor and a corner sign) once they have loaded
  const mark = (img) => img.classList.toggle("zoomable", zoomable(img));
  document.addEventListener("load", (e) => { if (e.target.matches && e.target.matches(SELECTOR)) mark(e.target); }, true);
  window.addEventListener("resize", () => document.querySelectorAll(SELECTOR).forEach(mark));
  window.addEventListener("popstate", () => { if (open) { open.remove(); open = null; } });
  window.addEventListener("hashchange", () => { if (open) { open.remove(); open = null; } });
}
