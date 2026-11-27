// 生成 1024x1024 应用图标源图（PNG），随后交给 `pnpm tauri icon` 生成全平台尺寸。
// 纯 Node 实现（zlib 编码 + 距离场抗锯齿），不引入任何图形依赖。
// 图形语义：一支"分叉的枝条"——主干向上分出两条支流，对应 Git 的分支与 Worktree。
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const SIZE = 1024;
const SS = 2; // 每像素 2x2 超采样，边缘更柔顺
const W = SIZE * SS;

// ---------- 基础数学 ----------
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mix = (a, b, t) => a + (b - a) * t;

function hexToRgb(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 圆角矩形有向距离：内部为负 */
function sdRoundRect(px, py, cx, cy, halfW, halfH, radius) {
  const qx = Math.abs(px - cx) - (halfW - radius);
  const qy = Math.abs(py - cy) - (halfH - radius);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - radius;
}

/** 线段（胶囊体）有向距离 */
function sdSegment(px, py, ax, ay, bx, by, halfWidth) {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;
  const len2 = abx * abx + aby * aby;
  const t = len2 === 0 ? 0 : clamp((apx * abx + apy * aby) / len2, 0, 1);
  return Math.hypot(apx - abx * t, apy - aby * t) - halfWidth;
}

function sdCircle(px, py, cx, cy, radius) {
  return Math.hypot(px - cx, py - cy) - radius;
}

/** 距离 -> 覆盖率 */
const coverage = (d) => clamp(0.5 - d / (1.6 * SS), 0, 1);

// ---------- 图形定义 ----------
const BG_TOP = hexToRgb("#66998B");
const BG_BOTTOM = hexToRgb("#3C6A5E");
const INK = [255, 255, 255];
const ACCENT = hexToRgb("#D7E8DF");

const LINE_HALF = 30; // 线宽 60
const DOT_R = 66;

// 主干：底部节点 → 分叉点
const TRUNK = [512, 812, 512, 536];
// 两条支流：分叉点 → 左上 / 右上节点
const ARM_LEFT = [512, 536, 342, 320];
const ARM_RIGHT = [512, 536, 682, 320];

function shade(x, y) {
  // 背景：竖向渐变 + 极轻微的左上高光
  const g = clamp(y / SIZE, 0, 1);
  let [r, gg, b] = BG_TOP.map((c, i) => mix(c, BG_BOTTOM[i], g));
  const glow = smoothstep(760, 0, Math.hypot(x - 300, y - 240)) * 0.12;
  r = mix(r, 255, glow);
  gg = mix(gg, 255, glow);
  b = mix(b, 255, glow);

  // 外层圆角遮罩（留出图标呼吸边距）
  const body = sdRoundRect(x, y, 512, 512, 452, 452, 196);
  const bodyCoverage = coverage(body);
  if (bodyCoverage <= 0) return [0, 0, 0, 0];

  // 枝干
  const lines = Math.min(
    sdSegment(x, y, ...TRUNK, LINE_HALF),
    sdSegment(x, y, ...ARM_LEFT, LINE_HALF),
    sdSegment(x, y, ...ARM_RIGHT, LINE_HALF)
  );
  const lineCoverage = coverage(lines);

  // 三个节点：底、分叉、两个端点中的主角（左上）
  const dots = Math.min(
    sdCircle(x, y, TRUNK[0], TRUNK[1], DOT_R),
    sdCircle(x, y, ARM_LEFT[2], ARM_LEFT[3], DOT_R * 0.82),
    sdCircle(x, y, ARM_RIGHT[2], ARM_RIGHT[3], DOT_R * 0.82)
  );
  const dotCoverage = coverage(dots);

  // 分叉点用主色点缀，暗示"当前分支"
  const junction = coverage(sdCircle(x, y, 512, 536, 40));

  let outR = r;
  let outG = gg;
  let outB = b;
  const blend = (color, cover) => {
    outR = mix(outR, color[0], cover);
    outG = mix(outG, color[1], cover);
    outB = mix(outB, color[2], cover);
  };
  blend(ACCENT, lineCoverage * 0.55);
  blend(INK, dotCoverage);
  blend(ACCENT, junction);

  return [Math.round(outR), Math.round(outG), Math.round(outB), Math.round(bodyCoverage * 255)];
}

// ---------- 渲染 ----------
const pixels = Buffer.alloc(SIZE * SIZE * 4);
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const px = x + (sx + 0.5) / SS;
        const py = y + (sy + 0.5) / SS;
        const [cr, cg, cb, ca] = shade(px, py);
        const alpha = ca / 255;
        r += cr * alpha;
        g += cg * alpha;
        b += cb * alpha;
        a += ca;
      }
    }
    const samples = SS * SS;
    const alphaSum = a / samples;
    const idx = (y * SIZE + x) * 4;
    if (a <= 0) {
      pixels[idx] = 0;
      pixels[idx + 1] = 0;
      pixels[idx + 2] = 0;
      pixels[idx + 3] = 0;
    } else {
      // 反预乘：r/g/b 是 sum(color * alpha)，除以 alpha 总和还原颜色
      const scale = 255 / a;
      pixels[idx] = clamp(Math.round(r * scale), 0, 255);
      pixels[idx + 1] = clamp(Math.round(g * scale), 0, 255);
      pixels[idx + 2] = clamp(Math.round(b * scale), 0, 255);
      pixels[idx + 3] = Math.round(alphaSum);
    }
  }
}

// ---------- PNG 编码 ----------
const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([length, typeBuf, data, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

// 每行前置一个 filter byte (0 = None)
const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0;
  pixels.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const target = process.argv[2] ?? "scripts/app-icon.png";
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, png);
console.log(`icon written: ${target} (${(png.length / 1024).toFixed(1)} KB)`);
