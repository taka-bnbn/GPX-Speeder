// SPDX-FileCopyrightText: 2026 Takaya Mizumaki
// SPDX-License-Identifier: BSD-3-Clause

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { graphPeaks, meterSample, projectAcceleration } from '../src/acceleration.js';

const sample = (cts, vector) => ({ cts, vector, g: Math.hypot(...vector) });

test('the G meter projects both camera axes while preserving raw magnitude', () => {
  const samples = [sample(0, [0, 0, 1]), sample(40, [0, 0, 1]),
    sample(500, [0, .4, 1]), sample(600, [-.5, 0, 1]), sample(700, [0, 0, 1.4])];
  const track = projectAcceleration(samples);
  assert.equal(track.samples[0].planar, 0);
  assert.equal(track.samples[2].x, .4);
  assert.equal(track.samples[3].y, .5);
  assert.equal(track.samples[4].planar, 0);
  assert.equal(track.samples[4].g, 1.4);
});

test('resetting the G meter uses the chosen camera posture and rejects a missing reference', () => {
  const samples = [sample(0, [0, 0, 1]), sample(1000, [0, 1, 0]), sample(1040, [0, 1, 0])];
  const track = projectAcceleration(samples, 1000);
  assert.equal(track.reference, 1000);
  assert.equal(track.samples[1].planar, 0);
  assert.equal(track.samples[0].planar, 1);
  assert.equal(projectAcceleration(samples, 500), null);
  assert.equal(projectAcceleration([sample(0, [0, 0, 0])]), null);
});

test('graph downsampling keeps peaks and marks gaps in telemetry', () => {
  const points = [{ cts: 0, planar: .2 }, { cts: 40, planar: 1 },
    { cts: 80, planar: .4 }, { cts: 520, planar: .7 }];
  const overview = graphPeaks(points, 0, 1000, 10);
  assert.deepEqual(overview, [{ cts: 40, planar: 1, breakBefore: false },
    { cts: 520, planar: .7, breakBefore: true }]);
  assert.equal(meterSample({ samples: points, max: 1 }, 400, 'meter').current, null);
});

test('video overlays use only the recent, already played telemetry', () => {
  const samples = [0, 600, 4800, 5200, 5500, 5800].map(cts => ({ cts, planar: .2 }));
  const track = { samples, max: 1 };
  assert.deepEqual(meterSample(track, 5500, 'meter').history.map(point => point.cts), [4800, 5200, 5500]);
  assert.deepEqual(meterSample(track, 5500, 'graph').history.map(point => point.cts), [600, 4800, 5200, 5500]);
});
