// 两豆交错演示：node scripts/bench/mix-demo.js [图片] [格数]
// 输出 out/mix-demo.png：原图 | 单豆最近 | 两豆交错（近看）| 两豆交错（远看，模糊模拟）
// 只在单豆误差大的格子用交错：1:1 棋盘格，1:3 为 2×2 中放一颗
// 演示用，不限色数，引擎未接入
const fs = require('fs')
const path = require('path')
const { PNG } = require('../../functions/memes/node_modules/pngjs')

const ENGINE = path.join(__dirname, '../../functions/memes/fuseBeadLocal')
const { loadCatalog } = require(path.join(ENGINE, 'paletteCatalog'))
const { rgbToLab, deltaE2000, srgbToLinear, linearToSrgb } = require(path.join(ENGINE, 'color'))
const { decodeImage } = require(path.join(ENGINE, 'decode'))

const file = process.argv[2] || 'cat-sad.jpg'
const GRID = Number(process.argv[3] || 78)
const P = 5
const img = decodeImage(fs.readFileSync(path.join(__dirname, 'img', file)))
const long = Math.max(img.width, img.height)
const W = Math.round((GRID * img.width) / long)
const H = Math.round((GRID * img.height) / long)

const beads = loadCatalog('mard-221').colors.map((c) => {
  const rgb = [c.rgb.r != null ? c.rgb.r : c.rgb[0], c.rgb.g != null ? c.rgb.g : c.rgb[1], c.rgb.b != null ? c.rgb.b : c.rgb[2]]
  return { rgb, lab: c.lab, lin: rgb.map(srgbToLinear) }
})
const labOfLin = (c) => rgbToLab(linearToSrgb(c[0]), linearToSrgb(c[1]), linearToSrgb(c[2]))

const ref = []
for (let cy = 0; cy < H; cy++) {
  for (let cx = 0; cx < W; cx++) {
    const y0 = Math.floor((cy * img.height) / H)
    const y1 = Math.floor(((cy + 1) * img.height) / H)
    const x0 = Math.floor((cx * img.width) / W)
    const x1 = Math.floor(((cx + 1) * img.width) / W)
    const s = [0, 0, 0]
    let n = 0
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const o = (y * img.width + x) * 4
        for (let k = 0; k < 3; k++) s[k] += srgbToLinear(img.data[o + k])
        n++
      }
    }
    ref.push(labOfLin(s.map((v) => v / n)))
  }
}

const single = new Int32Array(W * H)
const mixed = new Int32Array(W * H)
let eSingle = 0
let eMix = 0
let mixedCells = 0
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x
    const ds = beads.map((b, j) => [deltaE2000(ref[i], b.lab), j]).sort((a, b) => a[0] - b[0])
    single[i] = ds[0][1]
    mixed[i] = ds[0][1]
    eSingle += ds[0][0]
    let best = ds[0][0]
    if (best > 4) {
      let pick = null
      const near = ds.slice(0, 14).map((d) => d[1])
      for (let a = 0; a < near.length; a++) {
        for (let b = 0; b < near.length; b++) {
          if (a === b) continue
          for (const t of [0.25, 0.5]) {
            const mix = [0, 1, 2].map((k) => beads[near[a]].lin[k] * (1 - t) + beads[near[b]].lin[k] * t)
            const d = deltaE2000(ref[i], labOfLin(mix))
            if (d < best - 2) {
              best = d
              pick = [near[a], near[b], t]
            }
          }
        }
      }
      if (pick) {
        const [a, b, t] = pick
        const useB = t === 0.5 ? (x + y) % 2 === 1 : x % 2 === 0 && y % 2 === 0
        mixed[i] = useB ? b : a
        mixedCells++
      }
    }
    eMix += best
  }
}

const TW = W * P
const TH = H * P
const sheet = new PNG({ width: TW * 4 + 5 * 4, height: TH + 8 })
sheet.data.fill(235)
for (let i = 3; i < sheet.data.length; i += 4) sheet.data[i] = 255
function put(ox, x, y, rgb) {
  const o = ((4 + y) * sheet.width + ox + x) * 4
  sheet.data[o] = rgb[0]
  sheet.data[o + 1] = rgb[1]
  sheet.data[o + 2] = rgb[2]
}
function cells(labels) {
  const out = new Float32Array(TW * TH * 3)
  for (let y = 0; y < TH; y++) {
    for (let x = 0; x < TW; x++) {
      const b = beads[labels[Math.floor(y / P) * W + Math.floor(x / P)]]
      for (let k = 0; k < 3; k++) out[(y * TW + x) * 3 + k] = b.lin[k]
    }
  }
  return out
}
function blur(lin, r) {
  const tmp = new Float32Array(lin.length)
  const out = new Float32Array(lin.length)
  for (let y = 0; y < TH; y++) {
    for (let x = 0; x < TW; x++) {
      for (let k = 0; k < 3; k++) {
        let s = 0
        let n = 0
        for (let d = -r; d <= r; d++) {
          const xx = Math.min(TW - 1, Math.max(0, x + d))
          s += lin[(y * TW + xx) * 3 + k]
          n++
        }
        tmp[(y * TW + x) * 3 + k] = s / n
      }
    }
  }
  for (let y = 0; y < TH; y++) {
    for (let x = 0; x < TW; x++) {
      for (let k = 0; k < 3; k++) {
        let s = 0
        let n = 0
        for (let d = -r; d <= r; d++) {
          const yy = Math.min(TH - 1, Math.max(0, y + d))
          s += tmp[(yy * TW + x) * 3 + k]
          n++
        }
        out[(y * TW + x) * 3 + k] = s / n
      }
    }
  }
  return out
}
function draw(panel, lin) {
  const ox = 4 + panel * (TW + 4)
  for (let y = 0; y < TH; y++) {
    for (let x = 0; x < TW; x++) {
      const o = (y * TW + x) * 3
      put(ox, x, y, [linearToSrgb(lin[o]), linearToSrgb(lin[o + 1]), linearToSrgb(lin[o + 2])])
    }
  }
}
for (let y = 0; y < TH; y++) {
  for (let x = 0; x < TW; x++) {
    const sx = Math.min(img.width - 1, Math.floor((x * img.width) / TW))
    const sy = Math.min(img.height - 1, Math.floor((y * img.height) / TH))
    const o = (sy * img.width + sx) * 4
    put(4, x, y, [img.data[o], img.data[o + 1], img.data[o + 2]])
  }
}
draw(1, cells(single))
const mixLin = cells(mixed)
draw(2, mixLin)
draw(3, blur(mixLin, P))
const out = path.join(__dirname, 'out', 'mix-demo.png')
fs.writeFileSync(out, PNG.sync.write(sheet))
const used = (labels) => new Set(labels).size
console.log(`单豆最近：平均色差 ${(eSingle / (W * H)).toFixed(2)}，${used(single)} 色`)
console.log(`两豆交错：平均色差 ${(eMix / (W * H)).toFixed(2)}，${used(mixed)} 色，交错格占 ${((100 * mixedCells) / (W * H)).toFixed(0)}%`)
console.log(out)
