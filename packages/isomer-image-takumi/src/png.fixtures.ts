/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inflateSync } from 'node:zlib';

export const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

const paeth = (left: number, up: number, upLeft: number) => {
  const estimate = left + up - upLeft;
  const [toLeft, toUp, toUpLeft] = [left, up, upLeft].map((value) =>
    Math.abs(estimate - value)
  ) as [number, number, number];
  if (toLeft <= toUp && toLeft <= toUpLeft) {
    return left;
  }
  return toUp <= toUpLeft ? up : upLeft;
};

const PNG_CHANNELS: Record<number, number> = { 2: 3, 3: 1, 6: 4 };

/** Decodes the PNGs takumi writes: 8-bit, non-interlaced, RGB, RGBA, or indexed. */
export const decodePng = (png: Buffer) => {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const bitDepth = png.readUInt8(24);
  const colorType = png.readUInt8(25);
  const channels = PNG_CHANNELS[colorType];
  if (bitDepth !== 8 || channels === undefined) {
    throw new Error(
      `unsupported PNG: bit depth ${bitDepth}, color type ${colorType}`
    );
  }
  const data: Buffer[] = [];
  let palette: Buffer = Buffer.alloc(0);
  let transparency: Buffer = Buffer.alloc(0);
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('latin1', offset + 4, offset + 8);
    const chunk = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IDAT') {
      data.push(chunk);
    } else if (type === 'PLTE') {
      palette = chunk;
    } else if (type === 'tRNS') {
      transparency = chunk;
    }
    offset += length + 12;
  }
  if (colorType === 2 && transparency.length > 0) {
    throw new Error('unsupported PNG: an RGB image with a transparent color');
  }
  const filtered = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const samples = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = filtered.readUInt8(y * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const left =
        x >= channels ? samples.readUInt8(y * stride + x - channels) : 0;
      const up = y > 0 ? samples.readUInt8((y - 1) * stride + x) : 0;
      const upLeft =
        x >= channels && y > 0
          ? samples.readUInt8((y - 1) * stride + x - channels)
          : 0;
      const predicted = [
        0,
        left,
        up,
        (left + up) >> 1,
        paeth(left, up, upLeft),
      ][filter];
      samples.writeUInt8(
        (filtered.readUInt8(y * (stride + 1) + 1 + x) + (predicted ?? 0)) &
          0xff,
        y * stride + x
      );
    }
  }
  /** Every pixel as RGBA, so two images compare equal exactly when they draw the same, whatever their color type or palette order. */
  const toRgba = (): Buffer => {
    if (colorType === 6) {
      return samples;
    }
    const rgba = Buffer.alloc(width * height * 4);
    for (let index = 0; index < width * height; index++) {
      if (colorType === 3) {
        const entry = samples.readUInt8(index);
        palette.copy(rgba, index * 4, entry * 3, entry * 3 + 3);
        rgba.writeUInt8(
          entry < transparency.length ? transparency.readUInt8(entry) : 0xff,
          index * 4 + 3
        );
      } else {
        samples.copy(rgba, index * 4, index * 3, index * 3 + 3);
        rgba.writeUInt8(0xff, index * 4 + 3);
      }
    }
    return rgba;
  };
  const pixels = toRgba();
  const pixel = (x: number, y: number) => {
    const at = (y * width + x) * 4;
    return {
      r: pixels.readUInt8(at),
      g: pixels.readUInt8(at + 1),
      b: pixels.readUInt8(at + 2),
      a: pixels.readUInt8(at + 3),
    };
  };
  return { width, height, pixels, pixel };
};
