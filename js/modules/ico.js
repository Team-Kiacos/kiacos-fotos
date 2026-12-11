/* ============================================================
   ico.js: codificador de .ico de Windows (varias resoluciones).
   BMP DIB para tamaños menores de 64 y PNG para 64 o más.
   bytesInRes cuenta SOLO la carga útil (sin la cabecera de entrada de 16 bytes).
   ============================================================ */

import { safeToBlob, canvasToPngBytes } from '/js/modules/canvas-utils.js';

function buildBmpDib(canvas) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  const imgData = ctx.getImageData(0, 0, w, h).data;

  // BITMAPINFOHEADER: 40 bytes. La altura va doblada porque suma la máscara XOR y la AND.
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
  view.setInt32(p, h * 2, true); p += 4;       // altura doblada según la especificación ICO
  view.setUint16(p, 1, true); p += 2;          // planos
  view.setUint16(p, 32, true); p += 2;         // bits por píxel
  view.setUint32(p, 0, true); p += 4;          // compresión BI_RGB
  view.setUint32(p, pixelSize, true); p += 4;  // tamaño de imagen
  view.setUint32(p, 0, true); p += 4;          // píxeles por metro en X
  view.setUint32(p, 0, true); p += 4;          // píxeles por metro en Y
  view.setUint32(p, 0, true); p += 4;          // colores usados
  view.setUint32(p, 0, true); p += 4;          // colores importantes

  // Filas de píxeles de abajo arriba, en BGRA.
  for (let y = h - 1; y >= 0; y--) {
    for (let x = 0; x < w; x++) {
      const srcIdx = (y * w + x) * 4;
      bytes[p++] = imgData[srcIdx + 2]; // B (azul)
      bytes[p++] = imgData[srcIdx + 1]; // G (verde)
      bytes[p++] = imgData[srcIdx + 0]; // R (rojo)
      bytes[p++] = imgData[srcIdx + 3]; // A (alfa)
    }
  }
  // Máscara AND: ceros (el alfa ya va en los píxeles).
  // p ya está más allá de los píxeles; la máscara AND queda a cero por la inicialización del Uint8Array.

  return bytes;
}

async function buildPngPayload(canvas) {
  return await canvasToPngBytes(canvas);
}

/**
 * Codifica un ImageBitmap o HTMLImageElement como ICO con los tamaños pedidos.
 * @param {ImageBitmap | HTMLImageElement} source
 * @param {number[]} sizes - subconjunto de [16, 32, 48, 64, 256]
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
  view.setUint16(0, 0, true);              // reservado
  view.setUint16(2, 1, true);              // tipo 1 = ICO
  view.setUint16(4, entries.length, true); // número de imágenes

  // ICONDIRENTRY × N (16 bytes cada una)
  let offset = headerSize;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const dim = e.size === 256 ? 0 : e.size; // el 256 se guarda como 0 según la especificación
    const ep = 6 + i * 16;
    view.setUint8(ep + 0, dim);                       // ancho
    view.setUint8(ep + 1, dim);                       // alto
    view.setUint8(ep + 2, 0);                         // número de colores
    view.setUint8(ep + 3, 0);                         // reservado
    view.setUint16(ep + 4, 1, true);                  // planos
    view.setUint16(ep + 6, 32, true);                 // bits por píxel
    view.setUint32(ep + 8, e.payload.byteLength, true);   // bytesInRes (SOLO LA CARGA ÚTIL)
    view.setUint32(ep + 12, offset, true);            // desplazamiento de la imagen
    bytes.set(e.payload, offset);
    offset += e.payload.byteLength;
  }

  return new Blob([buf], { type: 'image/x-icon' });
}
