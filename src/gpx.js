// SPDX-FileCopyrightText: 2026 Takaya Mizumaki
// SPDX-License-Identifier: BSD-3-Clause

import { haversine } from './telemetry.js';

const children = (node, name) => Array.from(node.children).filter(child => child.localName === name);
const number = value => value != null && String(value).trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : null;

function readPoint(node) {
  const lat = number(node.getAttribute('lat'));
  const lon = number(node.getAttribute('lon'));
  if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;

  const time = children(node, 'time')[0]?.textContent.trim();
  const date = time && /(?:Z|[+-]\d\d:\d\d)$/i.test(time) ? Date.parse(time) : NaN;
  const extensions = children(node, 'extensions')[0];
  const speedNode = children(node, 'speed')[0] ??
    (extensions && Array.from(extensions.getElementsByTagNameNS('*', 'speed'))[0]);
  const speed = number(speedNode?.textContent);
  return {
    lat, lon,
    alt: number(children(node, 'ele')[0]?.textContent),
    date: Number.isFinite(date) ? new Date(date).toISOString() : null,
    speed: speed != null && speed >= 0 ? speed : null,
  };
}

export function parseGpx(xml) {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const root = document.documentElement;
  if (root.localName !== 'gpx' || document.getElementsByTagName('parsererror').length) {
    throw new Error('GPXとして読み取れませんでした。元のログをGPX形式で書き出し直してください。');
  }
  const tracks = children(root, 'trk').flatMap(track => children(track, 'trkseg'))
    .map(segment => children(segment, 'trkpt').map(readPoint).filter(Boolean)).filter(segment => segment.length);
  const routes = children(root, 'rte')
    .map(route => children(route, 'rtept').map(readPoint).filter(Boolean)).filter(route => route.length);
  const segments = tracks.length ? tracks : routes;
  if (!segments.length) throw new Error('GPXにルートやトラックの座標が見つかりませんでした。');
  return prepareGpx(segments);
}

export function prepareGpx(segments) {
  let start = Infinity;
  for (const segment of segments) {
    for (const point of segment) {
      if (point.date) start = Math.min(start, Date.parse(point.date));
    }
  }
  let distance = 0;
  let elevationGain = 0;
  const points = segments.flatMap((segment, segmentId) => {
    const enriched = segment.map((point, index) => {
      const previous = segment[index - 1];
      const cts = point.date ? Date.parse(point.date) - start : null;
      let speed = point.date ? point.speed : null;
      if (previous) {
        const meters = haversine(previous, point);
        distance += meters;
        if (previous.alt != null && point.alt != null) elevationGain += Math.max(0, point.alt - previous.alt);
        if (speed == null && point.date && previous.date) {
          const seconds = (Date.parse(point.date) - Date.parse(previous.date)) / 1000;
          if (seconds > 0) speed = meters / seconds;
        }
      }
      return { ...point, cts, speed, distance, elevationGain, segment: segmentId };
    });
    if (enriched[0]?.cts != null && enriched[0].speed == null && enriched[1]?.cts > enriched[0].cts) {
      enriched[0].speed = enriched[1].speed;
    }
    return enriched;
  });

  const timeline = points.flatMap((point, index) => {
    if (point.cts == null) return [];
    const previous = points[index - 1];
    return [{ ...point, breakBefore: previous?.cts == null || previous.segment !== point.segment || previous.cts >= point.cts }];
  });
  timeline.sort((a, b) => a.cts - b.cts);
  return { points, timeline };
}

export function pointAtVideoTime(timeline, videoTimeMs, offsetMs) {
  const time = videoTimeMs - offsetMs;
  if (!timeline.length || time < timeline[0].cts || time > timeline.at(-1).cts) return null;

  let low = 0;
  let high = timeline.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (timeline[mid].cts < time) low = mid + 1;
    else high = mid;
  }
  const next = timeline[low];
  if (next.cts === time) return next;
  const previous = timeline[low - 1];
  if (next.breakBefore || next.segment !== previous.segment) return null;
  const point = time - previous.cts <= next.cts - time ? previous : next;
  const speed = previous.speed != null && next.speed != null
    ? previous.speed + (next.speed - previous.speed) * (time - previous.cts) / (next.cts - previous.cts)
    : null;
  return { ...point, speed };
}

export function hasSpeedOverlap(timeline, videoDurationMs, offsetMs) {
  const start = -offsetMs;
  const end = videoDurationMs - offsetMs;
  return timeline.some((point, index) => {
    const previous = timeline[index - 1];
    return previous && !point.breakBefore && previous.segment === point.segment &&
      point.speed != null && previous.speed != null && previous.cts < end && point.cts > start;
  });
}
