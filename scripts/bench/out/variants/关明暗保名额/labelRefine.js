/**
 * 方案 2：落格并初分配色板后，边界保持的局部标签优化 + 邻区 distinct 约束。
 */

const { deltaE } = require('./color')
const { minDeltaETo } = require('./paletteMatrix')

function lab76(a, b) {
  const dL = a.L - b.L
  const da = a.a - b.a
  const db = a.b - b.b
  return Math.sqrt(dL * dL + da * da + db * db)
}

function ensureDistinctRegions(state, grid, cellLab, cellIdx, catalogLab, maxColors, distinctDe, minSep) {
  if (!grid.regionId || state.chosen.length >= maxColors) return 0
  const { cellsW, cellsH, regionId, mask } = grid
  const regionInfo = new Map()
  for (let fi = 0; fi < cellIdx.length; fi++) {
    const rid = regionId[cellIdx[fi]]
    if (rid < 0) continue
    let info = regionInfo.get(rid)
    if (!info) info = { lab: cellLab[fi], cells: 0, fi }
    regionInfo.set(rid, info)
    info.cells++
  }
  const pairs = new Map()
  for (let y = 0; y < cellsH; y++) {
    for (let x = 0; x < cellsW; x++) {
      const i = y * cellsW + x
      if (!mask[i]) continue
      const a = regionId[i]
      if (a < 0) continue
      const check = (j) => {
        if (!mask[j]) return
        const b = regionId[j]
        if (b < 0 || b === a) return
        const key = a < b ? a * 1e6 + b : b * 1e6 + a
        if (pairs.has(key)) return
        const ia = regionInfo.get(a)
        const ib = regionInfo.get(b)
        if (!ia || !ib) return
        if (lab76(ia.lab, ib.lab) > distinctDe) pairs.set(key, { a, b })
      }
      if (x + 1 < cellsW) check(i + 1)
      if (y + 1 < cellsH) check(i + cellsW)
    }
  }
  const sorted = Array.from(pairs.values())
  let added = 0
  for (let k = 0; k < sorted.length && state.chosen.length < maxColors; k++) {
    const { a, b } = sorted[k]
    const ia = regionInfo.get(a)
    const ib = regionInfo.get(b)
    if (!ia || !ib || state.labels[ia.fi] !== state.labels[ib.fi]) continue
    const small = ia.cells <= ib.cells ? ia : ib
    let best = -1
    let bd = Infinity
    const used = new Set(state.chosen)
    for (let j = 0; j < catalogLab.length; j++) {
      if (used.has(j)) continue
      const d = lab76(small.lab, catalogLab[j])
      if (d < bd) {
        bd = d
        best = j
      }
    }
    if (best < 0) continue
    if (minSep > 0 && minDeltaETo(catalogLab[best], state.chosen, catalogLab) < minSep) continue
    state.appendColors([best])
    added++
  }
  return added
}

function boundaryCellWeights(grid, cellIdx, cellLab) {
  const { cellsW, cellsH, mask, regionId } = grid
  const w = new Float32Array(cellIdx.length).fill(1)
  if (!regionId) return w
  const fiOf = new Int32Array(cellsW * cellsH).fill(-1)
  for (let fi = 0; fi < cellIdx.length; fi++) fiOf[cellIdx[fi]] = fi
  for (let fi = 0; fi < cellIdx.length; fi++) {
    const i = cellIdx[fi]
    const y = (i / cellsW) | 0
    const x = i % cellsW
    const ra = regionId[i]
    if (ra < 0) continue
    let edge = false
    let chromaEdge = false
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const nx = x + dx
      const ny = y + dy
      if (nx >= cellsW || ny >= cellsH) continue
      const j = ny * cellsW + nx
      if (!mask[j]) continue
      const rb = regionId[j]
      if (rb >= 0 && rb !== ra) {
        edge = true
        const fj = fiOf[j]
        if (fj >= 0 && lab76(cellLab[fi], cellLab[fj]) > 10) chromaEdge = true
      }
    }
    if (chromaEdge) w[fi] = 2.4
    else if (edge) w[fi] = 1.6
  }
  return w
}

/** 边界处减弱平滑、平坦处鼓励同色（ICM） */
function boundaryRefineLabels(labels2d, cost2d, mask2d, cellLab2d, passes, edgeDe, smoothW) {
  const h = labels2d.length
  const w = labels2d[0].length
  const k = cost2d[0][0].length
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]]
  for (let pass = 0; pass < passes; pass++) {
    let changed = false
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!mask2d[y][x]) continue
        let maxEdge = 0
        for (const [dx, dy] of dirs) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
          if (!mask2d[ny][nx]) continue
          maxEdge = Math.max(maxEdge, lab76(cellLab2d[y][x], cellLab2d[ny][nx]))
        }
        const edgeFactor = maxEdge >= edgeDe ? 0 : 1
        const sw = smoothW * edgeFactor
        let bestJ = labels2d[y][x]
        let bestCost = Infinity
        for (let j = 0; j < k; j++) {
          let c = cost2d[y][x][j]
          for (const [dx, dy] of dirs) {
            const nx = x + dx
            const ny = y + dy
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
            if (!mask2d[ny][nx]) continue
            if (labels2d[ny][nx] !== j) c += sw
          }
          if (c < bestCost) {
            bestCost = c
            bestJ = j
          }
        }
        if (bestJ !== labels2d[y][x]) {
          labels2d[y][x] = bestJ
          changed = true
        }
      }
    }
    if (!changed) break
  }
  return labels2d
}

module.exports = {
  ensureDistinctRegions,
  boundaryCellWeights,
  boundaryRefineLabels
}
