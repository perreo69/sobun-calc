import os, threading, http.server, socketserver, functools, json, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8157
socketserver.TCPServer.allow_reuse_address = True
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
httpd = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=httpd.serve_forever, daemon=True).start()

from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_context().new_page()
    pg.goto(f"http://127.0.0.1:{PORT}/tests/test.html", wait_until="load")
    tests = [
        "25키로 400", "25키로400", "24.85킬로", "4.5kg", "3키로 200그램",
        "이십오키로사백", "400그램", "삼겹살이십오점사", "이십오 킬로 사백 그램",
        "25 킬로 4", "2키로 250"
    ]
    out = pg.evaluate("""(arr)=>arr.map(s=>({s, n:window.SobunParse.normalize(s), r:window.SobunParse.parse(s)}))""", tests)
    for o in out:
        print(repr(o["s"]), "|norm:", repr(o["n"]), "|parse:", o["r"])
    fails = pg.evaluate("""()=>Array.from(document.querySelectorAll('#tbl tbody tr')).filter(tr=>tr.className.includes('r-bad')).map(tr=>Array.from(tr.children).map(td=>td.innerText))""")
    print("\n실패 행:")
    for f in fails: print("  ", f)
    b.close()
httpd.shutdown()
