const { deltaE2000 } = require('./color')
const { mbdSaliency } = require('./saliency')

function labToRgb(lab) {
  const fy = (lab.L + 16) / 116
  const fx = lab.a / 500 + fy
  const fz = fy - lab.b / 200
  const inv = (t) => (t > 0.206893 ? t * t * t : (t - 16 / 116) / 7.787)
  const x = inv(fx) * 0.95047
  const y = inv(fy)
  const z = inv(fz) * 1.08883
  const toSrgb = (c) => {
    const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(Math.max(0, c), 1 / 2.4) - 0.055
    return Math.max(0, Math.min(255, v * 255))
  }
  return {
    r: toSrgb(x * 3.2404542 - y * 1.5371385 - z * 0.4985314),
    g: toSrgb(-x * 0.969266 + y * 1.8760108 + z * 0.041556),
    b: toSrgb(x * 0.0556434 - y * 0.2040259 + z * 1.0572252)
  }
}

/**
 * 真彩 Redmean-RGB + 防过饱和 / 防反色相跳变距离：
 * - 不对原图做提亮、磨皮或锐化改色，100% 保留照片原有明暗与立体过渡；
 * - 强力抑制「珠子比原图更刺眼/过饱和」（如肤色跳南瓜橘 F18/珊瑚红 F23、中性灰染彩）；
 * - 抑制低彩度暖/中性区域翻转成绿灰（M15）或紫褐（M12）等异色块。
 */
function beadDistanceRgb(srcRgb, srcLab, palRgb, palLab, palChroma) {
  const rm = 0.5 * (srcRgb.r + palRgb.r)
  const dr = srcRgb.r - palRgb.r
  const dg = srcRgb.g - palRgb.g
  const db = srcRgb.b - palRgb.b
  const dRgb = Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db) / 3.0

  const c1 = Math.hypot(srcLab.a, srcLab.b)
  const overC = Math.max(0, palChroma - c1 - 2.2)
  const overPen = overC * (c1 < 10 ? 1.65 : 1.08)

  let tintPen = 0
  if (srcLab.a >= -1 && srcLab.b > 2 && palLab.a < -2) tintPen += (-palLab.a - 1.5) * 1.45
  if (srcLab.b >= 3 && palLab.b < -1) tintPen += -palLab.b * 1.1
  if (Math.abs(srcLab.a) < 4 && c1 < 10 && Math.abs(palLab.a - srcLab.a) > 5) {
    tintPen += (Math.abs(palLab.a - srcLab.a) - 5) * 1.35
  }
  return dRgb + overPen + tintPen
}

function beadDistance(a, b, c, d, e) {
  if (d && typeof d === 'object') {
    return beadDistanceRgb(a, b, c, d, e == null ? Math.hypot(d.a, d.b) : e)
  }
  const palC = c == null ? Math.hypot(b.a, b.b) : c
  return beadDistanceRgb(labToRgb(a), a, labToRgb(b), b, palC)
}

/** 计算每格全局权重：主体显著性 + 局部高对比细节（五官、轮廓、孤立醒目色点） */
function computeCellWeights(sourceLab, cellIdx, sal, w, h) {
  const n = cellIdx.length
  const weights = new Float32Array(n)
  for (let fi = 0; fi < n; fi++) {
    const i = cellIdx[fi]
    const c = sourceLab[i]
    const x = i % w
    const y = (i / w) | 0
    let maxD = 0
    if (x > 0 && sourceLab[i - 1]) {
      const o = sourceLab[i - 1]
      maxD = Math.max(maxD, Math.hypot(c.L - o.L, c.a - o.a, c.b - o.b))
    }
    if (x + 1 < w && sourceLab[i + 1]) {
      const o = sourceLab[i + 1]
      maxD = Math.max(maxD, Math.hypot(c.L - o.L, c.a - o.a, c.b - o.b))
    }
    if (y > 0 && sourceLab[i - w]) {
      const o = sourceLab[i - w]
      maxD = Math.max(maxD, Math.hypot(c.L - o.L, c.a - o.a, c.b - o.b))
    }
    if (y + 1 < h && sourceLab[i + w]) {
      const o = sourceLab[i + w]
      maxD = Math.max(maxD, Math.hypot(c.L - o.L, c.a - o.a, c.b - o.b))
    }
    weights[fi] = (0.4 + 1.8 * sal[i]) * (1 + Math.min(maxD / 18, 0.85))
  }
  return weights
}

/** 在候选色卡子集中贪心挑选全局收益最大的色号组合 */
function choosePalette(cellRgb, cellLab, cellW, palRgb, palLab, palChroma, cap) {
  const n = cellLab.length
  const m = palLab.length
  let cands
  if (m <= 32) {
    cands = Array.from({ length: m }, (_, j) => j)
  } else {
    const set = new Set()
    for (let fi = 0; fi < n; fi++) {
      const rgb = cellRgb[fi]
      const lab = cellLab[fi]
      let b1 = 0
      let b2 = 0
      let d1 = Infinity
      let d2 = Infinity
      for (let j = 0; j < m; j++) {
        const d = beadDistanceRgb(rgb, lab, palRgb[j], palLab[j], palChroma[j])
        if (d < d1) {
          d2 = d1
          b2 = b1
          d1 = d
          b1 = j
        } else if (d < d2) {
          d2 = d
          b2 = j
        }
      }
      set.add(b1)
      if (b2 !== b1) set.add(b2)
    }
    cands = Array.from(set)
  }

  const cm = cands.length
  const cost = new Float32Array(n * cm)
  for (let fi = 0; fi < n; fi++) {
    const rgb = cellRgb[fi]
    const lab = cellLab[fi]
    const wt = cellW[fi]
    const off = fi * cm
    for (let cj = 0; cj < cm; cj++) {
      const j = cands[cj]
      const d = beadDistanceRgb(rgb, lab, palRgb[j], palLab[j], palChroma[j])
      cost[off + cj] = (d + 0.03 * d * d) * wt
    }
  }

  const chosen = []
  const active = new Uint8Array(cm)
  const best = new Float32Array(n).fill(Infinity)
  const totals = new Float64Array(cm)
  const limit = Math.min(n, cm, cap)
  const stopGain = Math.max(1.2, 1.5 + n * 0.00015)

  for (let round = 0; round < limit; round++) {
    totals.fill(0)
    for (let fi = 0; fi < n; fi++) {
      const off = fi * cm
      for (let cj = 0; cj < cm; cj++) {
        const v = cost[off + cj]
        totals[cj] += round === 0 ? -v : Math.max(0, best[fi] - v)
      }
    }
    let winner = -1
    for (let cj = 0; cj < cm; cj++) {
      if (!active[cj] && (winner < 0 || totals[cj] > totals[winner])) winner = cj
    }
    if (winner < 0 || (round > 0 && totals[winner] <= stopGain)) break
    active[winner] = 1
    chosen.push(cands[winner])
    for (let fi = 0; fi < n; fi++) {
      const v = cost[fi * cm + winner]
      if (v < best[fi]) best[fi] = v
    }
  }
  return chosen
}

/**
 * 精准孤点与平色区整理（绝不糊掉照片的立体明暗过渡）：
 * - 只清理平坦区棋盘噪点和孤立非细节杂豆，保留 3D 光影与五官层次；
 * - 真实高对比小细节（瞳孔、高光、痣、胡须、孤立亮色格）按原图色差硬保护。
 */
function refineCoherence(labels, sourceRgb, sourceLab, sal, palRgb, palLab, palChroma, w, h, threshold) {
  if (!(threshold > 0)) return
  // 温和映射用户阈值（0~12）：默认 2~3 时只去噪不涂平；用户主动拉高时逐步增强成片力度
  const eff = Math.min(12, threshold)
  const sc = 0.65 + 0.1 * eff

  for (let pass = 0; pass < 2; pass++) {
    const rev = pass % 2 === 1
    for (let yi = 0; yi < h; yi++) {
      const y = rev ? h - 1 - yi : yi
      for (let xi = 0; xi < w; xi++) {
        const x = rev ? w - 1 - xi : xi
        const i = y * w + x
        const cur = labels[i]
        if (cur < 0) continue
        const nbs = []
        if (x > 0 && labels[i - 1] >= 0) nbs.push(i - 1)
        if (x + 1 < w && labels[i + 1] >= 0) nbs.push(i + 1)
        if (y > 0 && labels[i - w] >= 0) nbs.push(i - w)
        if (y + 1 < h && labels[i + w] >= 0) nbs.push(i + w)
        if (!nbs.length) continue

        const s = sal[i]
        const mergeTol = (3.8 - 1.5 * s) * sc
        const votes = new Map()
        let sameCount = 0
        let smoothCount = 0
        for (const j of nbs) {
          if (labels[j] === cur) sameCount++
          const sd = deltaE2000(sourceLab[i], sourceLab[j])
          if (sd <= mergeTol) {
            smoothCount++
            votes.set(labels[j], (votes.get(labels[j]) || 0) + (mergeTol + 0.8 - sd))
          }
        }
        let bestL = cur
        let bestV = votes.get(cur) || 0
        for (const [l, v] of votes) {
          if (v > bestV) {
            bestV = v
            bestL = l
          }
        }
        if (bestL === cur) continue

        const curFit = beadDistanceRgb(sourceRgb[i], sourceLab[i], palRgb[cur], palLab[cur], palChroma[cur])
        const newFit = beadDistanceRgb(sourceRgb[i], sourceLab[i], palRgb[bestL], palLab[bestL], palChroma[bestL])
        const maxSlack = (sameCount === 0 ? 3.8 - 1.4 * s : 1.6 - 0.7 * s) * sc
        if (newFit <= curFit + maxSlack && (sameCount === 0 ? smoothCount >= 2 : bestV >= mergeTol * 1.8)) {
          labels[i] = bestL
        }
      }
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const cur = labels[i]
      if (cur < 0) continue
      const nbs = []
      if (x > 0 && labels[i - 1] >= 0) nbs.push(i - 1)
      if (x + 1 < w && labels[i + 1] >= 0) nbs.push(i + 1)
      if (y > 0 && labels[i - w] >= 0) nbs.push(i - w)
      if (y + 1 < h && labels[i + w] >= 0) nbs.push(i + w)
      if (!nbs.length || nbs.some((j) => labels[j] === cur)) continue

      let minNbDe = Infinity
      const counts = new Map()
      for (const j of nbs) {
        const d = deltaE2000(sourceLab[i], sourceLab[j])
        if (d < minNbDe) minNbDe = d
        counts.set(labels[j], (counts.get(labels[j]) || 0) + 1)
      }
      const s = sal[i]
      const detailGuard = Math.min(10.5, (5.2 - 1.8 * s) * sc)
      if (minNbDe > detailGuard) continue

      const curFit = beadDistanceRgb(sourceRgb[i], sourceLab[i], palRgb[cur], palLab[cur], palChroma[cur])
      let bestL = cur
      let bestScore = Infinity
      for (const [l, cnt] of counts) {
        const fit = beadDistanceRgb(sourceRgb[i], sourceLab[i], palRgb[l], palLab[l], palChroma[l])
        const score = fit - 0.7 * cnt
        if (score < bestScore) {
          bestScore = score
          bestL = l
        }
      }
      if (bestL !== cur) {
        const newFit = beadDistanceRgb(sourceRgb[i], sourceLab[i], palRgb[bestL], palLab[bestL], palChroma[bestL])
        if (newFit <= curFit + (4.2 - 1.5 * s) * sc) labels[i] = bestL
      }
    }
  }
}

function balanceColors(cellLab, cellIdx, paletteLab, w, h, maxColors, threshold, cellRgbIn, paletteRgbIn) {
  const n = cellLab.length
  const total = w * h
  const cellRgb = cellRgbIn && cellRgbIn.length === n ? cellRgbIn : cellLab.map(labToRgb)
  const palRgb = paletteRgbIn && paletteRgbIn.length === paletteLab.length ? paletteRgbIn : paletteLab.map(labToRgb)

  const sourceLab = new Array(total)
  const sourceRgb = new Array(total)
  const white = { L: 100, a: 0, b: 0 }
  const salGrid = new Array(total).fill(white)
  for (let i = 0; i < n; i++) {
    const gi = cellIdx[i]
    sourceLab[gi] = cellLab[i]
    sourceRgb[gi] = cellRgb[i]
    salGrid[gi] = cellLab[i]
  }

  const sal = mbdSaliency(salGrid, w, h, { smooth: 1, blur: 1 })
  const palChroma = paletteLab.map((c) => Math.hypot(c.a, c.b))
  const cellW = computeCellWeights(sourceLab, cellIdx, sal, w, h)
  const chosen = choosePalette(cellRgb, cellLab, cellW, palRgb, paletteLab, palChroma, Math.max(1, maxColors))

  const k = chosen.length
  const activeRgb = chosen.map((idx) => palRgb[idx])
  const activeLab = chosen.map((idx) => paletteLab[idx])
  const activeChroma = chosen.map((idx) => palChroma[idx])
  const labels = new Int32Array(total).fill(-1)
  const initial = new Int32Array(n)

  for (let fi = 0; fi < n; fi++) {
    const gi = cellIdx[fi]
    const rgb = cellRgb[fi]
    const lab = cellLab[fi]
    let best = 0
    let bd = Infinity
    for (let j = 0; j < k; j++) {
      const d = beadDistanceRgb(rgb, lab, activeRgb[j], activeLab[j], activeChroma[j])
      if (d < bd) {
        bd = d
        best = j
      }
    }
    initial[fi] = best
    labels[gi] = best
  }

  if (threshold > 0 && k > 1) {
    refineCoherence(labels, sourceRgb, sourceLab, sal, activeRgb, activeLab, activeChroma, w, h, threshold)
  }

  return { chosen, labels, initial }
}

module.exports = { balanceColors, beadDistance }
