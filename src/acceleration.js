// SPDX-FileCopyrightText: 2026 Takaya Mizumaki
// SPDX-License-Identifier: BSD-3-Clause

import { nearestPoint } from './telemetry.js';

const GAP_MS = 120;
const BASELINE_HALF_MS = 250;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = vector => {
  const length = Math.hypot(...vector);
  return vector.map(value => value / length);
};

function indexAt(samples, time) {
  let lo = 0;
  let hi = samples.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (samples[mid].cts < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function accelerationWindow(samples, start, end) {
  return samples.slice(indexAt(samples, start), indexAt(samples, end));
}

export function accelerationFrame(samples, time, timeRadius = 80) {
  const point = nearestPoint(samples, time);
  return point && Math.abs(time - point.cts) <= timeRadius ? point : null;
}

export function projectAcceleration(samples, time = samples[0]?.cts) {
  const center = accelerationFrame(samples, time, 140);
  if (!center) return null;

  const window = accelerationWindow(samples, center.cts - BASELINE_HALF_MS, center.cts + BASELINE_HALF_MS);
  const baseline = [0, 0, 0];
  for (const sample of window) {
    sample.vector.forEach((value, axis) => { baseline[axis] += value / window.length; });
  }
  if (Math.hypot(...baseline) < 0.25) return null;
  const up = unit(baseline);
  // The plane is perpendicular to the measured gravity at the reference time.
  // The second reported camera axis gives the first direction when sufficiently separated from gravity.
  const cameraAxis = Math.abs(up[1]) < .85 ? [0, 1, 0] : [1, 0, 0];
  const xAxis = unit(cameraAxis.map((axis, index) => axis - dot(cameraAxis, up) * up[index]));
  const yAxis = [
    up[1] * xAxis[2] - up[2] * xAxis[1],
    up[2] * xAxis[0] - up[0] * xAxis[2],
    up[0] * xAxis[1] - up[1] * xAxis[0],
  ];

  let peak = 0;
  const projected = samples.map(sample => {
    const delta = sample.vector.map((value, index) => value - baseline[index]);
    const x = dot(delta, xAxis);
    const y = dot(delta, yAxis);
    const planar = Math.hypot(x, y);
    peak = Math.max(peak, planar);
    return { cts: sample.cts, g: sample.g, x, y, planar };
  });
  return { samples: projected, reference: center.cts, max: Math.max(.5, Math.ceil(peak * 2) / 2) };
}

export function graphPeaks(samples, start, end, slots = 520) {
  const width = Math.max(1, end - start);
  const peaks = Array(slots).fill(null);
  const first = indexAt(samples, start);
  const last = indexAt(samples, end + 0.001);
  let previous = null;
  for (let index = first; index < last; index++) {
    const point = samples[index];
    const slot = Math.max(0, Math.min(slots - 1, Math.floor((point.cts - start) / width * slots)));
    const strongest = peaks[slot];
    const gap = previous != null && point.cts - previous > GAP_MS;
    if (!strongest || point.planar > strongest.planar) {
      peaks[slot] = { ...point, breakBefore: gap || !!strongest?.breakBefore };
    } else if (gap) {
      strongest.breakBefore = true;
    }
    previous = point.cts;
  }
  return peaks.filter(Boolean);
}

export function meterSample(track, time, style) {
  if (!track) return { current: null, history: [], max: 1 };
  const current = accelerationFrame(track.samples, time);
  const history = style === 'meter' ? accelerationWindow(track.samples, time - 800, time + 0.001)
    : style === 'graph' ? accelerationWindow(track.samples, time - 5000, time + 0.001) : [];
  return { current, history, max: track.max };
}

export function demoAccelerationTrack(time) {
  const samples = Array.from({ length: 205 }, (_, index) => {
    const t = index / 32;
    const x = Math.sin(t * 2.9) * .42 + Math.sin(t * .6) * .13;
    const y = Math.cos(t * 2) * .51;
    const g = Math.hypot(1, x, y);
    return { cts: time - (204 - index) * 40, x, y, planar: Math.hypot(x, y), g };
  });
  return { samples, max: 1 };
}
