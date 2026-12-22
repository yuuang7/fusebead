const { deltaE, rgbToLab } = require('./color')

const CHUNK = 4096

function labChroma(lab) {
  return Math.sqrt(lab.a * lab.a + lab.b * lab.b)
}

/** 禁止把原图实色吸到灰棕等综合色：保饱和、保色相 */
function matchCost(src, pal, metric) {
  const base = deltaE(src, pal, metric)
  const cs = labChroma(src)
  const cp = labChroma(pal)
  let extra = 0
  if (cs >= 12) {
    if (cp < cs * 0.55) extra += (cs - cp) * 0.55
    if (Math.min(cs, cp) >= 10) {
      let hd = Math.abs(Math.atan2(src.b, src.a) - Math.atan2(pal.b, pal.a)) * (180 / Math.PI)
      if (hd > 180) hd = 360 - hd
      if (hd > 18) extra += (hd - 18) * 0.16
    }
  }
  return base + extra
}

function deltaEMatrix(labA, labB, metric) {
  const n = labA.length
  const m = labB.length
  const out = new Float32Array(n * m)
  for (let start = 0; start < n; start += CHUNK) {
    const end = Math.min(n, start + CHUNK)
    for (let i = start; i < end; i++) {
      const a = labA[i]
      for (let j = 0; j < m; j++) {
        out[i * m + j] = matchCost(a, labB[j], metric)
      }
    }
  }
  return { data: out, rows: n, cols: m }
}

function greedyCoverIndices(cost, candidateCols, k, weights) {
  const n = cost.rows
  const w = weights || new Float32Array(n).fill(1)
  if (candidateCols.length <= k) {
    const subCols = candidateCols.length
    const winners = new Int32Array(n)
    for (let i = 0; i < n; i++) {
      let best = 0
      let bd = Infinity
      for (let j = 0; j < subCols; j++) {
        const d = cost.data[i * cost.cols + candidateCols[j]]
        if (d < bd) {
          bd = d
          best = j
        }
      }
      winners[i] = best
    }
    const counts = new Array(subCols).fill(0)
    for (let i = 0; i < n; i++) counts[winners[i]] += w[i]
    return counts
      .map((c, idx) => ({ c, idx }))
      .sort((a, b) => b.c - a.c)
      .map((x) => candidateCols[x.idx])
  }

  const remaining = candidateCols.map(() => true)
  const chosenLocal = []
  let bestDist = new Float32Array(n)
  bestDist.fill(Infinity)

  for (let round = 0; round < k; round++) {
    let bestJ = -1
    let bestRed = -1
    for (let j = 0; j < candidateCols.length; j++) {
      if (!remaining[j]) continue
      const col = candidateCols[j]
      let red = 0
      for (let i = 0; i < n; i++) {
        const d = cost.data[i * cost.cols + col]
        red += Math.max(bestDist[i] - d, 0) * w[i]
      }
      if (red > bestRed) {
        bestRed = red
        bestJ = j
      }
    }
    if (bestJ < 0 || bestRed <= 1e-6) break
    remaining[bestJ] = false
    const col = candidateCols[bestJ]
    chosenLocal.push(col)
    for (let i = 0; i < n; i++) {
      const d = cost.data[i * cost.cols + col]
      if (d < bestDist[i]) bestDist[i] = d
    }
  }
  return chosenLocal
}

function dedupePaletteIndices(indices, catalogLab, metric, minDeltaE) {
  if (minDeltaE <= 0 || indices.length < 2) return indices
  const kept = []
  for (const ci of indices) {
    if (!kept.length) {
      kept.push(ci)
      continue
    }
    let minD = Infinity
    for (const kj of kept) {
      const d = deltaE(catalogLab[ci], catalogLab[kj], metric)
      if (d < minD) minD = d
    }
    if (minD >= minDeltaE) kept.push(ci)
  }
  return kept
}

function kmeansLab(labCells, k, seed) {
  const n = labCells.length
  k = Math.max(1, Math.min(k, n))
  let rng = seed || 20240921
  const rand = () => {
    rng = (rng * 1103515245 + 12345) & 0x7fffffff
    return rng / 0x7fffffff
  }
  const centers = []
  const first = Math.floor(rand() * n)
  centers.push(labCells[first])
  const closest = new Float64Array(n).fill(Infinity)
  for (let i = 0; i < n; i++) {
    const d = deltaE(labCells[i], centers[0], 'lab76')
    closest[i] = d * d
  }
  for (let c = 1; c < k; c++) {
    let total = 0
    for (let i = 0; i < n; i++) total += closest[i]
    let pick = Math.floor(rand() * n)
    if (total > 1e-9) {
      let r = rand() * total
      for (let i = 0; i < n; i++) {
        r -= closest[i]
        if (r <= 0) {
          pick = i
          break
        }
      }
    }
    centers.push(labCells[pick])
    for (let i = 0; i < n; i++) {
      const d = deltaE(labCells[i], centers[c], 'lab76')
      const d2 = d * d
      if (d2 < closest[i]) closest[i] = d2
    }
  }
  const labels = new Int32Array(n)
  for (let iter = 0; iter < 14; iter++) {
    for (let i = 0; i < n; i++) {
      let best = 0
      let bd = Infinity
      for (let j = 0; j < k; j++) {
        const d = deltaE(labCells[i], centers[j], 'lab76')
        if (d < bd) {
          bd = d
          best = j
        }
      }
      labels[i] = best
    }
    let moved = 0
    for (let j = 0; j < k; j++) {
      let sumL = 0
      let sumA = 0
      let sumB = 0
      let cnt = 0
      for (let i = 0; i < n; i++) {
        if (labels[i] !== j) continue
        cnt++
        sumL += labCells[i].L
        sumA += labCells[i].a
        sumB += labCells[i].b
      }
      if (!cnt) continue
      const nc = { L: sumL / cnt, a: sumA / cnt, b: sumB / cnt }
      moved = Math.max(moved, deltaE(nc, centers[j], 'lab76'))
      centers[j] = nc
    }
    if (moved < 0.05) break
  }
  return centers
}

function projectToCatalog(targets, catalogLab) {
  const chosen = []
  const used = new Set()
  for (let t = 0; t < targets.length; t++) {
    let best = -1
    let bd = Infinity
    for (let j = 0; j < catalogLab.length; j++) {
      if (used.has(j)) continue
      const d = deltaE(targets[t], catalogLab[j], 'lab76')
      if (d < bd) {
        bd = d
        best = j
      }
    }
    if (best >= 0) {
      used.add(best)
      chosen.push(best)
    }
  }
  return chosen
}

function selectPaletteIndices(cellLab, catalogLab, maxColors, metric, coverCost, extraWeights) {
  const n = cellLab.length
  if (!n) return []
  const k = Math.max(1, Math.min(maxColors, catalogLab.length, n))
  const cost = coverCost || deltaEMatrix(cellLab, catalogLab, 'lab76')
  const nearest = new Set()
  for (let i = 0; i < n; i++) {
    let best = 0
    let bd = Infinity
    for (let j = 0; j < catalogLab.length; j++) {
      const d = cost.data[i * cost.cols + j]
      if (d < bd) {
        bd = d
        best = j
      }
    }
    nearest.add(best)
  }
  const candidates = Array.from(nearest)
  const weights = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const lab = cellLab[i]
    const c = labChroma(lab)
    let w = 1
    if (c >= 18) w += 0.4
    if (lab.L < 30) w += 0.85
    else if (lab.L > 85 && c < 10) w += 0.25
    if (extraWeights && extraWeights[i] > 0) w *= extraWeights[i]
    weights[i] = w
  }
  const chosen = greedyCoverIndices(cost, candidates, k, weights)
  const dedupeAt = Math.min(2.5, 2.0)
  return dedupePaletteIndices(chosen, catalogLab, metric, dedupeAt)
}

class PaletteState {
  constructor(cellLab, catalog, chosenCatalogIndices, metric) {
    this.cellLab = cellLab
    this.catalog = catalog
    this.metric = metric
    this.chosen = chosenCatalogIndices.slice()
    this._rebuildCost()
  }

  _rebuildCost() {
    const pal = this.chosen.map((ci) => this.catalog.colors[ci].lab)
    const mat = deltaEMatrix(this.cellLab, pal, this.metric)
    this.cost = mat
    this.labels = new Int32Array(this.cellLab.length)
    for (let i = 0; i < this.cellLab.length; i++) {
      let best = 0
      let bd = Infinity
      for (let j = 0; j < pal.length; j++) {
        const d = mat.data[i * mat.cols + j]
        if (d < bd) {
          bd = d
          best = j
        }
      }
      this.labels[i] = best
    }
  }

  counts() {
    const c = new Array(this.chosen.length).fill(0)
    for (let i = 0; i < this.labels.length; i++) c[this.labels[i]]++
    return c
  }

  currentError() {
    const err = new Float32Array(this.labels.length)
    for (let i = 0; i < this.labels.length; i++) {
      err[i] = this.cost.data[i * this.cost.cols + this.labels[i]]
    }
    return err
  }

  drop(removeSet) {
    const remove = new Set(removeSet)
    if (!remove.size || remove.size >= this.chosen.length) return
    const keep = []
    for (let i = 0; i < this.chosen.length; i++) {
      if (!remove.has(i)) keep.push(i)
    }
    this.chosen = keep.map((i) => this.chosen[i])
    this._rebuildCost()
  }

  appendColors(catalogIndices) {
    if (!catalogIndices.length) return
    this.chosen = this.chosen.concat(catalogIndices)
    this._rebuildCost()
  }

  pruneUnused() {
    const c = this.counts()
    const remove = []
    for (let i = 0; i < c.length; i++) {
      if (c[i] <= 0) remove.push(i)
    }
    if (remove.length) this.drop(remove)
  }
}

function dropRareColors(state, minCells, minColors) {
  const counts = state.counts()
  let rare = new Set()
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] < minCells) rare.add(i)
  }
  // 对齐 fishes `_drop_rare_colors`：无稀有色时 rare 保持空，不得按全表用量删色
  if (!rare.size || state.chosen.length - rare.size < minColors) {
    const sortedRare = Array.from(rare).sort((a, b) => counts[a] - counts[b])
    const dropN = Math.max(0, state.chosen.length - minColors)
    rare = new Set(sortedRare.slice(0, dropN))
  }
  if (!rare.size || rare.size >= state.chosen.length) return 0
  state.drop(Array.from(rare))
  return rare.size
}

function fillPaletteToBudget(state, maxColors, catalogLab, coverCost) {
  const need = maxColors - state.chosen.length
  if (need <= 0) return 0
  const cost = coverCost || deltaEMatrix(state.cellLab, catalogLab, 'lab76')
  const used = new Set(state.chosen)
  const nearest = new Set()
  for (let i = 0; i < state.cellLab.length; i++) {
    let best = 0
    let bd = Infinity
    for (let j = 0; j < catalogLab.length; j++) {
      const d = cost.data[i * cost.cols + j]
      if (d < bd) {
        bd = d
        best = j
      }
    }
    nearest.add(best)
  }
  const candidates = Array.from(nearest).filter((c) => !used.has(c))
  if (!candidates.length) return 0
  let bestDist = state.currentError()
  const added = []
  const remaining = candidates.map(() => true)
  for (let round = 0; round < need; round++) {
    let bestJ = -1
    let bestRed = -1
    for (let j = 0; j < candidates.length; j++) {
      if (!remaining[j]) continue
      const col = candidates[j]
      let red = 0
      for (let i = 0; i < state.cellLab.length; i++) {
        const d = cost.data[i * cost.cols + col]
        red += Math.max(bestDist[i] - d, 0)
      }
      if (red > bestRed) {
        bestRed = red
        bestJ = j
      }
    }
    if (bestJ < 0 || bestRed <= 1e-3) break
    remaining[bestJ] = false
    const col = candidates[bestJ]
    added.push(col)
    for (let i = 0; i < state.cellLab.length; i++) {
      const d = cost.data[i * cost.cols + col]
      if (d < bestDist[i]) bestDist[i] = d
    }
  }
  if (!added.length) return 0
  state.appendColors(added)
  return added.length
}

module.exports = {
  CHUNK,
  deltaEMatrix,
  selectPaletteIndices,
  PaletteState,
  dropRareColors,
  fillPaletteToBudget,
  rgbToLab,
  kmeansLab
}
