package com.kph.lhb.android;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 复盘助手 Android 壳。
 *
 * 业务页面通过 https://yz.local/ 虚拟域名 + shouldInterceptRequest 提供，
 * 保证 localStorage / 跨域请求行为与普通网页一致：
 *   - APK 内置 assets/web 作为兜底（首次打开、无网络、下载失败时可用）；
 *   - 启动时后台向 Gitee 拉取 web-version.json，若线上版本更高，
 *     就把清单里的页面文件全部下载到应用私有目录 web/，下次启动优先使用；
 *   - 下载器是原生 HTTP（跟随 Gitee raw 的 302 跳转），不受 WebView 跨域限制，
 *     也无需 VPN / 访问 GitHub。
 */
public class MainActivity extends Activity {
    private static final String HOST = "yz.local";
    private static final String START_URL = "https://" + HOST + "/index.html";
    private static final String ASSET_ROOT = "web";

    /** 安卓端热更新源：Gitee（国内直连） */
    private static final String UPDATE_BASE = "https://gitee.com/dongyyds/stock_youzi/raw/main";
    private static final String VERSION_URL = UPDATE_BASE + "/web-version.json";

    private static final String DIR_VERSION_FILE = ".version";
    private WebView web;

    /** APK 内置网页资源版本（从 assets/web/app.js 读取） */
    private String assetVersion = "0";
    /** 当前实际提供服务的版本 */
    private volatile String activeVersion = "0";
    /** 是否使用应用私有目录里的热更新文件 */
    private boolean useUpdateDir = false;
    /** 启动时向 Gitee 查到的最新版本号（未能联网时为 null） */
    private volatile String latestVersion = null;

    private static volatile boolean updateStarted = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prepareResources();

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0E0E0E"));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setLongClickable(false);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " YouziAndroid/1.0");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                try {
                    Uri uri = request.getUrl();
                    if (uri == null) return null;
                    String host = uri.getHost();
                    String path = uri.getPath();
                    if (HOST.equals(host)) {
                        return serveLocal(path);
                    }
                    /* 页面里的「我的 → 最新版本」与自检会查 web-version.json：
                       由壳应答为启动时从 Gitee 拿到的最新版本号，并补上跨域头，断网时回退当前版本 */
                    if (path != null && path.endsWith("web-version.json")
                            && ("raw.githubusercontent.com".equals(host) || "gitee.com".equals(host))) {
                        return versionResponse();
                    }
                } catch (Throwable ignored) {
                }
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null || HOST.equals(uri.getHost())) return false;
                String scheme = uri.getScheme();
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Throwable ignored) {
                    }
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient());
        setContentView(web);

        if (savedInstanceState == null) {
            web.loadUrl(START_URL);
        } else {
            web.restoreState(savedInstanceState);
        }

        /* 后台检查 Gitee 更新；成功下载后下次启动自动生效 */
        if (!updateStarted) {
            updateStarted = true;
            startUpdateCheck();
        }
    }

    /* ---------- 本地资源（热更新目录优先，缺文件回退 APK 内置） ---------- */

    private File updateRoot() {
        return new File(getFilesDir(), "web");
    }

    private void prepareResources() {
        assetVersion = readAssetVersion();
        String local = readUpdateVersion();
        if (local != null && cmpVer(local, assetVersion) > 0
                && new File(updateRoot(), "index.html").isFile()
                && new File(updateRoot(), "app.js").isFile()) {
            useUpdateDir = true;
            activeVersion = local;
        } else {
            useUpdateDir = false;
            activeVersion = assetVersion;
            if (local != null) deleteDir(updateRoot());
        }
    }

    private String readAssetVersion() {
        InputStream in = null;
        try {
            in = getAssets().open(ASSET_ROOT + "/app.js");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[4096];
            int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
            Matcher m = Pattern.compile("WEB_VERSION\\s*=\\s*'([0-9][0-9.]*)'")
                    .matcher(new String(out.toByteArray(), "UTF-8"));
            if (m.find()) return m.group(1);
        } catch (Throwable ignored) {
        } finally {
            if (in != null) try { in.close(); } catch (IOException ignored) { }
        }
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Throwable e) {
            return "0";
        }
    }

    private String readUpdateVersion() {
        File f = new File(updateRoot(), DIR_VERSION_FILE);
        if (!f.isFile()) return null;
        InputStream in = null;
        try {
            in = new FileInputStream(f);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[256];
            int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
            String v = new String(out.toByteArray(), "UTF-8").trim();
            return v.length() == 0 ? null : v;
        } catch (IOException e) {
            return null;
        } finally {
            if (in != null) try { in.close(); } catch (IOException ignored) { }
        }
    }

    private WebResourceResponse serveLocal(String path) {
        if (path == null || path.length() == 0 || "/".equals(path)) path = "/index.html";
        if (path.indexOf("..") >= 0) return notFound();
        String rel = path;
        while (rel.startsWith("/")) rel = rel.substring(1);
        if (rel.length() == 0) rel = "index.html";
        try {
            InputStream in = null;
            if (useUpdateDir) {
                File f = new File(updateRoot(), rel);
                if (f.isFile()) in = new FileInputStream(f);
            }
            if (in == null) in = getAssets().open(ASSET_ROOT + "/" + rel);
            String mime = mimeOf("/" + rel);
            String encoding = isText(mime) ? "utf-8" : null;
            Map<String, String> headers = new HashMap<String, String>();
            headers.put("Cache-Control", "no-store, no-cache, must-revalidate");
            headers.put("Pragma", "no-cache");
            return new WebResourceResponse(mime, encoding, 200, "OK", headers, in);
        } catch (IOException e) {
            return notFound();
        }
    }

    private WebResourceResponse notFound() {
        Map<String, String> headers = new HashMap<String, String>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers,
                new ByteArrayInputStream("Not Found".getBytes()));
    }

    private WebResourceResponse versionResponse() throws IOException {
        String v = latestVersion != null ? latestVersion : activeVersion;
        String body = "{\"version\":\"" + v + "\",\"files\":[]}";
        Map<String, String> headers = new HashMap<String, String>();
        headers.put("Access-Control-Allow-Origin", "*");
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse("application/json", "utf-8", 200, "OK", headers,
                new ByteArrayInputStream(body.getBytes("UTF-8")));
    }

    /* ---------- Gitee 热更新 ---------- */

    private void startUpdateCheck() {
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    String json = new String(httpGetBytes(VERSION_URL + "?t=" + System.currentTimeMillis()), "UTF-8");
                    JSONObject obj = new JSONObject(json);
                    String ver = obj.optString("version", "").trim();
                    JSONArray files = obj.optJSONArray("files");
                    if (ver.length() == 0 || files == null || files.length() == 0) return;
                    latestVersion = ver;
                    if (cmpVer(ver, activeVersion) <= 0) return;
                    if (downloadUpdate(ver, files)) {
                        final String doneVer = ver;
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                try {
                                    Toast.makeText(MainActivity.this,
                                            "已下载新版本 " + doneVer + "，完全退出再打开生效",
                                            Toast.LENGTH_LONG).show();
                                } catch (Throwable ignored) {
                                }
                            }
                        });
                    }
                } catch (Throwable ignored) {
                    /* 无网络 / Gitee 暂时不可达：继续使用本地资源，不影响打开 */
                }
            }
        }, "youzi-update");
        t.setDaemon(true);
        t.start();
    }

    private boolean downloadUpdate(String ver, JSONArray files) {
        File tmp = new File(getFilesDir(), "web_next");
        File dest = updateRoot();
        try {
            deleteDir(tmp);
            if (!tmp.mkdirs()) return false;
            for (int i = 0; i < files.length(); i++) {
                String name = files.optString(i, "");
                if (!isSafeName(name)) return false;
                byte[] data = httpGetBytes(UPDATE_BASE + "/web/" + name);
                if (data == null || data.length == 0) return false;
                if ("index.html".equals(name)) {
                    String head = new String(data, "UTF-8").toLowerCase(Locale.US);
                    if (head.indexOf("<html") < 0) return false;
                }
                writeFile(new File(tmp, name), data);
            }
            writeFile(new File(tmp, DIR_VERSION_FILE), ver.getBytes("UTF-8"));
            deleteDir(dest);
            if (!tmp.renameTo(dest)) return false;
            return true;
        } catch (Throwable e) {
            deleteDir(tmp);
            return false;
        }
    }

    private static boolean isSafeName(String name) {
        if (name == null || name.length() == 0) return false;
        if (name.indexOf('/') >= 0 || name.indexOf('\\') >= 0 || name.indexOf("..") >= 0) return false;
        return true;
    }

    /** 原生 HTTP GET：手动跟随 302/307 跳转（Gitee raw 会跳到 raw.giteeusercontent.com） */
    private static byte[] httpGetBytes(String urlStr) throws IOException {
        String cur = urlStr;
        for (int hop = 0; hop < 5; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(cur).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(8000);
            c.setReadTimeout(15000);
            c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) YouziAndroid");
            c.setRequestProperty("Accept", "*/*");
            c.setRequestProperty("Cache-Control", "no-cache");
            int code = c.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null || loc.length() == 0) throw new IOException("redirect without Location");
                cur = new URL(new URL(cur), loc).toString();
                continue;
            }
            if (code != 200) {
                c.disconnect();
                throw new IOException("HTTP " + code + " " + cur);
            }
            InputStream in = c.getInputStream();
            try {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                return out.toByteArray();
            } finally {
                try { in.close(); } catch (IOException ignored) { }
                c.disconnect();
            }
        }
        throw new IOException("too many redirects");
    }

    /* ---------- 工具 ---------- */

    private static int cmpVer(String a, String b) {
        String[] x = String.valueOf(a).split("\\.");
        String[] y = String.valueOf(b).split("\\.");
        int n = Math.max(x.length, y.length);
        for (int i = 0; i < n; i++) {
            int l = i < x.length ? parseIntSafe(x[i]) : 0;
            int r = i < y.length ? parseIntSafe(y[i]) : 0;
            if (l != r) return l > r ? 1 : -1;
        }
        return 0;
    }

    private static int parseIntSafe(String s) {
        try { return Integer.parseInt(s.trim()); } catch (Throwable e) { return 0; }
    }

    private static void writeFile(File f, byte[] data) throws IOException {
        File parent = f.getParentFile();
        if (parent != null && !parent.isDirectory()) parent.mkdirs();
        FileOutputStream out = new FileOutputStream(f);
        try {
            out.write(data);
        } finally {
            try { out.close(); } catch (IOException ignored) { }
        }
    }

    private static void deleteDir(File dir) {
        if (dir == null || !dir.exists()) return;
        if (dir.isDirectory()) {
            File[] fs = dir.listFiles();
            if (fs != null) {
                for (File f : fs) deleteDir(f);
            }
        }
        try { dir.delete(); } catch (Throwable ignored) { }
    }

    private static String mimeOf(String p) {
        String s = p.toLowerCase(Locale.US);
        if (s.endsWith(".html") || s.endsWith(".htm")) return "text/html";
        if (s.endsWith(".js")) return "application/javascript";
        if (s.endsWith(".css")) return "text/css";
        if (s.endsWith(".json")) return "application/json";
        if (s.endsWith(".png")) return "image/png";
        if (s.endsWith(".jpg") || s.endsWith(".jpeg")) return "image/jpeg";
        if (s.endsWith(".gif")) return "image/gif";
        if (s.endsWith(".svg")) return "image/svg+xml";
        if (s.endsWith(".ico")) return "image/x-icon";
        if (s.endsWith(".woff")) return "font/woff";
        if (s.endsWith(".woff2")) return "font/woff2";
        if (s.endsWith(".ttf")) return "font/ttf";
        return "application/octet-stream";
    }

    private static boolean isText(String m) {
        return m.startsWith("text/") || m.contains("javascript") || m.contains("json");
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (web != null) web.saveState(outState);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            try {
                web.stopLoading();
                web.destroy();
            } catch (Throwable ignored) {
            }
            web = null;
        }
        super.onDestroy();
    }
}
