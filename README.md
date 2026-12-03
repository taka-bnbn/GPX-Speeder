<!--
SPDX-FileCopyrightText: 2026 Takaya Mizumaki
SPDX-License-Identifier: BSD-3-Clause
-->

# GPX Speeder

GoProのMP4とGPXを読み込んで、速度やルートを動画に重ねて書き出すブラウザアプリです。元のGoPro動画にGPSや加速度が入っていれば、そのまま使えます。別のGPS機器で記録したGPXも映像と組み合わせられます。

## ローカルで起動する

WindowsではPowerShell、macOS・Linuxではターミナルを使います。事前に [Node.jsのLTS版](https://nodejs.org/en/download)（22.12以上を推奨）と [Git](https://git-scm.com/install/) をインストールしてください。ブラウザはChromeまたはEdgeを推奨します。

```bash
git clone https://github.com/taka-bnbn/GPX-Speeder.git
cd GPX-Speeder
npm ci
npm run dev -- --host 127.0.0.1
```

ターミナルに表示された `Local` のURLをブラウザで開きます。通常は [http://127.0.0.1:5173/](http://127.0.0.1:5173/) です。終了するときはターミナルで `Ctrl+C` を押します。

Gitを使わない場合は、GitHubの **Code → Download ZIP** からダウンロードして展開します。展開先の `package.json` があるフォルダで、上の `npm ci` から実行してください。

## 動画を書き出す

1. **動画を選択** からGoProのMP4を開きます。GPSや加速度を使う場合は、SDカードにある撮影時の元MP4を選んでください。
2. 別のGPSログを使う場合は **GPXを選択** で同じ走行のログを追加します。動画とログの時間がずれていたら、再生しながら **GPXの開始位置（秒）** を調整します。
3. **動画を書き出す** を押し、デザインと重ねる項目を選びます。再生位置のスライダーでプレビューしてから、形式を選んで **書き出しを開始** を押します。

速度・ミニルート・標高・距離・経過時間・加速度（G）を個別に選べます。デザインはシンプル、ピクセル、クラシック、レーシングの4種類です。動画を使わず画面を試すには **デモを見る**、ルートだけを確認するにはGPXを単独で開いてください。ルートのデータは **CSV** または **GPX** でも保存できます。

**オーバーレイのデザイン** では、動画を開く前にサンプルでプレビューできます。背景・画面比率を切り替えて見え方を比較し、選んだデザインと表示項目を書き出しに使えます。書き出しの画面比率は元動画に合わせます。

### 加速度（G）を見る

加速度付きのMP4を開くと、動画の下に円形Gメーターと平面Gのグラフが表示されます。メーターの点は加速度の向きと大きさを示し、薄い点は直近の動きです。動画の先頭付近が初期の基準になります。停止中の場面に移動して **現在位置でゼロ合わせ** を押すと、その姿勢を基準にできます。X・Yはカメラ基準で、撮影中にカメラの向きが変わると表示にも影響します。

書き出しでは **加速度（G）** をオンにして、円形Gメーター、直近5秒のグラフ、合成Gの数値から選べます。合成Gは重力を含むため、静止時にも約1 Gを示します。

### MP4とGPXの時間を合わせる

初期値の `0` は、動画とGPXの先頭を合わせます。たとえば `10` はGPXの先頭を動画の10秒目に合わせ、`-10` はGPXの10秒目を動画の先頭に合わせます。GPXに速度がなくても、地点の時刻と座標から計算できます。時刻のないGPXではルートを表示できます。

## うまくいかないとき

- **`npm` が `ENOENT` を出す** — `package.json` があるフォルダで `npm ci` と `npm run dev` を実行してください。SSHアドレスを使う場合も、先頭に `git clone` が必要です。
- **PowerShellで `npm.ps1` の実行がブロックされる** — `npm.cmd ci` と `npm.cmd run dev -- --host 127.0.0.1` を使ってください。
- **GPSや加速度が表示されない** — 編集・クロップしたMP4では、GoProのテレメトリが抜ける場合があります。SDカードの元MP4を試してください。同じ走行のGPXがあれば、速度やルートを補えます。加速度（G）の表示には、元のMP4に記録された3軸加速度（`ACCL`）が必要です。
- **動画を再生できない、またはMP4で書き出せない** — 入力動画の再生と出力形式はブラウザのコーデック対応に依存します。ChromeやEdgeで開き、書き出し画面に表示される形式から選んでください。MP4（H.264）が選べない環境では、WebMが使える場合があります。
- **書き出しに時間がかかる** — 高速モードはブラウザと動画形式の組み合わせに依存します。等速モードでは動画と同程度の時間がかかるので、完了までタブを開いたままにしてください。

動画とGPXの解析、書き出しは端末内で行います。背景地図を表示するときは、OpenStreetMapから地図タイルを取得します。

## 開発

`npm ci` のあと、以下を実行します。WindowsでBashがない場合は、PowerShellで `npm test` と `npm run build` を実行してください。

```bash
./test.bash
```

ビルド先は `dist/` です。ビルドした内容を手元で確認するには `npm run preview -- --host 127.0.0.1` を使います。

主な依存ライブラリは [Vite](https://vite.dev/)、[MP4Box.js](https://github.com/gpac/mp4box.js)、[gopro-telemetry](https://github.com/JuanIrache/gopro-telemetry)、[Leaflet](https://leafletjs.com/)、[Mediabunny](https://www.npmjs.com/package/mediabunny/v/1.66.5)（MPL-2.0）です。

## ライセンス

[BSD 3-Clause](./LICENSE)。JSONと画像のSPDX情報は [REUSE.toml](./REUSE.toml) に記載しています。

GPX SpeederはGoPro, Inc.の公式製品ではありません。GoProはGoPro, Inc.の商標です。
