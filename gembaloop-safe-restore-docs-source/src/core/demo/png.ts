/**
 * Tiny dependency-free PNG encoder (stored / uncompressed deflate) used to generate
 * synthetic before/after pictures for the demo data. No real photos are shipped.
 */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const x of bytes) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export type Rgb = [number, number, number];

export function encodePng(width: number, height: number, pixel: (x: number, y: number) => Rgb): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 3));
  let p = 0;
  for (let y = 0; y < height; y++) {
    raw[p++] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      raw[p++] = r;
      raw[p++] = g;
      raw[p++] = b;
    }
  }
  // zlib stream of stored blocks (max 65535 bytes each)
  const blocks: Uint8Array[] = [new Uint8Array([0x78, 0x01])];
  for (let off = 0; off < raw.length; off += 65535) {
    const len = Math.min(65535, raw.length - off);
    const head = new Uint8Array(5);
    head[0] = off + len >= raw.length ? 1 : 0;
    head[1] = len & 0xff;
    head[2] = len >>> 8;
    head[3] = ~len & 0xff;
    head[4] = (~len >>> 8) & 0xff;
    blocks.push(head, raw.subarray(off, off + len));
  }
  const adler = new Uint8Array(4);
  new DataView(adler.buffer).setUint32(0, adler32(raw));
  blocks.push(adler);
  const idatLen = blocks.reduce((n, b) => n + b.length, 0);
  const idat = new Uint8Array(idatLen);
  let o = 0;
  for (const b of blocks) {
    idat.set(b, o);
    o += b.length;
  }
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))];
  const png = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
  o = 0;
  for (const b of parts) {
    png.set(b, o);
    o += b.length;
  }
  return png;
}

/** Schematic "shop floor" picture: `clutter` 0..1 controls how messy the scene looks. Deterministic for a given seed. */
export function floorScene(clutter: number, seed: number, width = 200, height = 150): Uint8Array {
  let s = seed >>> 0 || 1;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  const blobs = Array.from({ length: Math.round(clutter * 14) }, () => ({ x: rnd() * width, y: height * 0.35 + rnd() * height * 0.6, r: 6 + rnd() * 14, c: [70 + rnd() * 90, 50 + rnd() * 60, 30 + rnd() * 50] as Rgb }));
  const stain = clutter > 0.5 ? { x: width * 0.3, y: height * 0.75, r: 26 } : null;
  return encodePng(width, height, (x, y) => {
    if (y < height * 0.3) return [38 + (x % 40 < 2 ? 14 : 0), 48, 46]; // wall with panel seams
    const lane = Math.abs(y - height * 0.55) < 3 || Math.abs(x - width * 0.72) < 3;
    let px: Rgb = lane ? [224, 186, 40] : [96 + ((x + y) % 7), 104 + ((x * 3 + y) % 5), 100];
    if (stain && (x - stain.x) ** 2 + ((y - stain.y) * 1.8) ** 2 < stain.r ** 2) px = [44, 40, 36];
    for (const b of blobs) if ((x - b.x) ** 2 + (y - b.y) ** 2 < b.r ** 2) px = [Math.round(b.c[0]), Math.round(b.c[1]), Math.round(b.c[2])];
    return px;
  });
}
