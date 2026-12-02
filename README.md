# GPX Speeder

GoProのMP4に記録されたGPMF GPSテレメトリを、ブラウザ内だけで解析するWebアプリです。速度・距離・標高・地図ルートを動画と同期して表示し、CSV / GPXと速度メーター付き動画を書き出せます。

**GPX Speeder** は、GPSデータを難しく見せず、撮った映像をすぐ「走行記録」に変えるための名前です。

> このプロジェクトはGoPro, Inc.による公式製品ではありません。GoProはGoPro, Inc.の商標です。

## 主な機能

- GPS5 / GPS9テレメトリのクライアントサイド解析
- 動画、現在位置、速度グラフ、地図マーカーの同期
- 最高速度、走行距離、経過時間、獲得標高の集計
- CSV / GPXダウンロード
- GPXの読み込み。時刻付きGPXはMP4と組み合わせ、開始位置を秒単位で調整できます
- 速度インジケーターを焼き込んだ動画出力（MP4対応ブラウザではMP4、その他はWebM）
- 動画に重ねる項目を個別に選択（速度、ミニルート、標高、距離、経過時間）
- GPS未記録、編集後のMP4、非対応機種を区別しやすい診断表示
- Edge / Chrome on Windows 11、Chrome / Edge on macOSに対応

動画ファイルはサーバーへ送信されません。`File` / `Blob` APIでMP4を分割読み込みし、解析と動画出力を端末上で完結させます。地図タイルのみOpenStreetMapから取得します。

## 開発

GPXを映像と合わせるには、MP4とGPXを選択し、動画を見ながら「GPXの開始位置（秒）」を調整してください。たとえば「10」でGPXの開始点を動画の10秒目に合わせ、「-10」でGPXの10秒目を動画の先頭に合わせます。GPXに速度が書かれていない場合は、時刻と座標の差から計算します。時刻のないGPXもルートの表示に使えます。

Node.js 20以降を推奨します。

```bash
npm install
npm run dev
```

品質チェック:

```bash
npm test
npm run build
```

## 対応データ

GoProのGPMF `gpmd` トラック内にあるGPS5またはGPS9を読み取ります。GPS機能を持たない機種や、撮影時にGPSが無効だった動画、編集アプリで書き出し直した動画にはGPSトラックがない場合があります。SDカード内の元MP4を使ってください。

## 技術構成

- Vite
- [gpmf-extract](https://github.com/JuanIrache/gpmf-extract)
- [gopro-telemetry](https://github.com/JuanIrache/gopro-telemetry)
- Leaflet + OpenStreetMap
- Canvas / MediaRecorder

## License

[BSD 3-Clause](./LICENSE)
