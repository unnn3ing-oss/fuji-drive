# Fuji Drive · 河口湖

**[立即遊玩 Fuji Drive ↗](https://unnn3ing-oss.github.io/fuji-drive/)**　建議使用電腦瀏覽器。

### v0.2.1 車艙與道路修正

車內視角可查看雙錶、檔位、方向燈與三面即時後視鏡。拖曳查看車窗、腳踏區與後座，按 T 回正。J 啟動雙雨刷，再按一次完成當次循環後歸位。北岸路牌新增背板，全環湖調整電桿與接線，柏油採用 Poly Haven 的 Asphalt 02 材質。

### v0.2 北岸試駕

從大石公園沿左側車道向長崎公園出發。沿途可見日文指示牌、架空電線、斑馬線和湖側護欄。道路設施為遊戲示意，位置與限速未按現場查核。

瀏覽器自駕與攝影原型。共用真實地理座標的富士山、湖岸與約 16.9 公里的環湖道路。預設嘗試 WebGPU，偵測到軟體裝置或無法建立 WebGPU 時使用 WebGL 2。可用 `?gl` 指定相容模式。

![湖畔拍攝畫面](docs/photo.png)

## 啟動

以 Node.js 24 執行 `npm ci`、`npm run dev`。開啟終端機顯示的 localhost 網址。正式建置用 `npm run build`，再用 `npx vite preview`。使用原始碼包附帶的 dist 也可以直接執行 `python3 -m http.server 8080 --directory dist` 並開啟 http://localhost:8080/ 。需使用 HTTP 本機服務或 HTTPS 才能載入背景 Worker 和 WebGPU。

## 第一次拍攝

開局在大石公園附近，按 P、E、L、C 依序停車、下車、移到湖岸、開啟相機。使用滑鼠拖曳構圖，按 Enter 下載照片。G 回到車旁，C 離開攝影，再按 E 上車。Shift+D 切回前進檔。

|操作|功能|
|---|---|
|W、S、A、D、空白鍵|油門、煞車、轉向、手煞車|
|P、R、N、Shift+D|停穩後選擇自排檔位|
|Q、Z、H、J|左方向燈、右方向燈、車燈、雨刷|
|標準手把左搖桿、RT、LT|轉向、油門、煞車，切檔仍使用鍵盤|
|V、拖曳、T|切換跟車、環顧、回正|
|E、WASD|上下車、步行|
|L、F、G|湖岸、面向山頂、回到車門|
|C、滾輪、加減鍵|攝影模式、24–200 mm 變焦、曝光|
|B、[、]|切換景深、調整對焦距離|
|Enter、Shift+Enter|下載 1080p 或嘗試 4K，照片存於此瀏覽器的 IndexedDB|
|F3、Esc|效能統計、暫停與說明|

## 測試與選型

先啟動開發伺服器。在另一個終端執行 `CHROMIUM=/path/to/chromium npm test`。可用 URL 環境變數指定其他基底網址，保留結尾斜線。Playwright 會檢查載入、拍照下載、重新上車及加速。GitHub Actions 使用 Node 24 及 Chromium，通過後發布 dist 到 Pages。需先在儲存庫 Settings → Pages 選 GitHub Actions。

在同一台電腦依序開啟 `?bench=three` 和 `?bench=babylon`。兩者共用相同地形、路線、10,000 棵樹、500 棟建築和固定 1600×900 解析度。每輪暖機 5 秒並取樣 90 秒，共三輪，保持前景，下載 JSON。加上 `&gl` 可強制 WebGL 2，`&quick` 僅驗證執行流程。比較相同後端的每輪 P95 幀時間中位數。Babylon.js 若快至少 15%，還須確認載入、外觀、功能同等再切換。暫用 Three.js。

測試場景以額外相機通道模擬三面後視鏡、反射和末段的多視點景深負載，沒有合成最終效果。各引擎統計 draw calls 與三角形的範圍可能不同，heap 僅為可取得的 JS 堆記憶體。loaded 包含自頁面開始的準備時間。數據不等於整個遊戲的實機驗收。目標為 M1 / Iris Xe 一般畫質 30 FPS 以上、P95 ≤ 33.3 ms。

## 資料與限制

資料已隨專案提供。要更新時，在 Linux 安裝 tools/requirements.txt，依序執行 tools/fetch.py、tools/world.py、tools/terrain.py。前兩支程式共用 /tmp 的 OSM 區塊快取。地圖以 EPSG:6676 轉換，原點為 138.75°E、35.52°N。背景 Worker 載入整份壓縮前約 1.6 MB 的地圖及標高，512 m 分區管理建物和植被實例。道路以湖岸距離和道路種類加權搜尋閉環，遊戲以平滑中心線生成固定寬度路面。高程來自 GSI 標高圖磚，75 m 取樣，近湖區人工整平。

目前是可玩原型。道路未驗證單行限制、坡度、交叉口與完整環湖實駕。車輛離路超過約六米會重置，北岸新增的連續護欄有碰撞，建物和其他路旁小物沒有獨立碰撞。轉速顯示為依車速估算。建物依 OSM 中心點簡化，植被與街景是示意模型。尚無 PLATEAU 匯入、完整材質串流、動態陰影、真實日照、交通系統或完整音效。尚待實體 GPU、Safari、Firefox 及 30 分鐘穩定度測試。

程式採 MIT。地圖資料另見 [來源和條款](public/ATTRIBUTIONS.md)。
