import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

// Minimal pure Node PNG generator
function createPng(width, height) {
  function crc32(buf) {
    let table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c;
    }
    let crc = -1;
    for (let i = 0; i < buf.length; i++) {
      crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
    }
    return (crc ^ -1) >>> 0;
  }

  function makeChunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    const combined = Buffer.concat([typeBuf, data]);
    crcBuf.writeUInt32BE(crc32(combined), 0);
    return Buffer.concat([len, combined, crcBuf]);
  }

  // Header
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // IHDR
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type (RGB)
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const ihdrChunk = makeChunk('IHDR', ihdr);

  // Raw image data with scanline filter (0)
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);

  for (let y = 0; y < height; y++) {
    const rowOffset = y * rowSize;
    raw[rowOffset] = 0; // filter none
    const ny = y / height;

    for (let x = 0; x < width; x++) {
      const nx = x / width;
      const colOffset = rowOffset + 1 + x * 3;

      // Deep dark navy blue ambient background with cyan/violet neural energy glows
      const distCenter = Math.hypot(nx - 0.65, ny - 0.45);
      const glow = Math.exp(-distCenter * 2.8);

      const r = Math.min(255, Math.floor(5 + glow * 55 + Math.sin(nx * 12) * 8));
      const g = Math.min(255, Math.floor(12 + glow * 95 + Math.cos(ny * 10) * 12));
      const b = Math.min(255, Math.floor(25 + glow * 180 + Math.sin((nx + ny) * 8) * 18));

      raw[colOffset] = r;
      raw[colOffset + 1] = g;
      raw[colOffset + 2] = b;
    }
  }

  const idatData = zlib.deflateSync(raw);
  const idatChunk = makeChunk('IDAT', idatData);
  const iendChunk = makeChunk('IEND', Buffer.alloc(0));

  return Buffer.concat([sig, ihdrChunk, idatChunk, iendChunk]);
}

const dir = path.resolve(process.cwd(), 'public/manus-storage');
fs.mkdirSync(dir, { recursive: true });

const png = createPng(1280, 720);
fs.writeFileSync(path.join(dir, 'neuroadapt-network_b8e4d331.png'), png);
console.log('Generated neuroadapt-network_b8e4d331.png successfully');
