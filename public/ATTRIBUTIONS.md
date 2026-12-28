# Fuji Drive 資料來源

* world.json © OpenStreetMap contributors. This adapted road, building centroid and lake database is available under the Open Database License (ODbL) 1.0. https://www.openstreetmap.org/copyright and https://opendatacommons.org/licenses/odbl/1-0/
* dem.bin 出典：国土地理院「標高タイル」https://maps.gsi.go.jp/development/ichiran.html#dem を加工して作成。座標変換、再標本化、量子化とゲーム内での標高調整を実施。https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html
* profile.json、ground.bin 出典：国土地理院「標高タイル」（基盤地図情報数値標高モデル DEM5A・DEM5B、DEM10B）https://maps.gsi.go.jp/development/ichiran.html を加工して作成。道路沿いの標高抽出、平滑化、勾配制限、トンネル区間の補間、15 m 格子への再標本化を tools/elevation.py で実施。
* Roads and heights have been edited for game use. Do not use for navigation.
* Code is MIT. Third-party libraries retain their own licenses. See third-party.txt in the release build.
* world.json 與程式內北端路口、國道 137 的部分道路緣座標 參考国土地理院ベクトルタイル提供実験 https://github.com/gsi-cyberjapan/experimental_bvmap ，座標轉換後取用路口分隔島與道路緣的位置。
* roadside.bin 環湖道路兩側地形。出典：山梨県「山梨県点群データ（航空LP・MMS）」https://www.geospatial.jp/ckan/dataset/yamanashi-pointcloud-2024 （CC BY 4.0）。取地面分類點，假設 EPSG:6676，以 2 m 網格中位數和原地形混合，缺測及保護區沿用原地形。
* 程式內河口湖大橋南端路口的標線、路面範圍與分隔桿位置 出典：山梨県「山梨県点群データ（航空LP・MMS）」https://www.geospatial.jp/ckan/dataset/yamanashi-pointcloud-2024 （CC BY 4.0）の MMS 点群（メッシュ 08LE8519）を加工して作成。
* profile.json 的河口湖大橋橋面、南引道與南端路口高程，以及 src/road-data/south-crossfall.json、tools/survey-traces/south-heights.json 出典：山梨県「山梨県点群データ（航空LP・MMS）」https://www.geospatial.jp/ckan/dataset/yamanashi-pointcloud-2024 （CC BY 4.0）の MMS 点群（メッシュ 08LE8519、08LE8509、08LE8600、08LE7690）を加工して作成。
* 河口湖大橋北端路口的標線、車道、島、路緣、步道、桿位與高程（src/road-data/north-junction.json、north-crossfall.json、tools/survey-traces/north-guides.json、north-paint.json、north-heights.json，以及 profile.json、world.json 的對應部分） 出典：山梨県「山梨県点群データ（航空LP・MMS）」https://www.geospatial.jp/ckan/dataset/yamanashi-pointcloud-2024 （CC BY 4.0）の MMS 点群（メッシュ 08LE7690、08LE7680、08LE7691）を加工して作成。
* ring-survey.json 的道路中心線、路緣、標線、高程、橫坡、人行道與開口（環湖道路頂點 500–527，舊國道 21 號） 出典：山梨県「山梨県点群データ（航空LP・MMS）」https://www.geospatial.jp/ckan/dataset/yamanashi-pointcloud-2024 （CC BY 4.0）の MMS 点群（メッシュ 08LE7660、08LE7661）を加工して作成。
* ring-survey.json 的道路線、路緣、標線、高程、橫坡、人行道與開口（環湖道路頂點 527–577，河口湖美術館前到國道 137 號） 出典：山梨県「山梨県点群データ（航空LP・MMS）」https://www.geospatial.jp/ckan/dataset/yamanashi-pointcloud-2024 （CC BY 4.0）の MMS 点群、航空 LP 点群、オルソ画像（メッシュ 08LE7661、08LE7671、08LE7681）を加工して作成。tools/survey-traces 的 museum、museum-sections、museum-kerbs 亦同。
* tools/survey-traces/interchange-heights.json 的高程（美術館前立體交叉一帶，遊戲尚未使用） 出典：山梨県「山梨県点群データ（航空LP・MMS）」https://www.geospatial.jp/ckan/dataset/yamanashi-pointcloud-2024 （CC BY 4.0）の MMS 点群（メッシュ 08LE7671、08LE7681）と航空 LP 点群（メッシュ 08LE7661、08LE7671、08LE7681）を加工して作成。
* src/road-data/interchange.json 與 tools/survey-traces/interchange.json（美術館前國道 137 號、小迴圈與連絡道的鋪面、高程與標線） 出典：山梨県「山梨県点群データ（航空LP・MMS）」https://www.geospatial.jp/ckan/dataset/yamanashi-pointcloud-2024 （CC BY 4.0）の MMS 点群（メッシュ 08LE7671、08LE7681）を加工して作成。美術館一帶標線另由 tools/survey-traces/museum-paint.json、museum-paint-traced.json 產生，出典同上（メッシュ 08LE7681）。
* src/road-data/oisaka.json（追坂隧道的中心線、斷面、燈具位置與上方地形） 出典：同上の MMS・航空 LP 点群（メッシュ 08LE7671、08LE7672、08LE7681）を加工して作成。隧道位置另依 OpenStreetMap。

美術館前 21 → 137 匝道預覽（ramp.json）使用 © OpenStreetMap contributors（ODbL）及山梨県「[山梨県点群データ（航空LP・MMS）](https://www.geospatial.jp/ckan/dataset/yamanashi-pointcloud-2024)」（CC BY 4.0）加工。洞內縱坡由洞口推估，箱涵尺寸為示意。青空市場旁步道外緣以內側高程及推定 1.5% 橫坡修正。
