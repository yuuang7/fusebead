// 误差拆解：node scripts/bench/bounds.js
// 色卡下限 = 每格取 221 色里最近的豆（不限色数）
// 选色后   = 限 24 色（贪心覆盖），每格取色板里最近的豆，不做平滑
// 成品     = 当前完整流程
// 三者差值分别对应：色卡空档、色数限制、后处理（平滑/合并/去小块）各自造成的损失
const fs = require('fs')
const path = require('path')

const ENGINE = path.join(__dirname, '../../functions/memes/fuseBeadLocal')
const { fromApiParams } = require(path.join(ENGINE, 'processOptions'))
const { extractSubject } = require(path.join(ENGINE, 'segmentation'))
const quantize = require(path.join(ENGINE, 'quantize'))
const { loadCatalog } = require(path.join(ENGINE, 'paletteCatalog'))
const { rgbToLab, deltaE2000, srgbToLinear, linearToSrgb } = require(path.join(ENGINE, 'color'))
const { decodeImage } = require(path.join(ENGINE, 'decode'))

const CASES = (
  process.env.CASES ||
  'synthetic.png,cat-sad.jpg,cartoon.png,p64.jpg,p237.jpg,p433.jpg,p1005.jpg,p1025.jpg,p1027.jpg,p1062.jpg,p338.jpg,p91.jpg'
).split(',')
const GRID = 78
const K = 24

function referenceLab(img, W, H) {
  const lab = []
  for (let cy = 0; cy < H; cy++) {
    const y0 = Math.floor((cy * img.height) / H)
    const y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * img.height) / H))
    for (let cx = 0; cx < W; cx++) {
      const x0 = Math.floor((cx * img.width) / W)
      const x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * img.width) / W))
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
      lab.push(rgbToLab(linearToSrgb(r / n), linearToSrgb(g / n), linearToSrgb(b / n)))
    }
  }
  return lab
}

function greedyPalette(dist, n, m, k) {
  const best = new Float64Array(n).fill(Infinity)
  const chosen = []
  for (let r = 0; r < k; r++) {
    let bj = -1
    let br = -1
    for (let j = 0; j < m; j++) {
      if (chosen.includes(j)) continue
      let red = 0
      for (let i = 0; i < n; i++) {
        const d = dist[i * m + j]
        if (d < best[i]) red += best[i] - d
      }
      if (red > br) {
        br = red
        bj = j
      }
    }
    chosen.push(bj)
    for (let i = 0; i < n; i++) best[i] = Math.min(best[i], dist[i * m + bj])
  }
  // 局部交换几轮
  for (let sweep = 0; sweep < 3; sweep++) {
    let improved = false
    for (let s = 0; s < chosen.length; s++) {
      const others = chosen.filter((_, t) => t !== s)
      const base = new Float64Array(n).fill(Infinity)
      for (const j of others) for (let i = 0; i < n; i++) base[i] = Math.min(base[i], dist[i * m + j])
      let cur = 0
      for (let i = 0; i < n; i++) cur += Math.min(base[i], dist[i * m + chosen[s]])
      for (let j = 0; j < m; j++) {
        if (chosen.includes(j)) continue
        let t = 0
        for (let i = 0; i < n && t < cur; i++) t += Math.min(base[i], dist[i * m + j])
        if (t < cur - 1e-6) {
          cur = t
          chosen[s] = j
          improved = true
        }
      }
    }
    if (!improved) break
  }
  let sum = 0
  for (let i = 0; i < n; i++) {
    let b = Infinity
    for (const j of chosen) b = Math.min(b, dist[i * m + j])
    sum += b
  }
  return sum / n
}

const log = console.log
console.log = () => {}
const rows = []
for (const file of CASES) {
  const buf = fs.readFileSync(path.join(__dirname, 'img', file))
  const img = decodeImage(buf)
  const long = Math.max(img.width, img.height)
  const W = Math.round((GRID * img.width) / long)
  const H = Math.round((GRID * img.height) / long)
  const style = /cartoon/.test(file) ? 'cartoon' : 'realistic'
  const ref = referenceLab(img, W, H)
  const opts = fromApiParams({ render_style: style, grid_width: W, grid_height: H, max_colors: K, merge_delta_e: 3 })
  if (style === 'realistic') opts.region_flatten = false
  const catalog = loadCatalog(opts.palette_catalog)
  const cat = catalog.colors.map((c) => c.lab)
  const n = ref.length
  const m = cat.length
  const dist = new Float32Array(n * m)
  let bound = 0
  for (let i = 0; i < n; i++) {
    let b = Infinity
    for (let j = 0; j < m; j++) {
      const d = deltaE2000(ref[i], cat[j])
      dist[i * m + j] = d
      if (d < b) b = d
    }
    bound += b
  }
  bound /= n
  const sel = greedyPalette(dist, n, m, K)
  const q = quantize.quantizeCells(quantize.buildCellGrid(extractSubject(buf, opts), opts), catalog, opts)
  const pal = q.palette.map((c) => c.lab)
  let fin = 0
  let fn = 0
  for (let i = 0; i < n; i++) {
    if (q.labels[i] < 0) continue
    fin += deltaE2000(ref[i], pal[q.labels[i]])
    fn++
  }
  fin /= fn
  rows.push({ 图: file, 色卡下限: +bound.toFixed(2), 选24色后: +sel.toFixed(2), 成品: +fin.toFixed(2) })
}
console.log = log
const avg = { 图: '平均' }
for (const k of ['色卡下限', '选24色后', '成品']) avg[k] = +(rows.reduce((s, r) => s + r[k], 0) / rows.length).toFixed(2)
rows.push(avg)
console.table(rows)
