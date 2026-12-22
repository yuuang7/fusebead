// 逐格追踪：node scripts/bench/probe.js 图片 x,y [x,y ...]
// 打印 原图参照色 → 引擎取到的格色 → 最终色号，定位颜色在哪一步跑偏
const fs = require('fs')
const path = require('path')

const ENGINE = path.join(__dirname, '../../functions/memes/fuseBeadLocal')
const { fromApiParams } = require(path.join(ENGINE, 'processOptions'))
const { extractSubject } = require(path.join(ENGINE, 'segmentation'))
const quantize = require(path.join(ENGINE, 'quantize'))
const { loadCatalog } = require(path.join(ENGINE, 'paletteCatalog'))
const { rgbToLab, deltaE2000, srgbToLinear, linearToSrgb } = require(path.join(ENGINE, 'color'))
const { decodeImage } = require(path.join(ENGINE, 'decode'))

const [file, ...pts] = process.argv.slice(2)
const buf = fs.readFileSync(path.join(__dirname, 'img', file))
const img = decodeImage(buf)
const GRID = Number(process.env.GRID || 78)
const long = Math.max(img.width, img.height)
const W = Math.round((GRID * img.width) / long)
const H = Math.round((GRID * img.height) / long)
const style = /cartoon/.test(file) ? 'cartoon' : 'realistic'

function refAt(cx, cy) {
  const y0 = Math.floor((cy * img.height) / H)
  const y1 = Math.floor(((cy + 1) * img.height) / H)
  const x0 = Math.floor((cx * img.width) / W)
  const x1 = Math.floor(((cx + 1) * img.width) / W)
  let r = 0
  let g = 0
  let b = 0
  let n = 0
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * img.width + x) * 4
      r += srgbToLinear(img.data[o])
      g += srgbToLinear(img.data[o + 1])
      b += srgbToLinear(img.data[o + 2])
      n++
    }
  }
  return [linearToSrgb(r / n), linearToSrgb(g / n), linearToSrgb(b / n)]
}

const fmt = (l) => `L${l.L.toFixed(0)} a${l.a.toFixed(0)} b${l.b.toFixed(0)}`
const log = console.log
console.log = () => {}
const opts = fromApiParams({ render_style: style, grid_width: W, grid_height: H, max_colors: 24, merge_delta_e: 3 })
if (style === 'realistic') opts.region_flatten = false
const subject = extractSubject(buf, opts)
const grid = quantize.buildCellGrid(subject, opts)
const q = quantize.quantizeCells(grid, loadCatalog(opts.palette_catalog), opts)
console.log = log
log('主体处理后与原图的平均差（RGB）：', (() => {
  let s = 0
  for (let i = 0; i < Math.min(subject.rgba.length, img.data.length); i += 4) s += Math.abs(subject.rgba[i] - img.data[i])
  return (s / (img.data.length / 4)).toFixed(1)
})(), ' 主体尺寸', subject.width, subject.height, ' 原图', img.width, img.height)
for (const p of pts) {
  const [x, y] = p.split(',').map(Number)
  const i = y * W + x
  const ref = refAt(x, y)
  const rl = rgbToLab(...ref)
  const gl = rgbToLab(grid.rgb[i * 3], grid.rgb[i * 3 + 1], grid.rgb[i * 3 + 2])
  const bead = q.palette[q.labels[i]]
  log(
    `(${x},${y}) 原图 rgb(${ref}) ${fmt(rl)}  →  格色 ${fmt(gl)}  →  ${bead.code} ${fmt(bead.lab)}  ΔE ${deltaE2000(rl, bead.lab).toFixed(1)}`
  )
}
