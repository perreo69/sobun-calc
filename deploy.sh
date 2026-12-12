#!/usr/bin/env bash
# sobun-calc 를 GitHub에 올리고 Pages를 켠다.
# 사용: ./deploy.sh [owner/repo]   (기본 perreo69/sobun-calc)
set -euo pipefail
cd "$(dirname "$0")"
REPO="${1:-perreo69/sobun-calc}"

if ! gh repo view "$REPO" >/dev/null 2>&1; then
  echo "저장소 $REPO 가 없습니다. 먼저 github.com/new 에서 공개 저장소를 만들어 주세요." >&2
  exit 2
fi

git init -b main >/dev/null 2>&1 || true
git add -A
git -c user.name="$(gh api user --jq .login)" -c user.email="$(gh api user --jq .login)@users.noreply.github.com" \
  commit -m "소분 음성 중량계산기" >/dev/null 2>&1 || echo "(커밋할 변경 없음)"
git remote remove origin >/dev/null 2>&1 || true
git remote add origin "https://github.com/$REPO.git"
git push -u origin main

# Pages 켜기 (이미 켜져 있으면 다시 시도)
gh api -X POST "repos/$REPO/pages" -f "source[branch]=main" -f "source[path]=/" >/dev/null 2>&1 \
  || gh api -X PUT "repos/$REPO/pages" -f "source[branch]=main" -f "source[path]=/" >/dev/null 2>&1 \
  || echo "(Pages 설정은 GitHub 웹 설정에서 직접 켜야 할 수 있습니다: Settings → Pages → Branch: main / root)"

OWNER="${REPO%%/*}"; NAME="${REPO##*/}"
echo "배포 주소: https://${OWNER}.github.io/${NAME}/"
