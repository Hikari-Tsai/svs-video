#!/bin/bash
# 在 Finder 雙擊這個檔案就會開終端機執行安裝。
cd "$(dirname "$0")" || exit 1
./install.sh "$@"
status=$?
echo
read -n 1 -s -r -p "按任意鍵關閉視窗…"
echo
exit $status
