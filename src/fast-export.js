// SPDX-FileCopyrightText: 2026 Takaya Mizumaki
// SPDX-License-Identifier: BSD-3-Clause

/*! Mediabunny 1.66.5 is available under MPL-2.0. Source: https://www.npmjs.com/package/mediabunny/v/1.66.5 */
import { BlobSource, BufferTarget, Conversion, Input, MP4, Mp4OutputFormat, Output, QTFF, QUALITY_HIGH, WebMOutputFormat } from 'mediabunny';

export async function writeFastVideo(file, { format, dimensions, paint, progress, signal }) {
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF] });
  const target = new BufferTarget();
  const outputFormat = format.ext === 'mp4' ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat();
  const output = new Output({ target, format: outputFormat });
  const { width, height } = dimensions;
  const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  let conversion;
  const cancel = () => { if (conversion) void conversion.cancel(); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    conversion = await Conversion.init({
      input, output, tracks: 'primary', tags: {}, showWarnings: false,
      video: {
        codec: format.codec,
        width, height, fit: 'fill', frameRate: 30,
        quality: QUALITY_HIGH,
        process(sample) {
          sample.draw(ctx, 0, 0, width, height);
          paint(ctx, width, height, sample.timestamp * 1000);
          return canvas;
        },
      },
    });
    signal.throwIfAborted();
    if (!conversion.isValid || conversion.discardedTracks.some(({ track }) => track.isVideoTrack() || track.isAudioTrack())) {
      throw new Error('WebCodecs cannot export the input tracks using these codecs.');
    }
    conversion.onProgress = progress;
    await conversion.execute();
    signal.throwIfAborted();
    if (!target.buffer?.byteLength) throw new Error('WebCodecs produced an empty file.');
    return target.buffer;
  } finally {
    signal.removeEventListener('abort', cancel);
    input.dispose();
  }
}
