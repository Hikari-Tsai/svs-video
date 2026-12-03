#!/bin/bash
# 在 Finder 雙擊就會打開 svs-video 的網頁介面。關掉這個終端機視窗就會停止。
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  for b in /opt/homebrew/bin /usr/local/bin; do [ -x "$b/node" ] && export PATH="$b:$PATH"; done
fi
if ! command -v node >/dev/null 2>&1 || [ ! -d node_modules ]; then
  echo "還沒安裝完成，先執行安裝程式…"
  ./install.sh || { read -n 1 -s -r -p "安裝失敗，按任意鍵關閉…"; exit 1; }
fi
node bin/svs-video-ui.mjs
