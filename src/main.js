// SPDX-FileCopyrightText: 2026 Takaya Mizumaki
// SPDX-License-Identifier: BSD-3-Clause

import './style.css';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { demoPoints, formatTime, nearestPoint, summarize, toCsv, toGpx } from './telemetry.js';
import { hasSpeedOverlap, parseGpx, pointAtVideoTime } from './gpx.js';
import { drawTelemetryOverlays, makeRouteOverlay, overlayThemes } from './overlays.js';
import { accelerationAtTime, analyzeGoPro } from './gopro.js';
import { demoAccelerationTrack, graphPeaks, meterSample, projectAcceleration } from './acceleration.js';
import { drawGBall, drawGHistory, sensorColors } from './g-visuals.js';

const $ = id => document.getElementById(id);
const ui = Object.fromEntries([
  'hero','dropZone','fileInput','demoButton','progressPanel','progressTitle','progressPercent','progressBar','progressDetail',
  'errorPanel','errorTitle','errorMessage','errorHints','retryButton','dashboard','sourceLabel','activityName','activityMeta',
  'newVideoButton','renderButton','csvButton','gpxButton','currentSpeed','maxSpeed','distance','duration','elevationGain','video','videoStatus',
  'demoVideo','hudSpeed','coordLabel','map','chartWrap','chart','chartCursor','cursorTime','axisMid','axisEnd','qualityNote',
  'exportDialog','closeExportButton','overlayStyle','exportFormat','exportProgress','exportStatus','exportPercent','exportProgressBar',
  'cancelExportButton','startExportButton','gpxInput','attachGpxButton','gpxControls','gpxFileName','gpxStatus',
  'offsetLabel','gpxOffset','removeGpxButton','visualGrid','videoPanel','chartPanel','overlayPreview','overlayOptions',
  'heroArt','galleryOptions','themeChoices','overlayStyleLabel','previewScrub','previewTime','previewTimeLabel','exportControls',
  'sensorPanel','currentAcceleration','currentPlanarG','sensorMeter','sensorGraph','sensorReference','setSensorReference',
  'metricGrid','speedHud','mapPanel','accelerationNote','accelerationStyle','accelerationStyleLabel','siteStyle','exportMethod',
  'designPreview','designPreviewName','designBackground','designRatio','designOptions','designStyle','designStyleLabel',
  'designAccelerationStyle','designAccelerationLabel',
].map(id => [id, $(id)]));
const overlayInputs = Array.from(ui.overlayOptions.querySelectorAll('input'));
const samplePoints = demoPoints();
const sampleRoute = makeRouteOverlay(samplePoints);
const samplePoint = { ...samplePoints[86], speed: 17.3 };
const sampleAcceleration = demoAccelerationTrack(samplePoint.cts);
const sampleSizes = { wide: [960, 540], gopro: [960, 720], portrait: [540, 960] };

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
let overlayTheme = 'minimal';
let acceleration = [];
let planarAcceleration = null;
let sensorGraphFrame = null;
let sensorFrame = null;
let videoAnalysis = null;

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
    ? `${file.name} にGoProのGPS・加速度トラックが見つかりません。同じ走行を記録したGPXがあれば、この動画に追加できます。`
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

function getVideoAnalysis(file) {
  if (videoAnalysis?.file === file) return videoAnalysis;
  if (videoAnalysis) videoAnalysis.signal.cancelled = true;
  const job = { file, signal: { cancelled: false }, data: null };
  videoAnalysis = job;
  job.promise = analyzeGoPro(file, progress => {
    if (videoAnalysis !== job || ui.progressPanel.classList.contains('hidden')) return;
    setProgress(progress * 100, 'GoProのデータを解析しています', file.name);
  }, job.signal).then(data => {
    job.data = data;
    return data;
  });
  return job;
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
  setProgress(2, 'GPS・加速度データを探しています', `${file.name} ・ ${(file.size / 1024 / 1024).toFixed(1)} MB`);
  ui.progressPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
  try {
    const data = await getVideoAnalysis(file).promise;
    if (run.cancelled) return;
    if (!data.hasTrack) throw new Error('Track not found');
    if (data.gps.length < 2 && !data.acceleration.length) throw new Error('no valid GPS samples');
    setProgress(100, '解析が完了しました', file.name);
    renderActivity(data.gps, { name: file.name.replace(/\.[^.]+$/, ''), file, sensor: data.acceleration });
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
  const file = currentFile;
  const name = (file?.name ?? gpx.name).replace(/\.[^.]+$/, '');
  const job = file ? getVideoAnalysis(file) : null;
  renderActivity(gpx.points, { name, file, fromGpx: true, sensor: job?.data?.acceleration });
  if (job && !job.data) {
    job.promise.then(data => {
      if (videoAnalysis !== job || !gpx || currentFile !== file) return;
      setAcceleration(data.acceleration);
      if (ui.exportDialog.open && !exportJob) {
        setOverlayAvailability();
        refreshOverlayPreview();
      }
    }).catch(error => console.warn('GoPro telemetry could not be read:', error.message));
  }
}

function renderActivity(nextPoints, { name, demo = false, file = null, fromGpx = false, sensor = [] }) {
  clearInterval(animationTimer);
  points = nextPoints;
  timeline = fromGpx ? gpx.timeline : points;
  stats = summarize(points);
  const timed = timeline.length >= 2 && timeline.at(-1).cts > timeline[0].cts;
  const durationMs = timed ? timeline.at(-1).cts - timeline[0].cts : 0;
  ui.sourceLabel.textContent = demo ? 'DEMO ACTIVITY' : fromGpx ? 'GPX' : 'GOPRO';
  ui.activityName.textContent = name;
  const startDate = timeline[0]?.date ? new Date(timeline[0].date).toLocaleString('ja-JP') : demo ? '東京・デモルート' : fromGpx ? 'GPXログ' : 'GoPro GPS';
  ui.activityMeta.textContent = points.length ? `${startDate} ・ GPS ${points.length.toLocaleString()}点` : '加速度データを検出';
  ui.maxSpeed.textContent = stats?.maxSpeed == null ? '—' : (stats.maxSpeed * 3.6).toFixed(1);
  ui.distance.textContent = stats ? (stats.distance / 1000).toFixed(2) : '—';
  ui.duration.textContent = timed ? formatTime(durationMs, true) : '—';
  ui.elevationGain.textContent = points.some(point => point.alt != null) ? Math.round(stats.elevationGain).toLocaleString() : '—';
  ui.qualityNote.textContent = points.length ? '' : '速度とルートを表示するには、同じ走行のGPXを追加してください。';
  ui.axisMid.textContent = formatTime(durationMs / 2);
  ui.axisEnd.textContent = formatTime(durationMs);
  ui.videoPanel.classList.toggle('hidden', !file && !demo);
  ui.visualGrid.classList.toggle('route-only', (!file && !demo) || !points.length);
  ui.mapPanel.classList.toggle('hidden', !points.length);
  ui.metricGrid.classList.toggle('hidden', !points.length);
  ui.speedHud.classList.toggle('hidden', !points.length);
  ui.csvButton.classList.toggle('hidden', !points.length);
  ui.gpxButton.classList.toggle('hidden', !points.length);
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
  if (points.length) drawMap();
  if (timed) drawChart();
  updateSyncStatus();
  setAcceleration(sensor);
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
  routeLine = L.polyline(lines, { color: '#378441', weight: 5, opacity: 0.92, lineCap: 'round', lineJoin: 'round' }).addTo(map);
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
    <defs><linearGradient id="speedFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#79b843" stop-opacity=".37"/><stop offset="1" stop-color="#79b843" stop-opacity=".02"/></linearGradient></defs>
    <g class="grid-lines"><path d="M0 72H1000M0 127H1000M0 182H1000M0 238H1000"/></g>
    <path class="alt-line" d="${altPath}"/>${fill}<path class="speed-line" d="${speedPath}"/>`;
}

function updateSyncStatus() {
  const playable = loadedFile && ui.video.readyState >= 2 && ui.video.videoWidth > 0 && Number.isFinite(ui.video.duration) && !ui.video.error;
  const hasTiming = timeline.length >= 2 && timeline.at(-1).cts > timeline[0].cts;
  const overlaps = playable && gpx && hasSpeedOverlap(timeline, ui.video.duration * 1000, offsetMs);
  ui.renderButton.disabled = !playable || (!points.length && !acceleration.length);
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
  return pointForVideoTime(ui.video.currentTime * 1000);
}

function pointForVideoTime(cts) {
  return gpx ? pointAtVideoTime(timeline, cts, offsetMs) : nearestPoint(timeline, cts);
}

function updateVideoPosition() {
  if (!loadedFile || ui.dashboard.classList.contains('hidden')) return;
  updatePlayback(currentVideoPoint(), ui.video.currentTime * 1000 - offsetMs);
  if (sensorFrame == null) updateCurrentAcceleration();
}

function setAcceleration(samples) {
  if (samples !== acceleration) {
    acceleration = samples;
    setPlanarReference();
  }
  ui.sensorPanel.classList.toggle('hidden', !acceleration.length);
  if (acceleration.length) {
    updateCurrentAcceleration();
    followAcceleration();
  }
}

function setPlanarReference(time) {
  const track = projectAcceleration(acceleration, time);
  if (track || time == null) planarAcceleration = track;
  if (track || time == null) buildSensorOverview();
  const reference = planarAcceleration ? `基準 ${formatTime(planarAcceleration.reference)}` : '平面Gの基準を設定してください。';
  ui.sensorReference.textContent = time != null && !track ? `この位置では基準を設定できません。${reference}` : reference;
  ui.accelerationStyle.querySelectorAll('option').forEach(option => { option.disabled = option.value !== 'number' && !planarAcceleration; });
  ui.accelerationStyle.value = planarAcceleration ? ui.designAccelerationStyle.value : 'number';
}

function buildSensorOverview() {
  const duration = Number.isFinite(ui.video.duration) ? ui.video.duration * 1000 : 0;
  const to = Math.max(1, duration, planarAcceleration?.samples.at(-1)?.cts ?? 0);
  sensorGraphFrame = planarAcceleration ? {
    from: 0, to, max: planarAcceleration.max, points: graphPeaks(planarAcceleration.samples, 0, to),
  } : null;
}

function updateCurrentAcceleration() {
  if (!acceleration.length) return;
  const time = ui.video.currentTime * 1000;
  const g = accelerationAtTime(acceleration, time);
  const reading = meterSample(planarAcceleration, time, 'meter');
  ui.currentAcceleration.textContent = g == null ? '—' : g.toFixed(2);
  ui.currentPlanarG.textContent = reading.current ? `${reading.current.planar.toFixed(2)} G` : '—';
  const meter = ui.sensorMeter;
  const meterCtx = meter.getContext('2d');
  meterCtx.clearRect(0, 0, meter.width, meter.height);
  drawGBall(meterCtx, meter.width, meter.height, reading, sensorColors);
  const graph = ui.sensorGraph;
  const graphCtx = graph.getContext('2d');
  graphCtx.clearRect(0, 0, graph.width, graph.height);
  const frame = sensorGraphFrame ?? { points: [], from: 0, to: 0, max: 1 };
  drawGHistory(graphCtx, graph.width, graph.height, { ...frame, time }, sensorColors);
}

function followAcceleration() {
  if (sensorFrame != null || !acceleration.length || ui.video.paused || !ui.video.requestVideoFrameCallback) return;
  sensorFrame = ui.video.requestVideoFrameCallback(() => {
    sensorFrame = null;
    if (!exportJob) updateCurrentAcceleration();
    followAcceleration();
  });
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
    { label: 'MP4（H.264）', mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4', codec: 'avc' },
    { label: 'WebM（VP8）', mime: 'video/webm;codecs=vp8,opus', ext: 'webm', codec: 'vp8' },
    { label: 'WebM（VP9）', mime: 'video/webm;codecs=vp9,opus', ext: 'webm', codec: 'vp9' },
  ];
  return candidates.filter(item => window.MediaRecorder?.isTypeSupported(item.mime));
}

function buildThemeChoices() {
  for (const [key, theme] of Object.entries(overlayThemes)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'gallery-option';
    button.dataset.theme = key;
    button.style.setProperty('--swatch', theme.accent);
    const color = document.createElement('i');
    color.setAttribute('aria-hidden', 'true');
    button.append(color, theme.name);
    button.addEventListener('click', () => selectTheme(key));
    ui.galleryOptions.append(button);

    const card = document.createElement('label');
    card.className = 'theme-choice';
    card.style.setProperty('--swatch', theme.accent);
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'overlay-theme';
    input.value = key;
    const swatch = document.createElement('i');
    swatch.setAttribute('aria-hidden', 'true');
    card.append(input, swatch, theme.name);
    ui.themeChoices.append(card);
    input.addEventListener('change', () => selectTheme(key));
  }
  selectTheme(overlayTheme);
}

function selectTheme(key) {
  overlayTheme = key;
  for (const button of ui.galleryOptions.children) {
    button.setAttribute('aria-pressed', String(button.dataset.theme === key));
  }
  for (const input of ui.themeChoices.querySelectorAll('input')) input.checked = input.value === key;
  drawDesignPreview();
  if (ui.exportDialog.open) refreshOverlayPreview();
}

function drawSampleBackground(ctx, width, height, background) {
  const image = ui.heroArt;
  if (background === 'blocks' && image.naturalWidth) {
    const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const sourceWidth = width / scale, sourceHeight = height / scale;
    ctx.drawImage(image, (image.naturalWidth - sourceWidth) * .8, (image.naturalHeight - sourceHeight) * .6,
      sourceWidth, sourceHeight, 0, 0, width, height);
    return;
  }
  const light = background === 'light';
  ctx.fillStyle = light ? '#dbe4e8' : '#30363c';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = light ? '#bfccd3' : '#454d54';
  for (let offset = -height; offset < width; offset += 75) {
    ctx.beginPath();
    ctx.moveTo(offset, height);
    ctx.lineTo(offset + height, 0);
    ctx.stroke();
  }
}

function drawDesignPreview() {
  const canvas = ui.designPreview;
  const ratio = ui.designRatio.value;
  const [width, height] = sampleSizes[ratio];
  canvas.dataset.ratio = ratio;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  drawSampleBackground(ctx, width, height, ui.designBackground.value);
  const options = checkedOverlays();
  const accelerationStyle = ui.designAccelerationStyle.value;
  drawTelemetryOverlays(ctx, width, height, samplePoint, samplePoint.cts, {
    options, theme: overlayTheme, style: ui.overlayStyle.value, speedScale: 120, accelerationStyle,
  }, sampleRoute, meterSample(sampleAcceleration, samplePoint.cts, accelerationStyle));
  const theme = overlayThemes[overlayTheme];
  ui.designPreviewName.textContent = theme.name;
  canvas.setAttribute('aria-label', `${theme.name}のオーバーレイのサンプル`);
  ui.designStyleLabel.classList.toggle('hidden', overlayTheme !== 'classic' || !options.speed);
  ui.designAccelerationLabel.classList.toggle('hidden', !options.acceleration);
}

function checkedOverlays(onlyAvailable = false) {
  return Object.fromEntries(overlayInputs.map(input => [
    input.name, input.checked && (!onlyAvailable || !input.disabled),
  ]));
}

function buildDesignControls() {
  const fieldset = ui.overlayOptions.cloneNode(true);
  fieldset.removeAttribute('id');
  ui.designOptions.append(fieldset);
  const sampleInputs = new Map(Array.from(fieldset.querySelectorAll('input'), input => [input.name, input]));
  fieldset.addEventListener('change', event => {
    const input = overlayInputs.find(input => input.name === event.target.name);
    if (input) input.checked = event.target.checked;
    drawDesignPreview();
  });
  ui.overlayOptions.addEventListener('change', () => {
    for (const input of overlayInputs) sampleInputs.get(input.name).checked = input.checked;
    drawDesignPreview();
  });

  ui.designStyle.replaceChildren(...Array.from(ui.overlayStyle.options, option => option.cloneNode(true)));
  ui.designStyle.value = ui.overlayStyle.value;
  ui.designStyle.addEventListener('change', () => {
    ui.overlayStyle.value = ui.designStyle.value;
    drawDesignPreview();
  });
  ui.overlayStyle.addEventListener('change', () => {
    ui.designStyle.value = ui.overlayStyle.value;
    drawDesignPreview();
  });
  ui.designAccelerationStyle.replaceChildren(...Array.from(ui.accelerationStyle.options, option => option.cloneNode(true)));
  ui.designAccelerationStyle.addEventListener('change', () => {
    ui.accelerationStyle.value = ui.designAccelerationStyle.value;
    drawDesignPreview();
  });
  ui.accelerationStyle.addEventListener('change', () => {
    ui.designAccelerationStyle.value = ui.accelerationStyle.value;
    drawDesignPreview();
    refreshOverlayPreview();
  });
  ui.designRatio.addEventListener('change', drawDesignPreview);
  ui.designBackground.addEventListener('change', drawDesignPreview);
}

function setOverlayAvailability() {
  const overlaps = !gpx || hasSpeedOverlap(timeline, ui.video.duration * 1000, offsetMs);
  const available = {
    speed: overlaps && timeline.some(point => point.speed != null),
    route: points.length >= 2,
    altitude: timeline.some(point => point.alt != null),
    distance: timeline.length >= 2,
    elapsed: true,
    acceleration: acceleration.length > 0,
  };
  for (const input of overlayInputs) input.disabled = !available[input.name];
}

function configureExportDialog() {
  ui.exportFormat.innerHTML = '';
  const formats = availableFormats();
  formats.forEach((format, index) => {
    const option = document.createElement('option');
    option.value = String(index);
    option.textContent = format.label;
    ui.exportFormat.append(option);
  });
  if (!formats.length) {
    const option = document.createElement('option');
    option.textContent = 'このブラウザは動画出力に未対応です';
    option.disabled = true;
    ui.exportFormat.append(option);
  }
  setOverlayAvailability();
  overlayRoute = points.length > 1 ? makeRouteOverlay(points) : null;
  ui.previewScrub.classList.remove('hidden');
  ui.previewTime.max = String(ui.video.duration);
  ui.previewTime.value = String(ui.video.currentTime);
  ui.exportProgress.classList.add('hidden');
  ui.startExportButton.classList.remove('hidden');
  ui.cancelExportButton.textContent = 'キャンセル';
  refreshOverlayPreview();
}

function overlaySettings() {
  return {
    options: checkedOverlays(true),
    theme: overlayTheme,
    style: ui.overlayStyle.value,
    accelerationStyle: planarAcceleration ? ui.accelerationStyle.value : 'number',
    speedScale: Math.max(60, Math.ceil((stats?.maxSpeed ?? 0) * 3.6 / 20) * 20),
  };
}

function paintOverlay(ctx, width, height, settings, time) {
  const style = settings.accelerationStyle;
  const reading = !settings.options.acceleration ? null : style === 'number'
    ? { current: { g: accelerationAtTime(acceleration, time) } } : meterSample(planarAcceleration, time, style);
  drawTelemetryOverlays(ctx, width, height, pointForVideoTime(time), time, settings, overlayRoute, reading);
}

function drawOverlayFrame(ctx, width, height, settings, time) {
  ctx.drawImage(ui.video, 0, 0, width, height);
  paintOverlay(ctx, width, height, settings, time);
}

function refreshOverlayPreview() {
  if (exportJob) return;
  const settings = overlaySettings();
  ui.overlayStyleLabel.classList.toggle('hidden', settings.theme !== 'classic' || !settings.options.speed);
  ui.accelerationStyleLabel.classList.toggle('hidden', !settings.options.acceleration);
  ui.accelerationNote.classList.toggle('hidden', !settings.options.acceleration);
  ui.accelerationNote.textContent = settings.accelerationStyle === 'number' ? '合成Gは重力を含みます。' : '加速度パネルのゼロ合わせを使います。';
  ui.startExportButton.disabled = !ui.exportFormat.value || !Object.values(settings.options).some(Boolean);
  if (ui.video.readyState < 2) return;
  const preview = ui.overlayPreview;
  const ratio = Math.min(720 / ui.video.videoWidth, 460 / ui.video.videoHeight, 1);
  preview.width = Math.round(ui.video.videoWidth * ratio);
  preview.height = Math.round(ui.video.videoHeight * ratio);
  const time = ui.video.currentTime * 1000;
  ui.previewTimeLabel.textContent = formatTime(time);
  drawOverlayFrame(preview.getContext('2d'), preview.width, preview.height, settings, time);
}

function beginExport(method) {
  ui.exportControls.inert = true;
  ui.previewTime.disabled = true;
  ui.exportProgress.classList.remove('hidden');
  ui.startExportButton.classList.add('hidden');
  ui.exportMethod.textContent = method;
  ui.exportStatus.textContent = '準備中…';
  ui.exportPercent.textContent = '0%';
  ui.exportProgressBar.style.width = '0%';
}

function unlockExportControls() {
  exportJob = null;
  ui.exportControls.inert = false;
  ui.previewTime.disabled = false;
}

function exportProgress(format, percent, time) {
  ui.exportPercent.textContent = `${percent}%`;
  ui.exportProgressBar.style.width = `${percent}%`;
  ui.exportStatus.textContent = `${format.ext.toUpperCase()}を書き出し中 ・ ${formatTime(time)} / ${formatTime(ui.video.duration * 1000)}`;
}

function finishExport(data, format) {
  download(data, `video/${format.ext}`, `${ui.activityName.textContent}-overlay.${format.ext}`);
  ui.exportStatus.textContent = '書き出しが完了しました';
  ui.exportPercent.textContent = '100%';
  ui.exportProgressBar.style.width = '100%';
  ui.cancelExportButton.textContent = '閉じる';
}

async function exportVideo() {
  if (exportJob || ui.renderButton.disabled || ui.video.readyState < 2) return;
  const formats = availableFormats();
  const format = formats[Number(ui.exportFormat.value)] || formats[0];
  if (!format) return;
  const settings = overlaySettings();
  const ratio = Math.min(1, 1920 / Math.max(ui.video.videoWidth, ui.video.videoHeight));
  const dimensions = {
    width: Math.max(2, Math.round(ui.video.videoWidth * ratio / 2) * 2),
    height: Math.max(2, Math.round(ui.video.videoHeight * ratio / 2) * 2),
  };
  if (globalThis.VideoEncoder && globalThis.VideoDecoder) {
    const abort = new AbortController();
    let finished = false;
    exportJob = { cancel: () => abort.abort() };
    beginExport('高速モードで処理中です。画面を開いたままお待ちください。');
    try {
      const { writeFastVideo } = await import('./fast-export.js');
      const buffer = await writeFastVideo(loadedFile, {
        format, dimensions, signal: abort.signal,
        paint: (ctx, width, height, time) => paintOverlay(ctx, width, height, settings, time),
        progress: (value, time) => exportProgress(format, Math.min(99, Math.floor(value * 100)), time * 1000),
      });
      finishExport(buffer, format);
      finished = true;
    } catch (error) {
      if (abort.signal.aborted) {
        ui.exportStatus.textContent = '書き出しをキャンセルしました。';
        ui.startExportButton.classList.remove('hidden');
      } else {
        console.warn('WebCodecs export unavailable:', error.message);
      }
    } finally {
      unlockExportControls();
    }
    if (finished || abort.signal.aborted) return;
  }
  exportInRealTime(format, settings, dimensions);
}

function exportInRealTime(format, settings, { width, height }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  const canvasStream = canvas.captureStream(30);
  const sourceStream = ui.video.captureStream?.();
  sourceStream?.getAudioTracks().forEach(track => canvasStream.addTrack(track));
  let recorder;
  try {
    recorder = new MediaRecorder(canvasStream, { mimeType: format.mime, videoBitsPerSecond: 12_000_000, audioBitsPerSecond: 192_000 });
  } catch (error) {
    canvasStream.getTracks().forEach(track => track.stop());
    sourceStream?.getVideoTracks().forEach(track => track.stop());
    ui.startExportButton.classList.remove('hidden');
    ui.exportStatus.textContent = 'この形式では書き出せませんでした。';
    alert(`この形式では書き出せませんでした。別の形式を選んでください。\n${error.message}`); return;
  }
  const chunks = [];
  let cancelled = false;
  const original = { time: ui.video.currentTime, muted: ui.video.muted, controls: ui.video.controls, rate: ui.video.playbackRate };
  const listeners = new AbortController();
  let raf = 0;
  const draw = () => {
    if (!exportJob) return;
    drawOverlayFrame(ctx, canvas.width, canvas.height, settings, ui.video.currentTime * 1000);
    const percent = Math.min(100, Math.round((ui.video.currentTime / Math.max(.1, ui.video.duration)) * 100));
    exportProgress(format, percent, ui.video.currentTime * 1000);
    raf = requestAnimationFrame(draw);
  };
  const restore = () => {
    unlockExportControls();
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
      finishExport(new Blob(chunks, { type: format.mime }), format);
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
  beginExport('再生しながら書き出します。動画の長さと同程度かかります。');
  ui.video.pause();
  ui.video.controls = false;
  ui.video.muted = true;
  ui.video.playbackRate = 1;
  const startRecording = async () => {
    try {
      drawOverlayFrame(ctx, canvas.width, canvas.height, settings, ui.video.currentTime * 1000);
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
ui.setSensorReference.addEventListener('click', () => {
  ui.video.pause();
  setPlanarReference(ui.video.currentTime * 1000);
  updateCurrentAcceleration();
});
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
ui.video.addEventListener('play', followAcceleration);
ui.video.addEventListener('pause', () => {
  if (sensorFrame == null) return;
  ui.video.cancelVideoFrameCallback(sensorFrame);
  sensorFrame = null;
  updateCurrentAcceleration();
});
ui.video.addEventListener('seeked', updateVideoPosition);
ui.video.addEventListener('seeked', () => { if (ui.exportDialog.open) refreshOverlayPreview(); });
ui.previewTime.addEventListener('input', () => {
  if (!exportJob) ui.video.currentTime = ui.previewTime.valueAsNumber;
});
ui.video.addEventListener('loadeddata', updateSyncStatus);
ui.video.addEventListener('loadedmetadata', () => {
  if (!acceleration.length) return;
  buildSensorOverview();
  updateCurrentAcceleration();
});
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
buildDesignControls();
buildThemeChoices();
ui.heroArt.addEventListener('load', drawDesignPreview);
ui.siteStyle.addEventListener('change', () => {
  document.documentElement.dataset.siteStyle = ui.siteStyle.value;
});
