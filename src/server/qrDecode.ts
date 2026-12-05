/**
 * Server-side QR decoding for the public API: PNG or JPEG bytes -> payload.
 * Pure JavaScript decoders (no canvas on Workers). Large images are
 * downsampled before scanning to bound CPU time.
 */
import jsQR from 'jsqr';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

const MAX_PIXELS = 4_000_000; // decoded RGBA larger than this is refused
const SCAN_MAX_SIDE = 1200;

interface Rgba {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

function decode(bytes: Buffer, mime: 'image/png' | 'image/jpeg'): Rgba {
  if (mime === 'image/png') {
    const png = PNG.sync.read(bytes);
    return { data: new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length), width: png.width, height: png.height };
  }
  const img = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: MAX_PIXELS / 1_000_000, maxMemoryUsageInMB: 256 });
  return { data: new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.length), width: img.width, height: img.height };
}

/** Nearest-neighbour downscale so the longest side is at most `max`. */
function downscale(src: Rgba, max: number): Rgba {
  const scale = Math.min(1, max / Math.max(src.width, src.height));
  if (scale === 1) return src;
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(src.height - 1, Math.floor(y / scale));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(src.width - 1, Math.floor(x / scale));
      const si = (sy * src.width + sx) * 4;
      const di = (y * w + x) * 4;
      out[di] = src.data[si];
      out[di + 1] = src.data[si + 1];
      out[di + 2] = src.data[si + 2];
      out[di + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

export class QrDecodeError extends Error {}

/** Returns the decoded payload, or null when no QR code is found. */
export function decodeQrImage(bytes: Buffer, mime: 'image/png' | 'image/jpeg'): string | null {
  let img: Rgba;
  try {
    img = decode(bytes, mime);
  } catch {
    throw new QrDecodeError('The image could not be decoded.');
  }
  if (img.width * img.height > MAX_PIXELS) throw new QrDecodeError('The image is too large (maximum 4 megapixels).');
  for (const side of [SCAN_MAX_SIDE, 600]) {
    const scaled = downscale(img, side);
    const found = jsQR(scaled.data, scaled.width, scaled.height, { inversionAttempts: 'attemptBoth' });
    if (found?.data) return found.data;
  }
  return null;
}
