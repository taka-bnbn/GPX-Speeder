// SPDX-FileCopyrightText: 2026 Takaya Mizumaki
// SPDX-License-Identifier: BSD-3-Clause

import test from 'node:test';
import assert from 'node:assert/strict';
import { hasSpeedOverlap, pointAtVideoTime, prepareGpx } from '../src/gpx.js';
import { toCsv, toGpx } from '../src/telemetry.js';

const point = (seconds, lon, speed = null) => ({
  lat: 35,
  lon,
  date: seconds == null ? null : new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString(),
  alt: null,
  speed,
});

test('GPX offsets map video time and leave gaps between segments', () => {
  const { points, timeline } = prepareGpx([
    [point(0, 139), point(2, 139.0001)],
    [point(10, 141, 0), point(14, 141.0001, 4)],
  ]);
  assert.ok(points.at(-1).distance < 20);
  assert.equal(pointAtVideoTime(timeline, 1000, 2000), null);
  assert.ok(pointAtVideoTime(timeline, 3000, 2000).speed > 4);
  assert.equal(pointAtVideoTime(timeline, 6000, 0), null);
  assert.equal(pointAtVideoTime(timeline, 11000, 0).speed, 1);
  assert.equal(pointAtVideoTime(timeline, 0, -10000).speed, 0);
  assert.equal(hasSpeedOverlap(timeline, 5000, 5000), false);
  assert.equal(hasSpeedOverlap(timeline, 5000, -1000), true);
  assert.equal(toGpx(points).match(/<trkseg>/g).length, 2);
});

test('GPX without timestamps gives distance but leaves time and speed blank', () => {
  const { points, timeline } = prepareGpx([[point(null, 139), point(null, 139.0001)]]);
  assert.equal(timeline.length, 0);
  assert.ok(points.at(-1).distance > 0);
  assert.match(toCsv(points).split('\r\n')[1], /^,35\.0000000,139\.0000000,,,0\.0000$/);
  assert.doesNotMatch(toGpx(points), /<time>|<ele>|<extensions>/);
});
