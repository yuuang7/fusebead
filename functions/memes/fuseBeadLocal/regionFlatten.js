/**
 * 方案 1：工作分辨率上 Kuwahara 平涂 → Lab 泛洪分区 → 每区一色 → 按覆盖面积落格。
 */

const { rgbToLab } = require('./color')

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

function de76(lab, i, L, a, b) {
  const dL = lab[i] - L
  const da = lab[i + 1] - a
  const db = lab[i + 2] - b
  return Math.sqrt(dL * dL + da * da + db * db)
}

function planRegionParams(cw, ch, supersample, maxColors, mergeDeltaE) {
  const k = maxColors || 24
  const base = clamp(18 - 0.15 * k, 8, 17)
  const user = mergeDeltaE == null || mergeDeltaE === '' ? 3 : Number(mergeDeltaE)
  const delta = Number.isFinite(user) ? user : 3
  // 默认 3 保持原来的分区。滑杆每高 1，像素洪水放宽约 1.15，拖动才会改变色块。
  const regionDe = clamp(base + (delta - 3) * 1.15, 0, 20)
  const kuwaharaR = clamp(Math.round(supersample / 3), 1, 5)
  const minRegionPx = Math.max(6, Math.round(0.35 * supersample * supersample))
  return { regionDe, kuwaharaR, minRegionPx, distinctDe: regionDe + 4 }
}

function kuwahara(rgb, lab, alpha, W, H, r) {
  const S = W + 1
  const IR = new Float64Array(S * (H + 1))
  const IG = new Float64Array(S * (H + 1))
  const IB = new Float64Array(S * (H + 1))
  const IL = new Float64Array(S * (H + 1))
  const ILL = new Float64Array(S * (H + 1))
  for (let y = 0; y < H; y++) {
    let rR = 0
    let rG = 0
    let rB = 0
    let rL = 0
    let rLL = 0
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      const lv = lab[i * 3]
      rR += rgb[i * 3]
      rG += rgb[i * 3 + 1]
      rB += rgb[i * 3 + 2]
      rL += lv
      rLL += lv * lv
      const t = (y + 1) * S + (x + 1)
      const up = y * S + (x + 1)
      IR[t] = IR[up] + rR
      IG[t] = IG[up] + rG
      IB[t] = IB[up] + rB
      IL[t] = IL[up] + rL
      ILL[t] = ILL[up] + rLL
    }
  }
  const rect = (T, x0, y0, x1, y1) => T[y1 * S + x1] - T[y0 * S + x1] - T[y1 * S + x0] + T[y0 * S + x0]
  const out = new Float32Array(rgb.length)
  const qx0 = [-r, 0, -r, 0]
  const qy0 = [-r, -r, 0, 0]
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      if (alpha[i] < 0.5) {
        out[i * 3] = rgb[i * 3]
        out[i * 3 + 1] = rgb[i * 3 + 1]
        out[i * 3 + 2] = rgb[i * 3 + 2]
        continue
      }
      let bestVar = Infinity
      let bR = 0
      let bG = 0
      let bB = 0
      for (let q = 0; q < 4; q++) {
        const x0 = clamp(x + qx0[q], 0, W)
        const y0 = clamp(y + qy0[q], 0, H)
        const x1 = clamp(x + qx0[q] + r + 1, 0, W)
        const y1 = clamp(y + qy0[q] + r + 1, 0, H)
        const n = (x1 - x0) * (y1 - y0)
        if (n <= 0) continue
        const mL = rect(IL, x0, y0, x1, y1) / n
        const v = rect(ILL, x0, y0, x1, y1) / n - mL * mL
        if (v < bestVar) {
          bestVar = v
          bR = rect(IR, x0, y0, x1, y1) / n
          bG = rect(IG, x0, y0, x1, y1) / n
          bB = rect(IB, x0, y0, x1, y1) / n
        }
      }
      out[i * 3] = bR
      out[i * 3 + 1] = bG
      out[i * 3 + 2] = bB
    }
  }
  return out
}

function toLab(rgb, N) {
  const lab = new Float32Array(N * 3)
  for (let i = 0; i < N; i++) {
    const o = rgbToLab(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])
    lab[i * 3] = o.L
    lab[i * 3 + 1] = o.a
    lab[i * 3 + 2] = o.b
  }
  return lab
}

function floodRegions(lab, eligible, W, H, theta) {
  const N = W * H
  const labels = new Int32Array(N).fill(-1)
  const counts = []
  const sumL = []
  const sumA = []
  const sumB = []
  const stack = []
  for (let s = 0; s < N; s++) {
    if (!eligible[s] || labels[s] >= 0) continue
    const id = counts.length
    counts.push(0)
    sumL.push(0)
    sumA.push(0)
    sumB.push(0)
    stack.length = 0
    stack.push(s)
    labels[s] = id
    while (stack.length) {
      const p = stack.pop()
      counts[id]++
      const o = p * 3
      sumL[id] += lab[o]
      sumA[id] += lab[o + 1]
      sumB[id] += lab[o + 2]
      const y = (p / W) | 0
      const x = p % W
      const n = counts[id]
      const mL = sumL[id] / n
      const ma = sumA[id] / n
      const mb = sumB[id] / n
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
          const q = ny * W + nx
          if (!eligible[q] || labels[q] >= 0) continue
          if (de76(lab, q * 3, mL, ma, mb) <= theta) {
            labels[q] = id
            stack.push(q)
          }
        }
      }
    }
  }
  return { labels, counts, count: counts.length }
}

/** 按区域分桶的像素下标（每桶内升序），O(N) */
function pixelsByRegion(labels, count) {
  const N = labels.length
  const start = new Int32Array(count + 1)
  for (let p = 0; p < N; p++) {
    const id = labels[p]
    if (id >= 0) start[id + 1]++
  }
  for (let id = 0; id < count; id++) start[id + 1] += start[id]
  const fill = start.slice(0, count)
  const pix = new Int32Array(start[count])
  for (let p = 0; p < N; p++) {
    const id = labels[p]
    if (id >= 0) pix[fill[id]++] = p
  }
  return { start, pix }
}

function absorbSmall(reg, lab, eligible, W, H, minArea) {
  const { labels, counts } = reg
  // 只有面积不足的区域会被遍历，而它们从不接收合并，所以初始分桶在整个过程中保持有效
  const buckets = pixelsByRegion(labels, reg.count)
  const merged = new Uint8Array(reg.count)
  for (let pass = 0; pass < 2; pass++) {
    for (let id = 0; id < reg.count; id++) {
      if (counts[id] >= minArea || merged[id]) continue
      const neigh = new Map()
      for (let k = buckets.start[id]; k < buckets.start[id + 1]; k++) {
        const p = buckets.pix[k]
        const y = (p / W) | 0
        const x = p % W
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue
            const nx = x + dx
            const ny = y + dy
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
            const q = ny * W + nx
            const o = labels[q]
            if (o < 0 || o === id || counts[o] < minArea) continue
            neigh.set(o, (neigh.get(o) || 0) + 1)
          }
        }
      }
      let best = -1
      let bestN = 0
      neigh.forEach((n, oid) => {
        if (n > bestN) {
          bestN = n
          best = oid
        }
      })
      if (best < 0) continue
      for (let k = buckets.start[id]; k < buckets.start[id + 1]; k++) {
        labels[buckets.pix[k]] = best
      }
      merged[id] = 1
      counts[best] += counts[id]
      counts[id] = 0
    }
  }
}

function representativeColors(reg, rgb, W, H) {
  const { labels, count } = reg
  const levels = 16
  const step = 256 / levels
  const out = new Float32Array(count * 3)
  const buckets = pixelsByRegion(labels, count)
  const hist = new Float64Array(levels * levels * levels)
  for (let id = 0; id < count; id++) {
    hist.fill(0)
    const rs = []
    const gs = []
    const bs = []
    for (let k = buckets.start[id]; k < buckets.start[id + 1]; k++) {
      const p = buckets.pix[k]
      const o = p * 3
      const r = rgb[o]
      const g = rgb[o + 1]
      const b = rgb[o + 2]
      const kr = Math.min(levels - 1, (r / step) | 0)
      const kg = Math.min(levels - 1, (g / step) | 0)
      const kb = Math.min(levels - 1, (b / step) | 0)
      hist[kr * levels * levels + kg * levels + kb]++
      rs.push(r)
      gs.push(g)
      bs.push(b)
    }
    let bestK = 0
    let bestH = -1
    for (let k = 0; k < hist.length; k++) {
      if (hist[k] > bestH) {
        bestH = hist[k]
        bestK = k
      }
    }
    const br = (bestK / (levels * levels)) | 0
    const bg = ((bestK % (levels * levels)) / levels) | 0
    const bb = bestK % levels
    let sr = 0
    let sg = 0
    let sb = 0
    let n = 0
    for (let t = 0; t < rs.length; t++) {
      const kr = Math.min(levels - 1, (rs[t] / step) | 0)
      const kg = Math.min(levels - 1, (gs[t] / step) | 0)
      const kb = Math.min(levels - 1, (bs[t] / step) | 0)
      if (kr === br && kg === bg && kb === bb) {
        sr += rs[t]
        sg += gs[t]
        sb += bs[t]
        n++
      }
    }
    if (!n && rs.length) {
      const m = (rs.length / 2) | 0
      rs.sort((a, b) => a - b)
      const idx = rs.indexOf(rs[m])
      out[id * 3] = rs[idx]
      out[id * 3 + 1] = gs[idx]
      out[id * 3 + 2] = bs[idx]
    } else {
      out[id * 3] = n ? sr / n : 0
      out[id * 3 + 1] = n ? sg / n : 0
      out[id * 3 + 2] = n ? sb / n : 0
    }
  }
  return out
}

/**
 * @returns {{ colors: Float32Array, regionId: Int32Array, distinctDe: number }}
 */
function flattenAndMapCells(rgbSub, alphaSub, ch, cw, supersample, opts) {
  const W = cw * supersample
  const H = ch * supersample
  const N = W * H
  const P = planRegionParams(cw, ch, supersample, opts.max_colors, opts.merge_delta_e)
  const lab0 = toLab(rgbSub, N)
  const rgbFlat = kuwahara(rgbSub, lab0, alphaSub, W, H, P.kuwaharaR)
  const lab = toLab(rgbFlat, N)
  const eligible = new Uint8Array(N)
  for (let i = 0; i < N; i++) eligible[i] = alphaSub[i] >= 0.5 ? 1 : 0
  const reg = floodRegions(lab, eligible, W, H, P.regionDe)
  absorbSmall(reg, lab, eligible, W, H, P.minRegionPx)
  const rep = representativeColors(reg, rgbFlat, W, H)

  const nCells = ch * cw
  const colors = new Float32Array(nCells * 3)
  const regionId = new Int32Array(nCells).fill(-1)
  // 每格内区域计票：按首次出现顺序记录，与旧版 Map 迭代顺序一致（并列时取先出现者）
  const voteCount = new Int32Array(reg.count)
  const seen = new Int32Array(supersample * supersample)

  for (let gy = 0; gy < ch; gy++) {
    for (let gx = 0; gx < cw; gx++) {
      const ci = gy * cw + gx
      let nSeen = 0
      let aSum = 0
      for (let sy = 0; sy < supersample; sy++) {
        for (let sx = 0; sx < supersample; sx++) {
          const px = gx * supersample + sx
          const py = gy * supersample + sy
          const p = py * W + px
          aSum += alphaSub[p]
          const id = reg.labels[p]
          if (id < 0) continue
          if (voteCount[id] === 0) seen[nSeen++] = id
          voteCount[id]++
        }
      }
      let best = -1
      let bestN = 0
      for (let s = 0; s < nSeen; s++) {
        const id = seen[s]
        if (voteCount[id] > bestN) {
          bestN = voteCount[id]
          best = id
        }
        voteCount[id] = 0
      }
      if (aSum < 1e-4) {
        colors[ci * 3] = 255
        colors[ci * 3 + 1] = 255
        colors[ci * 3 + 2] = 255
        continue
      }
      if (best < 0) {
        const px = gx * supersample + (supersample >> 1)
        const py = gy * supersample + (supersample >> 1)
        const p = py * W + px
        colors[ci * 3] = rgbFlat[p * 3]
        colors[ci * 3 + 1] = rgbFlat[p * 3 + 1]
        colors[ci * 3 + 2] = rgbFlat[p * 3 + 2]
        regionId[ci] = reg.labels[p]
        continue
      }
      regionId[ci] = best
      colors[ci * 3] = rep[best * 3]
      colors[ci * 3 + 1] = rep[best * 3 + 1]
      colors[ci * 3 + 2] = rep[best * 3 + 2]
    }
  }
  return { colors, regionId, distinctDe: P.distinctDe }
}

module.exports = {
  flattenAndMapCells,
  planRegionParams
}
