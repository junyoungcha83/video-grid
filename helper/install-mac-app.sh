#!/bin/bash
# '비디오 그리드 편집.app' 을 ~/Applications 에 만들고 독에 올린다. 다시 실행해도 됨(덮어씀).
set -e
DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP="$HOME/Applications/비디오 그리드 편집.app"
TMP="$(mktemp -d)"
mkdir -p "$HOME/Applications"
# 아이콘: helper/mac-icon.svg → 1024 PNG(크롬 헤드리스) → icns
echo "<html><body style='margin:0;background:transparent'><img src='file://$DIR/helper/mac-icon.svg' width=1024 height=1024></body></html>" > "$TMP/i.html"
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --disable-gpu --hide-scrollbars \
  --default-background-color=00000000 --window-size=1024,1024 --screenshot="$TMP/i.png" "file://$TMP/i.html" 2>/dev/null
mkdir "$TMP/i.iconset"
for s in 16 32 128 256 512; do
  sips -z $s $s "$TMP/i.png" --out "$TMP/i.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) "$TMP/i.png" --out "$TMP/i.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$TMP/i.iconset" -o "$TMP/applet.icns"
rm -rf "$APP"
osacompile -o "$APP" -e "do shell script quoted form of \"$DIR/helper/start-mac.sh\""
cp "$TMP/applet.icns" "$APP/Contents/Resources/applet.icns"
rm -f "$APP/Contents/Resources/Assets.car"           # 기본 스크립트 아이콘이 우리 아이콘을 가리지 않게
/usr/libexec/PlistBuddy -c "Delete :CFBundleIconName" "$APP/Contents/Info.plist" 2>/dev/null || true
codesign --force --sign - "$APP" 2>/dev/null || true
touch "$APP"
# 독에 없으면 올리기
if ! defaults read com.apple.dock persistent-apps | python3 -c 'import sys,urllib.parse,unicodedata as u;t=u.normalize("NFC",urllib.parse.unquote(sys.stdin.read()));sys.exit(0 if "비디오 그리드 편집.app" in t else 1)'; then
  defaults write com.apple.dock persistent-apps -array-add "<dict><key>tile-data</key><dict><key>file-data</key><dict><key>_CFURLString</key><string>file://$(python3 -c 'import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))' "$APP")/</string><key>_CFURLStringType</key><integer>15</integer></dict></dict><key>tile-type</key><string>file-tile</string></dict>"
  sleep 1; killall Dock
fi
rm -rf "$TMP"
echo "완료: $APP"
