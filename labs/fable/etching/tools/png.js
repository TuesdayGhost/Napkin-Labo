// Minimal PNG writer (RGBA8) on Node's built-in zlib. No dependencies.
'use strict';
const zlib = require('zlib');
const fs = require('fs');

const CRC = new Int32Array(256);
for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c; }
function crc(buf) { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
/** bg: [r,g,b] to flatten transparent pixels onto (the table under the napkin). */
function writePNG(file, px, w, h, bg, crop) {
  const [cx0, cy0, cx1, cy1] = crop || [0, 0, w, h], cw = cx1 - cx0, ch = cy1 - cy0;
  const raw = Buffer.alloc((cw * 3 + 1) * ch);
  for (let y = 0; y < ch; y++) {
    let o = y * (cw * 3 + 1); raw[o++] = 0;
    for (let x = 0; x < cw; x++) {
      const i = ((y + cy0) * w + x + cx0) * 4, a = px[i + 3] / 255;
      raw[o++] = px[i] * a + bg[0] * (1 - a); raw[o++] = px[i + 1] * a + bg[1] * (1 - a); raw[o++] = px[i + 2] * a + bg[2] * (1 - a);
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(cw, 0); ihdr.writeUInt32BE(ch, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]));
}
module.exports = { writePNG };
