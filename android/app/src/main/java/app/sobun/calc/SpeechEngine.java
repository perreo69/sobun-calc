package app.sobun.calc;

import android.content.res.AssetManager;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONObject;
import org.vosk.Model;
import org.vosk.Recognizer;
import org.vosk.android.RecognitionListener;
import org.vosk.android.SpeechService;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * 완전 오프라인 한국어 음성인식.
 *
 * assets/model-ko.zip (vosk-model-small-ko-0.22) 을 최초 1회 앱 내부 저장소에 풀고,
 * Vosk Model/Recognizer/SpeechService 로 마이크 입력을 계속 인식한다.
 * 인식 텍스트는 window.__onAndroidSpeech(text, isFinal) 로 웹 UI 에 넘긴다.
 */
class SpeechEngine implements RecognitionListener {

    private static final String TAG = "sobun-speech";
    private static final String ASSET = "model-ko.zip";
    private static final String MODEL_DIR = "model-ko";
    private static final String MARKER = ".unpacked-v1";
    private static final float SAMPLE_RATE = 16000f;
    private static final long MODEL_UNPACKED_BYTES = 264_364_726L; // zip 해제 후 크기(진행률 표시용)

    private final MainActivity host;

    private Model model;
    private Recognizer recognizer;
    private SpeechService service;

    private volatile boolean ready = false;
    private volatile boolean listening = false;
    private boolean initStarted = false;
    private long lastPartialAt = 0L;

    SpeechEngine(MainActivity host) {
        this.host = host;
    }

    boolean isReady() {
        return ready;
    }

    boolean isListening() {
        return listening;
    }

    /* ---------------- 준비 ---------------- */

    void init() {
        if (initStarted) return;
        initStarted = true;
        new Thread(this::prepare, "sobun-model").start();
    }

    private void prepare() {
        try {
            File dir = unpackModel();
            host.jsState("loading", "음성 모델 불러오는 중…");
            model = new Model(dir.getAbsolutePath());
            recognizer = new Recognizer(model, SAMPLE_RATE);
            recognizer.setWords(false);
            recognizer.setPartialWords(false);
            ready = true;
            Log.i(TAG, "음성 엔진 준비 완료: " + dir);
            host.jsState("ready", "");
        } catch (Throwable t) {
            Log.e(TAG, "음성 엔진 준비 실패", t);
            ready = false;
            host.jsState("error", "음성 엔진 준비 실패: " + describe(t));
        }
    }

    /** assets 의 모델 zip 을 풀어서 폴더 경로를 돌려준다. 이미 풀려 있으면 바로 재사용. */
    private File unpackModel() throws Exception {
        File dir = new File(host.getFilesDir(), MODEL_DIR);
        File marker = new File(dir, MARKER);
        if (marker.isFile() && new File(dir, "am").isDirectory() && new File(dir, "conf").isDirectory()) {
            return dir;
        }

        File tmp = new File(host.getFilesDir(), MODEL_DIR + ".tmp");
        deleteTree(tmp);
        if (!tmp.mkdirs()) throw new Exception("앱 저장 공간을 만들 수 없어요");

        AssetManager am = host.getAssets();
        long done = 0;
        int lastPct = -10;
        host.jsState("loading", "음성 모델 준비 0%");

        try (InputStream raw = new BufferedInputStream(am.open(ASSET), 1 << 16);
             ZipInputStream zin = new ZipInputStream(raw)) {
            byte[] buf = new byte[1 << 16];
            ZipEntry e;
            while ((e = zin.getNextEntry()) != null) {
                String name = e.getName();
                int slash = name.indexOf('/');
                String rel = slash >= 0 ? name.substring(slash + 1) : name;
                if (rel.isEmpty()) {
                    zin.closeEntry();
                    continue;
                }
                File out = new File(tmp, rel);
                if (e.isDirectory()) {
                    //noinspection ResultOfMethodCallIgnored
                    out.mkdirs();
                    zin.closeEntry();
                    continue;
                }
                File parent = out.getParentFile();
                if (parent != null) {
                    //noinspection ResultOfMethodCallIgnored
                    parent.mkdirs();
                }
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    BufferedOutputStream bos = new BufferedOutputStream(fos, 1 << 16);
                    int n;
                    while ((n = zin.read(buf)) > 0) {
                        bos.write(buf, 0, n);
                        done += n;
                    }
                    bos.flush();
                }
                zin.closeEntry();

                int pct = (int) Math.min(99, done * 100 / MODEL_UNPACKED_BYTES);
                if (pct >= lastPct + 10) {
                    lastPct = pct;
                    host.jsState("loading", "음성 모델 준비 " + pct + "%");
                }
            }
        }

        deleteTree(dir);
        if (!tmp.renameTo(dir)) throw new Exception("모델 폴더를 옮기지 못했어요");
        //noinspection ResultOfMethodCallIgnored
        new File(dir, MARKER).createNewFile();
        return dir;
    }

    /* ---------------- 듣기 ---------------- */

    void start() {
        if (recognizer == null || !ready) {
            host.jsState("loading", "음성 엔진 준비 중…");
            return;
        }
        if (listening) {
            host.jsState("listening", "");
            return;
        }
        // AudioRecord 는 마이크 권한이 있어야 만들어진다 → 권한 허용 뒤에 만든다
        try {
            if (service == null) service = new SpeechService(recognizer, SAMPLE_RATE);
        } catch (Throwable t) {
            Log.e(TAG, "마이크 열기 실패", t);
            service = null;
            host.jsState("error", "마이크를 열지 못했어요: " + describe(t));
            return;
        }
        boolean started = service.startListening(this);
        if (started) {
            listening = true;
            lastPartialAt = 0L;
            host.setKeepScreenOn(true);
            host.jsState("listening", "");
        }
    }

    void stop() {
        if (service == null || !listening) {
            host.jsState("stopped", "");
            return;
        }
        listening = false;
        service.stop();          // 남은 발화는 onFinalResult 로 들어온다
        host.setKeepScreenOn(false);
        host.jsState("stopped", "");
    }

    void shutdown() {
        listening = false;
        ready = false;
        try {
            if (service != null) {
                service.stop();
                service.shutdown();
            }
        } catch (Throwable ignored) {
        }
        try {
            if (recognizer != null) recognizer.close();
        } catch (Throwable ignored) {
        }
        try {
            if (model != null) model.close();
        } catch (Throwable ignored) {
        }
        service = null;
        recognizer = null;
        model = null;
    }

    /* ---------------- 인식 결과 ---------------- */

    @Override
    public void onPartialResult(String hypothesis) {
        if (!listening) return;
        long now = SystemClock.uptimeMillis();
        if (now - lastPartialAt < 120) return;   // 화면 갱신은 초당 8회면 충분
        lastPartialAt = now;
        String text = field(hypothesis, "partial");
        if (text != null && !text.trim().isEmpty()) host.jsSpeech(text.trim(), false);
    }

    @Override
    public void onResult(String hypothesis) {
        String text = field(hypothesis, "text");
        if (text != null && !text.trim().isEmpty()) host.jsSpeech(text.trim(), true);
    }

    @Override
    public void onFinalResult(String hypothesis) {
        String text = field(hypothesis, "text");
        if (text != null && !text.trim().isEmpty()) host.jsSpeech(text.trim(), true);
    }

    @Override
    public void onError(Exception exception) {
        Log.e(TAG, "인식 오류", exception);
        listening = false;
        host.setKeepScreenOn(false);
        host.jsState("error", "마이크를 시작하지 못했어요: " + describe(exception));
    }

    @Override
    public void onTimeout() {
        // 시간 제한 없이 계속 듣기 때문에 사용하지 않는다.
    }

    /* ---------------- 도우미 ---------------- */

    /** Vosk 는 {"text":"..."} / {"partial":"..."} JSON 문자열을 준다. */
    private static String field(String json, String key) {
        if (json == null || json.isEmpty()) return null;
        try {
            JSONObject o = new JSONObject(json);
            return o.has(key) ? o.optString(key, "") : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static String describe(Throwable t) {
        String m = t.getMessage();
        if (m == null || m.isEmpty()) m = t.getClass().getSimpleName();
        return m;
    }

    private static void deleteTree(File f) {
        if (f == null || !f.exists()) return;
        File[] kids = f.listFiles();
        if (kids != null) {
            for (File k : kids) deleteTree(k);
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }
}
