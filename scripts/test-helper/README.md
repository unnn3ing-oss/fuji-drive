# 測試部署小幫手

在自己的電腦上用按鈕跑完整測試，通過後打開 GitHub 合併頁面部署。只聽 `127.0.0.1`，網址帶一次性隨機碼，不經手帳號密鑰。

## 使用

- Mac：雙擊 `scripts/test-helper/test-helper.command`（第一次被擋下時，右鍵 → 打開）。需要 Node 22 以上與 git。
- 選分支 → 「開始測試」→ 通過後「前往部署」→ 在 GitHub 建立並合併 PR。

## 它做什麼

- 測試在專案旁的 `<資料夾名稱>-test-run`（git worktree）進行，停在所選分支在 GitHub 上的最新提交。您自己的資料夾、分支和未提交的標線都不動，所以**測到的是 GitHub 上的內容，不含本機未推送的修改**。
- 依序：`npm ci` → 安裝 Chromium → `npm run build` → 在空的連接埠開預覽 → `npm test`。取消、結束或關視窗時一併停掉。
- 部署按鈕只在「這個提交在這台電腦通過完整測試」且「分支包含最新的 main」時可按。通過紀錄存在 `.git/fuji-test-helper.json`。
- 合併到 main 後，GitHub Actions 只建置、跑快速檢查、部署。

自動檢查：`node tools/check-test-helper.mjs`。
