// 每个色号服务的格子在原图里的明暗/彩度分布：node scripts/bench/groups.js 图片
// 用来查「原图更亮的一组格子配到了更暗的豆」这类深浅颠倒
const fs = require('fs')
const path = require('path')

const ENGINE = path.join(__dirname, '../../functions/memes/fuseBeadLocal')
const { fromApiParams } = require(path.join(ENGINE, 'processOptions'))
const { extractSubject } = require(path.join(ENGINE, 'segmentation'))
const quantize = require(path.join(ENGINE, 'quantize'))
const { loadCatalog } = require(path.join(ENGINE, 'paletteCatalog'))
const { rgbToLab } = require(path.join(ENGINE, 'color'))
const { decodeImage } = require(path.join(ENGINE, 'decode'))

const file = process.argv[2] || 'cat-sad.jpg'
const buf = fs.readFileSync(path.join(__dirname, 'img', file))
const img = decodeImage(buf)
const long = Math.max(img.width, img.height)
const W = Math.round((78 * img.width) / long)
const H = Math.round((78 * img.height) / long)
const style = /cartoon/.test(file) ? 'cartoon' : 'realistic'
const log = console.log
console.log = () => {}
const opts = fromApiParams({ render_style: style, grid_width: W, grid_height: H, max_colors: 24, merge_delta_e: 3 })
if (style === 'realistic') opts.region_flatten = false
Object.assign(opts, JSON.parse(process.env.EXTRA || '{}'))
const grid = quantize.buildCellGrid(extractSubject(buf, opts), opts)
const q = quantize.quantizeCells(grid, loadCatalog(opts.palette_catalog), opts)
console.log = log

const groups = q.palette.map((p) => ({ code: p.code, bead: p.lab, Ls: [], Cs: [] }))
for (let i = 0; i < W * H; i++) {
  const li = q.labels[i]
  if (li < 0) continue
  const l = rgbToLab(grid.rgb[i * 3], grid.rgb[i * 3 + 1], grid.rgb[i * 3 + 2])
  groups[li].Ls.push(l.L)
  groups[li].Cs.push(Math.hypot(l.a, l.b))
}
const pct = (arr, p) => {
  const s = arr.slice().sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]
}
const rows = groups
  .filter((g) => g.Ls.length)
  .map((g) => ({
    色号: g.code,
    格数: g.Ls.length,
    豆L: +g.bead.L.toFixed(0),
    豆C: +Math.hypot(g.bead.a, g.bead.b).toFixed(0),
    原图L_10: +pct(g.Ls, 0.1).toFixed(0),
    原图L_中位: +pct(g.Ls, 0.5).toFixed(0),
    原图L_90: +pct(g.Ls, 0.9).toFixed(0),
    原图C_中位: +pct(g.Cs, 0.5).toFixed(0)
  }))
  .sort((a, b) => a.原图L_中位 - b.原图L_中位)
console.table(rows)
