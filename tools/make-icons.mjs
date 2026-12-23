// Writes icons/icon{16,32,48,128}.png: the c on its rounded square, in the plain
// tone the toolbar shows before today has any scored time. The shape and the
// colours come from ICON_C and ICON_TONES in lib/core.js, which the worker also
// draws the live toolbar icon from. Run with: node tools/make-icons.mjs
// No dependencies: shapes are drawn with 4x4 supersampling and encoded by hand.
// `--tone=goal` (or low, near) writes that tone instead, to icons/preview-*.png.

import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'icons');
mkdirSync(out, { recursive: true });

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const core = createContext({ Math, Date, Number, Object, String, Array });
runInContext(readFileSync(join(out, '..', 'lib', 'core.js'), 'utf8') + ';this.__i = { ICON_C, ICON_TONES };', core);
const { ICON_C, ICON_TONES } = core.__i;
const toneArg = (process.argv.find((a) => a.startsWith('--tone=')) || '').slice(7);
const tone = ICON_TONES[toneArg] ? toneArg : 'none';
const BG = hex(ICON_TONES[tone]), LETTER = hex(ICON_C.letter);

// Inside a rounded rectangle.
function inRound(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

// x and y run 0 to 1 across the icon; the shapes are in a 16-unit box.
function colourAt(x, y) {
  x *= 16; y *= 16;
  if (!inRound(x, y, 0, 0, 16, 16, ICON_C.corner)) return null;
  const { ring, open, stroke } = ICON_C, h = stroke / 2;
  const onRing = Math.abs(Math.hypot(x - ring.cx, y - ring.cy) - ring.r) <= h;
  const inGap = Math.abs(Math.atan2(y - ring.cy, x - ring.cx)) < open;
  return onRing && !inGap ? LETTER : BG;
}

function png(size) {
  const S = 4;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const c = colourAt((px + (sx + 0.5) / S) / size, (py + (sy + 0.5) / S) / size);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
      }
      const o = py * (size * 4 + 1) + 1 + px * 4;
      if (a) { raw[o] = Math.round(r / a); raw[o + 1] = Math.round(g / a); raw[o + 2] = Math.round(b / a); }
      raw[o + 3] = Math.round((255 * a) / (S * S));
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

let table;
function crc32(buf) {
  table ||= Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  let c = 0xffffffff;
  for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
  return c ^ 0xffffffff;
}

const name = (s) => (toneArg ? `preview-${tone}-${s}.png` : `icon${s}.png`);
for (const s of [16, 32, 48, 128]) writeFileSync(join(out, name(s)), png(s));
console.log(`wrote ${tone} icons 16, 32, 48, 128${toneArg ? ' (previews)' : ''}`);
