// 本地算图基准：node scripts/bench/bench.js [tag]
// 输出各阶段耗时、施工图体积、色数，以及与原图对比的质量指标（格级 ΔE2000、L 通道 SSIM）
const fs = require('fs')
const path = require('path')
const ENGINE = path.join(__dirname, '../../functions/memes/fuseBeadLocal')
const { processFuseBeadImage, renderGridThumbnail } = require(ENGINE)
const { decodeImage } = require(path.join(ENGINE, 'decode'))
const { rgbToLab, deltaE2000 } = require(path.join(ENGINE, 'color'))

const tag = process.argv[2] || 'run'
const only = process.argv[3]
const IMG = path.join(__dirname, 'img')
const OUT = path.join(__dirname, 'out', tag)
fs.mkdirSync(OUT, { recursive: true })

const CASES = [
  { name: 'cartoon52', img: 'cartoon.png', p: { render_style: 'cartoon', grid_width: 52, grid_height: 52, max_colors: 16 } },
  { name: 'cartoon52bg', img: 'cartoon.png', p: { render_style: 'cartoon', grid_width: 52, grid_height: 52, max_colors: 16, remove_background: true } },
  { name: 'face78', img: 'p64.jpg', p: { render_style: 'realistic', grid_width: 78, grid_height: 78, max_colors: 24 } },
  { name: 'face78c', img: 'p64.jpg', p: { render_style: 'cartoon', grid_width: 78, grid_height: 78, max_colors: 24 } },
  { name: 'dog78', img: 'p237.jpg', p: { render_style: 'realistic', grid_width: 78, grid_height: 78, max_colors: 24 } },
  { name: 'pug104', img: 'p1025.jpg', p: { render_style: 'realistic', grid_width: 104, grid_height: 104, max_colors: 32 } },
  { name: 'pup52bg', img: 'p1062.jpg', p: { render_style: 'cartoon', grid_width: 52, grid_height: 52, max_colors: 20, remove_background: true } },
  { name: 'land104', img: 'p433.jpg', p: { render_style: 'realistic', grid_width: 104, grid_height: 104, max_colors: 40 } }
]

/** 原图按网格区域平均到 cellsW×cellsH，作为“理想格色”参照 */
function sourceCells(img, W, H) {
  const out = new Float32Array(W * H * 3)
  for (let cy = 0; cy < H; cy++) {
    const y0 = Math.floor((cy * img.height) / H)
    const y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * img.height) / H))
    for (let cx = 0; cx < W; cx++) {
      const x0 = Math.floor((cx * img.width) / W)
      const x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * img.width) / W))
      let r = 0, g = 0, b = 0, n = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const o = (y * img.width + x) * 4
          r += img.data[o]; g += img.data[o + 1]; b += img.data[o + 2]; n++
        }
      }
      const o = (cy * W + cx) * 3
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n
    }
  }
  return out
}

function ssimL(a, b, W, H) {
  const win = 7
  let total = 0, count = 0
  const C1 = (0.01 * 100) ** 2, C2 = (0.03 * 100) ** 2
  for (let y = 0; y + win <= H; y += 2) {
    for (let x = 0; x + win <= W; x += 2) {
      let ma = 0, mb = 0
      for (let j = 0; j < win; j++) for (let i = 0; i < win; i++) { const k = (y + j) * W + x + i; ma += a[k]; mb += b[k] }
      const n = win * win
      ma /= n; mb /= n
      let va = 0, vb = 0, cov = 0
      for (let j = 0; j < win; j++) for (let i = 0; i < win; i++) {
        const k = (y + j) * W + x + i
        va += (a[k] - ma) ** 2; vb += (b[k] - mb) ** 2; cov += (a[k] - ma) * (b[k] - mb)
      }
      va /= n - 1; vb /= n - 1; cov /= n - 1
      total += ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2))
      count++
    }
  }
  return count ? total / count : 0
}

function quality(img, gridData) {
  const W = gridData.cellsW, H = gridData.cellsH
  const src = sourceCells(img, W, H)
  let de = 0, n = 0
  const la = new Float32Array(W * H), lb = new Float32Array(W * H)
  for (let i = 0; i < W * H; i++) {
    const s = rgbToLab(src[i * 3], src[i * 3 + 1], src[i * 3 + 2])
    la[i] = s.L
    const li = gridData.labels[i]
    if (li < 0) { lb[i] = s.L; continue }
    const c = gridData.palette[li].rgb
    const p = rgbToLab(c.r, c.g, c.b)
    lb[i] = p.L
    de += deltaE2000(s, p); n++
  }
  return { srcDE: n ? de / n : 0, ssim: ssimL(la, lb, W, H), cells: n }
}

const rows = []
for (const c of CASES) {
  if (only && !c.name.startsWith(only)) continue
  const buf = fs.readFileSync(path.join(IMG, c.img))
  const t0 = Date.now()
  const res = processFuseBeadImage(buf, Object.assign({ palette_catalog: 'mard-221', draw_codes: true }, c.p))
  const wall = Date.now() - t0
  const q = quality(decodeImage(buf), res.gridData)
  fs.writeFileSync(path.join(OUT, c.name + '-thumb.png'), renderGridThumbnail(res.gridData, 416))
  fs.writeFileSync(path.join(OUT, c.name + '-sheet.png'), res.sheetPng)
  const t = res.meta.timings_ms
  rows.push({
    case: c.name,
    wall_ms: wall,
    decode: t.decode_segment, grid: t.grid, quant: t.quantize, render: t.render_png,
    sheet_kb: Math.round(res.sheetPng.length / 1024),
    colors: res.meta.color_count,
    engDE: res.meta.mean_delta_e,
    srcDE: +q.srcDE.toFixed(2),
    ssim: +q.ssim.toFixed(3),
    cells: q.cells
  })
  console.error('done', c.name, wall + 'ms')
}
console.table(rows)
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(rows, null, 2))
