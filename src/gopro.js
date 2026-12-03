// SPDX-FileCopyrightText: 2026 Takaya Mizumaki
// SPDX-License-Identifier: BSD-3-Clause

import MP4Box from 'mp4box';
import readTelemetry from 'gopro-telemetry';
import { nearestPoint, normalizeTelemetry } from './telemetry.js';

const STANDARD_GRAVITY = 9.80665;
const ACCELERATION_WINDOW_MS = 40;

async function readMovieIndex(file) {
  let fileType;
  for (let offset = 0; offset + 8 <= file.size;) {
    const header = new DataView(await file.slice(offset, offset + 16).arrayBuffer());
    const size32 = header.getUint32(0);
    const headerSize = size32 === 1 ? 16 : 8;
    if (header.byteLength < headerSize) break;
    const size = size32 === 1 ? Number(header.getBigUint64(8)) : size32 || file.size - offset;
    if (!Number.isSafeInteger(size) || size < headerSize || offset + size > file.size) break;
    const type = header.getUint32(4);
    if (type === 0x66747970) fileType = { offset, size }; // ftyp
    if (type === 0x6d6f6f76) return { offset, size, fileType }; // moov
    offset += size;
  }
  throw new Error('MP4のファイル情報を読み取れませんでした。');
}

export async function extractGpmf(file, report = () => {}, signal = {}) {
  const index = await readMovieIndex(file);
  const movie = MP4Box.createFile(false);
  let tracks;
  movie.onReady = info => { tracks = info.tracks; };
  // The sample index refers to the original file offsets. MP4Box only needs ftyp and moov to read it.
  const fileType = index.fileType
    ? new Uint8Array(await file.slice(index.fileType.offset, index.fileType.offset + index.fileType.size).arrayBuffer())
    : new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0]);
  const movieIndex = new Uint8Array(await file.slice(index.offset, index.offset + index.size).arrayBuffer());
  const header = new Uint8Array(fileType.length + movieIndex.length);
  header.set(fileType);
  header.set(movieIndex, fileType.length);
  header.buffer.fileStart = 0;
  movie.appendBuffer(header.buffer);
  if (!tracks) throw new Error('MP4のトラックを読み取れませんでした。');
  const metadata = tracks.find(track => track.codec === 'gpmd');
  if (!metadata) return null;
  const packets = movie.getTrackById(metadata.id).samples;
  const rawData = new Uint8Array(packets.reduce((length, packet) => length + packet.size, 0));
  const video = tracks.find(track => track.type === 'video');
  const videoDuration = video ? video.movie_duration / video.movie_timescale : undefined;
  const samples = [];
  let position = 0;
  const batchSize = 12;
  for (let index = 0; index < packets.length; index += batchSize) {
    if (signal.cancelled) return null;
    const batch = packets.slice(index, index + batchSize);
    const buffers = await Promise.all(batch.map(packet => file.slice(packet.offset, packet.offset + packet.size).arrayBuffer()));
    for (const [index, packet] of batch.entries()) {
      const buffer = buffers[index];
      if (buffer.byteLength !== packet.size) throw new Error('GoProのテレメトリが途中で切れています。');
      rawData.set(new Uint8Array(buffer), position);
      position += packet.size;
      samples.push({ cts: packet.cts * 1000 / packet.timescale, duration: packet.duration * 1000 / packet.timescale });
    }
    report(Math.min(1, (index + batchSize) / packets.length) * .6);
  }
  return { rawData, timing: { start: metadata.created, videoDuration, frameDuration: videoDuration / video?.nb_samples, samples } };
}

export function normalizeAcceleration(telemetry) {
  const device = Object.values(telemetry).find(device => device?.streams?.ACCL?.samples?.length);
  const samples = device?.streams.ACCL.samples ?? [];
  const windows = new Map();
  for (const sample of samples) {
    const { cts, value } = sample;
    if (!Number.isFinite(cts) || !Array.isArray(value) || value.length < 3 || !value.slice(0, 3).every(Number.isFinite)) continue;
    const key = Math.floor(cts / ACCELERATION_WINDOW_MS);
    const window = windows.get(key) ?? { total: 0, count: 0, times: 0, vector: [0, 0, 0] };
    window.total += Math.hypot(value[0], value[1], value[2]) / STANDARD_GRAVITY;
    for (let axis = 0; axis < 3; axis++) window.vector[axis] += value[axis] / STANDARD_GRAVITY;
    window.times += cts;
    window.count++;
    windows.set(key, window);
  }
  return Array.from(windows.values(), window => ({
    cts: window.times / window.count,
    g: window.total / window.count,
    vector: window.vector.map(axis => axis / window.count),
  })).sort((a, b) => a.cts - b.cts);
}

export function accelerationAtTime(samples, timeMs) {
  const sample = nearestPoint(samples, timeMs);
  return sample && Math.abs(sample.cts - timeMs) <= ACCELERATION_WINDOW_MS * 2 ? sample.g : null;
}

export async function analyzeGoPro(file, report, signal) {
  const extracted = await extractGpmf(file, report, signal);
  if (!extracted?.rawData.length || signal.cancelled) return { gps: [], acceleration: [], hasTrack: !!extracted };
  const telemetry = await readTelemetry(extracted, {
    stream: ['GPS', 'ACCL'], GPSFix: 2, GPSPrecision: 1000, WrongSpeed: 100,
    tolerant: true,
    progress: value => report(.6 + value * .4),
  });
  return { gps: normalizeTelemetry(telemetry), acceleration: normalizeAcceleration(telemetry), hasTrack: true };
}
