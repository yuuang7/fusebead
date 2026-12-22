// 色卡空档分析：node scripts/bench/gap.js
// 1) 各色卡的「单豆下限」：每格取最近一颗豆的平均色差
// 2) 「两豆混合下限」：每格允许两颗豆按 1:1 / 1:3 交错（线性光混合，远看的效果）
// 3) MARD 221 下覆盖最差的格子落在哪类颜色（按明度、彩度、色相分桶）
const fs = require('fs')
const path = require('path')

const ENGINE = path.join(__dirname, '../../functions/memes/fuseBeadLocal')
const { loadCatalog } = require(path.join(ENGINE, 'paletteCatalog'))
const { rgbToLab, deltaE2000, srgbToLinear, linearToSrgb } = require(path.join(ENGINE, 'color'))
const { decodeImage } = require(path.join(ENGINE, 'decode'))

const CASES = (
  process.env.CASES ||
  'cat-sad.jpg,cartoon.png,p64.jpg,p237.jpg,p433.jpg,p1005.jpg,p1025.jpg,p1027.jpg,p1062.jpg,p338.jpg,p91.jpg'
).split(',')
const CATALOGS = ['mard-221', 'mard-291', 'coco-291', 'artkal-m221']
const GRID = 78

function referenceRgbLin(img, W, H) {
  const out = []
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
      out.push([r / n, g / n, b / n])
    }
  }
  return out
}

const labOfLin = (c) => rgbToLab(linearToSrgb(c[0]), linearToSrgb(c[1]), linearToSrgb(c[2]))

const cells = []
for (const file of CASES) {
  const img = decodeImage(fs.readFileSync(path.join(__dirname, 'img', file)))
  const long = Math.max(img.width, img.height)
  const W = Math.round((GRID * img.width) / long)
  const H = Math.round((GRID * img.height) / long)
  for (const c of referenceRgbLin(img, W, H)) cells.push({ file, lin: c, lab: labOfLin(c) })
}
// 抽样，混合下限计算量大
const step = Math.max(1, Math.floor(cells.length / 6000))
const sample = cells.filter((_, i) => i % step === 0)

const summary = []
for (const cid of CATALOGS) {
  const catalog = loadCatalog(cid)
  const beads = catalog.colors.map((c) => ({
    code: c.code,
    lab: c.lab,
    lin: [srgbToLinear(c.rgb.r != null ? c.rgb.r : c.rgb[0]), srgbToLinear(c.rgb.g != null ? c.rgb.g : c.rgb[1]), srgbToLinear(c.rgb.b != null ? c.rgb.b : c.rgb[2])]
  }))
  let single = 0
  let mixed = 0
  const worst = []
  for (const cell of sample) {
    const ds = beads.map((b, j) => [deltaE2000(cell.lab, b.lab), j]).sort((a, b) => a[0] - b[0])
    single += ds[0][0]
    let best = ds[0][0]
    const near = ds.slice(0, 14).map((d) => beads[d[1]])
    for (let a = 0; a < near.length; a++) {
      for (let b = a + 1; b < near.length; b++) {
        for (const t of [0.25, 0.5, 0.75]) {
          const mix = [0, 1, 2].map((k) => near[a].lin[k] * (1 - t) + near[b].lin[k] * t)
          const d = deltaE2000(cell.lab, labOfLin(mix))
          if (d < best) best = d
        }
      }
    }
    mixed += best
    if (cid === 'mard-221') worst.push({ cell, d: ds[0][0], code: beads[ds[0][1]].code })
  }
  summary.push({ 色卡: cid, 色数: beads.length, 单豆下限: +(single / sample.length).toFixed(2), 两豆混合下限: +(mixed / sample.length).toFixed(2) })
  if (cid === 'mard-221') {
    const buckets = new Map()
    for (const w of worst) {
      const { L, a, b } = w.cell.lab
      const C = Math.hypot(a, b)
      let h = (Math.atan2(b, a) * 180) / Math.PI
      if (h < 0) h += 360
      const lk = L < 30 ? '暗' : L < 60 ? '中' : L < 80 ? '亮' : '很亮'
      const ck = C < 6 ? '灰' : C < 15 ? '低彩' : C < 30 ? '中彩' : '高彩'
      const hk = C < 6 ? '' : h < 40 || h >= 340 ? '红' : h < 75 ? '橙棕' : h < 110 ? '黄' : h < 170 ? '绿' : h < 250 ? '青蓝' : '紫'
      const key = lk + ck + hk
      const o = buckets.get(key) || { 类别: key, 格数: 0, 色差和: 0, 超6: 0 }
      o.格数++
      o.色差和 += w.d
      if (w.d > 6) o.超6++
      buckets.set(key, o)
    }
    const rows = Array.from(buckets.values())
      .map((o) => ({ 类别: o.类别, 占比: +((100 * o.格数) / worst.length).toFixed(1), 平均色差: +(o.色差和 / o.格数).toFixed(1), '色差>6占比': +((100 * o.超6) / o.格数).toFixed(0) }))
      .filter((r) => r.占比 >= 1.5)
      .sort((x, y) => y.占比 * y.平均色差 - x.占比 * x.平均色差)
    console.log('MARD 221：各类颜色的覆盖情况（按 占比×色差 排序）')
    console.table(rows)
  }
}
console.log('各色卡下限（平均 CIEDE2000，越低越好）')
console.table(summary)
