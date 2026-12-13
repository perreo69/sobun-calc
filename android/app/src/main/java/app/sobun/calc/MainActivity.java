package app.sobun.calc;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

/**
 * 소분 계산기 — 웹 UI(assets/www)를 WebView 로 띄우고,
 * Vosk 오프라인 음성인식 결과를 JS 로 넘겨 주는 껍데기 액티비티.
 *
 * 인터넷 권한이 없어서 계산·저장·음성인식 모두 폰 안에서만 동작한다.
 */
public class MainActivity extends Activity {

    private static final String TAG = "sobun";
    private static final int REQ_MIC = 1001;
    private static final String URL = "file:///android_asset/www/index.html";

    private WebView web;
    private SpeechEngine engine;
    private boolean pendingStart = false;
    private boolean pageReady = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);          // localStorage (기록 저장)
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMediaPlaybackRequiresUserGesture(false); // WebAudio 알림음
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);                    // 기기 글꼴 크기와 무관하게 화면 고정
        s.setDatabaseEnabled(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        web.setBackgroundColor(Color.parseColor("#0A0D12"));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.d(TAG, "[js] " + m.message() + " (" + m.lineNumber() + ")");
                return true;
            }
        });

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = true;
                if (engine != null) engine.init();
            }
        });

        engine = new SpeechEngine(this);
        web.addJavascriptInterface(new Bridge(), "AndroidSpeech");

        web.loadUrl(URL);
    }

    /* ---------------- JS ↔ 네이티브 ---------------- */

    /** window.AndroidSpeech 로 노출되는 객체. JS 스레드에서 호출되므로 UI 스레드로 넘긴다. */
    private class Bridge {
        @JavascriptInterface
        public boolean ready() {
            return engine != null && engine.isReady();
        }

        @JavascriptInterface
        public void start() {
            runOnUiThread(MainActivity.this::startVoice);
        }

        @JavascriptInterface
        public void stop() {
            runOnUiThread(() -> {
                if (engine != null) engine.stop();
            });
        }

        /** 라이트 테마일 때 상태바 아이콘을 어둡게 바꾼다. */
        @JavascriptInterface
        public void setSystemBars(final boolean light) {
            runOnUiThread(() -> applySystemBars(light));
        }
    }

    private void startVoice() {
        if (engine == null || !engine.isReady()) {
            jsState("loading", "음성 엔진 준비 중…");
            return;
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingStart = true;
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
            return;
        }
        engine.start();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_MIC) return;
        boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (granted) {
            if (pendingStart && engine != null) engine.start();
        } else {
            jsState("denied", "마이크 권한이 필요해요");
        }
        pendingStart = false;
    }

    private void applySystemBars(boolean light) {
        Window w = getWindow();
        int color = Color.parseColor(light ? "#F4F7FA" : "#0A0D12");
        w.setStatusBarColor(color);
        w.setNavigationBarColor(color);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            View decor = w.getDecorView();
            int flags = decor.getSystemUiVisibility();
            if (light) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            else flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (light) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                else flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            decor.setSystemUiVisibility(flags);
        }
    }

    /* ---------------- 네이티브 → JS ---------------- */

    void jsSpeech(String text, boolean isFinal) {
        runJs("window.__onAndroidSpeech && window.__onAndroidSpeech("
                + JSONObject.quote(text == null ? "" : text) + "," + isFinal + ");");
    }

    void jsState(String state, String detail) {
        runJs("window.__onAndroidSpeechState && window.__onAndroidSpeechState("
                + JSONObject.quote(state == null ? "" : state) + ","
                + JSONObject.quote(detail == null ? "" : detail) + ");");
    }

    private void runJs(final String js) {
        if (web == null) return;
        web.post(() -> {
            if (!pageReady) return;
            try {
                web.evaluateJavascript(js, null);
            } catch (Exception e) {
                Log.w(TAG, "evaluateJavascript 실패: " + e);
            }
        });
    }

    void setKeepScreenOn(final boolean on) {
        runOnUiThread(() -> {
            if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    /* ---------------- 생명주기 ---------------- */

    @Override
    protected void onPause() {
        super.onPause();
        if (engine != null && engine.isListening()) {
            engine.stop();                 // 화면 밖으로 나가면 듣기 중지(배터리)
            jsState("stopped", "잠시 멈춤");
        }
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (engine != null) engine.shutdown();
        if (web != null) {
            web.removeJavascriptInterface("AndroidSpeech");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
