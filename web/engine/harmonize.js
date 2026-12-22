const { deltaE } = require('./color')

const NEIGHBOR_DIRS = [
  [-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]
]

function sliceShift(h, w, dy, dx) {
  const dstY0 = Math.max(0, dy)
  const dstY1 = h + Math.min(0, dy)
  const dstX0 = Math.max(0, dx)
  const dstX1 = w + Math.min(0, dx)
  const srcY0 = Math.max(0, -dy)
  const srcY1 = h - Math.max(0, dy)
  const srcX0 = Math.max(0, -dx)
  const srcX1 = w - Math.max(0, dx)
  return { dstY0, dstY1, dstX0, dstX1, srcY0, srcY1, srcX0, srcX1 }
}

function windowMeanStd(values2d, mask2d) {
  const h = values2d.length
  const w = values2d[0].length
  const mean = Array.from({ length: h }, () => new Float32Array(w))
  const std = Array.from({ length: h }, () => new Float32Array(w))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0
      let acc2 = 0
      let cnt = 0
      for (const [dy, dx] of NEIGHBOR_DIRS) {
        const ny = y + dy
        const nx = x + dx
        if (ny < 0 || nx < 0 || ny >= h || nx >= w) continue
        if (!mask2d[ny][nx]) continue
        const v = values2d[ny][nx]
        acc += v
        acc2 += v * v
        cnt++
      }
      if (mask2d[y][x]) {
        acc += values2d[y][x]
        acc2 += values2d[y][x] * values2d[y][x]
        cnt++
      }
      const m = cnt ? acc / cnt : 0
      const v = cnt ? Math.max(0, acc2 / cnt - m * m) : 0
      mean[y][x] = m
      std[y][x] = Math.sqrt(v)
    }
  }
  return { mean, std }
}

function windowRange(values2d, mask2d, radius) {
  const h = values2d.length
  const w = values2d[0].length
  const rng = Array.from({ length: h }, () => new Float32Array(w))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask2d[y][x]) continue
      let mn = Infinity
      let mx = -Infinity
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const ny = y + dy
          const nx = x + dx
          if (ny < 0 || nx < 0 || ny >= h || nx >= w) continue
          if (!mask2d[ny][nx]) continue
          const v = values2d[ny][nx]
          if (v < mn) mn = v
          if (v > mx) mx = v
        }
      }
      rng[y][x] = Number.isFinite(mx) ? mx - mn : 0
    }
  }
  return rng
}

function neighborMean(values2d, mask2d) {
  const h = values2d.length
  const w = values2d[0].length
  const out = Array.from({ length: h }, () => new Float32Array(w))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask2d[y][x]) continue
      let acc = 0
      let cnt = 0
      for (const [dy, dx] of NEIGHBOR_DIRS) {
        const ny = y + dy
        const nx = x + dx
        if (ny < 0 || nx < 0 || ny >= h || nx >= w) continue
        if (!mask2d[ny][nx]) continue
        acc += values2d[ny][nx]
        cnt++
      }
      out[y][x] = cnt ? acc / cnt : values2d[y][x]
    }
  }
  return out
}

function lab76NeighborDelta(cellLab2d, dy, dx) {
  const h = cellLab2d.length
  const w = cellLab2d[0].length
  const out = Array.from({ length: h }, () => new Float32Array(w))
  const { dstY0, dstY1, dstX0, dstX1, srcY0, srcY1, srcX0, srcX1 } = sliceShift(h, w, dy, dx)
  for (let y = dstY0; y < dstY1; y++) {
    for (let x = dstX0; x < dstX1; x++) {
      const sy = y - dy
      const sx = x - dx
      const a = cellLab2d[y][x]
      const b = cellLab2d[sy][sx]
      out[y][x] = deltaE(a, b, 'lab76')
    }
  }
  return out
}

function localHarmonizeLabels(labels2d, cost2d, mask2d, cellLab2d, paletteLab, passes, sigma, smoothWeight) {
  if (passes <= 0 || sigma <= 0 || smoothWeight <= 0) {
    return labels2d.map((r) => r.slice())
  }
  const h = labels2d.length
  const w = labels2d[0].length
  const k = paletteLab.length
  const cur = labels2d.map((r) => r.slice())
  const palL = paletteLab.map((p) => p.L)
  const origL = Array.from({ length: h }, (_, y) =>
    Float32Array.from({ length: w }, (_, x) => cellLab2d[y][x].L)
  )
  const { mean: origMean, std: origStd } = windowMeanStd(origL, mask2d)
  const origOffset = Array.from({ length: h }, (_, y) =>
    Float32Array.from({ length: w }, (_, x) => origL[y][x] - origMean[y][x])
  )
  const origRange = windowRange(origL, mask2d, 3)
  const flatCut = Math.max(1.6, 0.35 * sigma)
  const rangeCut = Math.max(3.2, 0.7 * sigma)
  const flat = Array.from({ length: h }, (_, y) =>
    Uint8Array.from({ length: w }, (_, x) =>
      mask2d[y][x] && origStd[y][x] <= flatCut && origRange[y][x] <= rangeCut ? 1 : 0
    )
  )
  const structured = Array.from({ length: h }, (_, y) =>
    Uint8Array.from({ length: w }, (_, x) => (mask2d[y][x] && !flat[y][x] ? 1 : 0))
  )

  const dirWeights = []
  for (const [dy, dx] of NEIGHBOR_DIRS) {
    const de = lab76NeighborDelta(cellLab2d, dy, dx)
    const wgt = Array.from({ length: h }, (_, y) => new Float32Array(w))
    const { dstY0, dstY1, dstX0, dstX1, srcY0, srcY1, srcX0, srcX1 } = sliceShift(h, w, dy, dx)
    for (let y = dstY0; y < dstY1; y++) {
      for (let x = dstX0; x < dstX1; x++) {
        const sy = y - dy
        const sx = x - dx
        if (!mask2d[sy][sx]) continue
        const e = Math.exp(-de[y][x] / Math.max(sigma, 1e-6))
        wgt[y][x] = flat[y][x] ? e : 0
      }
    }
    dirWeights.push({ dy, dx, wgt })
  }

  const contrastScale = 0.09

  for (let p = 0; p < passes; p++) {
    const smooth = Array.from({ length: h }, () => Array.from({ length: w }, () => new Float32Array(k)))
    for (const { dy, dx, wgt } of dirWeights) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (!wgt[y][x]) continue
          const ny = y + dy
          const nx = x + dx
          if (ny < 0 || nx < 0 || ny >= h || nx >= w) continue
          const nl = cur[ny][nx]
          if (nl < 0) continue
          for (let j = 0; j < k; j++) {
            if (j !== nl) smooth[y][x][j] += wgt[y][x]
          }
        }
      }
    }

    const assignedL = Array.from({ length: h }, (_, y) =>
      Float32Array.from({ length: w }, (_, x) => {
        const li = cur[y][x]
        return li >= 0 ? palL[li] : origL[y][x]
      })
    )
    const neighL = neighborMean(assignedL, mask2d)

    let changed = false
    const nxt = cur.map((r) => r.slice())
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!mask2d[y][x]) continue
        let best = 0
        let bestScore = Infinity
        for (let j = 0; j < k; j++) {
          const newOff = palL[j] - neighL[y][x]
          let contrast = 0
          if (structured[y][x]) {
            const d = origOffset[y][x] - newOff
            contrast = contrastScale * d * d
          }
          const score = cost2d[y][x][j] + smoothWeight * smooth[y][x][j] + contrast
          if (score < bestScore) {
            bestScore = score
            best = j
          }
        }
        if (nxt[y][x] !== best) {
          nxt[y][x] = best
          changed = true
        }
      }
    }
    if (!changed) break
    for (let y = 0; y < h; y++) cur[y] = nxt[y]
  }
  return cur
}

function neighborVotes(labels2d, mask2d, k) {
  const h = labels2d.length
  const w = labels2d[0].length
  const votes = Array.from({ length: h }, () => Array.from({ length: w }, () => new Int16Array(k)))
  for (const [dy, dx] of NEIGHBOR_DIRS) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const ny = y + dy
        const nx = x + dx
        if (ny < 0 || nx < 0 || ny >= h || nx >= w) continue
        if (!mask2d[ny][nx] || labels2d[ny][nx] < 0) continue
        votes[y][x][labels2d[ny][nx]]++
      }
    }
  }
  return votes
}

function smoothLabelsVote(labels2d, cost2d, mask2d, passes, tolerance, minVotes) {
  if (passes <= 0) return labels2d.map((r) => r.slice())
  const h = labels2d.length
  const w = labels2d[0].length
  const k = cost2d[0][0].length
  const cur = labels2d.map((r) => r.slice())
  for (let p = 0; p < passes; p++) {
    const votes = neighborVotes(cur, mask2d, k)
    let changed = false
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!mask2d[y][x] || cur[y][x] < 0) continue
        let top = cur[y][x]
        let topV = 0
        for (let j = 0; j < k; j++) {
          if (votes[y][x][j] > topV) {
            topV = votes[y][x][j]
            top = j
          }
        }
        const now = cur[y][x]
        if (top !== now && topV >= minVotes) {
          if (cost2d[y][x][top] <= cost2d[y][x][now] + tolerance) {
            cur[y][x] = top
            changed = true
          }
        }
      }
    }
    if (!changed) break
  }
  return cur
}

function smoothLabels(labels2d, cost2d, mask2d, opts) {
  const paletteLab = opts.paletteLab
  const cellLab2d = opts.cellLab2d
  const mergeDeltaE = opts.merge_delta_e || 0
  if (cellLab2d && paletteLab && mergeDeltaE > 0) {
    return localHarmonizeLabels(
      labels2d,
      cost2d,
      mask2d,
      cellLab2d,
      paletteLab,
      opts.smooth_passes,
      mergeDeltaE,
      opts.detail_tolerance
    )
  }
  return smoothLabelsVote(labels2d, cost2d, mask2d, opts.smooth_passes, opts.detail_tolerance, 5)
}

module.exports = {
  smoothLabels,
  localHarmonizeLabels
}
