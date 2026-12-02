// SPDX-FileCopyrightText: 2026 Takaya Mizumaki
// SPDX-License-Identifier: BSD-3-Clause

export const EARTH_RADIUS_M = 6371008.8;

export function haversine(a, b) {
  const rad = Math.PI / 180;
  const lat1 = a.lat * rad;
  const lat2 = b.lat * rad;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function normalizeTelemetry(telemetry) {
  const samples = [];
  for (const device of Object.values(telemetry || {})) {
    const streams = device?.streams || {};
    const stream = streams.GPS9 || streams.GPS5;
    if (!stream?.samples) continue;
    for (const sample of stream.samples) {
      const v = Array.isArray(sample.value) ? sample.value : Object.values(sample.value || {});
      const [lat, lon, alt = 0, speed2d = 0, speed3d = speed2d] = v.map(Number);
      const cts = Number(sample.cts ?? 0);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      if (lat === 0 && lon === 0) continue;
      samples.push({ lat, lon, alt: Number.isFinite(alt) ? alt : 0, speed: Number.isFinite(speed2d) ? speed2d : 0, speed3d, cts, date: sample.date || null });
    }
  }
  samples.sort((a, b) => a.cts - b.cts);
  return enrichPoints(samples);
}

export function enrichPoints(points) {
  let distance = 0;
  let elevationGain = 0;
  let previous = null;
  return points.map((point, index) => {
    const p = { ...point };
    if (previous) {
      const segment = haversine(previous, p);
      const dt = Math.max(0.001, (p.cts - previous.cts) / 1000);
      if (segment < 1000 && segment / dt < 100) distance += segment;
      const climb = p.alt - previous.alt;
      if (climb > 0.7 && climb < 100) elevationGain += climb;
      if (!(p.speed > 0) && segment / dt < 100) p.speed = segment / dt;
    }
    p.distance = distance;
    p.elevationGain = elevationGain;
    p.index = index;
    previous = p;
    return p;
  });
}

export function summarize(points) {
  if (!points.length) return null;
  let maxSpeed = null;
  let totalSpeed = 0;
  let speedCount = 0;
  for (const point of points) {
    if (!Number.isFinite(point.speed)) continue;
    maxSpeed = Math.max(maxSpeed ?? 0, point.speed);
    totalSpeed += point.speed;
    speedCount++;
  }
  return {
    distance: points.at(-1).distance,
    elevationGain: points.at(-1).elevationGain,
    durationMs: points.at(-1).cts - points[0].cts,
    maxSpeed,
    averageSpeed: speedCount ? totalSpeed / speedCount : null,
  };
}

export function nearestPoint(points, cts) {
  if (!points.length) return null;
  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (points[mid].cts < cts) low = mid + 1;
    else high = mid;
  }
  if (low > 0 && Math.abs(points[low - 1].cts - cts) < Math.abs(points[low].cts - cts)) return points[low - 1];
  return points[low];
}

export function formatTime(ms, withHours = false) {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (withHours || h) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function toCsv(points) {
  const rows = ['time_ms,latitude,longitude,altitude_m,speed_kmh,distance_km'];
  for (const p of points) {
    rows.push([
      p.cts == null ? '' : Math.round(p.cts), p.lat.toFixed(7), p.lon.toFixed(7), p.alt?.toFixed(2) ?? '',
      p.speed == null ? '' : (p.speed * 3.6).toFixed(2), (p.distance / 1000).toFixed(4),
    ].join(','));
  }
  return rows.join('\r\n');
}

export function toGpx(points, name = 'GoPro Route') {
  const safeName = name.replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);
  const segments = [];
  for (const [index, p] of points.entries()) {
    if (index === 0 || p.segment !== points[index - 1].segment) segments.push([]);
    const date = p.date ? new Date(p.date) : null;
    const time = date && Number.isFinite(date.getTime()) ? `<time>${date.toISOString()}</time>` : '';
    const elevation = p.alt == null ? '' : `<ele>${p.alt.toFixed(2)}</ele>`;
    const speed = p.speed == null ? '' : `<extensions><gpxs:speed>${p.speed.toFixed(3)}</gpxs:speed></extensions>`;
    segments.at(-1).push(`      <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">${elevation}${time}${speed}</trkpt>`);
  }
  const track = segments.map(rows => `    <trkseg>\n${rows.join('\n')}\n    </trkseg>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="GPX Speeder" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxs="https://github.com/taka-bnbn/GPX-Speeder">\n  <trk><name>${safeName}</name>\n${track}\n  </trk>\n</gpx>`;
}

export function demoPoints() {
  const anchors = [
    [35.6811, 139.7670], [35.6792, 139.7718], [35.6757, 139.7763],
    [35.6707, 139.7745], [35.6661, 139.7692], [35.6628, 139.7626],
    [35.6582, 139.7560], [35.6542, 139.7516], [35.6508, 139.7557],
  ];
  const raw = [];
  let idx = 0;
  for (let a = 0; a < anchors.length - 1; a++) {
    for (let i = 0; i < 30; i++) {
      const t = i / 30;
      const wave = Math.sin((idx / 18) * Math.PI) * 2.4;
      raw.push({
        lat: anchors[a][0] + (anchors[a + 1][0] - anchors[a][0]) * t,
        lon: anchors[a][1] + (anchors[a + 1][1] - anchors[a][1]) * t,
        alt: 9 + Math.sin(idx / 17) * 5,
        speed: Math.max(2, 7.8 + wave + Math.sin(idx / 6) * 1.2),
        cts: idx * 1000,
      });
      idx++;
    }
  }
  return enrichPoints(raw);
}
