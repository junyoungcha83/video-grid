#!/bin/bash
# 독의 '비디오 그리드 편집' 앱이 부르는 실행기 — 도우미가 안 떠 있으면 띄우고, 크롬 앱 창으로 연다.
DIR="$(cd "$(dirname "$0")/.." && pwd)"
URL="http://127.0.0.1:8003/"
PY=/opt/homebrew/bin/python3; [ -x "$PY" ] || PY=/usr/bin/python3
if ! curl -fs -m 2 "${URL}api/hello" >/dev/null; then
  nohup "$PY" "$DIR/helper/vg_helper.py" >>"$HOME/Library/Logs/vg-helper.log" 2>&1 &
  for i in $(seq 1 50); do curl -fs -m 1 "${URL}api/hello" >/dev/null && break; sleep 0.2; done
fi
open -na "Google Chrome" --args --app="$URL" --new-window --start-maximized
