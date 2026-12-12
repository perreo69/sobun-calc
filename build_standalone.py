"""단일 파일(index.html + css + js 인라인) 빌드 — 파일 하나로 열어볼 수 있는 버전."""
import base64, os, re

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "dist")
os.makedirs(OUT, exist_ok=True)

html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
css = open(os.path.join(ROOT, "styles.css"), encoding="utf-8").read()
parser = open(os.path.join(ROOT, "parser.js"), encoding="utf-8").read()
app = open(os.path.join(ROOT, "app.js"), encoding="utf-8").read()

# 아이콘 data URI
icon_b64 = base64.b64encode(open(os.path.join(ROOT, "icons/icon-192.png"), "rb").read()).decode()

html = html.replace('<link rel="stylesheet" href="styles.css">', "<style>\n" + css + "\n</style>")
html = html.replace('<link rel="manifest" href="manifest.webmanifest">', "")
html = html.replace('<link rel="icon" href="icons/icon-192.png">', '<link rel="icon" href="data:image/png;base64,' + icon_b64 + '">')
html = html.replace('<link rel="apple-touch-icon" href="icons/icon-180.png">', '<link rel="apple-touch-icon" href="data:image/png;base64,' + icon_b64 + '">')
html = html.replace('<script src="parser.js"></script>', "<script>\n" + parser + "\n</script>")
html = html.replace('<script src="app.js"></script>', "<script>\n" + app + "\n</script>")

# 단일 파일에서는 서비스워커 등록 제거
html = html.replace("navigator.serviceWorker.register('sw.js')", "Promise.reject('standalone')")

path = os.path.join(OUT, "sobun-calc.html")
open(path, "w", encoding="utf-8").write(html)
print(path, os.path.getsize(path), "bytes")
