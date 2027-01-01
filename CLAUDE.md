# Fuji Drive 開發交接

先讀 [README](README.md) 和 [開發計畫](docs/ROADMAP.md)。本檔記錄 v0.5.2 的設計與限制，不需取得舊對話或原開發機即可接手。

## 協作方式

- 使用者的原則（2026-12-21）：遊戲以真實還原為準，有取捨時優先照實做，查證不到的要標明。

- 使用者以繁體中文溝通，習慣從實際遊戲截圖回報問題。先在相同視角重現，保留前後對照並測試其他視角。
- 目標是 MacBook 和一般內顯筆電可直接遊玩的日本自駕、步行、攝影遊戲。維持免費、無帳號、靜態託管。不要引入需要私鑰才能啟動的服務。
- 使用者希望每批經測試、推送、合併、公開部署後親自試玩，等確認再做下一階段。這次交接點為 v0.3.0，後續版本屬提案。優先處理已回報問題。
- 公開站為 https://unnn3ing-oss.github.io/fuji-drive/ 。GitHub main 是正式來源。請用分支和 PR，避免把暫存測試、權杖或地圖抓取快取提交進版控。

## 從乾淨環境開始

使用 Node 24 與 npm。遊戲使用版本庫內 public/ 的地理資料，不必先執行 Python。

```sh
npm ci
npm run dev
```

正式建置與測試可用以下流程。第一個終端機執行建置與預覽。

```sh
npm run build
npx vite preview --port 4173 --strictPort
```

第二個終端機執行測試。Linux 缺少瀏覽器相依套件時，請參考 CI 的 playwright install --with-deps chromium。

```sh
npx playwright install chromium
CHROMIUM="$(node -p "require('playwright').chromium.executablePath()")" URL=http://localhost:4173/ npm test
```

單獨執行 `node tools/check.mjs` 可快速驗證地形、道路、電線、橋面和 AI。瀏覽器測試預設強制 WebGL 2。要查 WebGPU，用真實硬體開啟一般網址並按 F3，確認實際後端。軟體渲染的 FPS 無法用於選型。Chrome 需 localhost 或 HTTPS。不要雙擊 index.html 啟動。

## 導覽

| 程式 | 接手時要注意 |
|---|---|
| src/main.ts | 遊戲迴圈、輸入、音量、狀態、鏡面相機、光照與攝影。固定 60 Hz 模擬，畫面可降解析度，切到背景或開對話框暫停。 |
| src/sun.ts、src/night.ts、src/stars.ts | 太陽位置（tools/check-sun.mjs）與入夜處理。不受光的 MeshBasicMaterial 在啟動時換成白天相同、入夜受光的材質；燈號等要設 userData.glow（或 toneMapped: false），遠景網格設 userData.far。之後新增的不受光材質須在 nightfall() 之前建立。 |
| src/lamps.ts、tools/check-lamps.mjs、tools/night.mjs | 夜間燈光。燈只存座標、朝向與光型名稱（`LampField.install()`），每幀挑最近幾盞（`BUDGETS`，經濟畫質減少 AI 車燈）送進同一個光源節點，所有受光材質自動計算；新光型加在 `PATTERNS`。左右頭燈合成一盞（`spread`）。車艙材質以 `shelter()` 排除，車艙新增材質須在該呼叫之前建立。光無遮蔽、無高光；角度與亮度為推估。AI 方向燈是 traffic.ts 車道上的區段（`signals`，單位公尺，負值表示進入該車道之前），白天也會閃。 |
| src/minimap.ts、src/minimap-logic.ts、tools/check-minimap.mjs | 小地圖（v0.5.8）。獨立的 2D canvas，約每秒畫 10 次，固定圖形快取成 Path2D；不在遊戲畫布上，照片不會拍到。車頭朝上、邊緣標「北」。近景半徑 200 m，M 鍵（觸控點地圖）循環近景／全湖／隱藏，存 localStorage 的 fuji-map。路網是 road.paths 加上橋下湖畔路、交流道鋪面、追坂隧道與南端路口鋪面，新增不在 road.paths 的道路要在 drawing() 補上；隧道畫虛線。湖面只有 world.json 的單一輪廓（沒有湖中島資料）。桌機在左下（地名與景點按鈕右移），大小受左側車門鏡限制（視窗高度約 61% 以下），手機橫向在右上按鈕列下方；直向由轉向提示蓋住。窄（≤900 px）或矮（≤520 px）的桌機視窗會把地名縮小並抬到提示列上方。check-minimap 也會檢查地圖上每條路與鋪面都落在遊戲實際鋪面上（SOUTH 的座標是相對南端節點，要經 fromSouth 換算）。版面改動後跑 test.mjs 的 mapDesktopTest、mapTouchTest。 |
| src/menu.ts、src/touch.ts | 開始畫面與手機觸控。觸控走既有的鍵盤與轉向輸入。截圖或工具腳本要跳過開始畫面，網址加 `?autostart`。iOS Safari 與實機效能未驗證。 |
| src/car.ts、src/cockpit.ts | Rapier 射線懸吊、車體、共用車艙、儀表與鏡座。車頭朝局部 −Z，右側為 +X。避免重複的前柱或寬度超過車門的內裝。兩側鏡需留在 A 柱底部，不能用長外伸桿補視角。 |
| src/vehicles.ts | 四款車外型（玩家高模、AI 低模）。不放任何廠徽、車名。換車會重新載入頁面。車艙共用，尚未依車款分開。 |
| src/rules.ts、src/markings.ts | 號誌、斑馬線、速限、超車禁止路段的座標，以及日本制式標線與標誌的畫法。只放有資料依據的項目；黃實線範圍為航照推定。 |
| src/world.ts、src/roadside.ts、src/coast.ts | 封閉環線、道路與標線、植被與房屋分區、北岸設施。橫臂和線段共用接點。道路封口需要額外 UV 行。 |
| src/scenery.ts、src/hills.ts | 沿線 6 座隧道（含碰撞）、大橋北端步道與欄杆；沿湖山體依 DEM 重建（15 m 網格，靠路切成草坡）。地形模組把湖周壓平，只有這裡補回高度。建置在主執行緒，改查詢方式前先量時間。隧道位置依 OSM，尺寸為估計。 |
| src/elevation.ts、src/ground.ts、tools/elevation.py | 道路高低差。public/profile.json 是各路段沿弧長的實測標高，public/ground.bin 是道路周邊 15 m 地面格點（皆由 tools/elevation.py 從 GSI 圖磚產生，參數是圖磚快取目錄）。地面是一張無重疊的四分樹網格，近路加密；路塹一律是草坡，由地形推生成的擋土牆已移除（沿線實際擋土牆未查證）。大橋南端路口、整段橋面與南引道改用車載掃描高度（見下一列）。改高度函式後跑 tools/check-profile.mjs（蓋住路面、破洞、裂縫、碎三角、坡度）。改道路、路口或碰撞後跑 tools/check-collision.mjs（碰撞面與路面高度一致、路口無破洞、路口轉向實車模擬）。 |
| tools/survey-traces/south-heights.json、tools/survey_heights.py、src/road-data/south-crossfall.json、tools/check-south.mjs | 大橋南端與橋面的實測高度：每約 3 m 一處、橫向 9 個讀數，直接讀自山梨縣 MMS（08LE8519、8509、8600、7690）。elevation.py 由此產生 profile.json 的對應路段與南端橫坡 south-crossfall.json，兩者都不要手改。環線只在節點兩側約 45 m 內看得到路面；45–125 m 為推定（GSI 雷射標高圖磚輕度平滑，重疊處與掃描差 0.06 m 內），再接回平滑輪廓。大橋北端前 90 m 仍依圖磚，90–125 m 漸變。南端路口不是水平面，節點高度只用於引道端點。check-south 檢查遊戲路面與掃描差 0.1 m 內、縱坡突變、實車模擬的垂直加速度；tools/drive.mjs 是它與 check-collision 共用的實車模擬。 |
| src/south.ts | 大橋南端路口：路口內標線、護欄、石牆、號誌桿（靜態）、標誌與轉角建物。建物輪廓依 OSM，其餘依 2024-10 街景與航照估計。路口座標（rules.ts 的 SOUTH）描自山梨縣車載掃描（MMS 08LE8519，座標系同遊戲），改標線先看該掃描的地面反射強度俯視圖，不要用街景目測。斑馬線以南約 25 m 的路面與標線在 SOUTH.beyond，同樣描自該掃描；再往南未建置。 |
| src/north.ts、src/furniture.ts | 大橋北端路口的設施：湖側步道（一條連續、只有一道欄杆）、轉角廣場、山側擋土牆、燈柱、標誌。位置與高度讀自車載掃描，桿件尺寸、欄杆柱距與顏色為估計，方向標誌板掛在湖側號誌桿上是推定。furniture.ts 是兩端路口共用的建模小工具。桿件、標誌、圍籬放進 `kit.props`，離整組外框超過樹木房屋的顯示距離就不畫，房屋、柳樹等較大的物件（`finish()` 的 big 參數）則為兩倍距離（長焦鏡頭會等比放遠）；鋪面、擋土牆與土坡（lasting 參數）和電線一直顯示。 |
| src/northdata.ts、src/road-data/north-junction.json、tools/north_trace.py | 大橋北端路口的描繪資料：實線、島、路緣、步道、號誌桿位置、車道中線。JSON 由 north_trace.py 依 tools/survey-traces/north-guides.json 的引導點從掃描的反射強度與高度產生，不要手改；要改就改引導點再重跑。描繪範圍約為節點往東北 147 m、往西南 174 m、往大橋 165 m，各端再約 20 m 漸變回推定道路。bypassLeft 線磨損嚴重，只取走勢。山側鋪面止於外側線外約 1 m 的排水溝，溝與擋土牆之間在掃描中是土面與低矮植被，以草地表示。山側 (1700–1712, 424–447) 有圍籬場地，未建置。跑完一定要接著跑 north_paint.py（會補回 shapes）。 |
| tools/north_paint.py、tools/survey-traces/north-paint.json | 箭頭、文字、山形導引、導流帶斜線與虛線。種類與大略位置人工判讀，位置、方向、大小由樣板對齊掃描亮度求得，外形一律是乾淨樣板，不取掃描輪廓。標 worn 的是磨損到只剩痕跡者，畫成灰色並壓在實線之下。被車輛遮住的山形由前後內插。 |
| src/northpaint.ts、tools/check-paint.mjs | 把描繪資料整理成可畫的線段與形狀。改標線或車道後跑 check-paint。掃描顯示白線緊貼磨損的橘線，故白橘間隔的下限依實測放寬。也檢查形狀的種類、尺寸、直角與彼此重疊；引導線端點的缺口逐端比對實測值。 |
| tools/check-lanes.mjs | AI 車道每公尺的轉向不得超過車輛能力（含車道接點，防止原地掉頭），車身不得壓實線、導流帶、島或中央線，並模擬 15 分鐘確認停在停止線前、不闖紅燈。可傳入 {車道: [[x, z]…]} 的 JSON 檢查別組車道。環線有四處 OSM 折角比車輛最小轉彎半徑還急，列出但不判定。 |
| tools/check-visual.mjs、tools/scene.mjs | 在 Node 建出整個場景，檢查北端路口肉眼可見的瑕疵：路緣壓線、兩個鋪面重疊閃爍、雙欄杆、步道斷開或高低差、鋸齒線、標線互相重疊、鋪面尖角、南端斑馬線以南缺線、樹木位移、島上來源不明的物件。world.ts 在種完北端樹林後把亂數種子設回固定值，改北端樹林不會動到別處的樹。 |
| tools/gsi.py | 把已下載的國土地理院向量圖磚（x-y.pbf）轉成遊戲座標，轉換方式同 world.py；本身不下載。不要用經緯度近似式換算。 |
| src/route137.ts | 北端路口東北方的國道 137 號：第二車道、路面字、擋土牆、攤販、標誌架。位置依街景照片與航照估計；距節點約 205 m 以內的標線依掃描。橘色車道線 165–190 m 間漸磨損，白虛線在掃描中約 233 m 才再清楚出現，遊戲從 193 m 畫起。「富士吉田」比實際近約 21 m，因遊戲的左車道較短。 |
| src/roadpaint.ts | 日本道路標線幾何（虛實線、接合、導流帶、停止線、斑馬線、箭頭）。尺寸依二手資料，未對照標識令原圖；目前只有路口實線與引導線使用。 |
| src/survey.ts、src/road-data/ring-survey.json | 依山梨縣車載掃描（MMS）重建的環湖路段，目前只有頂點 500–527（約 340 m）。s 為沿中心線的公尺數，w 為向左的公尺數；兩端各 15 m 漸變回推定道路。`riseAt` 同時供路面、碰撞、步行與地面使用，不要另寫高度。JSON 由 tools/survey_trace.py 產生，不要手改；看不到而推定的項目記在 evidence 與 seen。 |
| public/ring-align.json、tools/ring_align.py、src/ringalign.ts、tools/check-align.mjs | 環湖索引約 317–500 的實測走向、高度、鋪面左右寬與橫坡（v0.5.18）；標線仍由推估程式跟著畫。JSON 由 ring_align.py 依 tools/survey-traces/ring/ 產生，不要手改；量測跟丟處另依 d-guides.json 人工讀的白線。每列記依據（lines、edges、estimated）。索引 308–316（s 約 6870–7040）實際是分隔雙線道，未採用、沿用推估。長崎隧道內掃描無衛星定位，絕對位置未驗證。在 surveyRing 之前套用，凡建環線者都要讀這個檔（roadNetwork、build 的 align 參數）。房屋、樹與花的亂數仍照舊路判定（world.ts 的 ALIGN_SEED、REHILLED 與房屋例外清單、ground.ts 的 REJUDGED），改這段走向要重查。 |
| src/sidewalks.ts | 該路段的側溝、緣石、人行道、植栽帶、岔路口與標線的形狀，材質在 world.ts。植栽帶的土面高度與被灌木遮住的緣石高度為推定。 |
| tools/check-survey.mjs、tools/survey_sections.py | 改測量路段後必跑（已含在 npm test）。除了比對追描資料，也比對直接從點雲讀出的 30 個橫斷面（tools/survey-traces/old-r21-sections.json），可抓出追描錯誤。新增路段時要另外補橫斷面。原始點雲不進版控。資料檔目前打包進主程式（340 m 約 60 kB），擴到更多路段前要改成另外載入。 |
| src/tunnels.ts | 隧道洞口座標。tools/elevation.py 有同一份清單，需同步修改。 |
| src/network.ts、src/junction.ts、tools/network.py | 橋面標高、道路查詢與重置容許值、路口鋪面與導流線。network.py 只改寫 world.json 兩端路口，需傳入 OSM 區塊目錄。 |
| src/bridge.ts、src/traffic.ts、src/airoutes.ts | 升高橋面、橋墩、護欄、號誌與雙向環湖車流。車流走車道圖（traffic.ts），兩端路口的車道沿描繪的車道中線（northdata.ts 的 lanes、rules.ts 的 SOUTH.bridgeLanes 與 ringLanes），停在描繪的停止線前；小匝道先完全停住再讓行。南端號誌燈與 AI 同週期，時相為推定。車輛索引按環線每約 3 m 一點換算（匝道車道 `ramp21` 上的車沒有索引），變更取樣密度需一起修改速度與停車距離。橋面不可首尾相接。 |
| src/worker.ts、src/terrain.ts | 背景讀取 world.json 和 dem.bin。地圖 X 向東，Y 向上，Z 向南，單位為公尺。標高為 801 × 801 小端序 uint16。 |
| src/photo.ts | PNG 下載和 IndexedDB。本機照片依網頁來源隔離，localhost 與 GitHub Pages 不共用。 |
| src/bench.ts、src/comparison.ts | 獨立合成效能測試。Babylon.js 是比較用途，實際遊戲走 Three.js。 |

## 日本道路規範、橫斷面與標線（v0.5.1，Phase 1–5）

- `src/road-data/` 儲存日本道路構造、標線、交通管制的規範資料與來源，以及現有河口湖道路的相容尺寸。規範值適用於各自的條件，不可直接認定為既有道路的法定種級或量測結果。中央虛線、車線境界線、外側線已比對國土交通省的區畫線標準，其餘估計尺寸於資料中個別標記。
- `src/crosssection.ts` 定義沿中心線平面累計距離（公尺）的區段、車道、路側設施和來源。`standardCrossSection()` 產生選定種級的參考橫斷面； `makePath()` 預設仍使用遊戲現有尺寸，區段可依現地資料分段覆寫。
- `src/network.ts` 的 `sectionAtPoint()`、`roadEdge()`、`pavementOffsets()`、`laneAtPoint()` 供道路鋪面、碰撞、AI 車流及玩家重置共用。正橫向偏移朝中心線前進方向的左側。橋面步道寬度也從橫斷面取得。車道連接、北端加寬、路口導流及實景配置仍使用專門模組。
- `src/roadpaint.ts` 由規範資料取得共用標線樣式，`pathLine()` 沿橫斷面定位並以實際平面長度切分虛線，遮蔽的路口區段也會累計虛線相位。環湖主線、大橋和國道 137 號北段共用標線引擎，斑馬線、箭頭和菱形尺寸共用資料。實景路口的特殊導流形狀仍依專門模組，AI 號誌停車位置仍採原路口資料。
- Phase 4 已整合國道 137 號北段。從大橋北路口往東北量距，112–262 m 為全寬段，262–292 m 漸縮。鋪面、碰撞與外側線共用 `route137Section()`，尺寸沿用遊戲資料，未經現地量測。環線依平面里程判定車道，漸變區不算完整車道。AI 往富士吉田會在 292–262 m 間逐步移入左側附加車道，再接入支道；往大橋留在內側，對向維持原車道。

- Phase 5 的 `src/crossfall.ts` 依環線平面曲率估算超高，採約 30 m 的弦段及前後各約 30 m 的加權平滑。直線採雙向 2% 橫坡，彎道逐步轉為向彎內傾斜，超高上限 4%。這是遊戲推估，沒有逐段實測。大橋採雙向橫坡，橋頭、路口與短連接道保持橫向水平，南端路口例外，依車載掃描的實測橫坡。正偏移朝左，正超高抬升左緣。玩家重置後由 Rapier 四輪懸吊決定姿態，AI 車體與碰撞箱共用插值側傾角。
- 併入 v0.5.0 時的取捨：南端路口保留車載掃描描出的幾何（rules.ts 的 SOUTH），規範尺寸不套用。橋面白色邊線走共用標線引擎，距南端節點 72 m 處截斷；橘色中央線仍是 bridgework.ts 的實例化網格 `centre-line`。貼著環線或橋面的新物件（停止線、護欄等）要加上橫坡高度（`rise()` 或 `roadHeight()`），test.mjs 會檢查停止線與湖側護欄。
- 變更道路或標線時執行 `tools/check-standards.mjs`、`tools/check-network.mjs`、`tools/check-paint.mjs`、`tools/check-collision.mjs` 及完整 `npm test`。

## 標線編輯器、交流道與追坂隧道（v0.5.7）

- 北端路口與國道 137 號的標線在 `src/road-data/north-paint.json`（使用者自行修改，不要代改），由 paintdraw.ts 繪製。`?edit` 是俯視標線編輯器，`?editor=roads` 是道路錨點編輯器；「存檔＋本機 commit」只在 dev server 可用。道路實測路段內，檔案的線讓位給實測標線，文字隨改線後的道路平移（northpaint.ts 的 `roadPaintData`），檔案本身不動。
- 標線編輯器可在全地圖新增標線。帶 `added` 的物件是新畫的：由 addedpaint.ts 另成一層（高度取追坂隧道、交流道、路口、道路、地面），道路實測不移動也不裁切它，check-paint 等不檢查它。帶 `curve` 的線由錨點取樣出 points，用 paintpen.ts 接上 anchor/controller.ts 編輯，復原只用 P.history。改這些後跑 check-editor、check-added。
- 原有標線的編輯（v0.5.16）：程式畫的線（環湖中央線與邊線、大橋、實測路段、美術館支道、追坂隧道、下穿匝道、南端路口）在繪製時向 src/paintrecord.ts 的 `claim()` 登記，id 是「來源:起點座標」、fp 是形狀與樣式的指紋。遊戲與編輯器（src/paintcollect.ts）走同一套繪製程式。修改存在 `src/road-data/paint-edits.json`（草稿 `fuji-paint-edits-draft`）：只讓該條原線不畫，另外畫錨點曲線（src/editedpaint.ts，高度沿用原線所在的路面）。指紋不符或找不到原線就不套用、保留資料並列為衝突。沒有修改時場景與改動前逐位元相同。新增畫線處要用 `tag()`／`claim()` 登記，否則編輯器看不到。超過 200 m 的線分段，分段以 `prev` 相連，直接選取時視為同一條（接點兩個錨點一起動，Shift 可跨段選取）。鋼筆不會點取原有標線，要先用直接選取或選取工具選中。north-paint.json 的直線在錨點工具中暫以原點位的尖角曲線持有，沒有把手就仍寫回直線。改過的線沿用原線的材質（`claim()` 的 look、shades），高度取原路面、再退到一般路面，絕不丟例外。斑馬線、斜紋、箭頭、菱形、路面字只顯示（`shape()`/`bar()`），尚不能修改。改這些後跑 check-paintedits 與 check-editor；瀏覽器測試是 tools/paintedits-ui.mjs。改環線或路口幾何會讓既有修改變成衝突，屬預期行為。
- 河口湖美術館旁的国道 137 支道與小迴圈（src/interchange.ts，tools/interchange.py）和追坂隧道（src/oisaka.ts、oisakadraw.ts，tools/oisaka.py）依車載掃描建置，尺寸與未見部分為估計。AI 車流不走這些道路；例外是 v0.5.13 的 137 下穿匝道（src/rampway.ts），v0.5.15 起南向 AI 車走它（src/airoutes.ts 的 `ramp21`，舊 21 S 彎實際只供北向）。環線在美術館彎道改線，樹木、電桿、標誌仍依原編號放置（`ring.beat`）；ground.ts 的 `REJUDGED` 是配合改線的手列清單，改地形或道路後要重查。
- 美術館一帶（tools/survey-traces/museum-paint.json 的 `area` 內）的標線只有一個來源：該檔的引導點經 `python3 -I tools/museum_trace.py <08LE7681.las>` 貼到掃描的白線並平滑，再由 `node tools/museum_paint.mjs` 寫進 ring-survey.json 與 interchange.json（帶 `from: "museum"`）。不要手改這些項目；改引導點後兩支依序重跑，再跑 check-museum-paint（平順、不中斷、貼合掃描）。樹蔭下看不到的段落是推定（museum-paint-traced.json 的 `unseenShare`）。
- 道路錨點編輯器的委託書與 M4、M5 驗收依據：[規格](docs/superpowers/specs/2026-12-26-road-anchor-editor-spec.md)。
- 車子放回規則在 src/reset.ts，由 car.ts 與測試共用。
- 新增檢查：check-interchange、check-oisaka、check-offroad（駛離道路後只倒車也要能脫困；長掃描可傳環線起訖點與間隔）、check-editor、check-anchor、check-commit、check-overpaint。
- 已知未修：美術館彎道附近一處岔路口遠端兩角有約 0.3 m 尖角；匝道下穿與箱涵未建置。check-paint、check-visual 中有依使用者標線放寬的指名例外，各附註解。

## 編輯器分頁與 AI 路線編輯器

- 三個編輯器是同一頁的分頁（src/editortabs.ts）：`?edit` 標線、`?editor=roads` 道路錨點、`?editor=ai` AI 路線，舊網址照舊。換分頁是換網址；道路錨點與 AI 路線自動暫存，標線編輯器有未存修改時瀏覽器會先詢問。
- AI 路線編輯器（src/aieditor.ts）可跑真實車流、點車查看、跳到第一次違規、改既有車道的一段路徑。覆寫存在 `src/road-data/ai-routes.json`（目前是空的，空檔時車道與原本逐點相同），草稿在 localStorage 的 `fuji-ai-routes-draft`，`?airoutes=draft` 用草稿試駕。
- 套用只有一個函式 `applyRoutes()`（src/airoutes.ts），遊戲、編輯器、測試共用：以地圖座標定位起訖、高度與側傾沿用原車道、停止線與號誌區間重投影、環線車道的里程與索引對應不變。原車道指紋不符就不套用（衝突）；太急、接合折角、逆箭頭、S 彎南向、撞匝道牆、環線長度差超過 25% 不套用（錯誤）。
- 車道對標線的判定在 src/lanecheck.ts，check-lanes 與編輯器共用；不依賴場景的車流建置在 src/lanebuild.ts，check-airoutes 驗證它與遊戲逐點相同。改 world.ts／bridge.ts 傳給 trafficModel 的資料時要同步。
- 改覆寫或車道後跑 check-airoutes、check-lanes。check-airoutes 也要求專案檔裡的覆寫全部可套用。瀏覽器測試是 tools/airoutes-ui.mjs（含在 test.mjs）。

## 驗收與部署

1. 確認版本號同步更新 package.json、package-lock.json、index.html 和 test.mjs 的版本檢查。維持 Vite 相對基底，避免部署到 /fuji-drive/ 後找不到資料。
2. 從大石公園開往長崎公園，觀察 40 路牌、柱後背板、空中線纜、鋪面接縫。按 Q、Z、J、H，檢查方向燈、雨刷歸位與車燈。拖曳看車底、側邊和後座，切 V、下車繞兩側看 A 柱和鏡座。
3. 點河口湖大橋，確認沒有瞬移回環線，開過橋頭檢查號誌及左側通行。確認 AI 遇到紅燈、停車玩家會減速。再測 P → E → L → C → Enter 拍照，G → C → E 回車。確認音量、靜音和重新整理後的數值。
4. 執行上述測試，檢查 git diff。PR 合併後 .github/workflows/pages.yml 會自動建置、跑 `npm run test:quick`、部署（v0.5.10 起，使用者同意；不再重跑完整測試和瀏覽器測試）。CI 只在 main 推送或手動觸發，PR 合併前**必須**自行跑完整 `npm test` 並通過，這是唯一一次完整檢查。
5. 查 GitHub Actions 對應合併 SHA 的執行結果，再確認公開首頁標題、JS、world.json、dem.bin 和貼圖。部署失敗先看 Actions 記錄，修復或用新 PR revert，不要強推 main。回報試玩網址、已驗證內容及未測限制。

## 尚未解決的風險

- 地形在湖岸人工整平，鋪面是程式生成的深色透水柏油，號誌依日本慣例裝在路口對側（燈柱外形與時相未查證）。全線依 GSI 標高有高低差（環線約 832.6–842.2 m，起伏約 10 m，最大縱坡 7%，大橋南端東南側依掃描為 7.8%），已平滑，非測量成果；隧道內為兩端洞口直線內插，路塹以草坡表示，實際擋土牆未查證、未建置。車輛只在道路兩側約 10 m 內有地面碰撞。大橋外觀依使用者提供的街景照片，橋墩間距與梁高為目測推定；橋面縱斷面（最高約 845.9 m）與南引道依車載掃描，北引道依標高圖磚。橋上細部在 src/bridgework.ts。道路中心線和連通性來自 OSM，路寬、停車位置、號誌、速限、電桿與建物為示意，不能用於導航。更新 OSM 時需確認橋梁 way 26186130 和湖泊 relation 2313174 仍有效。
- AI 只在大橋北端轉彎，大橋南端盡頭以消失再出現處理。固定號誌週期與簡化跟車沒有完整路權、換道或事故處理。車開到道路周邊地面的盡頭（約離中心 8 m，路口 18 m）會原地停住，由玩家倒車；撞到 AI 車時兩車停住。任何情況都不把車傳送走（景點按鈕除外）。建物與樹木仍沒有碰撞。建物、樹木和多數路邊設施尚無碰撞。步行無完整角色碰撞。
- 實機 Safari、Firefox、MacBook 長時間幀率、手把與 4K 相片仍需驗證。相簿無匯出全部或雲端備份。音效為合成引擎音。新裝置預設靜音，音量存 localStorage 的 fuji-volume。
- 資料授權見 public/ATTRIBUTIONS.md，地理資料和素材不套用程式碼 MIT 授權。未採用 PLATEAU 城市模型，後續先重查富士河口湖町資料覆蓋與授權。
