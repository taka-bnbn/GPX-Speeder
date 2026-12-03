// SPDX-FileCopyrightText: 2026 Takaya Mizumaki
// SPDX-License-Identifier: BSD-3-Clause

import { formatTime } from './telemetry.js';
import { drawGBall, drawGHistory } from './g-visuals.js';

export const overlayThemes = {
  minimal: { name: 'シンプル', accent: '#f0f4f6', paper: '#fff', muted: '#e6ebee', background: '#111820dc', radius: 5 },
  pixel: { name: 'ピクセル', accent: '#c1f85e', paper: '#f3ffe0', muted: '#d4e7bb', background: '#203e2bf2', radius: 0 },
  classic: { name: 'クラシック', accent: '#2ee8a6', paper: '#f5f8fb', muted: '#c0cdd5', background: '#040d14df', radius: 18 },
  racing: { name: 'レーシング', accent: '#ffb23e', paper: '#fff6e7', muted: '#fae0b4', background: '#25201bf2', radius: 0 },
};

export function overlayScale(width, height) {
  const layoutWidth = width < height ? 960 : 1920;
  return Math.min(width / layoutWidth, height / 1080);
}

export function makeRouteOverlay(points) {
  const origin = points[0];
  const longitudeScale = Math.max(0.01, Math.cos(origin.lat * Math.PI / 180));
  const vector = point => ({
    x: ((point.lon - origin.lon + 540) % 360 - 180) * longitudeScale,
    y: origin.lat - point.lat,
  });
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const vectors = points.map(point => {
    const position = vector(point);
    minX = Math.min(minX, position.x);
    maxX = Math.max(maxX, position.x);
    minY = Math.min(minY, position.y);
    maxY = Math.max(maxY, position.y);
    return position;
  });
  const zoom = Math.min(258 / Math.max(maxX - minX, 1e-8), 174 / Math.max(maxY - minY, 1e-8));
  const fit = ({ x, y }) => ({
    x: 150 + (x - (minX + maxX) / 2) * zoom,
    y: 115 + (y - (minY + maxY) / 2) * zoom,
  });
  const path = new Path2D();
  vectors.forEach((vector, index) => {
    const { x, y } = fit(vector);
    if (index === 0 || points[index].segment !== points[index - 1].segment) path.moveTo(x, y);
    else path.lineTo(x, y);
  });
  return { path, locate: point => fit(vector(point)) };
}

function drawPanel(ctx, x, y, width, height, key) {
  const theme = overlayThemes[key];
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  if (key === 'racing') {
    ctx.moveTo(16, 0);
    ctx.lineTo(width, 0);
    ctx.lineTo(width - 16, height);
    ctx.lineTo(0, height);
    ctx.closePath();
  } else if (key === 'pixel') {
    ctx.moveTo(0, 8);
    ctx.lineTo(8, 8);
    ctx.lineTo(8, 0);
    ctx.lineTo(width - 8, 0);
    ctx.lineTo(width - 8, 8);
    ctx.lineTo(width, 8);
    ctx.lineTo(width, height - 8);
    ctx.lineTo(width - 8, height - 8);
    ctx.lineTo(width - 8, height);
    ctx.lineTo(8, height);
    ctx.lineTo(8, height - 8);
    ctx.lineTo(0, height - 8);
    ctx.closePath();
  } else {
    ctx.roundRect(0, 0, width, height, theme.radius);
  }
  ctx.fillStyle = theme.background;
  if (key === 'pixel') {
    ctx.shadowColor = '#10251ddb';
    ctx.shadowOffsetX = 5;
    ctx.shadowOffsetY = 5;
  }
  ctx.fill();
  if (key === 'pixel' || key === 'racing') {
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = key === 'pixel' ? 5 : 2;
    ctx.stroke();
  }
  ctx.restore();
}

const pixelGlyphs = {
  0: '111101101101111', 1: '010110010010111', 2: '111001111100111',
  3: '111001111001111', 4: '101101111001001', 5: '111100111001111',
  6: '111100111101111', 7: '111001010010010', 8: '111101111101111',
  9: '111101111001111', '—': '000000111000000',
};

function drawPixelNumber(ctx, text, x, y, cell) {
  Array.from(text).forEach((character, digit) => {
    Array.from(pixelGlyphs[character]).forEach((bit, index) => {
      if (bit === '1') ctx.fillRect(x + (4 * digit + index % 3) * cell, y + Math.floor(index / 3) * cell, cell, cell);
    });
  });
}

function drawSpeed(ctx, height, point, settings) {
  const key = settings.theme;
  const theme = overlayThemes[key];
  const speed = point?.speed == null ? null : Math.max(0, point.speed) * 3.6;
  const label = speed == null ? '—' : String(Math.round(speed));
  const fraction = speed == null ? 0 : Math.min(speed / settings.speedScale, 1);
  ctx.save();
  ctx.translate(54, height - 54);
  ctx.textBaseline = 'middle';

  if (key === 'classic' && settings.style === 'gauge') {
    const radius = 84, x = radius, y = -radius;
    const start = Math.PI * .72, sweep = Math.PI * 1.56;
    ctx.lineWidth = 12;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#181f23df';
    ctx.beginPath();
    ctx.arc(x, y, radius, start, start + sweep);
    ctx.stroke();
    if (fraction > 0) {
      ctx.strokeStyle = theme.accent;
      ctx.beginPath();
      ctx.arc(x, y, radius, start, start + sweep * fraction);
      ctx.stroke();
    }
    ctx.fillStyle = theme.background;
    ctx.beginPath();
    ctx.arc(x, y, radius - 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = theme.paper;
    ctx.font = 'bold 55px Arial, sans-serif';
    ctx.fillText(label, x, y - 5);
    ctx.fillStyle = theme.muted;
    ctx.font = 'bold 18px Arial, sans-serif';
    ctx.fillText('km/h', x, y + 34);
  } else if (key === 'pixel') {
    drawPanel(ctx, 0, -118, 245, 118, key);
    ctx.fillStyle = theme.paper;
    drawPixelNumber(ctx, label, 23, -89, 11);
    ctx.fillStyle = theme.accent;
    ctx.font = 'bold 24px monospace';
    ctx.fillText('km/h', 161, -57);
    for (let block = 0; block < 10; block++) {
      ctx.fillStyle = block < Math.ceil(fraction * 10) ? theme.accent : '#537045';
      ctx.fillRect(23 + block * 20, -19, 15, 5);
    }
  } else if (key === 'racing') {
    drawPanel(ctx, 0, -116, 290, 116, key);
    ctx.fillStyle = theme.accent;
    ctx.font = 'italic bold 64px Arial, sans-serif';
    ctx.fillText(label, 28, -67);
    ctx.fillStyle = theme.muted;
    ctx.font = 'italic bold 21px Arial, sans-serif';
    ctx.fillText('KM/H', 178, -54);
    for (let bar = 0; bar < 12; bar++) {
      ctx.fillStyle = bar < Math.ceil(fraction * 12) ? theme.accent : '#69533b';
      ctx.fillRect(29 + bar * 19, -26, 14, 9);
    }
  } else {
    const panelWidth = key === 'minimal' ? 222 : 245;
    drawPanel(ctx, 0, -90, panelWidth, 90, key);
    ctx.fillStyle = key === 'minimal' ? theme.paper : theme.accent;
    ctx.font = key === 'minimal' ? '500 56px Arial, sans-serif' : 'bold 54px Arial, sans-serif';
    ctx.fillText(label, 21, -43);
    ctx.fillStyle = theme.muted;
    ctx.font = 'bold 19px Arial, sans-serif';
    ctx.fillText('km/h', panelWidth - 72, -36);
  }
  ctx.restore();
}

export function drawTelemetryOverlays(ctx, width, height, point, time, settings, route, acceleration) {
  const { options, theme: key } = settings;
  const theme = overlayThemes[key];
  const scale = overlayScale(width, height);
  ctx.save();
  ctx.scale(scale, scale);
  const logicalWidth = width / scale, logicalHeight = height / scale;
  const right = logicalWidth - 54, bottom = logicalHeight - 54;
  if (options.speed) drawSpeed(ctx, logicalHeight, point, settings);
  const gStyle = settings.accelerationStyle ?? 'number';
  if (options.acceleration && gStyle !== 'number') {
    const meter = gStyle === 'meter';
    const panelWidth = meter ? 322 : 432;
    const panelHeight = meter ? 312 : 210;
    const planar = acceleration?.current?.planar;
    ctx.save();
    ctx.translate(54, 54);
    drawPanel(ctx, 0, 0, panelWidth, panelHeight, key);
    ctx.fillStyle = theme.paper;
    ctx.font = 'bold 23px system-ui, sans-serif';
    ctx.fillText('PLANAR G', 21, 35);
    ctx.textAlign = 'right';
    ctx.fillText(planar == null ? '—' : `${planar.toFixed(2)} G`, panelWidth - 21, 35);
    ctx.translate(8, 42);
    if (meter) drawGBall(ctx, panelWidth - 16, panelHeight - 48, acceleration, theme);
    else drawGHistory(ctx, panelWidth - 16, panelHeight - 53, {
      points: acceleration.history, from: time - 5000, to: time, max: acceleration.max, time, compact: true,
    }, theme);
    ctx.restore();
  }
  if (options.route && route) {
    ctx.save();
    ctx.translate(right - 300, 54);
    drawPanel(ctx, 0, 0, 300, 230, key);
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(route.path);
    if (point) {
      const { x, y } = route.locate(point);
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, 2 * Math.PI);
      ctx.fillStyle = '#fff';
      ctx.fill();
    }
    ctx.restore();
  }

  const fields = [];
  if (options.altitude) fields.push(['ALT', point?.alt == null ? '—' : `${Math.round(point.alt)} m`]);
  if (options.distance) fields.push(['DIST', point?.distance == null ? '—' : `${(point.distance / 1000).toFixed(2)} km`]);
  if (options.elapsed) fields.push(['TIME', formatTime(time)]);
  const g = acceleration?.current?.g;
  if (options.acceleration && gStyle === 'number') fields.push(['ACC', g == null ? '—' : `${g.toFixed(2)} G`]);
  if (fields.length) {
    ctx.translate(right - 294, bottom - fields.length * 55 - 24);
    drawPanel(ctx, 0, 0, 294, fields.length * 55 + 24, key);
    ctx.textBaseline = 'middle';
    fields.forEach(([label, value], index) => {
      const y = 38 + index * 55;
      ctx.textAlign = 'left';
      ctx.font = key === 'pixel' ? 'bold 23px monospace' : 'bold 23px Arial, sans-serif';
      ctx.fillStyle = theme.muted;
      ctx.fillText(label, 24, y);
      ctx.textAlign = 'right';
      ctx.font = 'bold 32px Arial, sans-serif';
      ctx.fillStyle = theme.paper;
      ctx.fillText(value, 270, y);
    });
  }
  ctx.restore();
}
