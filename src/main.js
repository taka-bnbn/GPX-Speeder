import './style.css';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import gpmfExtract from 'gpmf-extract';
import goproTelemetry from 'gopro-telemetry';
import { demoPoints, formatTime, nearestPoint, normalizeTelemetry, summarize, toCsv, toGpx } from './telemetry.js';

const $ = id => document.getElementById(id);
const ui = Object.fromEntries([
  'hero','dropZone','fileInput','demoButton','progressPanel','progressTitle','progressPercent','progressBar','progressDetail',
  'errorPanel','errorTitle','errorMessage','errorHints','retryButton','dashboard','sourceLabel','activityName','activityMeta',
  'newVideoButton','renderButton','csvButton','gpxButton','currentSpeed','maxSpeed','distance','duration','elevationGain','video','videoStatus',
  'demoVideo','hudSpeed','coordLabel','map','chartWrap','chart','chartCursor','cursorTime','axisMid','axisEnd','qualityNote',
  'exportDialog','closeExportButton','overlayStyle','exportFormat','exportProgress','exportStatus','exportPercent','exportProgressBar',
  'cancelExportButton','startExportButton'
].map(id => [id, $(id)]));

let points = [];
let stats = null;
let currentFile = null;
let videoUrl = null;
let map = null;
let routeLine = null;
let marker = null;
let animationTimer = null;
let exportJob = null;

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
  const noTrack = /track not found|file not compatible|gpmd|gpmf/i.test(message);
  ui.errorTitle.textContent = noTrack ? 'この動画にはGPSトラックがありません' : '動画を解析できませんでした';
  ui.errorMessage.textContent = noTrack
    ? `${file?.name || '選択した動画'} には、速度や位置を記録するGoPro GPMFトラックが見つかりませんでした。映像とタイムコードは正常でも、GPSが記録されていない動画があります。`
    : `解析中にエラーが発生しました: ${message}`;
  ui.errorHints.innerHTML = '';
  const hints = noTrack ? [
    'GoPro本体の「GPS」設定がオンだったか確認する',
    '編集・書き出し後ではなく、SDカード内の元のMP4を使う',
    'HERO12 Black / HERO10 Black BonesはGPS非搭載です',
  ] : ['MP4形式のGoPro元動画を選ぶ', 'ブラウザを最新版のEdgeまたはChromeに更新する'];
  hints.forEach(text => { const li = document.createElement('li'); li.textContent = text; ui.errorHints.append(li); });
  showOnly('error');
  ui.errorPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function analyzeFile(file) {
  if (!file) return;
  currentFile = file;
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
      progress: value => setProgress(Math.min(58, value * 0.58), '動画を読み取っています', `MP4メタデータを確認中… ${Math.round(value)}%`),
    });
    setProgress(64, 'GPSサンプルを整えています', 'GPS5 / GPS9の座標と速度を解析中…');
    const telemetry = await goproTelemetry(extracted, {
      stream: ['GPS'], GPSFix: 2, GPSPrecision: 1000, WrongSpeed: 100, smooth: 2,
      repeatSticky: true, timeOut: 'cts', tolerant: true,
      progress: value => setProgress(64 + value * 32, 'GPSサンプルを整えています', '速度、距離、標高を計算中…'),
    });
    const parsed = normalizeTelemetry(telemetry);
    if (parsed.length < 2) throw new Error('GPMF GPS track has no valid GPS samples');
    setProgress(100, '解析が完了しました', `${parsed.length.toLocaleString()}件のGPSサンプルを読み取りました`);
    await new Promise(resolve => setTimeout(resolve, 350));
    renderActivity(parsed, { name: file.name.replace(/\.[^.]+$/, ''), demo: false, file });
  } catch (error) {
    console.error(error);
    explainError(error, file);
  }
}

function renderActivity(nextPoints, { name, demo, file = null }) {
  points = nextPoints;
  stats = summarize(points);
  ui.sourceLabel.textContent = demo ? 'DEMO ACTIVITY' : 'ACTIVITY SUMMARY';
  ui.activityName.textContent = name;
  const startDate = points[0]?.date ? new Date(points[0].date).toLocaleString('ja-JP') : demo ? '東京・デモルート' : 'GoPro GPS';
  ui.activityMeta.textContent = `${startDate} ・ ${points.length.toLocaleString()} GPS samples`;
  ui.maxSpeed.textContent = (stats.maxSpeed * 3.6).toFixed(1);
  ui.distance.textContent = (stats.distance / 1000).toFixed(2);
  ui.duration.textContent = formatTime(stats.durationMs, true);
  ui.elevationGain.textContent = Math.round(stats.elevationGain).toLocaleString();
  ui.qualityNote.textContent = `${points.length.toLocaleString()}件のGPSサンプルを解析。最高速度 ${(stats.maxSpeed * 3.6).toFixed(1)} km/h、平均速度 ${(stats.averageSpeed * 3.6).toFixed(1)} km/h。`;
  ui.axisMid.textContent = formatTime(stats.durationMs / 2);
  ui.axisEnd.textContent = formatTime(stats.durationMs);
  if (videoUrl) URL.revokeObjectURL(videoUrl);
  ui.video.classList.toggle('hidden', demo);
  ui.demoVideo.classList.toggle('hidden', !demo);
  ui.videoStatus.textContent = demo ? 'デモ走行を自動再生中' : '再生位置とデータが連動';
  ui.renderButton.disabled = demo;
  ui.renderButton.title = demo ? '実際の動画を選ぶと利用できます' : '';
  if (!demo && file) {
    videoUrl = URL.createObjectURL(file);
    ui.video.src = videoUrl;
    ui.video.load();
  } else {
    ui.video.removeAttribute('src');
    startDemoAnimation();
  }
  drawMap();
  drawChart();
  updatePlayback(points[0].cts);
  showOnly('dashboard');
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
}

function drawMap() {
  ensureMap();
  if (routeLine) routeLine.remove();
  if (marker) marker.remove();
  const latLngs = points.map(p => [p.lat, p.lon]);
  routeLine = L.polyline(latLngs, { color: '#2ee8a6', weight: 5, opacity: 0.92, lineCap: 'round', lineJoin: 'round' }).addTo(map);
  marker = L.marker(latLngs[0], { icon: markerIcon, zIndexOffset: 1000 }).addTo(map);
  map.fitBounds(routeLine.getBounds(), { padding: [36, 36] });
  map.on('click', e => {
    let best = points[0], bestD = Infinity;
    for (const p of points) { const d = (p.lat - e.latlng.lat) ** 2 + (p.lon - e.latlng.lng) ** 2; if (d < bestD) { best = p; bestD = d; } }
    if (!ui.video.classList.contains('hidden')) ui.video.currentTime = best.cts / 1000;
    updatePlayback(best.cts);
  });
}

function drawChart() {
  const width = 1000, height = 260, bottom = 238, top = 16;
  const maxSpeed = Math.max(...points.map(p => p.speed), 1);
  const alts = points.map(p => p.alt);
  const minAlt = Math.min(...alts), maxAlt = Math.max(...alts), altRange = Math.max(1, maxAlt - minAlt);
  const end = Math.max(1, points.at(-1).cts - points[0].cts);
  const path = (getter, min, range) => points.map((p, i) => {
    const x = ((p.cts - points[0].cts) / end) * width;
    const y = bottom - ((getter(p) - min) / range) * (bottom - top);
    return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  const speedPath = path(p => p.speed, 0, maxSpeed);
  const altPath = path(p => p.alt, minAlt, altRange);
  ui.chart.innerHTML = `
    <defs><linearGradient id="speedFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2ee8a6" stop-opacity=".42"/><stop offset="1" stop-color="#2ee8a6" stop-opacity=".02"/></linearGradient></defs>
    <g class="grid-lines"><path d="M0 72H1000M0 127H1000M0 182H1000M0 238H1000"/></g>
    <path class="alt-line" d="${altPath}"/><path class="speed-area" d="${speedPath} L1000,238 L0,238 Z"/><path class="speed-line" d="${speedPath}"/>`;
}

function updatePlayback(cts) {
  const p = nearestPoint(points, cts);
  if (!p) return;
  const speed = p.speed * 3.6;
  ui.currentSpeed.textContent = speed.toFixed(1);
  ui.hudSpeed.textContent = Math.round(speed);
  ui.coordLabel.textContent = `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
  marker?.setLatLng([p.lat, p.lon]);
  const duration = Math.max(1, points.at(-1).cts - points[0].cts);
  const ratio = Math.max(0, Math.min(1, (p.cts - points[0].cts) / duration));
  ui.chartCursor.style.left = `${ratio * 100}%`;
  ui.cursorTime.textContent = formatTime(p.cts - points[0].cts);
}

function startDemoAnimation() {
  clearInterval(animationTimer);
  const started = performance.now();
  animationTimer = setInterval(() => {
    if (!points.length || ui.dashboard.classList.contains('hidden')) return;
    const duration = points.at(-1).cts - points[0].cts;
    const cts = points[0].cts + ((performance.now() - started) * 4 % duration);
    updatePlayback(cts);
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
    ui.startExportButton.disabled = true;
  } else ui.startExportButton.disabled = false;
  ui.exportProgress.classList.add('hidden');
  ui.startExportButton.classList.remove('hidden');
  ui.cancelExportButton.textContent = 'キャンセル';
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath(); ctx.roundRect(x, y, w, h, radius); return ctx;
}

function drawVideoOverlay(ctx, width, height, point, style) {
  const scale = Math.max(.72, Math.min(1.4, width / 1920));
  const speed = Math.max(0, point?.speed || 0) * 3.6;
  const pad = 54 * scale;
  ctx.save();
  ctx.textBaseline = 'middle';
  if (style === 'compact') {
    const w = 250 * scale, h = 92 * scale, x = pad, y = height - pad - h;
    roundRect(ctx, x, y, w, h, 14 * scale).fillStyle = 'rgba(4, 13, 20, .82)'; ctx.fill();
    ctx.fillStyle = '#2ee8a6'; ctx.font = `700 ${52 * scale}px "Arial Narrow", Arial, sans-serif`; ctx.fillText(Math.round(speed), x + 24 * scale, y + h / 2);
    ctx.fillStyle = '#dbe7ef'; ctx.font = `600 ${18 * scale}px Arial, sans-serif`; ctx.fillText('km/h', x + 132 * scale, y + h / 2 + 10 * scale);
  } else {
    const radius = 86 * scale, cx = pad + radius, cy = height - pad - radius;
    ctx.lineWidth = 13 * scale; ctx.strokeStyle = 'rgba(255,255,255,.20)'; ctx.beginPath(); ctx.arc(cx, cy, radius, Math.PI * .72, Math.PI * 2.28); ctx.stroke();
    const end = Math.PI * .72 + Math.min(speed / 120, 1) * Math.PI * 1.56;
    ctx.strokeStyle = '#2ee8a6'; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(cx, cy, radius, Math.PI * .72, end); ctx.stroke();
    ctx.fillStyle = 'rgba(4, 13, 20, .82)'; ctx.beginPath(); ctx.arc(cx, cy, radius - 18 * scale, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f5f8fb'; ctx.textAlign = 'center'; ctx.font = `700 ${54 * scale}px "Arial Narrow", Arial, sans-serif`; ctx.fillText(Math.round(speed), cx, cy - 4 * scale);
    ctx.fillStyle = '#a9bac8'; ctx.font = `600 ${15 * scale}px Arial, sans-serif`; ctx.fillText('km/h', cx, cy + 38 * scale);
  }
  ctx.restore();
}

async function exportVideo() {
  if (!currentFile || !points.length || ui.video.readyState < 1) return;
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
  const original = { time: ui.video.currentTime, muted: ui.video.muted, controls: ui.video.controls };
  let raf = 0;
  const draw = () => {
    if (!exportJob) return;
    ctx.drawImage(ui.video, 0, 0, canvas.width, canvas.height);
    drawVideoOverlay(ctx, canvas.width, canvas.height, nearestPoint(points, ui.video.currentTime * 1000), ui.overlayStyle.value);
    const percent = Math.min(100, Math.round((ui.video.currentTime / Math.max(.1, ui.video.duration)) * 100));
    ui.exportPercent.textContent = `${percent}%`; ui.exportProgressBar.style.width = `${percent}%`;
    ui.exportStatus.textContent = `${format.ext.toUpperCase()}を書き出し中 ・ ${formatTime(ui.video.currentTime * 1000)} / ${formatTime(ui.video.duration * 1000)}`;
    raf = requestAnimationFrame(draw);
  };
  const restore = () => {
    exportJob = null; cancelAnimationFrame(raf); ui.video.pause(); ui.video.muted = original.muted; ui.video.controls = original.controls; ui.video.currentTime = original.time;
  };
  recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
  recorder.onstop = () => {
    restore();
    if (!cancelled && chunks.length) {
      download(new Blob(chunks, { type: format.mime }), format.mime, `${ui.activityName.textContent}-speed.${format.ext}`);
      ui.exportStatus.textContent = '書き出しが完了しました'; ui.exportPercent.textContent = '100%';
      ui.cancelExportButton.textContent = '閉じる';
    }
  };
  const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  ui.video.addEventListener('ended', stop, { once: true });
  exportJob = { cancel: () => { cancelled = true; stop(); } };
  ui.exportProgress.classList.remove('hidden'); ui.startExportButton.classList.add('hidden');
  ui.video.controls = false; ui.video.muted = true; ui.video.currentTime = 0;
  await new Promise(resolve => ui.video.addEventListener('seeked', resolve, { once: true }));
  ctx.drawImage(ui.video, 0, 0, canvas.width, canvas.height); drawVideoOverlay(ctx, canvas.width, canvas.height, points[0], ui.overlayStyle.value);
  recorder.start(1000); draw();
  try { await ui.video.play(); } catch (error) { cancelled = true; stop(); alert(`動画を再生できないため書き出しを開始できませんでした。\n${error.message}`); }
}

ui.fileInput.addEventListener('change', event => analyzeFile(event.target.files[0]));
ui.dropZone.addEventListener('dragover', event => { event.preventDefault(); ui.dropZone.classList.add('dragging'); });
ui.dropZone.addEventListener('dragleave', () => ui.dropZone.classList.remove('dragging'));
ui.dropZone.addEventListener('drop', event => { event.preventDefault(); ui.dropZone.classList.remove('dragging'); analyzeFile([...event.dataTransfer.files].find(f => /\.mp4$/i.test(f.name))); });
ui.demoButton.addEventListener('click', () => renderActivity(demoPoints(), { name: 'Tokyo Evening Ride', demo: true }));
ui.retryButton.addEventListener('click', () => ui.fileInput.click());
ui.newVideoButton.addEventListener('click', () => ui.fileInput.click());
ui.renderButton.addEventListener('click', () => { configureExportDialog(); ui.exportDialog.showModal(); });
ui.closeExportButton.addEventListener('click', () => { if (!exportJob) ui.exportDialog.close(); });
ui.startExportButton.addEventListener('click', exportVideo);
ui.cancelExportButton.addEventListener('click', () => { if (exportJob) exportJob.cancel(); else ui.exportDialog.close(); });
ui.video.addEventListener('timeupdate', () => updatePlayback(ui.video.currentTime * 1000));
ui.video.addEventListener('error', () => { ui.videoStatus.textContent = '映像を再生できません（GPS解析結果は利用できます）'; });
ui.chartWrap.addEventListener('pointerdown', event => {
  const rect = ui.chartWrap.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  const cts = points[0].cts + ratio * (points.at(-1).cts - points[0].cts);
  if (!ui.video.classList.contains('hidden')) ui.video.currentTime = cts / 1000;
  updatePlayback(cts);
});
ui.csvButton.addEventListener('click', () => download('\uFEFF' + toCsv(points), 'text/csv;charset=utf-8', `${ui.activityName.textContent}.csv`));
ui.gpxButton.addEventListener('click', () => download(toGpx(points, ui.activityName.textContent), 'application/gpx+xml', `${ui.activityName.textContent}.gpx`));

window.addEventListener('beforeunload', () => { if (videoUrl) URL.revokeObjectURL(videoUrl); });
