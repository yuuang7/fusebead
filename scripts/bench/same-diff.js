// 同色/分色指标：node same-diff.js [merge_delta_e...]
// 误拆：相邻格原图 ΔE≤2 却不同色号；误并：相邻格原图 ΔE≥6 却同一色号
const fs = require('fs')
const path = require('path')
const ENGINE = path.join(__dirname, '../../functions/memes/fuseBeadLocal')
const BASE = path.join(__dirname, 'engine-baseline')
const { decodeImage } = require(path.join(ENGINE, 'decode'))
const { rgbToLab, deltaE2000 } = require(path.join(ENGINE, 'color'))

const CASES = [
  ['p64.jpg', 'realistic', 78, 24],
  ['p64.jpg', 'cartoon', 78, 24],
  ['p433.jpg', 'realistic', 78, 24],
  ['p237.jpg', 'realistic', 78, 24],
  ['p1025.jpg', 'realistic', 78, 32],
  ['cartoon.png', 'cartoon', 52, 16]
]

function sourceLab(img, W, H) {
  const lab = []
  for (let cy = 0; cy < H; cy++) {
    const y0 = Math.floor((cy * img.height) / H)
    const y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * img.height) / H))
    for (let cx = 0; cx < W; cx++) {
      const x0 = Math.floor((cx * img.width) / W)
      const x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * img.width) / W))
      let r = 0, g = 0, b = 0, n = 0
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const o = (y * img.width + x) * 4
        r += img.data[o]; g += img.data[o + 1]; b += img.data[o + 2]; n++
      }
      lab.push(rgbToLab(r / n, g / n, b / n))
    }
  }
  return lab
}

function measure(engine, buf, img, p) {
  const out = require(engine).processFuseBeadImage(buf, p)
  const { cellsW: W, cellsH: H, labels, palette } = out.gridData
  const src = sourceLab(img, W, H)
  const pal = palette.map((c) => rgbToLab(c.rgb.r, c.rgb.g, c.rgb.b))
  let sameN = 0, sameSplit = 0, diffN = 0, diffMerge = 0, err = 0, n = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x
    if (labels[i] < 0) continue
    err += deltaE2000(src[i], pal[labels[i]]); n++
    for (const j of [x + 1 < W ? i + 1 : -1, y + 1 < H ? i + W : -1]) {
      if (j < 0 || labels[j] < 0) continue
      const d = deltaE2000(src[i], src[j])
      if (d <= 2) { sameN++; if (labels[i] !== labels[j]) sameSplit++ }
      if (d >= 6) { diffN++; if (labels[i] === labels[j]) diffMerge++ }
    }
  }
  return {
    split: (100 * sameSplit / Math.max(1, sameN)).toFixed(1) + '%',
    merge: (100 * diffMerge / Math.max(1, diffN)).toFixed(1) + '%',
    de: (err / n).toFixed(2),
    colors: palette.length,
    ms: out.meta.timings_ms.quantize
  }
}

const merges = process.argv.slice(2).map(Number)
const log = console.log
console.log = () => {}
const rows = []
for (const [img, style, g, k] of CASES) {
  const buf = fs.readFileSync(path.join(__dirname, 'img', img))
  const im = decodeImage(buf)
  const p = { render_style: style, grid_width: g, grid_height: g, max_colors: k }
  const base = measure(BASE, buf, im, Object.assign({ merge_delta_e: 5 }, p))
  const row = { case: style.slice(0, 4) + ' ' + img, 'base 误拆/误并/ΔE': [base.split, base.merge, base.de].join(' / ') }
  for (const m of merges.length ? merges : [3, 5]) {
    const r = measure(ENGINE, buf, im, Object.assign({ merge_delta_e: m }, p))
    row['新 T=' + m] = [r.split, r.merge, r.de].join(' / ') + ' (' + r.colors + '色 ' + r.ms + 'ms)'
  }
  rows.push(row)
}
console.log = log
console.table(rows)
