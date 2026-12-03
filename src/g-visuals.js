// SPDX-FileCopyrightText: 2026 Takaya Mizumaki
// SPDX-License-Identifier: BSD-3-Clause

import { formatTime } from './telemetry.js';

export const sensorColors = { accent: '#276a4d', paper: '#202c25', muted: '#535e58', grid: '#d1d9d4' };

export function drawGBall(ctx, width, height, reading, colors) {
  const radius = Math.min(width, height) * .36;
  const centerX = width / 2;
  const centerY = height / 2 + height * .025;
  const grid = colors.grid ?? '#ffffff55';
  ctx.save();
  ctx.strokeStyle = grid;
  ctx.lineWidth = 1.5;
  for (const fraction of [.25, .5, .75, 1]) {
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius * fraction, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(centerX - radius, centerY);
  ctx.lineTo(centerX + radius, centerY);
  ctx.moveTo(centerX, centerY - radius);
  ctx.lineTo(centerX, centerY + radius);
  ctx.stroke();

  const position = sample => {
    const scale = radius / Math.max(1, sample.planar);
    return [centerX + sample.x * scale, centerY - sample.y * scale];
  };
  const { current, history } = reading;
  if (current) {
    ctx.fillStyle = colors.accent;
    const tail = history.filter((_, index) => index % 2 === 0);
    for (const [index, sample] of tail.entries()) {
      const proportion = (index + 1) / tail.length;
      ctx.globalAlpha = .12 + .48 * proportion;
      ctx.beginPath();
      ctx.arc(...position(sample), 2.5 + 2.5 * proportion, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(...position(current), 8, 0, 2 * Math.PI);
    ctx.fill();
    ctx.strokeStyle = colors.paper;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  ctx.fillStyle = colors.muted;
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('1 G', centerX, centerY - radius - 7);
  ctx.fillText('X', centerX + radius + 14, centerY + 5);
  ctx.fillText('Y', centerX, centerY + radius + 15);
  ctx.restore();
}

export function drawGHistory(ctx, width, height, { points, from, to, max, time, compact = false }, colors) {
  const left = compact ? 44 : 55;
  const top = compact ? 18 : 24;
  const bottom = height - (compact ? 24 : 34);
  const right = width - 13;
  const span = Math.max(1, to - from);
  const x = ms => left + (ms - from) / span * (right - left);
  const y = magnitude => bottom - Math.min(magnitude / max, 1) * (bottom - top);
  ctx.save();
  ctx.strokeStyle = colors.grid ?? '#ffffff55';
  ctx.fillStyle = colors.muted;
  ctx.font = `${compact ? 12 : 15}px system-ui, sans-serif`;
  ctx.textAlign = 'right';
  for (const fraction of [0, .5, 1]) {
    const value = max * fraction;
    const level = y(value);
    ctx.beginPath();
    ctx.moveTo(left, level);
    ctx.lineTo(right, level);
    ctx.stroke();
    ctx.fillText(`${Number(value.toFixed(2))} G`, left - 6, level + 5);
  }
  ctx.textAlign = 'left';
  ctx.fillText(compact ? '−5 s' : formatTime(from), left, height - 5);
  ctx.textAlign = 'right';
  ctx.fillText(compact ? '0 s' : formatTime(to), right, height - 5);

  ctx.strokeStyle = colors.accent;
  ctx.lineWidth = compact ? 3 : 3.5;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  let previous = null;
  for (const point of points) {
    const gap = compact && previous != null && point.cts - previous > 120;
    const method = previous == null || point.breakBefore || gap ? 'moveTo' : 'lineTo';
    ctx[method](x(point.cts), y(point.planar));
    previous = point.cts;
  }
  ctx.stroke();
  if (!compact && time >= from && time <= to) {
    ctx.strokeStyle = colors.paper;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x(time), top);
    ctx.lineTo(x(time), bottom);
    ctx.stroke();
  }
  ctx.restore();
}
