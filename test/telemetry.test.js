// SPDX-FileCopyrightText: 2026 Takaya Mizumaki
// SPDX-License-Identifier: BSD-3-Clause

import test from 'node:test';
import assert from 'node:assert/strict';
import { enrichPoints, formatTime, haversine, nearestPoint, normalizeTelemetry, summarize, toCsv, toGpx } from '../src/telemetry.js';

test('haversine returns a plausible Tokyo distance', () => {
  const distance = haversine({ lat: 35.6812, lon: 139.7671 }, { lat: 35.6580, lon: 139.7514 });
  assert.ok(distance > 2500 && distance < 3500);
});

test('normalizes GPS5 telemetry and computes ride statistics', () => {
  const data = {
    1: { streams: { GPS5: { samples: [
      { cts: 0, value: [35.0, 139.0, 10, 5, 5] },
      { cts: 1000, value: [35.0001, 139.0001, 12, 6, 6] },
      { cts: 2000, value: [35.0002, 139.0002, 11, 7, 7] },
    ] } } },
  };
  const points = normalizeTelemetry(data);
  const stats = summarize(points);
  assert.equal(points.length, 3);
  assert.ok(stats.distance > 20);
  assert.equal(stats.durationMs, 2000);
  assert.equal(stats.maxSpeed, 7);
  assert.equal(stats.elevationGain, 2);
});

test('nearest point, formats and exports are deterministic', () => {
  const points = enrichPoints([
    { cts: 0, lat: 35, lon: 139, alt: 5, speed: 2 },
    { cts: 1000, lat: 35.0001, lon: 139.0001, alt: 6, speed: 3 },
  ]);
  assert.equal(nearestPoint(points, 800).cts, 1000);
  assert.equal(formatTime(65000), '1:05');
  assert.match(toCsv(points), /speed_kmh/);
  assert.match(toGpx(points, 'Ride & Run'), /Ride &amp; Run/);
});
