import { formatTime } from './telemetry.js';

export function overlayScale(width, height) {
  return Math.min(width / 1920, height / 1080);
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

export function drawAdditionalOverlays(ctx, width, height, point, time, options, route) {
  const scale = overlayScale(width, height);
  ctx.save();
  ctx.scale(scale, scale);
  const right = width / scale - 54;
  const bottom = height / scale - 54;
  const background = 'rgba(4, 13, 20, .78)';
  if (options.route) {
    ctx.save();
    ctx.translate(right - 300, 54);
    ctx.beginPath();
    ctx.roundRect(0, 0, 300, 230, 18);
    ctx.fillStyle = background;
    ctx.fill();
    ctx.strokeStyle = '#2ee8a6';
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
  if (fields.length) {
    ctx.translate(right - 294, bottom - fields.length * 55 - 24);
    ctx.beginPath();
    ctx.roundRect(0, 0, 294, fields.length * 55 + 24, 16);
    ctx.fillStyle = background;
    ctx.fill();
    ctx.textBaseline = 'middle';
    fields.forEach(([label, value], index) => {
      const y = 38 + index * 55;
      ctx.textAlign = 'left';
      ctx.font = 'bold 23px Arial, sans-serif';
      ctx.fillStyle = '#a9bac8';
      ctx.fillText(label, 24, y);
      ctx.textAlign = 'right';
      ctx.font = 'bold 32px Arial, sans-serif';
      ctx.fillStyle = '#f5f8fb';
      ctx.fillText(value, 270, y);
    });
  }
  ctx.restore();
}
