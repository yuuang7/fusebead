// node scripts/bench/balanced-quality.test.js
const assert = require('node:assert/strict')
const { quantizeCells } = require('../../functions/memes/fuseBeadLocal/quantize')
const { beadDistance } = require('../../functions/memes/fuseBeadLocal/balancedColors')
const { rgbToLab, deltaE2000 } = require('../../functions/memes/fuseBeadLocal/color')
const { processFuseBeadImage, loadCatalog } = require('../../functions/memes/fuseBeadLocal')
const { PNG } = require('../../functions/memes/node_modules/pngjs')

function bead(code, r, g, b) {
  return { code, rgb: { r, g, b }, lab: rgbToLab(r, g, b) }
}

function run(rows, colors, opts = {}, visible = () => true) {
  const cellsW = rows[0].length
  const cellsH = rows.length
  const rgb = Float32Array.from(rows.flat().flatMap(c => [c.rgb.r, c.rgb.g, c.rgb.b]))
  const mask = Uint8Array.from(rows.flat(), (c, i) => +visible(i))
  const out = quantizeCells({ cellsW, cellsH, mask, rgb }, { colors }, {
    render_style: 'realistic', max_colors: 24, merge_delta_e: 3, min_usage_cells: 2, min_region_cells: 1,
    ...opts
  })
  assert.equal(out.labels.length, cellsW * cellsH)
  assert.equal(out.palette.length, out.counts.length)
  for (const [i, label] of out.labels.entries()) {
    if (!mask[i]) assert.equal(label, -1)
    else assert.ok(label >= 0 && label < out.palette.length)
  }
  for (const [i, count] of out.counts.entries()) {
    assert.ok(count > 0)
    assert.equal(count, out.labels.filter(label => label === i).length)
  }
  return { out, codes: Array.from(out.labels, i => i < 0 ? null : out.palette[i].code) }
}

const dark = bead('D', 24, 28, 32)
const pale = bead('P', 225, 228, 230)
const red = bead('R', 220, 34, 44)
const tiny = Array.from({ length: 10 }, (_, y) => Array.from({ length: 10 }, (_, x) =>
  x === 5 && y === 5 ? red : x <= 2 ? dark : pale))
assert.equal(run(tiny, [dark, pale, red]).codes[55], 'R', '原图中真实的一格亮红细节不能因用量少被删')

const gray = v => bead(String(v), v, v, v)
const shades = [60, 85, 110, 135, 160, 185, 210].map(gray)
const ramp = Array.from({ length: 8 }, () => Array.from({ length: 31 }, (_, x) => gray(60 + x * 5)))
const rampResult = run(ramp, shades, { max_colors: 7 })
assert.ok(rampResult.out.palette.length >= 5, '连续渐变应保留足够多的明暗级')
const tones = new Map(shades.map(c => [c.code, c.lab.L]))
for (let x = 1; x < ramp[0].length; x++) {
  assert.ok(tones.get(rampResult.codes[x]) >= tones.get(rampResult.codes[x - 1]), '渐变不能反向跳色')
}

const lo = gray(100)
const hi = gray(106)
const noise = Array.from({ length: 8 }, (_, y) => Array.from({ length: 8 }, (_, x) =>
  (x + y) % 2 ? gray(104) : gray(102)))
assert.equal(run(noise, [lo, hi], { merge_delta_e: 3 }).out.palette.length, 1, '近似平色区不应产生棋盘格')
assert.equal(run(noise, [lo, hi], { merge_delta_e: 0 }).out.palette.length, 2, '关闭邻域合并应保留独立选色')

const highThreshold = run(tiny, [dark, pale, red], { merge_delta_e: 12 })
assert.equal(highThreshold.codes[55], 'R', '合并阈值最大时也不能跨明显色差吞掉单格细节')
const exactMax = Math.max(...tiny.flat().map((c, i) =>
  deltaE2000(c.lab, highThreshold.out.palette[highThreshold.out.labels[i]].lab)))
assert.ok(Math.abs(highThreshold.out.max_delta_e - exactMax) < 1e-4, '误差应按最终色号统计')

const constrained = run(tiny, [dark, pale], { max_colors: 1 }, i => i % 10 !== 2)
assert.equal(constrained.out.palette.length, 1, '尊重颜色预算和可用色卡')
assert.ok(constrained.out.max_delta_e > 0, '色卡缺色时保留最终误差统计')
assert.ok(deltaE2000(red.lab, pale.lab) > 25)

function png(w, h, pixel) {
  const image = new PNG({ width: w, height: h })
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const { r, g, b } = pixel(x, y)
      image.data.set([r, g, b, 255], (y * w + x) * 4)
    }
  }
  return PNG.sync.write(image)
}

const catalog = loadCatalog('mard-221')
const ink = c => c.rgb.r < 65 && c.rgb.g < 65 && c.rgb.b < 65
const blackBead = catalog.colors.find(ink)
const whiteBead = catalog.colors.find(c => c.rgb.r > 240 && c.rgb.g > 240 && c.rgb.b > 240)
const flatImage = png(80, 80, x => x < 40 ? blackBead.rgb : whiteBead.rgb)
const api = { grid_width: 16, grid_height: 16, allowed_codes: [blackBead.code, whiteBead.code] }
const auto = processFuseBeadImage(flatImage, { ...api, render_style: 'auto' })
const realistic = processFuseBeadImage(flatImage, { ...api, render_style: 'realistic' })
assert.deepEqual(auto.gridData, realistic.gridData, '自动对低色数图也使用通用联合配色')
assert.equal(auto.meta.total_beads, 256)
assert.equal(auto.meta.color_count, 2)

const chartImage = png(141, 113, (x, y) => {
  if (x % 14 === 0 || y % 14 === 0) return { r: 206, g: 206, b: 210 }
  const cx = x / 14 | 0
  const cy = y / 14 | 0
  if (cx === 1 && cy === 1) return whiteBead.rgb
  return (cx + cy) % 2 ? { r: 220, g: 40, b: 40 } : { r: 40, g: 40, b: 220 }
})
const chart = processFuseBeadImage(chartImage, { ...api, render_style: 'auto' })
assert.deepEqual([chart.gridData.cellsW, chart.gridData.cellsH], [10, 8], '现成图纸继续按格线识别')
assert.equal(chart.meta.total_beads, 80, '白色格子也保留')

// 非对称彩度保护：温和肤色宁可轻微收拢到自然暖色，也不该跳到高饱和刺眼橘色；中性灰不染彩。
const skinSrc = { L: 61, a: 23, b: 27 }
const neonOrange = { L: 60.9, a: 26.6, b: 41.5 } // F18
const naturalTan = { L: 64.7, a: 14.7, b: 31.1 } // M13
assert.ok(
  beadDistance(skinSrc, naturalTan, Math.hypot(naturalTan.a, naturalTan.b)) <
    beadDistance(skinSrc, neonOrange, Math.hypot(neonOrange.a, neonOrange.b)),
  '高饱和异色珠子不应抢占连续过渡区域'
)
const graySrc = { L: 55, a: 0.5, b: 0.5 }
const pureGray = { L: 56.3, a: 0, b: 0 }
const tintedGray = { L: 55, a: -7, b: 6 }
assert.ok(
  beadDistance(graySrc, pureGray, 0) < beadDistance(graySrc, tintedGray, Math.hypot(tintedGray.a, tintedGray.b)),
  '中性灰不应染成带色相的珠子'
)

console.log('balanced quality: detail, ramp, noise, inventory, mask, auto routing, gamut guard and chart passed')
