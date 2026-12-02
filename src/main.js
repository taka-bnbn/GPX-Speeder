import './style.css';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import gpmfExtract from 'gpmf-extract';
import goproTelemetry from 'gopro-telemetry';
import { demoPoints, formatTime, nearestPoint, normalizeTelemetry, summarize, toCsv, toGpx } from './telemetry.js';
import { hasSpeedOverlap, parseGpx, pointAtVideoTime } from './gpx.js';
import { drawAdditionalOverlays, makeRouteOverlay, overlayScale } from './overlays.js';

const $ = id => document.getElementById(id);
const ui = Object.fromEntries([
  'hero','dropZone','fileInput','demoButton','progressPanel','progressTitle','progressPercent','progressBar','progressDetail',
  'errorPanel','errorTitle','errorMessage','errorHints','retryButton','dashboard','sourceLabel','activityName','activityMeta',
  'newVideoButton','renderButton','csvButton','gpxButton','currentSpeed','maxSpeed','distance','duration','elevationGain','video','videoStatus',
  'demoVideo','hudSpeed','coordLabel','map','chartWrap','chart','chartCursor','cursorTime','axisMid','axisEnd','qualityNote',
  'exportDialog','closeExportButton','overlayStyle','exportFormat','exportProgress','exportStatus','exportPercent','exportProgressBar',
  'cancelExportButton','startExportButton','gpxInput','attachGpxButton','gpxControls','gpxFileName','gpxStatus',
  'offsetLabel','gpxOffset','removeGpxButton','visualGrid','videoPanel','chartPanel','overlayPreview','overlayOptions'
].map(id => [id, $(id)]));
const overlayInputs = Array.from(ui.overlayOptions.querySelectorAll('input'));

let points = [];
let timeline = [];
let stats = null;
let currentFile = null;
let loadedFile = null;
let gpx = null;
let offsetMs = 0;
let analysis = null;
let videoUrl = null;
let map = null;
let routeLine = null;
let marker = null;
let animationTimer = null;
let exportJob = null;
let overlayRoute = null;

const markerIcon = L.divIcon({ className: 'route-marker', html: '<span></span>', iconSize: [22, 22], iconAnchor: [11, 11] });

function showOnly(section) {
  ui.progressPanel.classList.toggle('hidden', section !== 'progress');
  ui.errorPanel.classList.toggle('hidden', section !== 'error');
  ui.dashboard.classList.toggle('hidden', section !== 'dashboard');
  ui.hero.classList.toggle('compact', section === 'dashboard');
  if (section === 'dashboard') setTimeout(() => map?.invalidateSize(), 80);
}

function setProgress(percent, title, detail) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  ui.progressPercent.textContent = `${value}%`;
  ui.progressBar.style.width = `${value}%`;
  if (title) ui.progressTitle.textContent = title;
  if (detail) ui.progressDetail.textContent = detail;
}

function explainError(error, file) {
  const message = String(error?.message || error || '不明なエラー');
  const isGpx = /\.gpx$/i.test(file?.name ?? '');
  const noTrack = !isGpx && /track not found/i.test(message);
  const noSamples = !isGpx && /no valid GPS samples/i.test(message);
  ui.errorTitle.textContent = isGpx ? 'GPXを読み込めませんでした'
    : noTrack ? 'この動画にはGPSトラックがありません'
      : noSamples ? '動画から有効なGPS座標を取得できませんでした' : '動画を解析できませんでした';
  ui.errorMessage.textContent = noTrack
    ? `${file.name} にGoProのGPSトラックが見つかりません。同じ走行を記録したGPXがあれば、この動画に追加できます。`
    : noSamples ? '撮影時にGPSを受信できていたか確認してください。同じ走行のGPXがあれば追加できます。' : message;
  ui.attachGpxButton.textContent = currentFile ? 'この動画にGPXを追加' : '別のGPXを選ぶ';
  ui.errorHints.innerHTML = '';
  const hints = noTrack ? [
    'GoPro本体の「GPS」設定がオンだったか確認する',
    '編集・書き出し後ではなく、SDカード内の元のMP4を使う',
    'HERO12 Black / HERO10 Black BonesはGPS非搭載です',
  ] : [];
  hints.forEach(text => { const li = document.createElement('li'); li.textContent = text; ui.errorHints.append(li); });
  showOnly('error');
  ui.errorPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function analyzeFile(file) {
  if (!file) return;
  if (analysis) analysis.cancelled = true;
  const run = { cancelled: false };
  analysis = run;
  ui.video.pause();
  currentFile = file;
  offsetMs = 0;
  ui.gpxOffset.value = '0';
  if (gpx) {
    renderGpx();
    return;
  }
  clearInterval(animationTimer);
  showOnly('progress');
  setProgress(2, 'GPSデータを探しています', `${file.name} ・ ${(file.size / 1024 / 1024).toFixed(1)} MB`);
  ui.progressPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
  try {
    const extracted = await gpmfExtract(file, {
      browserMode: true,
      // Non-worker mode is more reliable when a valid MP4 has no gpmd track.
      // Reads are still streamed in chunks and never uploaded.
      useWorker: false,
      cancellationToken: run,
      progress: value => {
        if (!run.cancelled) setProgress(Math.min(58, value * 0.58), '動画を読み取っています', `MP4メタデータを確認中… ${Math.round(value)}%`);
      },
    });
    if (run.cancelled) return;
    setProgress(64, 'GPSサンプルを整えています', 'GPS5 / GPS9の座標と速度を解析中…');
    const telemetry = await goproTelemetry(extracted, {
      stream: ['GPS'], GPSFix: 2, GPSPrecision: 1000, WrongSpeed: 100, smooth: 2,
      repeatSticky: true, tolerant: true,
      progress: value => {
        if (!run.cancelled) setProgress(64 + value * 32, 'GPSサンプルを整えています', '速度、距離、標高を計算中…');
      },
    });
    if (run.cancelled) return;
    const parsed = normalizeTelemetry(telemetry);
    if (parsed.length < 2) throw new Error('GPMF GPS track has no valid GPS samples');
    setProgress(100, '解析が完了しました', `${parsed.length.toLocaleString()}件のGPSサンプルを読み取りました`);
    renderActivity(parsed, { name: file.name.replace(/\.[^.]+$/, ''), demo: false, file });
  } catch (error) {
    if (!run.cancelled) explainError(error, file);
  }
}

async function loadGpx(file) {
  if (!file) return;
  if (analysis) analysis.cancelled = true;
  const run = { cancelled: false };
  analysis = run;
  try {
    const xml = await file.text();
    if (run.cancelled) return;
    gpx = { ...parseGpx(xml), name: file.name };
    offsetMs = 0;
    ui.gpxOffset.value = '0';
    renderGpx();
  } catch (error) {
    if (!run.cancelled) explainError(error, file);
  }
}

function renderGpx() {
  const name = (currentFile?.name ?? gpx.name).replace(/\.[^.]+$/, '');
  renderActivity(gpx.points, { name, file: currentFile, fromGpx: true });
}

function renderActivity(nextPoints, { name, demo = false, file = null, fromGpx = false }) {
  clearInterval(animationTimer);
  points = nextPoints;
  timeline = fromGpx ? gpx.timeline : points;
  stats = summarize(points);
  const timed = timeline.length >= 2 && timeline.at(-1).cts > timeline[0].cts;
  const durationMs = timed ? timeline.at(-1).cts - timeline[0].cts : 0;
  ui.sourceLabel.textContent = demo ? 'DEMO ACTIVITY' : fromGpx ? 'GPX' : 'GOPRO GPS';
  ui.activityName.textContent = name;
  const startDate = timeline[0]?.date ? new Date(timeline[0].date).toLocaleString('ja-JP') : demo ? '東京・デモルート' : fromGpx ? 'GPXログ' : 'GoPro GPS';
  ui.activityMeta.textContent = `${startDate} ・ ${points.length.toLocaleString()} GPS samples`;
  ui.maxSpeed.textContent = stats.maxSpeed == null ? '—' : (stats.maxSpeed * 3.6).toFixed(1);
  ui.distance.textContent = (stats.distance / 1000).toFixed(2);
  ui.duration.textContent = timed ? formatTime(durationMs, true) : '—';
  ui.elevationGain.textContent = points.some(point => point.alt != null) ? Math.round(stats.elevationGain).toLocaleString() : '—';
  ui.qualityNote.textContent = `${points.length.toLocaleString()}件のGPSサンプル`;
  ui.axisMid.textContent = formatTime(durationMs / 2);
  ui.axisEnd.textContent = formatTime(durationMs);
  ui.videoPanel.classList.toggle('hidden', !file && !demo);
  ui.visualGrid.classList.toggle('route-only', !file && !demo);
  ui.chartPanel.classList.toggle('hidden', !timed);
  ui.gpxControls.classList.toggle('hidden', !fromGpx);
  ui.offsetLabel.classList.toggle('hidden', !file || !timed);
  ui.gpxFileName.textContent = fromGpx ? gpx.name : '';
  ui.video.classList.toggle('hidden', !file);
  ui.demoVideo.classList.toggle('hidden', !demo);
  if (loadedFile !== file) {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    loadedFile = file;
    videoUrl = file ? URL.createObjectURL(file) : null;
    if (videoUrl) ui.video.src = videoUrl;
    else ui.video.removeAttribute('src');
    ui.video.load();
  }
  if (demo) startDemoAnimation();
  showOnly('dashboard');
  drawMap();
  if (timed) drawChart();
  updateSyncStatus();
  if (file) updateVideoPosition();
  else updatePlayback(timeline[0] ?? points[0], timeline[0]?.cts);
  ui.dashboard.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function ensureMap() {
  if (map) return;
  map = L.map(ui.map, { zoomControl: false, attributionControl: true });
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors',
  }).addTo(map);
  map.on('click', event => {
    let closest = points[0];
    let minDistance = Infinity;
    for (const point of points) {
      const distance = event.latlng.distanceTo([point.lat, point.lon]);
      if (distance < minDistance) {
        closest = point;
        minDistance = distance;
      }
    }
    if (closest) seekToPoint(closest);
  });
}

function drawMap() {
  ensureMap();
  if (routeLine) routeLine.remove();
  if (marker) marker.remove();
  const lines = [];
  for (const [index, point] of points.entries()) {
    if (index === 0 || point.segment !== points[index - 1].segment) lines.push([]);
    lines.at(-1).push([point.lat, point.lon]);
  }
  routeLine = L.polyline(lines, { color: '#2ee8a6', weight: 5, opacity: 0.92, lineCap: 'round', lineJoin: 'round' }).addTo(map);
  marker = L.marker(lines[0][0], { icon: markerIcon, zIndexOffset: 1000 }).addTo(map);
  map.invalidateSize();
  map.fitBounds(routeLine.getBounds(), { padding: [36, 36] });
}

function drawChart() {
  const width = 1000, bottom = 238, top = 16;
  let maxSpeed = 1, minAlt = Infinity, maxAlt = -Infinity;
  for (const point of timeline) {
    if (point.speed != null) maxSpeed = Math.max(maxSpeed, point.speed);
    if (point.alt != null) {
      minAlt = Math.min(minAlt, point.alt);
      maxAlt = Math.max(maxAlt, point.alt);
    }
  }
  const start = timeline[0].cts;
  const end = Math.max(1, timeline.at(-1).cts - start);
  const path = (field, min, range) => timeline.map((point, index) => {
    const value = point[field];
    if (value == null) return '';
    const previous = timeline[index - 1];
    const command = point.breakBefore || previous?.[field] == null ? 'M' : 'L';
    const x = ((point.cts - start) / end) * width;
    const y = bottom - ((value - min) / range) * (bottom - top);
    return `${command}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  const speedPath = path('speed', 0, maxSpeed);
  const altPath = path('alt', minAlt, Math.max(1, maxAlt - minAlt));
  const fill = gpx ? '' : `<path class="speed-area" d="${speedPath} L1000,238 L0,238 Z"/>`;
  ui.chart.innerHTML = `
    <defs><linearGradient id="speedFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2ee8a6" stop-opacity=".42"/><stop offset="1" stop-color="#2ee8a6" stop-opacity=".02"/></linearGradient></defs>
    <g class="grid-lines"><path d="M0 72H1000M0 127H1000M0 182H1000M0 238H1000"/></g>
    <path class="alt-line" d="${altPath}"/>${fill}<path class="speed-line" d="${speedPath}"/>`;
}

function updateSyncStatus() {
  const playable = loadedFile && ui.video.readyState >= 2 && ui.video.videoWidth > 0 && Number.isFinite(ui.video.duration) && !ui.video.error;
  const hasTiming = timeline.length >= 2 && timeline.at(-1).cts > timeline[0].cts;
  const overlaps = playable && gpx && hasSpeedOverlap(timeline, ui.video.duration * 1000, offsetMs);
  ui.renderButton.disabled = !playable || !points.length;
  if (gpx) {
    if (!hasTiming) ui.gpxStatus.textContent = '時刻付きの地点が足りないため、ルートのみ表示できます。';
    else if (!loadedFile) ui.gpxStatus.textContent = '映像と合わせるには上の「動画を選択」からMP4を開いてください。';
    else if (playable && !overlaps) ui.gpxStatus.textContent = '動画とGPXの速度データが重なっていません。開始位置を調整してください。';
    else ui.gpxStatus.textContent = '再生しながらGPXの開始位置を合わせてください。';
  }
  ui.videoStatus.textContent = ui.video.error && loadedFile ? 'このブラウザで映像を再生できません'
    : loadedFile ? '再生位置とデータが連動' : 'デモ走行を自動再生中';
}

function currentVideoPoint() {
  const cts = ui.video.currentTime * 1000;
  return gpx ? pointAtVideoTime(timeline, cts, offsetMs) : nearestPoint(timeline, cts);
}

function updateVideoPosition() {
  if (!loadedFile || ui.dashboard.classList.contains('hidden')) return;
  updatePlayback(currentVideoPoint(), ui.video.currentTime * 1000 - offsetMs);
}

function seekToPoint(point) {
  if (loadedFile && point.cts != null && Number.isFinite(ui.video.duration)) {
    const seconds = (point.cts + offsetMs) / 1000;
    if (seconds >= 0 && seconds <= ui.video.duration) {
      ui.video.currentTime = seconds;
      updateVideoPosition();
    }
    return;
  }
  updatePlayback(point, point.cts);
}

function updatePlayback(point, cts) {
  const speed = point?.speed == null ? null : point.speed * 3.6;
  ui.currentSpeed.textContent = speed == null ? '—' : speed.toFixed(1);
  ui.hudSpeed.textContent = speed == null ? '—' : Math.round(speed);
  ui.coordLabel.textContent = point ? `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}` : '—';
  marker?.setOpacity(point ? 1 : 0);
  if (point) marker?.setLatLng([point.lat, point.lon]);
  ui.chartCursor.classList.toggle('hidden', !point || cts == null);
  if (!point || cts == null || !timeline.length) return;
  const duration = Math.max(1, timeline.at(-1).cts - timeline[0].cts);
  const ratio = Math.max(0, Math.min(1, (cts - timeline[0].cts) / duration));
  ui.chartCursor.style.left = `${ratio * 100}%`;
  ui.cursorTime.textContent = formatTime(cts - timeline[0].cts);
}

function startDemoAnimation() {
  clearInterval(animationTimer);
  const started = performance.now();
  animationTimer = setInterval(() => {
    if (!points.length || ui.dashboard.classList.contains('hidden')) return;
    const duration = points.at(-1).cts - points[0].cts;
    const cts = points[0].cts + ((performance.now() - started) * 4 % duration);
    updatePlayback(nearestPoint(points, cts), cts);
  }, 100);
}

function download(content, type, filename) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function availableFormats() {
  const candidates = [
    { label: 'MP4（Windows / スマホ向け）', mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { label: 'WebM 高画質（Edge / Chrome / VLC）', mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { label: 'WebM 互換（Edge / Chrome）', mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
  ];
  return candidates.filter(item => window.MediaRecorder?.isTypeSupported(item.mime));
}

function configureExportDialog() {
  ui.exportFormat.innerHTML = '';
  const formats = availableFormats();
  formats.forEach((format, index) => {
    const option = document.createElement('option');
    option.value = String(index); option.textContent = format.label; ui.exportFormat.append(option);
  });
  if (!formats.length) {
    const option = document.createElement('option'); option.textContent = 'このブラウザは動画出力に未対応です'; option.disabled = true; ui.exportFormat.append(option);
  }
  const overlaps = !gpx || hasSpeedOverlap(timeline, ui.video.duration * 1000, offsetMs);
  const available = {
    speed: overlaps && timeline.some(point => point.speed != null),
    route: points.length >= 2,
    altitude: timeline.some(point => point.alt != null),
    distance: timeline.length >= 2,
    elapsed: true,
  };
  for (const input of overlayInputs) input.disabled = !available[input.name];
  overlayRoute = makeRouteOverlay(points);
  ui.exportProgress.classList.add('hidden');
  ui.startExportButton.classList.remove('hidden');
  ui.cancelExportButton.textContent = 'キャンセル';
  refreshOverlayPreview();
}

function selectedOverlays() {
  return Object.fromEntries(overlayInputs.map(input => [input.name, input.checked && !input.disabled]));
}

function drawOverlayFrame(ctx, width, height, settings, point, time) {
  ctx.drawImage(ui.video, 0, 0, width, height);
  if (settings.options.speed) drawVideoOverlay(ctx, width, height, point, settings.style);
  drawAdditionalOverlays(ctx, width, height, point, time, settings.options, overlayRoute);
}

function refreshOverlayPreview() {
  const options = selectedOverlays();
  ui.overlayStyle.disabled = !options.speed;
  ui.startExportButton.disabled = !ui.exportFormat.value || !Object.values(options).some(Boolean);
  const preview = ui.overlayPreview;
  const ratio = Math.min(480 / ui.video.videoWidth, 320 / ui.video.videoHeight, 1);
  preview.width = Math.round(ui.video.videoWidth * ratio);
  preview.height = Math.round(ui.video.videoHeight * ratio);
  drawOverlayFrame(preview.getContext('2d'), preview.width, preview.height,
    { options, style: ui.overlayStyle.value }, currentVideoPoint(), ui.video.currentTime * 1000);
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath(); ctx.roundRect(x, y, w, h, radius); return ctx;
}

function drawVideoOverlay(ctx, width, height, point, style) {
  const scale = overlayScale(width, height);
  const speed = point?.speed == null ? null : Math.max(0, point.speed) * 3.6;
  const speedLabel = speed == null ? '—' : String(Math.round(speed));
  const pad = 54 * scale;
  ctx.save();
  ctx.textBaseline = 'middle';
  if (style === 'compact') {
    const w = 250 * scale, h = 92 * scale, x = pad, y = height - pad - h;
    roundRect(ctx, x, y, w, h, 14 * scale).fillStyle = 'rgba(4, 13, 20, .82)'; ctx.fill();
    ctx.fillStyle = '#2ee8a6'; ctx.font = `700 ${52 * scale}px "Arial Narrow", Arial, sans-serif`; ctx.fillText(speedLabel, x + 24 * scale, y + h / 2);
    ctx.fillStyle = '#dbe7ef'; ctx.font = `600 ${18 * scale}px Arial, sans-serif`; ctx.fillText('km/h', x + 132 * scale, y + h / 2 + 10 * scale);
  } else {
    const radius = 86 * scale, cx = pad + radius, cy = height - pad - radius;
    ctx.lineWidth = 13 * scale; ctx.strokeStyle = 'rgba(255,255,255,.20)'; ctx.beginPath(); ctx.arc(cx, cy, radius, Math.PI * .72, Math.PI * 2.28); ctx.stroke();
    if (speed != null) {
      const end = Math.PI * .72 + Math.min(speed / 120, 1) * Math.PI * 1.56;
      ctx.strokeStyle = '#2ee8a6'; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(cx, cy, radius, Math.PI * .72, end); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(4, 13, 20, .82)'; ctx.beginPath(); ctx.arc(cx, cy, radius - 18 * scale, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f5f8fb'; ctx.textAlign = 'center'; ctx.font = `700 ${54 * scale}px "Arial Narrow", Arial, sans-serif`; ctx.fillText(speedLabel, cx, cy - 4 * scale);
    ctx.fillStyle = '#a9bac8'; ctx.font = `600 ${15 * scale}px Arial, sans-serif`; ctx.fillText('km/h', cx, cy + 38 * scale);
  }
  ctx.restore();
}

async function exportVideo() {
  if (exportJob || ui.renderButton.disabled || ui.video.readyState < 2) return;
  const formats = availableFormats();
  const format = formats[Number(ui.exportFormat.value)] || formats[0];
  if (!format) return;
  const canvas = document.createElement('canvas');
  const maxWidth = 1920;
  const ratio = Math.min(1, maxWidth / ui.video.videoWidth);
  canvas.width = Math.round(ui.video.videoWidth * ratio);
  canvas.height = Math.round(ui.video.videoHeight * ratio);
  const ctx = canvas.getContext('2d', { alpha: false });
  const canvasStream = canvas.captureStream(30);
  const sourceStream = ui.video.captureStream?.();
  sourceStream?.getAudioTracks().forEach(track => canvasStream.addTrack(track));
  let recorder;
  try {
    recorder = new MediaRecorder(canvasStream, { mimeType: format.mime, videoBitsPerSecond: 12_000_000, audioBitsPerSecond: 192_000 });
  } catch (error) {
    alert(`この形式では書き出せませんでした。別の形式を選んでください。\n${error.message}`); return;
  }
  const chunks = [];
  let cancelled = false;
  const original = { time: ui.video.currentTime, muted: ui.video.muted, controls: ui.video.controls, rate: ui.video.playbackRate };
  const settings = { options: selectedOverlays(), style: ui.overlayStyle.value };
  const listeners = new AbortController();
  let raf = 0;
  const draw = () => {
    if (!exportJob) return;
    drawOverlayFrame(ctx, canvas.width, canvas.height, settings, currentVideoPoint(), ui.video.currentTime * 1000);
    const percent = Math.min(100, Math.round((ui.video.currentTime / Math.max(.1, ui.video.duration)) * 100));
    ui.exportPercent.textContent = `${percent}%`; ui.exportProgressBar.style.width = `${percent}%`;
    ui.exportStatus.textContent = `${format.ext.toUpperCase()}を書き出し中 ・ ${formatTime(ui.video.currentTime * 1000)} / ${formatTime(ui.video.duration * 1000)}`;
    raf = requestAnimationFrame(draw);
  };
  const restore = () => {
    exportJob = null;
    listeners.abort();
    cancelAnimationFrame(raf);
    canvasStream.getTracks().forEach(track => track.stop());
    sourceStream?.getVideoTracks().forEach(track => track.stop());
    ui.video.pause();
    ui.video.muted = original.muted;
    ui.video.controls = original.controls;
    ui.video.playbackRate = original.rate;
    if (!ui.video.error) ui.video.currentTime = original.time;
  };
  recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
  recorder.onstop = () => {
    restore();
    if (!cancelled && chunks.length) {
      download(new Blob(chunks, { type: format.mime }), format.mime, `${ui.activityName.textContent}-overlay.${format.ext}`);
      ui.exportStatus.textContent = '書き出しが完了しました'; ui.exportPercent.textContent = '100%';
      ui.cancelExportButton.textContent = '閉じる';
    } else {
      ui.startExportButton.classList.remove('hidden');
      if (!cancelled) ui.exportStatus.textContent = '動画を出力できませんでした。別の形式を選んでください。';
    }
  };
  const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  const cancel = message => {
    cancelled = true;
    ui.exportStatus.textContent = message;
    if (recorder.state !== 'inactive') stop();
    else {
      restore();
      ui.startExportButton.classList.remove('hidden');
    }
  };
  ui.video.addEventListener('ended', stop, { signal: listeners.signal });
  ui.video.addEventListener('error', () => cancel('動画の再生中にエラーが発生しました。'), { signal: listeners.signal });
  recorder.onerror = () => cancel('動画を出力できませんでした。別の形式を選んでください。');
  exportJob = { cancel: () => cancel('書き出しをキャンセルしました。') };
  ui.exportProgress.classList.remove('hidden'); ui.startExportButton.classList.add('hidden');
  ui.exportStatus.textContent = '準備中…';
  ui.exportPercent.textContent = '0%';
  ui.exportProgressBar.style.width = '0%';
  ui.video.pause();
  ui.video.controls = false;
  ui.video.muted = true;
  ui.video.playbackRate = 1;
  const startRecording = async () => {
    try {
      drawOverlayFrame(ctx, canvas.width, canvas.height, settings, currentVideoPoint(), ui.video.currentTime * 1000);
      recorder.start(1000);
      draw();
      await ui.video.play();
    } catch {
      if (exportJob && !cancelled) cancel('動画を再生できないため書き出しを開始できませんでした。');
    }
  };
  if (ui.video.currentTime === 0 && !ui.video.seeking) startRecording();
  else {
    ui.video.addEventListener('seeked', startRecording, { once: true, signal: listeners.signal });
    ui.video.currentTime = 0;
  }
}

ui.fileInput.addEventListener('change', event => {
  analyzeFile(event.target.files[0]);
  event.target.value = '';
});
ui.gpxInput.addEventListener('change', event => {
  loadGpx(event.target.files[0]);
  event.target.value = '';
});
ui.dropZone.addEventListener('dragover', event => { event.preventDefault(); ui.dropZone.classList.add('dragging'); });
ui.dropZone.addEventListener('dragleave', () => ui.dropZone.classList.remove('dragging'));
ui.dropZone.addEventListener('drop', event => {
  event.preventDefault();
  ui.dropZone.classList.remove('dragging');
  const files = Array.from(event.dataTransfer.files);
  const video = files.find(file => /\.mp4$/i.test(file.name));
  const log = files.find(file => /\.gpx$/i.test(file.name));
  if (log) {
    if (video) currentFile = video;
    loadGpx(log);
  } else if (video) analyzeFile(video);
});
ui.demoButton.addEventListener('click', () => {
  if (analysis) analysis.cancelled = true;
  currentFile = null;
  gpx = null;
  offsetMs = 0;
  renderActivity(demoPoints(), { name: 'Tokyo Evening Ride', demo: true });
});
ui.retryButton.addEventListener('click', () => ui.fileInput.click());
ui.attachGpxButton.addEventListener('click', () => ui.gpxInput.click());
ui.newVideoButton.addEventListener('click', () => ui.fileInput.click());
ui.removeGpxButton.addEventListener('click', () => {
  gpx = null;
  if (currentFile) analyzeFile(currentFile);
  else showOnly();
});
ui.gpxOffset.addEventListener('input', () => {
  if (!Number.isFinite(ui.gpxOffset.valueAsNumber)) return;
  offsetMs = ui.gpxOffset.valueAsNumber * 1000;
  updateSyncStatus();
  updateVideoPosition();
});
ui.renderButton.addEventListener('click', () => {
  ui.video.pause();
  configureExportDialog();
  ui.exportDialog.showModal();
});
ui.overlayOptions.addEventListener('change', refreshOverlayPreview);
ui.overlayStyle.addEventListener('change', refreshOverlayPreview);
ui.exportFormat.addEventListener('change', refreshOverlayPreview);
ui.closeExportButton.addEventListener('click', () => { if (!exportJob) ui.exportDialog.close(); });
ui.startExportButton.addEventListener('click', exportVideo);
ui.cancelExportButton.addEventListener('click', () => { if (exportJob) exportJob.cancel(); else ui.exportDialog.close(); });
ui.exportDialog.addEventListener('cancel', event => {
  if (exportJob) {
    event.preventDefault();
    exportJob.cancel();
  }
});
ui.video.addEventListener('timeupdate', updateVideoPosition);
ui.video.addEventListener('seeked', updateVideoPosition);
ui.video.addEventListener('loadeddata', updateSyncStatus);
ui.video.addEventListener('error', updateSyncStatus);
ui.chartWrap.addEventListener('pointerdown', event => {
  if (!timeline.length) return;
  const rect = ui.chartWrap.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  const cts = timeline[0].cts + ratio * (timeline.at(-1).cts - timeline[0].cts);
  if (loadedFile && Number.isFinite(ui.video.duration)) {
    const seconds = (cts + offsetMs) / 1000;
    if (seconds >= 0 && seconds <= ui.video.duration) ui.video.currentTime = seconds;
  } else {
    updatePlayback(gpx ? pointAtVideoTime(timeline, cts, 0) : nearestPoint(timeline, cts), cts);
  }
});
ui.csvButton.addEventListener('click', () => download('\uFEFF' + toCsv(points), 'text/csv;charset=utf-8', `${ui.activityName.textContent}.csv`));
ui.gpxButton.addEventListener('click', () => download(toGpx(points, ui.activityName.textContent), 'application/gpx+xml', `${ui.activityName.textContent}.gpx`));

window.addEventListener('beforeunload', () => { if (videoUrl) URL.revokeObjectURL(videoUrl); });
