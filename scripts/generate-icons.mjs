import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const outDir = resolve(import.meta.dirname, '..', 'public', 'icons');
mkdirSync(outDir, { recursive: true });

// Crisp geometric SVG logo: dark slate rounded tile + emerald/cyan audio waveform + QA check dot
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0F172A"/>
      <stop offset="100%" stop-color="#1E293B"/>
    </linearGradient>
    <linearGradient id="wave" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#38BDF8"/>
      <stop offset="100%" stop-color="#10B981"/>
    </linearGradient>
  </defs>
  <rect x="6" y="6" width="116" height="116" rx="26" fill="url(#bg)"/>
  <rect x="26" y="54" width="10" height="28" rx="5" fill="url(#wave)"/>
  <rect x="44" y="34" width="10" height="60" rx="5" fill="url(#wave)"/>
  <rect x="62" y="24" width="10" height="80" rx="5" fill="url(#wave)"/>
  <rect x="80" y="42" width="10" height="46" rx="5" fill="url(#wave)"/>
  <circle cx="96" cy="94" r="16" fill="#10B981"/>
  <path d="M89 94.5l4.5 4.5 9.5-10" fill="none" stroke="#0F172A" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;
writeFileSync(resolve(outDir, 'icon.svg'), svg);

// CRC32 table for PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function insideRoundedRect(x, y, rx, ry, rw, rh, r) {
  const cx = Math.max(rx + r, Math.min(x, rx + rw - r));
  const cy = Math.max(ry + r, Math.min(y, ry + rh - r));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const l2 = vx * vx + vy * vy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / l2));
  const dx = px - (x1 + t * vx);
  const dy = py - (y1 + t * vy);
  return Math.hypot(dx, dy);
}

// Evaluate icon color at normalized 0..128 coordinates
function sampleIcon(x, y) {
  if (!insideRoundedRect(x, y, 6, 6, 116, 116, 26)) {
    return [0, 0, 0, 0];
  }
  // Background gradient #0F172A -> #1E293B
  const tBg = Math.max(0, Math.min(1, (x + y) / 256));
  let r = 15 + (30 - 15) * tBg;
  let g = 23 + (41 - 23) * tBg;
  let b = 42 + (59 - 42) * tBg;

  // Waveform bars
  const bars = [
    [26, 54, 10, 28, 5],
    [44, 34, 10, 60, 5],
    [62, 24, 10, 80, 5],
    [80, 42, 10, 46, 5],
  ];
  for (const [bx, by, bw, bh, br] of bars) {
    if (insideRoundedRect(x, y, bx, by, bw, bh, br)) {
      const tw = Math.max(0, Math.min(1, (x - 26) / 64));
      r = 56 + (16 - 56) * tw;
      g = 189 + (185 - 189) * tw;
      b = 248 + (129 - 248) * tw;
    }
  }

  // Green QA badge circle at (96, 94) radius 16
  const dBadge = Math.hypot(x - 96, y - 94);
  if (dBadge <= 16) {
    r = 16;
    g = 185;
    b = 129;
    // Checkmark inside badge
    const d1 = distToSegment(x, y, 89, 94.5, 93.5, 99);
    const d2 = distToSegment(x, y, 93.5, 99, 103, 89);
    if (Math.min(d1, d2) <= 2.4) {
      r = 15;
      g = 23;
      b = 42;
    }
  }

  return [r, g, b, 255];
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = 4; // 4x4 supersampling for crisp anti-aliased edges
  const scale = 128 / size;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let sr = 0, sg = 0, sb = 0, sa = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = (px + (sx + 0.5) / ss) * scale;
          const y = (py + (sy + 0.5) / ss) * scale;
          const [r, g, b, a] = sampleIcon(x, y);
          sr += r * (a / 255);
          sg += g * (a / 255);
          sb += b * (a / 255);
          sa += a;
        }
      }
      const n = ss * ss;
      const alpha = sa / n;
      const idx = (py * size + px) * 4;
      if (alpha > 0) {
        const inv = 255 / alpha;
        rgba[idx] = Math.round(Math.min(255, (sr / n) * inv));
        rgba[idx + 1] = Math.round(Math.min(255, (sg / n) * inv));
        rgba[idx + 2] = Math.round(Math.min(255, (sb / n) * inv));
        rgba[idx + 3] = Math.round(Math.min(255, alpha));
      }
    }
  }
  return encodePng(size, size, rgba);
}

for (const size of [16, 32, 48, 128]) {
  writeFileSync(resolve(outDir, `icon-${size}.png`), renderIcon(size));
}
console.log('Generated SVG and 16/32/48/128px PNG icons in public/icons/');
