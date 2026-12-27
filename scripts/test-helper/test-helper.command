#!/bin/bash
# Mac：雙擊啟動測試部署小幫手。第一次若被系統擋下，請按右鍵 → 打開。
cd "$(dirname "$0")/../.." || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "找不到 Node.js，請先到 https://nodejs.org 安裝 LTS 版，再重新雙擊這個檔案。"
else
  node scripts/test-helper/server.mjs
fi
echo
read -r -p "按 Enter 關閉視窗" _
