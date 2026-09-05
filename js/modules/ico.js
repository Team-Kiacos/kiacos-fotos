/* ============================================================
   ico.js — Windows .ico encoder (multi-resolution).
   BMP DIB for sizes <64, PNG for sizes >=64.
   bytesInRes counts ONLY the payload (excludes 16-byte entry header).
   ============================================================ */

import { safeToBlob, canvasToPngBytes } from '/js/modules/canvas-utils.js';

function buildBmpDib(canvas) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  const imgData = ctx.getImageData(0, 0, w, h).data;

  // BITMAPINFOHEADER: 40 bytes. height is 2× because XOR mask + AND mask combined.
  const headerSize = 40;
  const pixelSize = w * h * 4;
  const andMaskSize = ((w + 31) >> 5) * 4 * h;
  const totalSize = headerSize + pixelSize + andMaskSize;
  const buf = new ArrayBuffer(totalSize);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let p = 0;

  view.setUint32(p, headerSize, true); p += 4;
  view.setInt32(p, w, true); p += 4;
  view.setInt32(p, h * 2, true); p += 4;       // height doubled per ICO spec
  view.setUint16(p, 1, true); p += 2;          // planes
  view.setUint16(p, 32, true); p += 2;         // bitCount
  view.setUint32(p, 0, true); p += 4;          // compression BI_RGB
  view.setUint32(p, pixelSize, true); p += 4;  // imageSize
  view.setUint32(p, 0, true); p += 4;          // xPels
  view.setUint32(p, 0, true); p += 4;          // yPels
  view.setUint32(p, 0, true); p += 4;          // clrUsed
  view.setUint32(p, 0, true); p += 4;          // clrImportant

  // Pixel rows bottom-up, BGRA.
  for (let y = h - 1; y >= 0; y--) {
    for (let x = 0; x < w; x++) {
      const srcIdx = (y * w + x) * 4;
      bytes[p++] = imgData[srcIdx + 2]; // B
      bytes[p++] = imgData[srcIdx + 1]; // G
      bytes[p++] = imgData[srcIdx + 0]; // R
      bytes[p++] = imgData[srcIdx + 3]; // A
    }
  }
  // AND mask: zeros (alpha already in pixel data).
  // p is already advanced past pixel data; AND mask is implicit zeroes (Uint8Array init).

  return bytes;
}

async function buildPngPayload(canvas) {
  return await canvasToPngBytes(canvas);
}

/**
 * Encode an ImageBitmap or HTMLImageElement source as ICO with the requested sizes.
 * @param {ImageBitmap | HTMLImageElement} source
 * @param {number[]} sizes - subset of [16, 32, 48, 64, 256]
 * @returns {Promise<Blob>}
 */
export async function encodeIco(source, sizes) {
  if (!sizes || sizes.length === 0) throw new Error('ico-no-sizes');
  sizes = [...new Set(sizes)].sort((a, b) => a - b);
  const entries = [];
  for (const size of sizes) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const cx = c.getContext('2d');
    cx.imageSmoothingEnabled = true;
    cx.imageSmoothingQuality = 'high';
    // El lienzo del ICO es cuadrado, la foto casi nunca: se encaja dentro
    // conservando la proporción y se centra. Estirarla la deformaría.
    const sw = source.width || source.naturalWidth || size;
    const sh = source.height || source.naturalHeight || size;
    const fit = Math.min(size / sw, size / sh);
    const dw = Math.max(1, Math.round(sw * fit));
    const dh = Math.max(1, Math.round(sh * fit));
    cx.drawImage(source, Math.round((size - dw) / 2), Math.round((size - dh) / 2), dw, dh);
    const payload = size >= 64 ? await buildPngPayload(c) : buildBmpDib(c);
    entries.push({ size, payload, isPng: size >= 64 });
  }

  const headerSize = 6 + 16 * entries.length;
  let totalPayloadSize = 0;
  for (const e of entries) totalPayloadSize += e.payload.byteLength;
  const totalSize = headerSize + totalPayloadSize;
  const buf = new ArrayBuffer(totalSize);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  // ICONDIR (6 bytes)
  view.setUint16(0, 0, true);              // reserved
  view.setUint16(2, 1, true);              // type 1 = ICO
  view.setUint16(4, entries.length, true); // count

  // ICONDIRENTRY × N (16 bytes each)
  let offset = headerSize;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const dim = e.size === 256 ? 0 : e.size; // 256 stored as 0 per spec
    const ep = 6 + i * 16;
    view.setUint8(ep + 0, dim);                       // width
    view.setUint8(ep + 1, dim);                       // height
    view.setUint8(ep + 2, 0);                         // colorCount
    view.setUint8(ep + 3, 0);                         // reserved
    view.setUint16(ep + 4, 1, true);                  // planes
    view.setUint16(ep + 6, 32, true);                 // bitCount
    view.setUint32(ep + 8, e.payload.byteLength, true);   // bytesInRes (PAYLOAD ONLY)
    view.setUint32(ep + 12, offset, true);            // imageOffset
    bytes.set(e.payload, offset);
    offset += e.payload.byteLength;
  }

  return new Blob([buf], { type: 'image/x-icon' });
}
