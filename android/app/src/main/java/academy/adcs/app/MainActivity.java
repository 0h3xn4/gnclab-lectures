package academy.adcs.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.res.AssetFileDescriptor;
import android.content.res.AssetManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.io.ByteArrayOutputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * ADCS Academy: a WebView that shows the web app from the APK's
 * assets (assets/www). Pages, catalogue, subtitles and videos are all inside the
 * APK. Requests to https://adcs-academy.local/ are answered from the assets. Video
 * seeking works because WebView skips into the returned stream itself (see serve()).
 * Keep HOST and the package name: the progress in localStorage belongs to the
 * https://adcs-academy.local origin, and a new package name would be a different app.
 */
public class MainActivity extends Activity {
    static final String HOST = "adcs-academy.local";
    static final String START = "https://" + HOST + "/index.html";
    static final Pattern RANGE = Pattern.compile("bytes=(\\d*)-(\\d*)");
    static final int SAVE_FILE = 1, OPEN_FILE = 2;
    private static String restartAt;    // the page to open after its process stopped (onRenderProcessGone)
    private static long stoppedAt;

    private WebView web;
    private FrameLayout root;
    private View fullView;
    private WebChromeClient.CustomViewCallback fullCallback;
    private WebChromeClient chrome;
    private Object backCallback;        // OnBackInvokedCallback (Android 13+)
    private boolean backRegistered;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        theme = getPreferences(MODE_PRIVATE).getString("theme", "system");
        // Debug builds only: lets the emulator test drive the page through DevTools.
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        root = new FrameLayout(this);
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);           // watch progress (localStorage)
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " adcs-academy-android");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!HOST.equals(u.getHost())) return blocked();
                return serve(u.getPath(), req.getRequestHeaders());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return !HOST.equals(req.getUrl().getHost());   // never leave the app
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                updateBack();                    // the page's history changed (screens, figure, exam)
            }

            // Android can stop the process that draws the page (little memory: Python in the page needs
            // a lot). Without this the whole app would crash. Start the page again on the same
            // screen: progress, code and a running exam are saved after each step.
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                Log.w("adcs-academy", "the page process stopped; starting it again");
                // stopped twice within 20 s: this screen may be the cause, so open the start screen
                long now = android.os.SystemClock.elapsedRealtime();
                restartAt = view.getUrl() == null || (stoppedAt > 0 && now - stoppedAt < 20000) ? START : view.getUrl();
                stoppedAt = now;
                if (fullView != null) { root.removeView(fullView); fullView = null; fullCallback = null; setSystemBars(true); }
                root.removeView(view);
                view.destroy();
                recreate();
                return true;
            }
        });
        chrome = new WebChromeClient() {
            @Override
            public void onShowCustomView(View v, CustomViewCallback cb) {   // video fullscreen
                if (fullView != null) { cb.onCustomViewHidden(); return; }
                fullView = v; fullCallback = cb;
                root.addView(v, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                web.setVisibility(View.GONE);
                // no orientation lock (UX audit AUX-21): the player fits portrait and landscape,
                // and split screen or a large screen would ignore or letterbox a lock
                setSystemBars(false);
                updateBack();
            }

            @Override
            public void onHideCustomView() {
                if (fullView == null) return;
                root.removeView(fullView);
                fullView = null;
                web.setVisibility(View.VISIBLE);
                setSystemBars(true);
                applyScheme();                          // the bar icon colours again
                if (fullCallback != null) fullCallback.onCustomViewHidden();
                fullCallback = null;
                updateBack();
            }
        };
        web.setWebChromeClient(chrome);
        web.addJavascriptInterface(new Files(), "AcademyFiles");
        web.addJavascriptInterface(new SystemInfo(), "AcademySystem");
        // Android 15+ draws the app edge-to-edge: tell the page the system bar and cutout
        // insets (UX audit AUX-24). Older versions keep the bars outside the app window.
        if (android.os.Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                float d = getResources().getDisplayMetrics().density;
                insetsCss = Math.round(i.top / d) + "," + Math.round(i.right / d) + "," + Math.round(i.bottom / d) + "," + Math.round(i.left / d);
                web.evaluateJavascript("window.academyInsets && window.academyInsets(" + insetsCss + ")", null);
                return insets;
            });
        }
        applyScheme();

        if (restartAt != null) { web.loadUrl(restartAt); restartAt = null; }
        else if (state == null || web.restoreState(state) == null) web.loadUrl(START);
        updateBack();
    }

    private void setSystemBars(boolean show) {
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c == null) return;
            if (show) c.show(WindowInsets.Type.systemBars());
            else {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(show ? 0 :
                View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
    }

    // ---------- light or dark (UX audit AUX-09) ----------
    // The page asks AcademySystem.scheme() before its first paint (js/scheme.js). Android 10+
    // has a system dark-theme setting; older versions keep the dark colours. A theme that the
    // learner chose in the app's Settings (js/prefs.js) wins; it is kept here too, for the
    // colours before the page is there.
    // uiMode is in configChanges, so a change of the setting comes here, not as a restart.
    private volatile String theme = "system";        // system, light or dark

    private boolean light() {
        if (!theme.equals("system")) return theme.equals("light");
        if (android.os.Build.VERSION.SDK_INT < 29) return false;
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) != Configuration.UI_MODE_NIGHT_YES;
    }

    private volatile String insetsCss = "0,0,0,0";   // top,right,bottom,left in CSS px

    final class SystemInfo {
        @JavascriptInterface
        public String scheme() { return light() ? "light" : "dark"; }

        @JavascriptInterface
        public String insets() { return insetsCss; }

        @JavascriptInterface
        public void setTheme(String t) {
            if (!"light".equals(t) && !"dark".equals(t)) t = "system";
            if (t.equals(theme)) return;
            theme = t;                               // at once: the page asks scheme() next
            getPreferences(MODE_PRIVATE).edit().putString("theme", t).apply();
            runOnUiThread(() -> applyScheme());
        }

        // The page calls this on each change of the screen (js/prefs.js), after it closed a video.
        @JavascriptInterface
        public void keepAwake(boolean on) {
            runOnUiThread(() -> {
                if (on) { getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); return; }
                getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                letSleep(web);
            });
        }

        @JavascriptInterface
        public String version() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; }
            catch (android.content.pm.PackageManager.NameNotFoundException e) { return ""; }
        }
    }

    // While a video plays, the WebView keeps the screen on through one of its views. It can leave
    // that on when the video is gone (seen on Android 14), and the phone would never lock again.
    private static void letSleep(View v) {
        if (v.getKeepScreenOn()) {
            Log.i("adcs-academy", "screen released by " + v.getClass().getName());
            v.setKeepScreenOn(false);
        }
        if (v instanceof ViewGroup) for (int i = 0; i < ((ViewGroup) v).getChildCount(); i++) letSleep(((ViewGroup) v).getChildAt(i));
    }

    @SuppressWarnings("deprecation")
    private void applyScheme() {
        boolean light = light();
        int bg = getColor(light ? R.color.app_bg_light : R.color.app_bg);
        root.setBackgroundColor(bg);
        web.setBackgroundColor(bg);                  // no white or dark flash before the page paints
        if (android.os.Build.VERSION.SDK_INT < 35) {  // from Android 15 the bars are transparent
            getWindow().setStatusBarColor(bg);
            // = the tab bar; Android 7 draws white buttons there always, so it stays dark
            getWindow().setNavigationBarColor(getColor(light && android.os.Build.VERSION.SDK_INT >= 26 ? R.color.app_nav_light : R.color.app_nav));
        }
        // dark icons on the light bars, light icons on the dark ones
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                int both = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                c.setSystemBarsAppearance(light ? both : 0, both);
            }
        } else {
            View d = getWindow().getDecorView();
            int flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | (android.os.Build.VERSION.SDK_INT >= 26 ? View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
            d.setSystemUiVisibility(light ? (d.getSystemUiVisibility() | flags) : (d.getSystemUiVisibility() & ~flags));
        }
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        applyScheme();
        String js = "window.academyScheme && window.academyScheme(" + org.json.JSONObject.quote(light() ? "light" : "dark") + ")";
        web.evaluateJavascript(js, null);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    // ---------- Back (UX audit AUX-06) ----------
    // Android 13+: predictive back. The callback is registered only while Back stays in the
    // app (full-screen video, or a page to go back to: a screen, the figure view, the exam
    // question). Otherwise the system handles Back and shows the "back to home" preview.
    // Android 7-12: onBackPressed below.
    private void goBackInApp() {
        if (fullView != null) chrome.onHideCustomView();
        else if (web.canGoBack()) web.goBack();
    }

    private void updateBack() {
        if (android.os.Build.VERSION.SDK_INT < 33) return;
        boolean want = fullView != null || web.canGoBack();
        if (want == backRegistered) return;
        if (backCallback == null) backCallback = (OnBackInvokedCallback) this::goBackInApp;
        OnBackInvokedDispatcher d = getOnBackInvokedDispatcher();
        if (want) d.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, (OnBackInvokedCallback) backCallback);
        else d.unregisterOnBackInvokedCallback((OnBackInvokedCallback) backCallback);
        backRegistered = want;
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {                    // Android 7-12 only (see above)
        if (fullView != null || web.canGoBack()) goBackInApp();
        else super.onBackPressed();
    }

    @Override
    protected void onPause() { web.onPause(); super.onPause(); }

    @Override
    protected void onResume() { super.onResume(); web.onResume(); }

    // ---------- progress file: save and load through the system file picker ----------
    // The page calls AcademyFiles.save(name, text) or AcademyFiles.open(). The result comes back
    // as window.academyFileResult(kind, ok, text). The app needs no storage permission.

    final class Files {
        @JavascriptInterface
        public void save(String name, String text) {
            runOnUiThread(() -> {
                // in a file: Android may stop the app while the file picker is open
                try (OutputStream out = new FileOutputStream(pendingSave())) { out.write(text.getBytes(StandardCharsets.UTF_8)); }
                catch (IOException e) { reply("save", false, "no free storage"); return; }
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("application/json");
                i.putExtra(Intent.EXTRA_TITLE, name);
                try { startActivityForResult(i, SAVE_FILE); }
                catch (RuntimeException e) { reply("save", false, "no file picker"); }
            });
        }

        @JavascriptInterface
        public void open() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                try { startActivityForResult(i, OPEN_FILE); }
                catch (RuntimeException e) { reply("open", false, "no file picker"); }
            });
        }
    }

    private File pendingSave() { return new File(getCacheDir(), "progress-to-save.json"); }

    private void reply(String kind, boolean ok, String text) {
        String js = "window.academyFileResult ? (window.academyFileResult(" + org.json.JSONObject.quote(kind) + ","
            + ok + "," + org.json.JSONObject.quote(text == null ? "" : text) + "), true) : false";
        boolean cancelled = !ok && "cancelled".equals(text);
        // The page does not wait for an answer if Android stopped the app behind the file picker:
        // the learner must still learn whether the file was saved.
        web.post(() -> web.evaluateJavascript(js, (got) -> {
            if ("true".equals(got) || cancelled) return;
            Toast.makeText(this, kind.equals("save") ? (ok ? "Progress saved." : "Your progress was not saved. Try again.")
                : "Nothing was loaded. Open the file again.", Toast.LENGTH_LONG).show();
        }));
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri uri = (result == RESULT_OK && data != null) ? data.getData() : null;
        // The file is read or written on a background thread (up to 20 MB; UX audit AUX-22);
        // reply() hands the result to the page on the UI thread.
        if (request == SAVE_FILE) {
            File text = pendingSave();
            if (uri == null) { text.delete(); reply("save", false, "cancelled"); return; }
            new Thread(() -> {
                try { copy(text, uri); reply("save", true, ""); }
                catch (IOException | RuntimeException e) { reply("save", false, String.valueOf(e.getMessage())); }
                finally { text.delete(); }
            }, "adcs-academy-save").start();
        } else if (request == OPEN_FILE) {
            if (uri == null) { reply("open", false, "cancelled"); return; }
            new Thread(() -> readFile(uri), "adcs-academy-open").start();
        }
    }

    private void copy(File from, Uri to) throws IOException {
        try (InputStream in = new FileInputStream(from); OutputStream out = getContentResolver().openOutputStream(to, "wt")) {
            if (out == null) throw new IOException("the file cannot be written");
            byte[] b = new byte[65536];
            for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
        }
    }

    private void readFile(Uri uri) {
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] b = new byte[8192];
            int n, total = 0;
            while ((n = in.read(b)) > 0) {
                total += n;
                if (total > 20_000_000) throw new IOException("file too large");
                buf.write(b, 0, n);
            }
            reply("open", true, buf.toString("UTF-8"));
        } catch (IOException | RuntimeException e) { reply("open", false, String.valueOf(e.getMessage())); }
    }

    // ---------- the in-app file server ----------

    static String mime(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".webmanifest")) return "application/manifest+json";
        if (p.endsWith(".vtt")) return "text/vtt";
        if (p.endsWith(".mp4")) return "video/mp4";
        if (p.endsWith(".jpg")) return "image/jpeg";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".mjs")) return "text/javascript";
        if (p.endsWith(".zip") || p.endsWith(".whl")) return "application/zip";
        return "application/octet-stream";
    }

    static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", new HashMap<>(), null);
    }

    private WebResourceResponse serve(String path, Map<String, String> reqHeaders) {
        if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
        if (path.contains("..")) return blocked();
        String asset = "www" + path;
        String type = mime(path);
        String enc = type.startsWith("text/") || type.endsWith("json") ? "utf-8" : null;
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-cache");
        h.put("Access-Control-Allow-Origin", "*");
        AssetManager am = getAssets();
        try {
            // Uncompressed assets (mp4, jpg, png): read straight from the APK with an offset.
            AssetFileDescriptor fd = null;
            try { fd = am.openFd(asset); } catch (IOException compressed) { /* fall back to a stream */ }
            if (fd == null) {
                InputStream in = am.open(asset, AssetManager.ACCESS_STREAMING);
                return new WebResourceResponse(type, enc, 200, "OK", h, in);
            }
            long size = fd.getLength();
            h.put("Accept-Ranges", "bytes");
            String range = null;
            for (Map.Entry<String, String> e : reqHeaders.entrySet())
                if (e.getKey().equalsIgnoreCase("Range")) range = e.getValue();
            long start = 0, end = size - 1;
            int code = 200;
            String reason = "OK";
            if (range != null) {
                Matcher m = RANGE.matcher(range.trim());
                if (m.matches()) {
                    if (!m.group(1).isEmpty()) {
                        start = Long.parseLong(m.group(1));
                        if (!m.group(2).isEmpty()) end = Math.min(Long.parseLong(m.group(2)), size - 1);
                    } else if (!m.group(2).isEmpty()) {          // suffix range: the last N bytes
                        start = Math.max(0, size - Long.parseLong(m.group(2)));
                    }
                    if (start > end || start >= size) {
                        fd.close();
                        h.put("Content-Range", "bytes */" + size);
                        return new WebResourceResponse(type, enc, 416, "Range Not Satisfiable", h, null);
                    }
                    code = 206;
                    reason = "Partial Content";
                    h.put("Content-Range", "bytes " + start + "-" + end + "/" + size);
                }
            }
            // WebView applies the byte range itself: it parses the request's Range header and
            // skip()s the stream we return. So the stream is always the WHOLE file; the
            // status and Content-Range only tell the media player that ranges work.
            if (code == 200) h.put("Content-Length", String.valueOf(size));
            FileChannel ch = new FileInputStream(fd.getFileDescriptor()).getChannel();
            return new WebResourceResponse(type, enc, code, reason, h, new Slice(ch, fd.getStartOffset(), size, fd));
        } catch (IOException | RuntimeException e) {
            Log.w("adcs-academy", "serve " + path + ": " + e);
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", h, null);
        }
    }

    /** Reads n bytes from a file channel, starting at an absolute position. */
    static final class Slice extends InputStream {
        private final FileChannel ch;
        private final AssetFileDescriptor fd;
        private long pos, left;

        Slice(FileChannel ch, long pos, long n, AssetFileDescriptor fd) { this.ch = ch; this.pos = pos; left = n; this.fd = fd; }

        @Override
        public int read() throws IOException {
            byte[] one = new byte[1];
            return read(one, 0, 1) == 1 ? (one[0] & 0xff) : -1;
        }

        @Override
        public int read(byte[] buf, int off, int len) throws IOException {
            if (left <= 0) return -1;
            int n = ch.read(ByteBuffer.wrap(buf, off, (int) Math.min(len, left)), pos);
            if (n <= 0) return -1;
            pos += n;
            left -= n;
            return n;
        }

        @Override
        public long skip(long n) {          // O(1): WebView skips to the requested range start
            long k = Math.max(0, Math.min(n, left));
            pos += k;
            left -= k;
            return k;
        }

        @Override
        public int available() { return (int) Math.min(left, Integer.MAX_VALUE); }

        @Override
        // Only the descriptor owner closes it; the channel does not own the descriptor.
        public void close() throws IOException { fd.close(); }
    }
}
