// Light or dark colours (UX audit AUX-09), and the system insets (AUX-24). A plain script
// in <head>, so the first paint has the right colours. Sets <html data-scheme="light|dark">; style.css has the colour roles.
// - Android app: the phone's dark-theme setting, from the app (GnclabSystem.scheme()); the
//   app calls window.gnclabScheme(...) when the setting changes.
// - Browser: prefers-color-scheme.
(function () {
  var root = document.documentElement;
  var meta = document.querySelector('meta[name="theme-color"]');
  function apply(s) {
    s = s === "light" ? "light" : "dark";
    root.dataset.scheme = s;
    if (meta) meta.content = s === "light" ? "#f4f6fa" : "#10151f";   // = --bg of style.css
  }
  window.gnclabScheme = apply;
  // System bar and cutout insets in CSS px, measured by the app (Android 15+ draws the app
  // edge-to-edge; a WebView before version 136 reports 0 for env(safe-area-inset-*)).
  window.gnclabInsets = function (t, r, b, l) {
    var st = root.style;
    st.setProperty("--sys-inset-t", t + "px"); st.setProperty("--sys-inset-r", r + "px");
    st.setProperty("--sys-inset-b", b + "px"); st.setProperty("--sys-inset-l", l + "px");
  };
  var sys = window.GnclabSystem;
  if (sys && sys.insets) { try { window.gnclabInsets.apply(null, String(sys.insets()).split(",").map(Number)); } catch (e) { /* none */ } }
  if (sys && sys.scheme) { try { apply(sys.scheme()); return; } catch (e) { /* fall through */ } }
  if (window.matchMedia) {
    var mq = window.matchMedia("(prefers-color-scheme: light)");
    apply(mq.matches ? "light" : "dark");
    if (mq.addEventListener) mq.addEventListener("change", function (e) { apply(e.matches ? "light" : "dark"); });
  }
})();
