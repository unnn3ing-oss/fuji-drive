# Fuji Drive 資料來源

* world.json © OpenStreetMap contributors. This adapted road, building centroid and lake database is available under the Open Database License (ODbL) 1.0. https://www.openstreetmap.org/copyright and https://opendatacommons.org/licenses/odbl/1-0/
* dem.bin 出典：国土地理院「標高タイル」https://maps.gsi.go.jp/development/ichiran.html#dem を加工して作成。座標変換、再標本化、量子化とゲーム内での標高調整を実施。https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html
* profile.json、ground.bin 出典：国土地理院「標高タイル」（基盤地図情報数値標高モデル DEM5A・DEM5B、DEM10B）https://maps.gsi.go.jp/development/ichiran.html を加工して作成。道路沿いの標高抽出、平滑化、勾配制限、トンネル区間の補間、15 m 格子への再標本化を tools/elevation.py で実施。
* Roads and heights have been edited for game use. Do not use for navigation.
* Code is MIT. Third-party libraries retain their own licenses. See third-party.txt in the release build.
* world.json 與程式內北端路口、國道 137 的部分道路緣座標 參考国土地理院ベクトルタイル提供実験 https://github.com/gsi-cyberjapan/experimental_bvmap ，座標轉換後取用路口分隔島與道路緣的位置。
