// Light or dark colours (UX audit AUX-09), and the system insets (AUX-24). A plain script
// in <head>, so the first paint has the right colours. Sets <html data-scheme="light|dark">; style.css has the colour roles.
// - Android app: the phone's dark-theme setting, from the app (AcademySystem.scheme()); the
//   app calls window.academyScheme(...) when the setting changes.
// - Browser: prefers-color-scheme.
// - A theme that the learner chose in Settings wins over both; the text size of Settings is set here
//   too (js/prefs.js writes them and calls window.academyLook() after a change).
(function () {
  var root = document.documentElement;
  var meta = document.querySelector('meta[name="theme-color"]');
  var system = "dark";
  function paint() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem("adcs-academy:settings")); } catch (e) { /* not readable: as the phone */ }
    var size = saved && Number(saved.text);
    root.style.fontSize = size >= 90 && size <= 150 && size !== 100 ? size + "%" : "";   // every size in style.css is in rem
    var s = saved && (saved.theme === "light" || saved.theme === "dark") ? saved.theme : system;
    root.dataset.scheme = s;
    if (meta) meta.content = s === "light" ? "#f3f4f9" : "#111318";   // = --bg of style.css
  }
  function apply(s) { system = s === "light" ? "light" : "dark"; paint(); }
  window.academyScheme = apply;
  // System bar and cutout insets in CSS px, measured by the app (Android 15+ draws the app
  // edge-to-edge; a WebView before version 136 reports 0 for env(safe-area-inset-*)).
  window.academyInsets = function (t, r, b, l) {
    var st = root.style;
    st.setProperty("--sys-inset-t", t + "px"); st.setProperty("--sys-inset-r", r + "px");
    st.setProperty("--sys-inset-b", b + "px"); st.setProperty("--sys-inset-l", l + "px");
  };
  var sys = window.AcademySystem;
  if (sys && sys.insets) { try { window.academyInsets.apply(null, String(sys.insets()).split(",").map(Number)); } catch (e) { /* none */ } }
  if (sys && sys.scheme) {
    window.academyLook = function () { apply(sys.scheme()); };
    try { window.academyLook(); return; } catch (e) { /* fall through */ }
  }
  window.academyLook = paint;
  if (window.matchMedia) {
    var mq = window.matchMedia("(prefers-color-scheme: light)");
    apply(mq.matches ? "light" : "dark");
    if (mq.addEventListener) mq.addEventListener("change", function (e) { apply(e.matches ? "light" : "dark"); });
  }
})();
