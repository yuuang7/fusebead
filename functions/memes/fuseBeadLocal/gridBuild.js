/**
 * 铺格采样：写实按原图格子做截尾均值（或中心点）；
 * 卡通仍走超采样，但超采样用面积平均，避免 Lanczos 振铃。
 */

const { rgbToLab, labToSrgb, srgbToLinear, linearToSrgbFloat } = require('./color')

function linearize(rgb) {
  const out = new Float32Array(rgb.length)
  for (let i = 0; i < rgb.length; i++) out[i] = srgbToLinear(rgb[i])
  return out
}

function delinearize(lin) {
  for (let i = 0; i < lin.length; i++) lin[i] = linearToSrgbFloat(lin[i])
  return lin
}
const { resizeChannelBox } = require('./resize')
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

/**
 * 每格按亮度截掉两端 trim 后加权平均。选中集合与“稳定排序后取 [lo, hi)”一致：
 * 原生数值排序求两端阈值，阈值上的并列样本按原顺序补足名额，免去逐格建数组 + 比较器排序。
 */
function trimmedMeanCellColors(rgbSub, alphaSub, ch, cw, supersample, trim = 0.1, preserveEdge = false) {
  const n = ch * cw
  const colors = new Float32Array(n * 3)
  const cap = supersample * supersample
  const lumas = new Float64Array(cap)
  const sorted = new Float64Array(cap)
  const pis = new Int32Array(cap)
  const ws = new Float64Array(cap)
  const rowStride = cw * supersample
  // 线条保底：格内明暗跨度大且深色像素够多，说明是线条/边缘，
  // 取深色侧主导色而不是平均成中间灰，避免细线糊成灰边
  const EDGE_RANGE = 70
  const EDGE_DARK_MAX = 25
  const EDGE_DARK_SHARE = 0.15
  const EDGE_GRAY_TOL = 12
  for (let gy = 0; gy < ch; gy++) {
    for (let gx = 0; gx < cw; gx++) {
      const ci = gy * cw + gx
      let m = 0
      for (let sy = 0; sy < supersample; sy++) {
        const py = gy * supersample + sy
        for (let sx = 0; sx < supersample; sx++) {
          const p = py * rowStride + gx * supersample + sx
          const a = alphaSub[p]
          if (a < 1e-4) continue
          const pi = p * 3
          pis[m] = pi
          lumas[m] = lumaAt(rgbSub, pi)
          ws[m] = a
          m++
        }
      }
      const idx = ci * 3
      if (!m) {
        colors[idx] = 255
        colors[idx + 1] = 255
        colors[idx + 2] = 255
        continue
      }
      if (preserveEdge) {
        let mn = Infinity
        let mx = -Infinity
        let cSum = 0
        for (let t = 0; t < m; t++) {
          if (lumas[t] < mn) mn = lumas[t]
          if (lumas[t] > mx) mx = lumas[t]
        }
        // 仅对线稿触发：明暗暗（近黑）、明度跨越大、且整格接近无彩度（黑白稿特征）。
        // 彩色照片的高对比边缘（天空/建筑、头发/脸）有彩度，不会触发，避免误取深色侧糊掉细节。
        if (mn <= EDGE_DARK_MAX && mx - mn >= EDGE_RANGE) {
          const cut = mn + (mx - mn) * 0.35
          let dn = 0
          let dr = 0
          let dg = 0
          let db = 0
          let dw = 0
          for (let t = 0; t < m; t++) {
            if (lumas[t] > cut) continue
            dn++
            const w = ws[t]
            const pi = pis[t]
            dr += rgbSub[pi] * w
            dg += rgbSub[pi + 1] * w
            db += rgbSub[pi + 2] * w
            dw += w
            cSum += Math.abs(rgbSub[pi] - rgbSub[pi + 1]) + Math.abs(rgbSub[pi + 1] - rgbSub[pi + 2])
          }
          const grayish = dn > 0 && cSum / dn < EDGE_GRAY_TOL
          if (dn / m >= EDGE_DARK_SHARE && grayish && dw > 1e-6) {
            colors[idx] = dr / dw
            colors[idx + 1] = dg / dw
            colors[idx + 2] = db / dw
            continue
          }
        }
      }
      const lo = Math.floor(trim * m)
      const hi = Math.ceil((1 - trim) * m)
      const view = sorted.subarray(0, m)
      view.set(lumas.subarray(0, m))
      view.sort()
      const vLo = view[lo]
      const vHi = view[hi - 1]
      let lessLo = 0
      let lessHi = 0
      for (let t = 0; t < m; t++) {
        if (lumas[t] < vLo) lessLo++
        if (lumas[t] < vHi) lessHi++
      }
      let skipLo = lo - lessLo
      let takeHi = vLo === vHi ? hi - lo : hi - lessHi
      let sr = 0
      let sg = 0
      let sb = 0
      let wt = 0
      for (let t = 0; t < m; t++) {
        const v = lumas[t]
        if (v < vLo || v > vHi) continue
        if (v === vLo) {
          if (skipLo > 0) {
            skipLo--
            continue
          }
          if (vLo === vHi) {
            if (takeHi <= 0) continue
            takeHi--
          }
        } else if (v === vHi) {
          if (takeHi <= 0) continue
          takeHi--
        }
        const w = ws[t]
        const pi = pis[t]
        sr += rgbSub[pi] * w
        sg += rgbSub[pi + 1] * w
        sb += rgbSub[pi + 2] * w
        wt += w
      }
      if (wt < 1e-6) {
        for (let t = 0; t < m; t++) {
          const pi = pis[t]
          sr += rgbSub[pi] * ws[t]
          sg += rgbSub[pi + 1] * ws[t]
          sb += rgbSub[pi + 2] * ws[t]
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

/**
 * 原图按 W×H 切格。area_mean：格内均匀取样，丢掉两端亮暗后再平均。
 * center：只取格心像素，适合本来就是像素图的素材。
 */
function sampleSourceCells(rgbSrc, alpha, sw, sh, ch, cw, mode, trim, preserveEdge, linear) {
  const n = ch * cw
  // 两种颜色按面积混合要在线性光里算，直接平均 sRGB 数值会混得偏暗偏脏
  const lin = linear ? srgbToLinear : (v) => v
  const unlin = linear ? linearToSrgbFloat : (v) => v
  const colors = new Float32Array(n * 3)
  const coverage = new Float32Array(n)
  const CAP = 256
  const rs = new Float64Array(CAP)
  const gs = new Float64Array(CAP)
  const bs = new Float64Array(CAP)
  const ws = new Float64Array(CAP)
  const lumas = new Float64Array(CAP)
  const EDGE_RANGE = 70
  const EDGE_DARK_MAX = 25
  const EDGE_DARK_SHARE = 0.15
  const EDGE_GRAY_TOL = 12
  for (let gy = 0; gy < ch; gy++) {
    const y0 = (gy * sh) / ch
    const y1 = ((gy + 1) * sh) / ch
    for (let gx = 0; gx < cw; gx++) {
      const x0 = (gx * sw) / cw
      const x1 = ((gx + 1) * sw) / cw
      const pw = Math.max(1e-6, x1 - x0)
      const ph = Math.max(1e-6, y1 - y0)
      let sxN = 1
      let syN = 1
      if (mode !== 'center') {
        const pixelBudget = Math.min(
          CAP,
          Math.max(1, Math.ceil(x1) - Math.floor(x0)) * Math.max(1, Math.ceil(y1) - Math.floor(y0))
        )
        sxN = Math.max(1, Math.min(Math.ceil(pw), Math.round(Math.sqrt(pixelBudget * (pw / ph))) || 1))
        syN = Math.max(1, Math.min(Math.ceil(ph), Math.round(pixelBudget / sxN) || 1))
        while (sxN * syN > CAP) {
          if (sxN >= syN && sxN > 1) sxN--
          else if (syN > 1) syN--
          else break
        }
      }
      let m = 0
      let hit = 0
      for (let iy = 0; iy < syN; iy++) {
        const sy = Math.min(sh - 1, Math.floor(y0 + ((iy + 0.5) * ph) / syN))
        for (let ix = 0; ix < sxN; ix++) {
          const sx = Math.min(sw - 1, Math.floor(x0 + ((ix + 0.5) * pw) / sxN))
          const p = sy * sw + sx
          const a = alpha[p]
          hit++
          if (a < 1e-4) continue
          const pi = p * 3
          rs[m] = rgbSrc[pi]
          gs[m] = rgbSrc[pi + 1]
          bs[m] = rgbSrc[pi + 2]
          ws[m] = a
          lumas[m] = lumaAt(rgbSrc, pi)
          m++
        }
      }
      const ci = gy * cw + gx
      const idx = ci * 3
      coverage[ci] = hit ? m / hit : 0
      if (!m) {
        colors[idx] = 255
        colors[idx + 1] = 255
        colors[idx + 2] = 255
        continue
      }
      if (preserveEdge && m > 4) {
        let mn = Infinity
        let mx = -Infinity
        for (let t = 0; t < m; t++) {
          if (lumas[t] < mn) mn = lumas[t]
          if (lumas[t] > mx) mx = lumas[t]
        }
        if (mn <= EDGE_DARK_MAX && mx - mn >= EDGE_RANGE) {
          const cut = mn + (mx - mn) * 0.35
          let dn = 0
          let dr = 0
          let dg = 0
          let db = 0
          let dw = 0
          let cSum = 0
          for (let t = 0; t < m; t++) {
            if (lumas[t] > cut) continue
            dn++
            const w = ws[t]
            dr += lin(rs[t]) * w
            dg += lin(gs[t]) * w
            db += lin(bs[t]) * w
            dw += w
            cSum += Math.abs(rs[t] - gs[t]) + Math.abs(gs[t] - bs[t])
          }
          const grayish = dn > 0 && cSum / dn < EDGE_GRAY_TOL
          if (dn / m >= EDGE_DARK_SHARE && grayish && dw > 1e-6) {
            colors[idx] = unlin(dr / dw)
            colors[idx + 1] = unlin(dg / dw)
            colors[idx + 2] = unlin(db / dw)
            continue
          }
        }
      }
      const order = []
      for (let t = 0; t < m; t++) order.push(t)
      order.sort((a, b) => lumas[a] - lumas[b] || a - b)
      const drop = mode === 'center' ? 0 : trim
      const lo = Math.floor(drop * m)
      const hi = Math.max(lo + 1, Math.ceil((1 - drop) * m))
      let sr = 0
      let sg = 0
      let sb = 0
      let wt = 0
      for (let k = lo; k < hi; k++) {
        const t = order[k]
        const w = ws[t]
        sr += lin(rs[t]) * w
        sg += lin(gs[t]) * w
        sb += lin(bs[t]) * w
        wt += w
      }
      if (wt < 1e-6) {
        sr = 0
        sg = 0
        sb = 0
        wt = 0
        for (let t = 0; t < m; t++) {
          sr += lin(rs[t]) * ws[t]
          sg += lin(gs[t]) * ws[t]
          sb += lin(bs[t]) * ws[t]
          wt += ws[t]
        }
      }
      colors[idx] = unlin(sr / wt)
      colors[idx + 1] = unlin(sg / wt)
      colors[idx + 2] = unlin(sb / wt)
    }
  }
  return { colors, coverage }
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
  const cutout = !!subject.removed_background
  const mapFullImage = cutout || (opts.map_full_image && !opts.remove_background)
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
    if (!cutout && mapFullImage && a < 0.999) {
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

  const useRegion = opts.region_flatten !== false
  const sampleMode =
    opts.sample_mode === 'dominant' ? 'dominant' : opts.sample_mode === 'center' ? 'center' : 'area_mean'
  const directSample = !useRegion && sampleMode !== 'dominant'

  let opaque = true
  if (!directSample) {
    for (let i = 0; i < N; i++) {
      if (alpha[i] < 1) {
        opaque = false
        break
      }
    }
  }

  const linear = !!opts.linear_average
  let rgbSub
  let alphaSmall
  if (directSample) {
    rgbSub = null
    alphaSmall = null
  } else if (opaque) {
    // 整图不透明（照片常态）：无需预乘与 alpha 缩放
    rgbSub = linear
      ? delinearize(resizeChannelBox(linearize(rgbSrc), sw, sh, tw, th, 3))
      : resizeChannelBox(rgbSrc, sw, sh, tw, th, 3)
    for (let i = 0; i < rgbSub.length; i++) rgbSub[i] = Math.min(255, Math.max(0, rgbSub[i]))
    alphaSmall = new Float32Array(tw * th).fill(1)
  } else {
    const src = linear ? linearize(rgbSrc) : rgbSrc
    const premul = new Float32Array(N * 3)
    for (let i = 0; i < N; i++) {
      const a = alpha[i]
      premul[i * 3] = src[i * 3] * a
      premul[i * 3 + 1] = src[i * 3 + 1] * a
      premul[i * 3 + 2] = src[i * 3 + 2] * a
    }
    const rgbSmall = resizeChannelBox(premul, sw, sh, tw, th, 3)
    alphaSmall = resizeChannelBox(alpha, sw, sh, tw, th, 1)
    rgbSub = new Float32Array(tw * th * 3)
    for (let i = 0; i < tw * th * 3; i++) {
      const v = rgbSmall[i] / Math.max(alphaSmall[(i / 3) | 0], 1e-3)
      rgbSub[i] = Math.min(255, Math.max(0, linear ? linearToSrgbFloat(v) : v))
    }
  }

  let subjectRgb
  let innerRegionId = null
  let distinctDe = 12
  let coverage
  if (directSample) {
    const sampled = sampleSourceCells(
      rgbSrc,
      alpha,
      sw,
      sh,
      ch,
      cw,
      sampleMode,
      0.1,
      !!opts.preserve_edge,
      linear
    )
    subjectRgb = sampled.colors
    coverage = sampled.coverage
  } else {
    if (useRegion) {
      const flat = flattenAndMapCells(rgbSub, alphaSmall, ch, cw, supersample, opts)
      subjectRgb = flat.colors
      innerRegionId = flat.regionId
      distinctDe = flat.distinctDe
    } else {
      subjectRgb = dominantCellColors(rgbSub, alphaSmall, ch, cw, supersample)
    }
    coverage = new Float32Array(ch * cw)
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
      if (cutout) {
        if (coverage[ci] >= thr) gridMask[gi] = 1
      } else if (mapFullImage) gridMask[gi] = 1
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
    const localContrast = opts.render_style === 'cartoon' ? 0.16 : 0
    restoreCellContrast(gridRgb, gridMask, cellsW, cellsH, localContrast)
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
