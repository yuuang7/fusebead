/**
 * 高精度识别：图里如果有整齐的格线，就按格线切开，
 * 每格只读中心颜色，并丢掉比这块颜色暗一截的色号字，再对到最近色号。
 */

const { rgbToLab, deltaE2000 } = require('./color')
const C = require('./constants')

function sat(r, g, b) {
  return Math.max(r, g, b) - Math.min(r, g, b)
}

function luma(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function lineScore(rgba, w, h, axis, i, samples, edge) {
  const span = axis === 'x' ? h : w
  const length = axis === 'x' ? w : h
  let hit = 0
  for (let s = 0; s < samples; s++) {
    const t = Math.min(span - 1, Math.floor(((s + 0.5) * span) / samples))
    const x = axis === 'x' ? i : t
    const y = axis === 'x' ? t : i
    const o = (y * w + x) * 4
    const r = rgba[o]
    const g = rgba[o + 1]
    const b = rgba[o + 2]
    if (sat(r, g, b) > 26) continue
    let d = 0
    if (i > 0 && edge !== 'start') {
      const left = axis === 'x' ? o - 4 : o - w * 4
      d += Math.abs(r - rgba[left]) + Math.abs(g - rgba[left + 1]) + Math.abs(b - rgba[left + 2])
    }
    if (i < length - 1 && edge !== 'end') {
      const right = axis === 'x' ? o + 4 : o + w * 4
      d += Math.abs(r - rgba[right]) + Math.abs(g - rgba[right + 1]) + Math.abs(b - rgba[right + 2])
    }
    if (d >= (edge ? 24 : 42)) hit++
  }
  return hit / samples
}

function axisLines(rgba, w, h, axis) {
  const length = axis === 'x' ? w : h
  const span = axis === 'x' ? h : w
  if (length < 24 || span < 24) return null
  const samples = Math.min(72, span)
  const scores = new Float32Array(length)
  for (let i = 1; i < length - 1; i++) scores[i] = lineScore(rgba, w, h, axis, i, samples, '')
  const peaks = []
  for (let i = 1; i < length - 1; i++) {
    if (scores[i] < 0.45) continue
    if (scores[i] < scores[i - 1] || scores[i] < scores[i + 1]) continue
    if (!peaks.length || i - peaks[peaks.length - 1] > 2) peaks.push(i)
  }
  if (lineScore(rgba, w, h, axis, 0, samples, 'start') >= 0.45) peaks.unshift(0)
  if (lineScore(rgba, w, h, axis, length - 1, samples, 'end') >= 0.45) peaks.push(length - 1)
  if (peaks.length < 8) return null
  const gaps = []
  for (let i = 1; i < peaks.length; i++) gaps.push(peaks[i] - peaks[i - 1])
  const sorted = gaps.slice().sort((a, b) => a - b)
  const med = sorted[Math.floor(sorted.length / 2)]
  if (med < 6 || med > 120) return null
  let drift = 0
  for (let i = 0; i < gaps.length; i++) drift += Math.abs(gaps[i] - med)
  if (drift / gaps.length / med > 0.16) return null
  const cover = peaks[peaks.length - 1] - peaks[0]
  if (cover < length * 0.5) return null
  return peaks
}

function dominantRgb(samples) {
  if (!samples.length) return [255, 255, 255]
  const lumas = samples.map((p) => luma(p[0], p[1], p[2]))
  const order = lumas.slice().sort((a, b) => a - b)
  const mid = order[Math.floor(order.length / 2)]
  let kept = samples.filter((p, i) => lumas[i] >= mid - 32)
  if (kept.length < Math.max(2, samples.length * 0.35)) kept = samples
  const levels = 6
  const step = 256 / levels
  const bins = levels * levels * levels
  const hist = new Float64Array(bins)
  const acc = new Float64Array(bins * 3)
  for (let i = 0; i < kept.length; i++) {
    const r = kept[i][0]
    const g = kept[i][1]
    const b = kept[i][2]
    const key =
      Math.min(levels - 1, (r / step) | 0) * levels * levels +
      Math.min(levels - 1, (g / step) | 0) * levels +
      Math.min(levels - 1, (b / step) | 0)
    hist[key]++
    acc[key * 3] += r
    acc[key * 3 + 1] += g
    acc[key * 3 + 2] += b
  }
  let best = 0
  for (let k = 1; k < bins; k++) if (hist[k] > hist[best]) best = k
  const n = hist[best] || 1
  return [acc[best * 3] / n, acc[best * 3 + 1] / n, acc[best * 3 + 2] / n]
}

function readCell(rgba, w, x0, x1, y0, y1) {
  const samples = []
  const sxN = 5
  const syN = 5
  for (let iy = 0; iy < syN; iy++) {
    const y = Math.min(y1 - 1, Math.max(y0, Math.floor(y0 + ((iy + 0.5) * (y1 - y0)) / syN)))
    for (let ix = 0; ix < sxN; ix++) {
      const x = Math.min(x1 - 1, Math.max(x0, Math.floor(x0 + ((ix + 0.5) * (x1 - x0)) / sxN)))
      const o = (y * w + x) * 4
      samples.push([rgba[o], rgba[o + 1], rgba[o + 2]])
    }
  }
  return dominantRgb(samples)
}

function nearestIndex(rgb, labs) {
  const lab = rgbToLab(rgb[0], rgb[1], rgb[2])
  let best = 0
  let bd = Infinity
  for (let i = 0; i < labs.length; i++) {
    const d = deltaE2000(lab, labs[i])
    if (d < bd) {
      bd = d
      best = i
    }
  }
  return { index: best, de: bd }
}

function recognizeChart(rgba, width, height, colors) {
  const w = width | 0
  const h = height | 0
  if (!rgba || !colors || !colors.length || w < 48 || h < 48) return null
  const xs = axisLines(rgba, w, h, 'x')
  const ys = axisLines(rgba, w, h, 'y')
  if (!xs || !ys) return null
  let cols = xs.length - 1
  let rows = ys.length - 1
  if (cols < 6 || rows < 6) return null
  const strideX = Math.max(1, Math.ceil(cols / C.MAX_GRID))
  const strideY = Math.max(1, Math.ceil(rows / C.MAX_GRID))
  const outW = Math.ceil(cols / strideX)
  const outH = Math.ceil(rows / strideY)
  if (outW < 6 || outH < 6) return null
  const labs = colors.map((c) => c.lab || rgbToLab(c.rgb.r, c.rgb.g, c.rgb.b))
  const raw = []
  let vary = 0
  let prev = null
  for (let gy = 0; gy < rows; gy += strideY) {
    const y0 = ys[gy] + 1
    const y1 = ys[Math.min(rows, gy + strideY)]
    for (let gx = 0; gx < cols; gx += strideX) {
      const x0 = xs[gx] + 1
      const x1 = xs[Math.min(cols, gx + strideX)]
      const ix0 = Math.floor(x0 + (x1 - x0) * 0.22)
      const ix1 = Math.max(ix0 + 1, Math.ceil(x0 + (x1 - x0) * 0.78))
      const iy0 = Math.floor(y0 + (y1 - y0) * 0.22)
      const iy1 = Math.max(iy0 + 1, Math.ceil(y0 + (y1 - y0) * 0.78))
      const rgb = readCell(rgba, w, ix0, ix1, iy0, iy1)
      if (prev) vary += Math.abs(rgb[0] - prev[0]) + Math.abs(rgb[1] - prev[1]) + Math.abs(rgb[2] - prev[2])
      prev = rgb
      raw.push(rgb)
    }
  }
  if (!raw.length || vary / raw.length < 12) return null
  const used = new Map()
  const palette = []
  const labels = new Int32Array(outW * outH).fill(-1)
  let deSum = 0
  let deMax = 0
  for (let i = 0; i < raw.length; i++) {
    const hit = nearestIndex(raw[i], labs)
    let slot = used.get(hit.index)
    if (slot == null) {
      slot = palette.length
      used.set(hit.index, slot)
      palette.push(colors[hit.index])
    }
    labels[i] = slot
    deSum += hit.de
    if (hit.de > deMax) deMax = hit.de
  }
  const counts = new Array(palette.length).fill(0)
  for (let i = 0; i < labels.length; i++) if (labels[i] >= 0) counts[labels[i]]++
  const mask = new Uint8Array(outW * outH).fill(1)
  return {
    cellsW: outW,
    cellsH: outH,
    result: {
      labels,
      mask,
      cellsW: outW,
      cellsH: outH,
      palette,
      counts,
      total_beads: labels.length,
      color_count: palette.length,
      mean_delta_e: raw.length ? deSum / raw.length : 0,
      max_delta_e: deMax,
      substitutions: [],
      stats: { chart: true, cleaned_regions: 0, dropped_colors: 0, filled_colors: 0, subject_cells: labels.length }
    },
    note:
      '已按高精度识别：对齐 ' +
      outW +
      '×' +
      outH +
      ' 格，避开格线和色号字，逐格对到最近色号'
  }
}

module.exports = {
  recognizeChart
}
