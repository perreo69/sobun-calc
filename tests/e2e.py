"""소분 중량계산기 — 모바일 뷰포트(390x844) 실제 브라우저 동작 검증"""
import json, os, subprocess, sys, time, threading, http.server, socketserver, functools

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = "/workspace/downloads/sobun-calc"
os.makedirs(OUT, exist_ok=True)

PORT = 8147
socketserver.TCPServer.allow_reuse_address = True
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
httpd = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=httpd.serve_forever, daemon=True).start()
time.sleep(0.4)

from playwright.sync_api import sync_playwright

fails = []
def check(name, cond, extra=""):
    print(("PASS " if cond else "FAIL ") + name + (("  -> " + str(extra)) if (extra and not cond) else ""))
    if not cond: fails.append(name)

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width":390,"height":844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True, locale="ko-KR", timezone_id="Asia/Seoul")
    page = ctx.new_page()
    console_errors = []
    page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: console_errors.append("pageerror: " + str(e)))

    errlog = []
    def err(f):
        errlog.append(f)
        page.screenshot(path=os.path.join(OUT, "error.png"))
    page.on("pageerror", err)

    page.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
    page.wait_for_timeout(400)

    def txt(sel): return page.inner_text(sel).strip()
    def tile(i): return page.inner_text(f"#tile{i}").replace("\n", " ").strip()

    # 1) 초기 상태
    check("초기 합계 0.00", txt("#totalVal") == "0.00", txt("#totalVal"))
    check("초기 남은중량 —", "—" in tile("Remain"), tile("Remain"))
    check("초기 저장 버튼 비활성", page.is_disabled("#saveBtn"))
    check("화면 초기화 버튼 있음", page.locator("#resetBtn").count()==1 and txt("#resetBtn")=="화면 초기화", txt("#resetBtn") if page.locator("#resetBtn").count() else "none")
    check("초기 화면 초기화 버튼 비활성", page.is_disabled("#resetBtn"))
    check("흰색 배경", page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(255, 255, 255)",
          page.evaluate("getComputedStyle(document.body).backgroundColor"))
    check("테마 전환 버튼 없음", page.locator("#themeBtn").count() == 0)
    check("data-theme 없음", page.evaluate("!document.documentElement.hasAttribute('data-theme')"))
    check("테마 저장값 없음", page.evaluate("localStorage.getItem('sobun.theme.v1') === null"))

    # 2) 기준 입력
    page.fill("#nameInput", "돈전지 소분")
    page.fill("#baseInput", "450")
    page.fill("#targetInput", "500")
    page.fill("#tboxInput", "20")
    page.wait_for_timeout(150)
    check("남은중량 450.00", "450.00" in tile("Remain"), tile("Remain"))
    check("목표까지 500.00", "500.00" in tile("Target"), tile("Target"))
    check("남은박스 20", "20" in tile("Box"), tile("Box"))
    page.screenshot(path=os.path.join(OUT, "01-empty.png"))

    # 3) 음성 인식 경로(마이크 없이 동일 코드 경로 실행)
    r = page.evaluate("window.SOBUN.accept('이십오점사')")
    check("'이십오점사' → 25.4", r.get("kind")=="weight" and abs(r.get("value")-25.4)<1e-9, r)
    page.wait_for_timeout(120)
    check("합계 25.40", txt("#totalVal")=="25.40", txt("#totalVal"))
    check("방금 인식 표시", "25.40" in txt("#lastBar"), txt("#lastBar"))
    check("원문 표시", "이십오점사" in txt("#lastRaw"), txt("#lastRaw"))
    check("남은중량 424.60", "424.60" in tile("Remain"), tile("Remain"))
    check("목표까지 474.60", "474.60" in tile("Target"), tile("Target"))
    check("남은박스 19", "19" in tile("Box"), tile("Box"))

    page.evaluate("window.SOBUN.accept('25키로 400')")
    page.wait_for_timeout(120)
    check("'25키로 400' 더해 50.80", txt("#totalVal")=="50.80", txt("#totalVal"))
    check("박스 2개", "2개" in txt("#listMeta"), txt("#listMeta"))
    rows = page.locator("#boxList li")
    row_info = [(rows.nth(i).get_attribute("data-i"), rows.nth(i).inner_text().replace("\n", " ")) for i in range(rows.count())]
    check("최신 박스가 맨 위(#2)", rows.count()==2 and rows.nth(0).get_attribute("data-i")=="1" and "#2" in rows.nth(0).inner_text(), row_info)
    check("두 번째 행은 #1", "#1" in rows.nth(1).inner_text() and rows.nth(1).get_attribute("data-i")=="0", row_info)
    check("최신 행 new 강조", "new" in (rows.nth(0).get_attribute("class") or ""), rows.nth(0).get_attribute("class"))

    # 4) 직접 입력
    page.fill("#manualInput", "12.35")
    page.click("#addBtn")
    page.wait_for_timeout(150)
    check("직접 입력 12.35 → 합계 63.15", txt("#totalVal")=="63.15", txt("#totalVal"))
    check("직접 입력 후 입력칸 비움", page.input_value("#manualInput")=="")

    # 5) 방금 거 취소
    page.click("#undoBtn")
    page.wait_for_timeout(150)
    check("방금 거 취소 → 50.80", txt("#totalVal")=="50.80", txt("#totalVal"))

    # 6) 음성 명령 '직전 취소'
    r = page.evaluate("window.SOBUN.accept('직전 취소')")
    check("'직전 취소' 명령 인식", r.get("kind")=="undo", r)
    page.wait_for_timeout(120)
    check("직전 취소 → 25.40", txt("#totalVal")=="25.40", txt("#totalVal"))

    # 7) 이상값 방어
    r = page.evaluate("window.SOBUN.accept('600')")
    page.wait_for_timeout(100)
    check("600 무시", txt("#totalVal")=="25.40", txt("#totalVal"))
    check("이상값 안내 표시", "500kg" in txt("#lastVal"), txt("#lastVal"))
    r = page.evaluate("window.SOBUN.accept('0')")
    page.wait_for_timeout(100)
    check("0 무시", txt("#totalVal")=="25.40", txt("#totalVal"))

    # 8) 행 수정
    page.click('#boxList li[data-i="0"] button[data-act="edit"]')
    page.wait_for_timeout(250)
    check("수정 모달 열림", page.is_visible("#editWrap"))
    page.fill("#editInput", "30")
    page.click("#editSave")
    page.wait_for_timeout(200)
    check("행 수정 → 30.00", txt("#totalVal")=="30.00", txt("#totalVal"))

    # 9) 행 삭제 → 다시 추가
    page.click('#boxList li[data-i="0"] button[data-act="del"]')
    page.wait_for_timeout(150)
    check("행 삭제 후 0.00", txt("#totalVal")=="0.00", txt("#totalVal"))
    check("행 없으면 저장 비활성", page.is_disabled("#saveBtn"))

    # 10) 목표 도달/초과 판정
    page.evaluate("window.SOBUN.setBase(450, 30, 3)")
    page.evaluate("window.SOBUN.accept('이십')")
    page.evaluate("window.SOBUN.accept('십')")
    page.wait_for_timeout(150)
    check("30.00 = 목표 도달", txt("#statusChip")=="목표 도달", txt("#statusChip"))
    page.evaluate("window.SOBUN.accept('오')")
    page.wait_for_timeout(150)
    check("35.00 = 목표 초과", txt("#statusChip")=="목표 초과", txt("#statusChip"))
    check("초과 시 목표까지 음수 표기", "목표 초과" in tile("Target"), tile("Target"))
    page.screenshot(path=os.path.join(OUT, "02-over.png"))

    # 11) 박스 목표 도달
    page.evaluate("window.SOBUN.setBase(450, 500, 3)")
    page.wait_for_timeout(100)
    check("박스 3개 → 박스 도달", txt("#statusChip") in ("목표 도달","박스 도달"), txt("#statusChip"))
    check("남은박스 0", "0" in tile("Box"), tile("Box"))
    page.screenshot(path=os.path.join(OUT, "03-reached.png"))

    # 12) 집계 완료 저장
    before_boxes = page.evaluate("window.SOBUN.state.boxes.length")
    page.click("#saveBtn")
    page.wait_for_timeout(300)
    recs = page.evaluate("window.SOBUN.records()")
    check("저장 1건", len(recs)==1, len(recs))
    check("저장 합계 35", recs and abs(recs[0]["sum"]-35)<1e-9, recs and recs[0]["sum"])
    check("저장 후 박스 0", page.evaluate("window.SOBUN.state.boxes.length")==0)
    check("저장 후 기존중량 = 남은 415", abs(page.evaluate("window.SOBUN.state.base")-415)<1e-9, page.evaluate("window.SOBUN.state.base"))
    check("저장 후 저장 버튼 비활성", page.is_disabled("#saveBtn"))

    # 13) 저장 내역 → 상세 수정
    page.click("#recordsBtn")
    page.wait_for_timeout(300)
    check("내역 카드 1장", page.locator(".recCard").count()==1)
    check("카드에 품명", "돈전지 소분" in txt("#recordsBody"), txt("#recordsBody")[:80])
    page.screenshot(path=os.path.join(OUT, "04-records.png"))
    page.click(".recCard")
    page.wait_for_timeout(300)
    check("상세 합계 35.00", "35.00" in txt("#dSum"), txt("#dSum"))
    # 기존값 수정
    page.fill('input[data-f="base"]', "500")
    page.wait_for_timeout(200)
    check("기존값 수정 반영", "남은중량 465.00" in txt("#dSub"), txt("#dSub"))
    # 박스 수정
    page.click('#recBoxList li[data-i="1"] button[data-act="edit"]')
    page.wait_for_timeout(250)
    page.fill("#editInput", "15")
    page.click("#editSave")
    page.wait_for_timeout(250)
    check("내역 박스 수정 → 40.00", "40.00" in txt("#dSum"), txt("#dSum"))
    # 박스 추가
    page.click("#recAddBox")
    page.wait_for_timeout(250)
    page.fill("#editInput", "2.5")
    page.click("#editSave")
    page.wait_for_timeout(250)
    check("내역 박스 추가 → 42.50", "42.50" in txt("#dSum"), txt("#dSum"))
    check("박스 4개", page.locator("#recBoxList li").count()==4, page.locator("#recBoxList li").count())
    page.screenshot(path=os.path.join(OUT, "05-detail.png"))
    # 박스 삭제
    page.click('#recBoxList li[data-i="3"] button[data-act="del"]')
    page.wait_for_timeout(220)
    check("내역 박스 삭제 → 40.00", "40.00" in txt("#dSum"), txt("#dSum"))
    # 요약 복사
    page.click("#recCopy")
    page.wait_for_timeout(300)
    check("복사 시도 후 토스트", page.is_visible("#toast"), txt("#toast"))
    page.click("#recordsBack")
    page.wait_for_timeout(220)
    page.click("#recordsBack")
    page.wait_for_timeout(220)
    check("내역 닫힘", not page.is_visible("#recordsView"))

    # 14) 새로고침 후 유지
    page.reload(wait_until="load")
    page.wait_for_timeout(500)
    check("새로고침 후 품명 유지", page.input_value("#nameInput")=="돈전지 소분", page.input_value("#nameInput"))
    check("새로고침 후 기존중량 유지", page.input_value("#baseInput")=="415", page.input_value("#baseInput"))
    check("새로고침 후 내역 1건", page.evaluate("window.SOBUN.records().length")==1)
    check("새로고침 후 박스 0", page.evaluate("window.SOBUN.state.boxes.length")==0)

    # 14a) 안드로이드 크롬 중복 전달 방어 — 한 번 말한 숫자가 2~3번 더해지면 안 됨
    def boxes(): return page.evaluate("window.SOBUN.state.boxes.length")
    def tot(): return page.evaluate("window.SOBUN.total()")
    def near(v): return abs(tot() - v) < 1e-9
    def feed(lst, ri=0):
        return page.evaluate("a => window.SOBUN.feedResults(a[0], a[1])", [lst, ri])

    page.evaluate("window.SOBUN.resetSpeechGuard()")
    feed([{"isFinal": True, "transcript": "이십오점사"}], 0)
    page.wait_for_timeout(60)
    check("음성 1회 → 1박스 25.4", boxes() == 1 and near(25.4), (boxes(), tot()))

    # ① e.resultIndex=0 으로 같은 결과가 다시 올라오는 경우
    feed([{"isFinal": True, "transcript": "이십오점사"}], 0)
    page.wait_for_timeout(60)
    check("같은 결과 재전달 무시", boxes() == 1 and near(25.4), (boxes(), tot()))

    # ② 이미 처리한 결과가 버퍼에 남은 채 index 0부터 다시 오는 경우 — 새 결과만 반영
    page.wait_for_timeout(800)
    feed([{"isFinal": True, "transcript": "이십오점사"}, {"isFinal": True, "transcript": "삼십킬로"}], 0)
    page.wait_for_timeout(60)
    check("누적 버퍼 재전달 → 새 결과만 1개 추가", boxes() == 2 and near(55.4), (boxes(), tot()))
    rows = page.locator("#boxList li")
    check("추가 후 최신 박스가 맨 위", rows.count()==2 and rows.nth(0).get_attribute("data-i")=="1" and "#2" in rows.nth(0).inner_text() and "30.00" in rows.nth(0).inner_text(),
          [(rows.nth(i).get_attribute("data-i"), rows.nth(i).inner_text().replace("\n", " ")) for i in range(rows.count())])
    feed([{"isFinal": True, "transcript": "이십오점사"}, {"isFinal": True, "transcript": "삼십킬로"}], 0)
    page.wait_for_timeout(60)
    check("누적 버퍼 두 번째 재전달도 무시", boxes() == 2 and near(55.4), (boxes(), tot()))

    # ③ 새 세션처럼 버퍼가 리셋되며 같은 발화가 곧바로 다시 오는 경우
    page.evaluate("window.SOBUN.newSpeechSession()")
    feed([{"isFinal": True, "transcript": "삼십킬로"}], 0)
    page.wait_for_timeout(60)
    check("700ms 안 같은 발화 재전달 무시", boxes() == 2 and near(55.4), (boxes(), tot()))

    # ④ 700ms가 지나면 같은 무게를 다시 부르는 정상 작업은 반영
    page.wait_for_timeout(800)
    page.evaluate("window.SOBUN.newSpeechSession()")
    feed([{"isFinal": True, "transcript": "삼십킬로"}], 0)
    page.wait_for_timeout(60)
    check("700ms 뒤 같은 무게는 정상 반영", boxes() == 3 and near(85.4), (boxes(), tot()))

    # ⑤ 표기가 달라도 같은 무게가 한 이벤트에 두 번 오면 한 번만
    page.evaluate("window.SOBUN.resetSpeechGuard()")
    feed([{"isFinal": True, "transcript": "이십오점사"}, {"isFinal": True, "transcript": "25.4"}], 0)
    page.wait_for_timeout(60)
    check("같은 무게 두 결과 → 1개만 추가", boxes() == 4 and near(110.8), (boxes(), tot()))

    # ⑥ 대안 문장(alternatives)이 여러 개여도 한 번만
    page.wait_for_timeout(800)
    page.evaluate("window.SOBUN.resetSpeechGuard()")
    feed([{"isFinal": True, "alternatives": ["이십오 점 사", "25.4", "25점 4"]}], 0)
    page.wait_for_timeout(60)
    check("대안 여러 개 → 1개만 추가", boxes() == 5 and near(136.2), (boxes(), tot()))

    # ⑦ 중간 결과(interim)는 더하지 않음
    page.evaluate("window.SOBUN.resetSpeechGuard()")
    feed([{"isFinal": False, "transcript": "오십"}], 0)
    page.wait_for_timeout(60)
    check("interim 결과는 더하지 않음", boxes() == 5 and near(136.2), (boxes(), tot()))

    # ⑧ 직접 입력은 같은 값을 연달아 넣어도 그대로 반영(중복 방어는 음성 경로에만)
    page.evaluate("window.SOBUN.addManual(30)")
    page.evaluate("window.SOBUN.addManual(30)")
    page.wait_for_timeout(60)
    check("직접 입력 같은 값 2번은 2건", boxes() == 7 and near(196.2), (boxes(), tot()))

    # ⑧b 실제 안드로이드 패턴: 한 발화를 세 가지 방식으로 세 번 전달해도 1건만
    page.evaluate("window.SOBUN.resetSpeechGuard()")
    feed([{"isFinal": True, "transcript": "십이점오"}], 0)
    feed([{"isFinal": True, "transcript": "십이점오"}], 0)
    page.wait_for_timeout(80)
    feed([{"isFinal": True, "transcript": "십이점오"}, {"isFinal": True, "transcript": "십이점오"}], 0)
    page.wait_for_timeout(80)
    page.evaluate("window.SOBUN.newSpeechSession()")
    feed([{"isFinal": True, "transcript": "십이점오"}], 0)
    page.wait_for_timeout(80)
    check("3중 전달에도 1건만 등록", boxes() == 8 and near(208.7), (boxes(), tot()))

    # ⑨ 일시정지 명령 뒤 같은 이벤트에 남은 결과는 더하지 않음
    while page.evaluate("window.SOBUN.state.boxes.length") > 0:
        page.evaluate("window.SOBUN.undo()")
    page.evaluate("window.SOBUN.resetSpeechGuard()")
    feed([{"isFinal": True, "transcript": "일시정지"}, {"isFinal": True, "transcript": "사십"}], 0)
    page.wait_for_timeout(80)
    check("일시정지 뒤 남은 결과 무시", boxes() == 0, (boxes(), tot()))
    check("일시정지 상태 표시", "일시정지" in page.inner_text("#micState") or "재개" in page.inner_text("#micLabel"),
          (page.inner_text("#micState"), page.inner_text("#micLabel")))
    page.reload(wait_until="load")
    page.wait_for_timeout(500)

    # 14b) 잡담 무시 / 무음 토글 / 마이크 버튼
    page.evaluate("window.SOBUN.accept('삼겹살 좀 갖다줘')")
    page.wait_for_timeout(120)
    check("잡담은 더하지 않음", page.evaluate("window.SOBUN.state.boxes.length")==0)
    page.click("#muteBtn")
    page.wait_for_timeout(120)
    check("무음 토글", page.inner_text("#muteBtn").strip()=="🔇", page.inner_text("#muteBtn"))
    page.click("#muteBtn")
    page.wait_for_timeout(120)
    check("소리 다시 켜기", page.inner_text("#muteBtn").strip()=="🔊")
    has_sr = page.evaluate("!!(window.SpeechRecognition||window.webkitSpeechRecognition)")
    page.click("#micBtn")
    page.wait_for_timeout(500)
    if has_sr:
        print("   (음성인식 API 있음 · 상태:", page.inner_text("#micState"), ")")
        page.evaluate("window.SOBUN.pauseListening()")
        page.wait_for_timeout(250)
        check("일시정지 상태 표시", "일시정지" in page.inner_text("#micState") or "재개" in page.inner_text("#micLabel"), (page.inner_text("#micState"), page.inner_text("#micLabel")))
    else:
        check("음성인식 미지원 안내", "지원하지 않아요" in page.inner_text("#toast"), page.inner_text("#toast"))

    # 14c) 화면 초기화 (#resetBtn)
    check("값 있을 때 화면 초기화 활성", page.is_enabled("#resetBtn"))
    page.evaluate("window.SOBUN.addManual(12.5)")
    page.wait_for_timeout(120)
    check("초기화 전 박스 1개", page.evaluate("window.SOBUN.state.boxes.length")==1)
    # 확인창에서 취소하면 아무것도 지워지지 않음
    dlg = {}
    def dismiss_dialog(d):
        dlg["msg"] = d.message
        d.dismiss()
    page.once("dialog", dismiss_dialog)
    page.click("#resetBtn")
    page.wait_for_timeout(250)
    check("초기화 확인창 문구", "화면을 모두 초기화할까요?" in dlg.get("msg", "") and "저장 내역은 그대로 유지" in dlg.get("msg", ""), dlg)
    check("확인 취소 시 값 유지", page.input_value("#nameInput")=="돈전지 소분" and page.evaluate("window.SOBUN.state.boxes.length")==1 and abs(page.evaluate("window.SOBUN.state.base")-415)<1e-9,
          (page.input_value("#nameInput"), page.evaluate("window.SOBUN.state.boxes.length"), page.evaluate("window.SOBUN.state.base")))
    # 확인하면 화면 전체 초기화
    dlg2 = {}
    def accept_dialog(d):
        dlg2["msg"] = d.message
        d.accept()
    page.once("dialog", accept_dialog)
    page.click("#resetBtn")
    page.wait_for_timeout(300)
    st = page.evaluate("(() => { const s = window.SOBUN.state; return {name:s.name, base:s.base, target:s.target, targetBoxes:s.targetBoxes, boxes:s.boxes.length, last:s.last}; })()")
    check("초기화 후 state 비움", st == {"name":"", "base":None, "target":None, "targetBoxes":None, "boxes":0, "last":None}, st)
    check("초기화 후 입력칸 비움",
          page.input_value("#nameInput")=="" and page.input_value("#baseInput")=="" and page.input_value("#targetInput")=="" and page.input_value("#tboxInput")=="" and page.input_value("#manualInput")=="",
          [page.input_value("#nameInput"), page.input_value("#baseInput"), page.input_value("#targetInput"), page.input_value("#tboxInput"), page.input_value("#manualInput")])
    check("초기화 후 합계 0.00", txt("#totalVal")=="0.00", txt("#totalVal"))
    check("초기화 후 타일 —", "—" in tile("Remain") and "—" in tile("Target") and "—" in tile("Box"), (tile("Remain"), tile("Target"), tile("Box")))
    check("초기화 후 목록 비움", "아직 더한 박스가 없어요" in txt("#boxList"), txt("#boxList")[:60])
    check("초기화 후 저장 내역 유지", page.evaluate("window.SOBUN.records().length")==1, page.evaluate("window.SOBUN.records().length"))
    check("초기화 후 화면 초기화 비활성", page.is_disabled("#resetBtn"))
    check("초기화 후 저장 버튼 비활성", page.is_disabled("#saveBtn"))
    check("초기화 후 음성 상태 대기", page.evaluate("window.SOBUN.isListening()") is False and "음성 시작" in page.inner_text("#micLabel"), (page.inner_text("#micLabel"), page.inner_text("#micState")))
    cur = page.evaluate("JSON.parse(localStorage.getItem('sobun.current.v1')||'{}')")
    check("localStorage 현재값 비움", cur.get("name")=="" and cur.get("base") is None and cur.get("boxes")==[] and cur.get("target") is None and cur.get("targetBoxes") is None, cur)
    rec_raw = page.evaluate("JSON.parse(localStorage.getItem('sobun.records.v1')||'[]').length")
    check("localStorage 저장 내역 1건 유지", rec_raw==1, rec_raw)
    page.screenshot(path=os.path.join(OUT, "09-reset.png"))
    # 초기화 상태가 새로고침 후에도 유지
    page.reload(wait_until="load")
    page.wait_for_timeout(500)
    check("초기화 후 새로고침: 입력칸 비어 있음",
          page.input_value("#nameInput")=="" and page.input_value("#baseInput")=="" and page.input_value("#targetInput")=="" and page.input_value("#tboxInput")=="",
          [page.input_value("#nameInput"), page.input_value("#baseInput"), page.input_value("#targetInput"), page.input_value("#tboxInput")])
    check("초기화 후 새로고침: 기록 1건 유지", page.evaluate("window.SOBUN.records().length")==1)
    check("초기화 후 새로고침: 화면 초기화 비활성", page.is_disabled("#resetBtn"))

    # 14d) 파운드 자동 환산 · 인식 즉시 일시정지 · 후보 2개 선택 / 직접 입력
    def pstate(): return page.evaluate("window.SOBUN.poundState()")
    page.evaluate("window.SOBUN.fakeListening(true)")
    page.evaluate("window.SOBUN.startListening()")
    check("가짜 듣기 상태 진입", page.evaluate("window.SOBUN.isListening()") is True)
    page.evaluate("window.SOBUN.resetSpeechGuard()")
    feed([{"isFinal": True, "alternatives": ["1.6 파운드", "1.5 파운드", "1.6파운드"]}], 0)
    page.wait_for_timeout(180)
    st = pstate()
    check("파운드 인식 → 확인 카드 열림", st["open"] is True and page.is_visible("#poundWrap"), st)
    check("파운드 인식 → 후보 2개(1.6 / 1.5)", len(st["cands"]) == 2 and abs(st["cands"][0] - 1.6) < 1e-9 and abs(st["cands"][1] - 1.5) < 1e-9, st["cands"])
    check("파운드 인식 → 음성 일시정지", page.evaluate("window.SOBUN.isListening()") is False)
    check("마이크 라벨 재개", page.inner_text("#micLabel").strip() == "재개", page.inner_text("#micLabel"))
    check("패널에 일시정지 표시", "일시정지" in page.inner_text("#poundNote"), page.inner_text("#poundNote"))
    check("원문 표시", "1.6" in page.inner_text("#poundRaw"), page.inner_text("#poundRaw"))
    check("후보1 = 1.6 lb → 0.73 kg", "1.6 lb" in page.inner_text("#poundCand0") and "0.73 kg" in page.inner_text("#poundCand0"), page.inner_text("#poundCand0"))
    check("후보2 = 1.5 lb → 0.68 kg", "1.5 lb" in page.inner_text("#poundCand1") and "0.68 kg" in page.inner_text("#poundCand1"), page.inner_text("#poundCand1"))
    check("고르기 전에는 더하지 않음", page.evaluate("window.SOBUN.state.boxes.length") == 0 and txt("#totalVal") == "0.00", txt("#totalVal"))
    feed([{"isFinal": True, "transcript": "삼십"}], 0)
    page.wait_for_timeout(120)
    check("일시정지 중 음성 결과는 무시", page.evaluate("window.SOBUN.state.boxes.length") == 0, page.evaluate("window.SOBUN.total()"))
    page.screenshot(path=os.path.join(OUT, "10-pound.png"))
    page.click("#poundCand0")
    page.wait_for_timeout(220)
    check("후보1 선택 → 0.73 kg 등록", txt("#totalVal") == "0.73", txt("#totalVal"))
    check("후보 선택 후 카드 닫힘", pstate()["open"] is False and not page.is_visible("#poundWrap"), pstate())
    check("후보 선택 후 다시 듣기", page.evaluate("window.SOBUN.isListening()") is True)
    check("등록 원문에 lb 남김", "lb" in txt("#lastRaw"), txt("#lastRaw"))

    # 대안이 1개면 인접 후보(.6 → .5)를 둘째로
    page.evaluate("window.SOBUN.resetSpeechGuard()")
    feed([{"isFinal": True, "transcript": "64.6 파운드"}], 0)
    page.wait_for_timeout(150)
    st = pstate()
    check("대안 1개 → 둘째 후보 64.5", st["open"] is True and len(st["cands"]) == 2 and abs(st["cands"][0] - 64.6) < 1e-9 and abs(st["cands"][1] - 64.5) < 1e-9, st)
    check("64.6 lb → 29.30 kg 표기", "29.30 kg" in page.inner_text("#poundCand0"), page.inner_text("#poundCand0"))
    page.click("#poundCancel")
    page.wait_for_timeout(200)
    check("취소 → 카드 닫힘", pstate()["open"] is False)
    check("취소 → 더하지 않음", txt("#totalVal") == "0.73", txt("#totalVal"))
    check("취소 → 다시 듣기", page.evaluate("window.SOBUN.isListening()") is True)

    # 대안이 1개일 때 .5 → .6
    page.evaluate("window.SOBUN.resetSpeechGuard()")
    feed([{"isFinal": True, "transcript": "1.5 파운드"}], 0)
    page.wait_for_timeout(150)
    st = pstate()
    check("1.5 → 둘째 후보 1.6", st["open"] is True and abs(st["cands"][1] - 1.6) < 1e-9, st)
    page.click("#poundCand1")
    page.wait_for_timeout(200)
    check("후보2 선택 → 합계 1.46", txt("#totalVal") == "1.46", txt("#totalVal"))

    # 파운드 인식 뒤 직접 새 숫자 입력(lb 붙이면 환산)
    page.evaluate("window.SOBUN.resetSpeechGuard()")
    feed([{"isFinal": True, "transcript": "2.2 파운드"}], 0)
    page.wait_for_timeout(150)
    check("직접 입력 전 카드 열림", pstate()["open"] is True)
    page.fill("#poundInput", "64.6lb")
    page.click("#poundAdd")
    page.wait_for_timeout(220)
    check("직접 입력 64.6lb → 합계 30.76", txt("#totalVal") == "30.76", txt("#totalVal"))
    check("직접 입력 후 카드 닫힘", pstate()["open"] is False)

    # 파운드 인식 뒤 직접 새 숫자 입력(단위 없으면 kg)
    page.evaluate("window.SOBUN.resetSpeechGuard()")
    feed([{"isFinal": True, "transcript": "3.3 파운드"}], 0)
    page.wait_for_timeout(150)
    page.fill("#poundInput", "3")
    page.click("#poundAdd")
    page.wait_for_timeout(200)
    check("직접 입력 3(kg) → 합계 33.76", txt("#totalVal") == "33.76", txt("#totalVal"))

    # 직접 입력창에서도 파운드 환산
    page.fill("#manualInput", "64.6 파운드")
    page.click("#addBtn")
    page.wait_for_timeout(200)
    check("직접 입력창 '64.6 파운드' → 합계 63.06", txt("#totalVal") == "63.06", txt("#totalVal"))
    page.fill("#manualInput", "2.2lb")
    page.click("#addBtn")
    page.wait_for_timeout(200)
    check("직접 입력창 '2.2lb' → 합계 64.06", txt("#totalVal") == "64.06", txt("#totalVal"))
    page.evaluate("window.SOBUN.fakeListening(false)")
    page.reload(wait_until="load")
    page.wait_for_timeout(500)
    check("새로고침 후 파운드 카드 닫힘", page.evaluate("window.SOBUN.poundState()")["open"] is False)
    dlg3 = {}
    def accept3(d):
        dlg3["msg"] = d.message
        d.accept()
    page.once("dialog", accept3)
    page.click("#resetBtn")
    page.wait_for_timeout(300)

    # 15) 파서 단위 테스트 페이지
    page.goto(f"http://127.0.0.1:{PORT}/tests/test.html", wait_until="load")
    page.wait_for_timeout(300)
    t = page.evaluate("window.__TESTS")
    check("파서 단위 테스트 전부 통과", t and t["fail"]==0, t)
    page.screenshot(path=os.path.join(OUT, "06-tests.png"))

    # 16) PWA 자산
    page.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
    man = page.evaluate("fetch('manifest.webmanifest').then(r=>r.json()).catch(e=>null)")
    check("manifest 로드", bool(man) and man.get("display")=="standalone", man)
    sw = page.evaluate("navigator.serviceWorker ? navigator.serviceWorker.getRegistrations().then(r=>r.length) : 0")
    page.wait_for_timeout(800)
    check("서비스워커 등록", sw if isinstance(sw,int) else 0, sw)

    # 17) 화면 폭 넘침 없음
    overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    check("가로 스크롤 없음", overflow <= 0, overflow)

    # 17b) 아이콘 응답
    icon_ok = page.evaluate("fetch('icons/icon-192.png').then(r=>r.ok&&r.headers.get('content-type').includes('png')).catch(()=>false)")
    check("아이콘 192 로드", icon_ok is True, icon_ok)

    # 17c) 오프라인 재실행 (서비스워커 캐시)
    page.wait_for_timeout(1200)
    ctx.set_offline(True)
    try:
        page.reload(wait_until="load")
        page.wait_for_timeout(500)
        check("오프라인에서도 화면 뜸", page.is_visible("#micBtn") and page.inner_text("#totalVal") == "0.00", page.inner_text("#totalVal"))
        check("오프라인에서도 계산 가능", page.evaluate("window.SOBUN.accept('이십오점사')").get("value") == 25.4)
    finally:
        ctx.set_offline(False)

    # 17d) 작은 화면(360x640)에서도 넘침 없음
    small = ctx.new_page()
    small.set_viewport_size({"width": 360, "height": 640})
    small.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
    small.wait_for_timeout(400)
    of2 = small.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    check("360px 가로 스크롤 없음", of2 <= 0, of2)
    small.screenshot(path=os.path.join(OUT, "08-360.png"))
    small.close()

    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, "07-final.png"), full_page=True)

    errs = page.evaluate("window.SOBUN.errors()")
    check("페이지 내 오류 0건", len(errs)==0, errs)
    check("콘솔 오류 0건", len(console_errors)==0, console_errors[:5])
    check("pageerror 0건", len(errlog)==0, errlog[:3])

    ctx.close(); b.close()

httpd.shutdown()
print("\n=== 실패 %d건 ===" % len(fails))
for f in fails: print(" -", f)
sys.exit(1 if fails else 0)
