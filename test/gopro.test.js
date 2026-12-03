// SPDX-FileCopyrightText: 2026 Takaya Mizumaki
// SPDX-License-Identifier: BSD-3-Clause

import test from 'node:test';
import assert from 'node:assert/strict';
import { accelerationAtTime, extractGpmf, normalizeAcceleration } from '../src/gopro.js';

test('ACCL combines three axes including gravity and avoids extrapolating gaps', () => {
  const acceleration = normalizeAcceleration({ camera: { streams: { ACCL: { samples: [
    { cts: 0, value: [9.80665, 0, 0] },
    { cts: 10, value: [0, -9.80665, 0] },
    { cts: 1200, value: [9.80665, 9.80665, 0] },
    { cts: 1210, value: [null, 0, 0] },
  ] } } } });
  assert.deepEqual(acceleration, [
    { cts: 5, g: 1, vector: [0.5, -0.5, 0] },
    { cts: 1200, g: Math.SQRT2, vector: [1, 1, 0] },
  ]);
  assert.equal(accelerationAtTime(acceleration, 0), 1);
  assert.equal(accelerationAtTime(acceleration, 400), null);
  assert.equal(accelerationAtTime([], 0), null);
});

test('invalid MP4 box size fails without reading the entire file', async () => {
  const invalid = new Blob([new Uint8Array([0, 0, 0, 5, 109, 111, 111, 118])]);
  await assert.rejects(extractGpmf(invalid), /MP4/);
});
