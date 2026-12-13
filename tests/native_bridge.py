"""안드로이드 앱(WebView) 경로 검증 — window.AndroidSpeech 를 흉내 내 네이티브 브릿지 동작을 확인한다.

  python3 tests/native_bridge.py
"""
import os, threading, http.server, socketserver, functools, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = "/workspace/downloads/sobun-calc"
os.makedirs(OUT, exist_ok=True)
PORT = 8153
socketserver.TCPServer.allow_reuse_address = True


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


httpd = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=httpd.serve_forever, daemon=True).start()

from playwright.sync_api import sync_playwright

FAKE = """
window.__calls = [];
window.AndroidSpeech = {
  start: function () { window.__calls.push('start'); },
  stop: function () { window.__calls.push('stop'); },
  ready: function () { return true; },
  setSystemBars: function (light) { window.__calls.push('bars:' + (light ? 'light' : 'dark')); }
};
"""

fails = []


def check(name, cond, extra=""):
    print(("PASS " if cond else "FAIL ") + name + (("  -> " + str(extra)) if (extra and not cond) else ""))
    if not cond:
        fails.append(name)


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True, locale="ko-KR", timezone_id="Asia/Seoul")
    ctx.add_init_script(FAKE)
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.on("console", lambda m: errs.append("console: " + m.text) if m.type == "error" else None)

    page.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
    page.wait_for_timeout(300)

    def txt(sel):
        return page.inner_text(sel).strip()

    # 1) 앱 시작: 네이티브 모드로 인식, 모델 준비 중 표시
    check("네이티브 모드 감지", page.evaluate("window.SOBUN.native()") is True)
    check("시작 시 '준비 중' 표시", txt("#micLabel") == "준비 중", txt("#micLabel"))
    check("시작 시 준비 안내", "준비" in txt("#micState"), txt("#micState"))

    # 2) 모델 준비 진행률 → 준비 완료
    page.evaluate("window.__onAndroidSpeechState('loading','음성 모델 준비 40%')")
    check("모델 준비 진행률 표시", "40%" in txt("#micState"), txt("#micState"))
    page.evaluate("window.__onAndroidSpeechState('ready','')")
    page.wait_for_timeout(120)
    check("준비 완료 후 음성 시작", txt("#micLabel") == "음성 시작", txt("#micLabel"))

    # 3) 마이크 → 네이티브 start() 호출
    page.click("#micBtn")
    page.wait_for_timeout(80)
    check("start() 호출됨", page.evaluate("window.__calls").count("start") == 1, page.evaluate("window.__calls"))
    page.evaluate("window.__onAndroidSpeechState('listening','')")
    page.wait_for_timeout(80)
    check("듣는 중 표시", txt("#micLabel") == "일시정지", txt("#micLabel"))
    check("LED 켜짐", page.evaluate("document.getElementById('ledDot').classList.contains('on')"))
    check("듣는 중 안내", "듣는 중" in txt("#micState"), txt("#micState"))

    # 4) 부분 인식(중간 결과) — 화면에 그대로 보여 주기
    page.evaluate("window.__onAndroidSpeech('이십오 점', false)")
    page.wait_for_timeout(80)
    check("부분 인식 표시", "이십오 점" in txt("#micState"), txt("#micState"))

    # 5) 기준 입력 후 최종 인식 → 합계/기록 반영
    page.fill("#baseInput", "100")
    page.fill("#targetInput", "35")
    page.fill("#tboxInput", "3")
    page.evaluate("window.__onAndroidSpeech('25.4키로', true)")
    page.wait_for_timeout(150)
    check("최종 인식 → 합계 25.40", txt("#totalVal") == "25.40", txt("#totalVal"))
    check("최종 인식 → 박스 1개", page.evaluate("document.querySelectorAll('#boxList li').length") == 1)
    check("최종 인식 → 박스 무게 표시", "25.40" in txt("#boxList"), txt("#boxList"))
    check("최종 인식 → 부분 표시 초기화", "25.4키로" not in txt("#micState"), txt("#micState"))

    # 6) 연속 두 번째 + 한국어 숫자
    page.evaluate("window.__onAndroidSpeech('구 점 육', true)")
    page.wait_for_timeout(120)
    check("연속 인식 → 합계 35.00", txt("#totalVal") == "35.00", txt("#totalVal"))

    # 7) 잡담/빈 결과는 더하지 않음
    page.evaluate("window.__onAndroidSpeech('', true)")
    page.evaluate("window.__onAndroidSpeech('어 뭐야', true)")
    page.wait_for_timeout(120)
    check("빈 결과·잡담은 무시", txt("#totalVal") == "35.00", txt("#totalVal"))

    # 8) 음성 명령 '취소'
    page.evaluate("window.__onAndroidSpeech('취소', true)")
    page.wait_for_timeout(120)
    check("'취소' 명령 → 마지막 박스 삭제", txt("#totalVal") == "25.40", txt("#totalVal"))

    # 9) 일시정지 → stop() 호출
    page.click("#micBtn")
    page.wait_for_timeout(100)
    check("stop() 호출됨", page.evaluate("window.__calls").count("stop") >= 1, page.evaluate("window.__calls"))
    page.evaluate("window.__onAndroidSpeechState('stopped','')")
    page.wait_for_timeout(80)
    check("일시정지 표시", txt("#micLabel") == "재개", txt("#micLabel"))
    check("일시정지 상태 유지", page.evaluate("window.SOBUN.isListening()") is False)

    # 10) 권한 거부
    page.evaluate("window.__onAndroidSpeechState('denied','마이크 권한이 필요해요')")
    page.wait_for_timeout(80)
    check("권한 거부 표시", "권한" in txt("#micState"), txt("#micState"))
    check("권한 거부 시 안내 문구가 앱 기준", "설정" in txt("#micState"), txt("#micState"))

    # 11) 엔진 오류
    page.evaluate("window.__onAndroidSpeechState('error','모델 로드 실패')")
    page.wait_for_timeout(80)
    check("오류 토스트", "모델 로드 실패" in txt("#toast"), txt("#toast"))

    # 12) 저장 후 localStorage 유지 (앱 재시작 대신 새로고침)
    page.evaluate("window.__onAndroidSpeechState('ready','')")
    page.evaluate("window.__onAndroidSpeechState('listening','')")
    page.evaluate("window.__onAndroidSpeech('12', true)")
    page.wait_for_timeout(120)
    page.click("#saveBtn")
    page.wait_for_timeout(200)
    check("저장 후 내역 1건", page.evaluate("window.SOBUN.records().length") == 1)
    page.reload(wait_until="load")
    page.wait_for_timeout(300)
    check("새로고침 후 내역 유지", page.evaluate("window.SOBUN.records().length") == 1)
    check("새로고침 후 네이티브 모드", page.evaluate("window.SOBUN.native()") is True)

    # 13) 테마 전환
    check("기본 다크", page.evaluate("window.SOBUN.currentTheme()") == "dark")
    page.click("#themeBtn")
    page.wait_for_timeout(120)
    check("☀️ → 라이트", page.evaluate("window.SOBUN.currentTheme()") == "light")
    check("라이트 배경색", page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(242, 245, 248)",
          page.evaluate("getComputedStyle(document.body).backgroundColor"))
    check("네이티브 상태바 전환 호출", any("bars:light" in c for c in page.evaluate("window.__calls")),
          page.evaluate("window.__calls"))
    page.screenshot(path=os.path.join(OUT, "10-light.png"))
    page.click("#themeBtn")
    page.wait_for_timeout(120)
    check("🌙 → 다크", page.evaluate("window.SOBUN.currentTheme()") == "dark")
    page.reload(wait_until="load")
    page.wait_for_timeout(250)
    check("마지막 테마 유지", page.evaluate("window.SOBUN.currentTheme()") == "dark")

    # 14) 오류 없음
    check("pageerror/console 오류 0", len(errs) == 0, errs[:3])

    b.close()

print()
print("=== 실패 %d건 ===" % len(fails))
sys.exit(1 if fails else 0)
