<!--
SPDX-FileCopyrightText: 2026 Takaya Mizumaki
SPDX-License-Identifier: BSD-3-Clause
-->

# GPX Speeder

GoProのMP4に記録されたGPMF GPSテレメトリを、ブラウザ内だけで解析するWebアプリです。速度・距離・標高・地図ルートを動画と同期して表示し、CSV / GPXと速度メーター付き動画を書き出せます。

> このプロジェクトはGoPro, Inc.による公式製品ではありません。GoProはGoPro, Inc.の商標です。

## 主な機能

- GPS5 / GPS9 / ACCLテレメトリのクライアントサイド解析
- 動画、現在位置、速度グラフ、地図マーカーの同期
- 最高速度、走行距離、経過時間、獲得標高の集計
- CSV / GPXダウンロード
- GPXの読み込み。時刻付きGPXはMP4と組み合わせ、開始位置を秒単位で調整できます
- 速度インジケーターを焼き込んだ動画出力（MP4対応ブラウザではMP4、その他はWebM）
- WebCodecs対応環境では再生待ちなしで書き出し、対応していない組み合わせでは等速で書き出し
- 動画に重ねる項目を個別に選択（速度、ミニルート、標高、距離、経過時間、加速度）
- シンプル、ピクセル、クラシック、レーシングの4種類を映像上でプレビュー
- サイトの外観はシンプルとブロック風から選択
- GPS未記録、編集後のMP4、非対応機種を区別しやすい診断表示
- Edge / Chrome on Windows 11、Chrome / Edge on macOSに対応

動画ファイルはサーバーへ送信されません。`File` / `Blob` APIでMP4の索引とテレメトリを読み取り、解析と動画出力を端末上で完結させます。背景地図のタイルはOpenStreetMapから取得します。

## 開発

GPXを映像と合わせるには、MP4とGPXを選択し、動画を見ながら「GPXの開始位置（秒）」を調整してください。たとえば「10」でGPXの開始点を動画の10秒目に合わせ、「-10」でGPXの10秒目を動画の先頭に合わせます。GPXに速度が書かれていない場合は、時刻と座標の差から計算します。時刻のないGPXもルートの表示に使えます。

Node.js 22.12以降を推奨します。

```bash
git clone https://github.com/taka-bnbn/GPX-Speeder.git
cd GPX-Speeder
npm ci
npm run dev
```

テストと本番ビルドをBashで実行できます。WindowsではGit BashまたはWSLから実行してください。

```bash
./test.bash
```

## 対応データ

GoProのGPMF `gpmd` トラック内にあるGPS5またはGPS9を読み取ります。GPS機能を持たない機種や、撮影時にGPSが無効だった動画、編集アプリで書き出し直した動画にはGPSトラックがない場合があります。SDカード内の元MP4を使ってください。

加速度表示は `gpmd` 内の `ACCL` ストリームから3軸の合成値を計算します。重力を含むため、カメラを静止させたときは約1 Gを示します。

## 技術構成

- Vite
- [MP4Box.js](https://github.com/gpac/mp4box.js)
- [gopro-telemetry](https://github.com/JuanIrache/gopro-telemetry)
- Leaflet + OpenStreetMap
- Canvas / MediaRecorder
- [Mediabunny 1.66.5](https://www.npmjs.com/package/mediabunny/v/1.66.5)（高速書き出し、MPL-2.0）

## License

[BSD 3-Clause](./LICENSE)。JSONと画像のSPDX情報は [REUSE.toml](./REUSE.toml) に記載しています。
