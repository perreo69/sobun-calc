import os, threading, http.server, socketserver, functools
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = "/workspace/downloads/sobun-calc"
os.makedirs(OUT, exist_ok=True)
PORT = 8167
socketserver.TCPServer.allow_reuse_address = True
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
httpd = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=httpd.serve_forever, daemon=True).start()

from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True, locale="ko-KR", timezone_id="Asia/Seoul")
    pg = ctx.new_page()
    pg.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
    pg.wait_for_timeout(300)
    pg.evaluate("localStorage.clear()")
    pg.reload(wait_until="load")
    pg.wait_for_timeout(400)

    pg.fill("#nameInput", "돈전지 소분")
    pg.fill("#baseInput", "480")
    pg.fill("#targetInput", "300")
    pg.fill("#tboxInput", "12")
    for t in ["이십오점사", "24.85킬로", "25키로 400", "이십육 점 영"]:
        pg.evaluate(f"window.SOBUN.accept('{t}')")
        pg.wait_for_timeout(120)
    pg.wait_for_timeout(2500)
    pg.screenshot(path=os.path.join(OUT, "shot-1-main.png"))

    # 목표 도달까지 더하기
    for t in ["이십오점오", "25.6", "26.1", "이십오 점 구", "24.9", "25.3", "25.0", "26.4"]:
        pg.evaluate(f"window.SOBUN.accept('{t}')")
        pg.wait_for_timeout(90)
    pg.wait_for_timeout(2600)
    pg.screenshot(path=os.path.join(OUT, "shot-2-reached.png"))

    # 저장 → 내역 상세
    pg.click("#saveBtn")
    pg.wait_for_timeout(2600)
    pg.click("#recordsBtn")
    pg.wait_for_timeout(400)
    pg.screenshot(path=os.path.join(OUT, "shot-3-records.png"))
    pg.click(".recCard")
    pg.wait_for_timeout(400)
    pg.screenshot(path=os.path.join(OUT, "shot-4-detail.png"))
    b.close()
httpd.shutdown()
print("done")
