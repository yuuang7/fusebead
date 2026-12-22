/**
 * 铺格采样 — 对齐 fuseBeadPy `build_cell_grid`：
 * Lanczos 超采样 → 每格截尾均值或主色投票 → 可选格子级对比度恢复。
 */

const { rgbToLab, labToSrgb } = require('./color')
const { resizeChannelLanczos } = require('./resize')
const { flattenAndMapCells } = require('./regionFlatten')

function lumaAt(rgb, i) {
  return 0.2126 * rgb[i] + 0.7152 * rgb[i + 1] + 0.0722 * rgb[i + 2]
}

function dominantCellColors(rgbSub, alphaSub, ch, cw, supersample, levels = 6) {
  const n = ch * cw
  const step = 256 / levels
  const bins = levels * levels * levels
  const colors = new Float32Array(n * 3)
  for (let gy = 0; gy < ch; gy++) {
    for (let gx = 0; gx < cw; gx++) {
      const ci = gy * cw + gx
      const hist = new Float64Array(bins)
      const rs = []
      const gs = []
      const bs = []
      const ws = []
      for (let sy = 0; sy < supersample; sy++) {
        for (let sx = 0; sx < supersample; sx++) {
          const px = gx * supersample + sx
          const py = gy * supersample + sy
          const pi = (py * cw * supersample + px) * 3
          const a = alphaSub[py * cw * supersample + px]
          if (a < 1e-4) continue
          const r = rgbSub[pi]
          const g = rgbSub[pi + 1]
          const b = rgbSub[pi + 2]
          const kr = Math.min(levels - 1, Math.floor(r / step))
          const kg = Math.min(levels - 1, Math.floor(g / step))
          const kb = Math.min(levels - 1, Math.floor(b / step))
          const key = kr * levels * levels + kg * levels + kb
          hist[key] += a
          rs.push(r)
          gs.push(g)
          bs.push(b)
          ws.push(a)
        }
      }
      const idx = ci * 3
      if (!ws.length) {
        colors[idx] = 255
        colors[idx + 1] = 255
        colors[idx + 2] = 255
        continue
      }
      let bestKey = 0
      let bestW = -1
      for (let k = 0; k < bins; k++) {
        if (hist[k] > bestW) {
          bestW = hist[k]
          bestKey = k
        }
      }
      let sr = 0
      let sg = 0
      let sb = 0
      let wt = 0
      for (let t = 0; t < ws.length; t++) {
        const r = rs[t]
        const g = gs[t]
        const b = bs[t]
        const kr = Math.min(levels - 1, Math.floor(r / step))
        const kg = Math.min(levels - 1, Math.floor(g / step))
        const kb = Math.min(levels - 1, Math.floor(b / step))
        const key = kr * levels * levels + kg * levels + kb
        if (key !== bestKey) continue
        const w = ws[t]
        sr += r * w
        sg += g * w
        sb += b * w
        wt += w
      }
      if (wt < 1e-6) {
        for (let t = 0; t < ws.length; t++) {
          sr += rs[t] * ws[t]
          sg += gs[t] * ws[t]
          sb += bs[t] * ws[t]
          wt += ws[t]
        }
      }
      colors[idx] = sr / wt
      colors[idx + 1] = sg / wt
      colors[idx + 2] = sb / wt
    }
  }
  return colors
}

function trimmedMeanCellColors(rgbSub, alphaSub, ch, cw, supersample, trim = 0.1) {
  const n = ch * cw
  const colors = new Float32Array(n * 3)
  for (let gy = 0; gy < ch; gy++) {
    for (let gx = 0; gx < cw; gx++) {
      const ci = gy * cw + gx
      const lumas = []
      const rs = []
      const gs = []
      const bs = []
      const ws = []
      for (let sy = 0; sy < supersample; sy++) {
        for (let sx = 0; sx < supersample; sx++) {
          const px = gx * supersample + sx
          const py = gy * supersample + sy
          const pi = (py * cw * supersample + px) * 3
          const a = alphaSub[py * cw * supersample + px]
          if (a < 1e-4) continue
          rs.push(rgbSub[pi])
          gs.push(rgbSub[pi + 1])
          bs.push(rgbSub[pi + 2])
          lumas.push(lumaAt(rgbSub, pi))
          ws.push(a)
        }
      }
      const idx = ci * 3
      if (!ws.length) {
        colors[idx] = 255
        colors[idx + 1] = 255
        colors[idx + 2] = 255
        continue
      }
      const order = lumas.map((_, i) => i).sort((a, b) => lumas[a] - lumas[b])
      const lo = Math.floor(trim * order.length)
      const hi = Math.ceil((1 - trim) * order.length)
      let sr = 0
      let sg = 0
      let sb = 0
      let wt = 0
      for (let k = lo; k < hi; k++) {
        const t = order[k]
        const w = ws[t]
        sr += rs[t] * w
        sg += gs[t] * w
        sb += bs[t] * w
        wt += w
      }
      if (wt < 1e-6) {
        for (let t = 0; t < ws.length; t++) {
          sr += rs[t] * ws[t]
          sg += gs[t] * ws[t]
          sb += bs[t] * ws[t]
          wt += ws[t]
        }
      }
      colors[idx] = sr / wt
      colors[idx + 1] = sg / wt
      colors[idx + 2] = sb / wt
    }
  }
  return colors
}

function restoreCellContrast(rgb, mask, cellsW, cellsH, amount = 0.18) {
  if (amount <= 0) return
  const ch = cellsH
  const cw = cellsW
  const luma = new Float32Array(cw * ch)
  for (let i = 0; i < cw * ch; i++) {
    if (!mask[i]) continue
    luma[i] = rgbToLab(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]).L
  }
  const boosted = new Float32Array(luma)
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = y * cw + x
      if (!mask[i]) continue
      let sum = 0
      let cnt = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue
          const j = ny * cw + nx
          if (!mask[j]) continue
          sum += luma[j]
          cnt++
        }
      }
      if (!cnt) continue
      const neigh = sum / cnt
      boosted[i] = Math.max(0, Math.min(100, luma[i] + amount * (luma[i] - neigh)))
    }
  }
  for (let i = 0; i < cw * ch; i++) {
    if (!mask[i]) continue
    const lab = rgbToLab(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])
    lab.L = boosted[i]
    const s = labToSrgb(lab)
    rgb[i * 3] = s.r
    rgb[i * 3 + 1] = s.g
    rgb[i * 3 + 2] = s.b
  }
}

function buildCellGrid(subject, opts) {
  const cellsW = opts.grid_width
  const cellsH = opts.grid_height
  const marginCells = opts.margin_cells || 0
  const mapFullImage = opts.map_full_image && !opts.remove_background
  const innerW = Math.max(1, cellsW - 2 * Math.max(0, marginCells))
  const innerH = Math.max(1, cellsH - 2 * Math.max(0, marginCells))
  const sw = subject.width
  const sh = subject.height
  let cw = innerW
  let ch = innerH
  if (!mapFullImage) {
    const ratio = Math.min(innerW / sw, innerH / sh)
    cw = Math.max(1, Math.min(innerW, Math.round(sw * ratio)))
    ch = Math.max(1, Math.min(innerH, Math.round(sh * ratio)))
  }

  const supersample = Math.max(4, Math.min(16, Math.floor(2400 / Math.max(cw, ch)) || 4))
  const tw = cw * supersample
  const th = ch * supersample
  const N = sw * sh

  const rgbSrc = new Float32Array(N * 3)
  const alpha = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const o = i * 4
    const a = subject.alpha[i]
    let r = subject.rgba[o]
    let g = subject.rgba[o + 1]
    let b = subject.rgba[o + 2]
    if (mapFullImage && a < 0.999) {
      r = r * a + 255 * (1 - a)
      g = g * a + 255 * (1 - a)
      b = b * a + 255 * (1 - a)
      alpha[i] = 1
    } else {
      alpha[i] = a
    }
    rgbSrc[i * 3] = r
    rgbSrc[i * 3 + 1] = g
    rgbSrc[i * 3 + 2] = b
  }

  const premul = new Float32Array(N * 3)
  for (let i = 0; i < N; i++) {
    const a = alpha[i]
    premul[i * 3] = rgbSrc[i * 3] * a
    premul[i * 3 + 1] = rgbSrc[i * 3 + 1] * a
    premul[i * 3 + 2] = rgbSrc[i * 3 + 2] * a
  }

  const rgbSmall = resizeChannelLanczos(premul, sw, sh, tw, th, 3)
  const alphaSmall = resizeChannelLanczos(alpha, sw, sh, tw, th, 1)
  const rgbSub = new Float32Array(tw * th * 3)
  for (let i = 0; i < tw * th; i++) {
    const a = Math.max(alphaSmall[i], 1e-3)
    rgbSub[i * 3] = Math.min(255, Math.max(0, rgbSmall[i * 3] / a))
    rgbSub[i * 3 + 1] = Math.min(255, Math.max(0, rgbSmall[i * 3 + 1] / a))
    rgbSub[i * 3 + 2] = Math.min(255, Math.max(0, rgbSmall[i * 3 + 2] / a))
  }

  const useRegion = opts.region_flatten !== false
  const sampleMode = opts.sample_mode === 'dominant' ? 'dominant' : 'area_mean'
  let subjectRgb
  let innerRegionId = null
  let distinctDe = 12
  if (useRegion) {
    const flat = flattenAndMapCells(rgbSub, alphaSmall, ch, cw, supersample, opts)
    subjectRgb = flat.colors
    innerRegionId = flat.regionId
    distinctDe = flat.distinctDe
  } else {
    subjectRgb =
      sampleMode === 'dominant'
        ? dominantCellColors(rgbSub, alphaSmall, ch, cw, supersample)
        : trimmedMeanCellColors(rgbSub, alphaSmall, ch, cw, supersample)
  }

  const coverage = new Float32Array(ch * cw)
  const s2 = supersample * supersample
  for (let gy = 0; gy < ch; gy++) {
    for (let gx = 0; gx < cw; gx++) {
      let aSum = 0
      for (let sy = 0; sy < supersample; sy++) {
        for (let sx = 0; sx < supersample; sx++) {
          aSum += alphaSmall[(gy * supersample + sy) * tw + gx * supersample + sx]
        }
      }
      coverage[gy * cw + gx] = aSum / s2
    }
  }

  const gridRgb = new Float32Array(cellsW * cellsH * 3)
  const gridMask = new Uint8Array(cellsW * cellsH)
  const gridRegionId = new Int32Array(cellsW * cellsH).fill(-1)
  const offX = Math.floor((cellsW - cw) / 2)
  const offY = Math.floor((cellsH - ch) / 2)
  const thr = opts.coverage_threshold != null ? opts.coverage_threshold : 0.45

  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const ci = y * cw + x
      const gi = (offY + y) * cellsW + (offX + x)
      const o = ci * 3
      gridRgb[gi * 3] = subjectRgb[o]
      gridRgb[gi * 3 + 1] = subjectRgb[o + 1]
      gridRgb[gi * 3 + 2] = subjectRgb[o + 2]
      if (innerRegionId) gridRegionId[gi] = innerRegionId[ci]
      if (mapFullImage) gridMask[gi] = 1
      else if (coverage[ci] >= thr) gridMask[gi] = 1
    }
  }
  if (!mapFullImage) {
    let any = false
    for (let i = 0; i < gridMask.length; i++) if (gridMask[i]) any = true
    if (!any) {
      for (let y = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++) {
          if (coverage[y * cw + x] > 0) gridMask[(offY + y) * cellsW + (offX + x)] = 1
        }
      }
    }
  }

  if (!useRegion && sampleMode !== 'dominant') {
    restoreCellContrast(gridRgb, gridMask, cellsW, cellsH, 0.18)
  } else if (useRegion) {
    restoreCellContrast(gridRgb, gridMask, cellsW, cellsH, 0.12)
  }

  return {
    rgb: gridRgb,
    mask: gridMask,
    regionId: innerRegionId ? gridRegionId : null,
    distinctDe,
    cellsW,
    cellsH,
    subjectCells: [cw, ch],
    offset: [offX, offY]
  }
}

module.exports = {
  buildCellGrid
}
