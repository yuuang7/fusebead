// 测试集并排对比：node scripts/bench/compare.js [变体名...]
// 输出 out/compare.png（每行一张测试图：原图 | 各变体）和 out/compare.json
// 参照色 = 原图每格在线性光下的面积平均。指标：
//   ΔE      每格豆色与参照色的 CIEDE2000 平均，越低越好
//   褪色    参照彩度 ≥10 的格子，豆色比原图少掉的彩度平均，越低越好
//   色相偏  参照与豆色彩度都 ≥10 的格子，色相角差平均（度），越低越好
//   边缘%   参照里相邻格色差 ≥12 的位置，豆色也分开的比例，越高越好
//   误拆%   参照里相邻格色差 ≤2 的位置，却被拆成两种豆的比例，越低越好
//   孤立%   与上下左右都不同色的格子比例（画面碎的程度），越低越好
//   放大%   相邻格豆的明度差比原图明度差大 12 以上的比例（过渡生硬、对比被放大），越低越好
const fs = require('fs')
const path = require('path')
const { PNG } = require('../../functions/memes/node_modules/pngjs')

const ENGINE = path.join(__dirname, '../../functions/memes/fuseBeadLocal')
const { fromApiParams } = require(path.join(ENGINE, 'processOptions'))
const { extractSubject } = require(path.join(ENGINE, 'segmentation'))
const quantize = require(path.join(ENGINE, 'quantize'))
const { loadCatalog } = require(path.join(ENGINE, 'paletteCatalog'))
const { rgbToLab, deltaE2000, srgbToLinear, linearToSrgb } = require(path.join(ENGINE, 'color'))
const { decodeImage } = require(path.join(ENGINE, 'decode'))
const { renderGridThumbnail } = require(ENGINE)

const VARIANTS = {
  当前: {},
  旧默认: { linear_average: false, prequant: true },
  不用线性光: { linear_average: false },
  开预聚类: { prequant: true }
}

const CASES = (
  process.env.CASES ||
  'synthetic.png,cat-sad.jpg,cartoon.png,p64.jpg,p237.jpg,p433.jpg,p1005.jpg,p1025.jpg,p1027.jpg,p1062.jpg,p338.jpg,p91.jpg'
).split(',')
const GRID = Number(process.env.GRID || 78)
const TILE = Number(process.env.TILE || 200)
const GAP = 4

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

function chroma(l) {
  return Math.hypot(l.a, l.b)
}

function hueDiff(p, q) {
  let d = Math.abs(Math.atan2(p.b, p.a) - Math.atan2(q.b, q.a)) * (180 / Math.PI)
  if (d > 180) d = 360 - d
  return d
}

function measure(ref, labels, palLab, W, H) {
  let de = 0
  let n = 0
  let fade = 0
  let fadeN = 0
  let hue = 0
  let hueN = 0
  let edgeN = 0
  let edgeKept = 0
  let flatN = 0
  let flatSplit = 0
  let lonely = 0
  let pairN = 0
  let harsh = 0
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      const li = labels[i]
      if (li < 0) continue
      const s = ref[i]
      const p = palLab[li]
      de += deltaE2000(s, p)
      n++
      const cs = chroma(s)
      const cp = chroma(p)
      if (cs >= 10) {
        fade += Math.max(0, cs - cp)
        fadeN++
        if (cp >= 10) {
          hue += hueDiff(s, p)
          hueN++
        }
      }
      for (const j of [x + 1 < W ? i + 1 : -1, y + 1 < H ? i + W : -1]) {
        if (j < 0 || labels[j] < 0) continue
        const d = deltaE2000(s, ref[j])
        pairN++
        if (Math.abs(p.L - palLab[labels[j]].L) >= Math.abs(s.L - ref[j].L) + 12) harsh++
        if (d >= 12) {
          edgeN++
          if (labels[j] !== li) edgeKept++
        }
        if (d <= 2) {
          flatN++
          if (labels[j] !== li) flatSplit++
        }
      }
      let same = false
      let any = false
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
        const lj = labels[ny * W + nx]
        if (lj < 0) continue
        any = true
        if (lj === li) same = true
      }
      if (any && !same) lonely++
    }
  }
  return {
    de: de / Math.max(1, n),
    fade: fade / Math.max(1, fadeN),
    hue: hue / Math.max(1, hueN),
    edge: (100 * edgeKept) / Math.max(1, edgeN),
    split: (100 * flatSplit) / Math.max(1, flatN),
    lonely: (100 * lonely) / Math.max(1, n),
    harsh: (100 * harsh) / Math.max(1, pairN)
  }
}

const KEYS = ['de', 'fade', 'hue', 'edge', 'split', 'lonely', 'harsh']
const LABELS = { de: 'ΔE', fade: '褪色', hue: '色相偏', edge: '边缘%', split: '误拆%', lonely: '孤立%', harsh: '放大%' }

function blit(sheet, img, ox, oy) {
  const s = Math.max(img.width, img.height) / TILE
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const sx = Math.floor(x * s)
      const sy = Math.floor(y * s)
      if (sx >= img.width || sy >= img.height) continue
      const i = (sy * img.width + sx) * 4
      const o = ((oy + y) * sheet.width + ox + x) * 4
      for (let c = 0; c < 3; c++) sheet.data[o + c] = img.data[i + c]
    }
  }
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(VARIANTS)
for (const n of names) if (!VARIANTS[n]) throw new Error('没有这个变体：' + n)

const log = console.log
console.log = () => {}
const sheet = new PNG({ width: (names.length + 1) * (TILE + GAP) + GAP, height: CASES.length * (TILE + GAP) + GAP })
sheet.data.fill(235)
const sums = names.map(() => Object.fromEntries(KEYS.map((k) => [k, 0])))
const times = names.map(() => 0)
const perCase = []

CASES.forEach((file, r) => {
  const buf = fs.readFileSync(path.join(__dirname, 'img', file))
  const img = decodeImage(buf)
  const long = Math.max(img.width, img.height)
  const W = Math.round((GRID * img.width) / long)
  const H = Math.round((GRID * img.height) / long)
  const style = /cartoon/.test(file) ? 'cartoon' : 'realistic'
  const ref = referenceLab(img, W, H)
  blit(sheet, img, GAP, GAP + r * (TILE + GAP))
  const row = { 图: file }
  names.forEach((name, ci) => {
    const t0 = Date.now()
    const opts = fromApiParams({ render_style: style, grid_width: W, grid_height: H, max_colors: 24, merge_delta_e: 3 })
    if (style === 'realistic') opts.region_flatten = false
    Object.assign(opts, VARIANTS[name])
    const catalog = loadCatalog(opts.palette_catalog)
    const q = quantize.quantizeCells(quantize.buildCellGrid(extractSubject(buf, opts), opts), catalog, opts)
    times[ci] += Date.now() - t0
    const m = measure(ref, q.labels, q.palette.map((c) => c.lab), W, H)
    for (const k of KEYS) sums[ci][k] += m[k]
    row[name] = KEYS.map((k) => m[k].toFixed(1)).join('/')
    const thumb = renderGridThumbnail({ cellsW: q.cellsW, cellsH: q.cellsH, labels: q.labels, palette: q.palette }, TILE)
    blit(sheet, PNG.sync.read(thumb), GAP + (ci + 1) * (TILE + GAP), GAP + r * (TILE + GAP))
  })
  perCase.push(row)
})

for (let i = 3; i < sheet.data.length; i += 4) sheet.data[i] = 255
const outPng = path.join(__dirname, 'out', process.env.OUT || 'compare.png')
fs.mkdirSync(path.dirname(outPng), { recursive: true })
fs.writeFileSync(outPng, PNG.sync.write(sheet))
console.log = log

const avg = names.map((name, ci) => {
  const o = { 变体: name }
  for (const k of KEYS) o[LABELS[k]] = +(sums[ci][k] / CASES.length).toFixed(2)
  o['耗时ms'] = Math.round(times[ci] / CASES.length)
  return o
})
log('每格：' + KEYS.map((k) => LABELS[k]).join(' / '))
console.table(perCase)
log('平均（边缘% 越高越好，其余越低越好）')
console.table(avg)
fs.writeFileSync(outPng.replace(/\.png$/, '.json'), JSON.stringify({ perCase, avg }, null, 2))
log(outPng)
