const { deltaE, rgbToLab } = require('./color')

const CHUNK = 4096

function labChroma(lab) {
  return Math.sqrt(lab.a * lab.a + lab.b * lab.b)
}

/** 禁止把原图实色吸到灰棕等综合色：保饱和、保色相；灰格也避免被配成带色调的色 */
function matchCost(src, pal, metric) {
  const base = deltaE(src, pal, metric)
  const cs = labChroma(src)
  const cp = labChroma(pal)
  let extra = 0
  if (cs >= 8) {
    if (cp < cs * 0.55) extra += (cs - cp) * 0.55
    if (Math.min(cs, cp) >= 8) {
      let hd = Math.abs(Math.atan2(src.b, src.a) - Math.atan2(pal.b, pal.a)) * (180 / Math.PI)
      if (hd > 180) hd = 360 - hd
      if (hd > 20) extra += (hd - 20) * 0.45
    }
  } else if (cs < 6 && cp > cs + 3) {
    // 灰度保护：色卡在纯灰断档（L45~52、L62~70 无纯灰），最近色常是带青/黄的灰，
    // 亮度差只有零点几，但人眼对“灰里带色”远比“灰得深浅一点”敏感。
    // 只要格子是中性灰，带色调的候选按多出的彩度重罚，让纯灰哪怕 ΔE 稍大也优先。
    extra += (cp - cs - 3) * 1.05
  }
  if (isSkinLab(src)) {
    // 肤色单独收紧色相，并躲开灰豆和绿偏，避免脸被拆成粉绿杂豆。
    if (pal.a < 1) extra += (1 - pal.a) * 1.15
    if (cp < 8) extra += (8 - cp) * 0.7
    let hd = Math.abs(Math.atan2(src.b, src.a) - Math.atan2(pal.b, pal.a)) * (180 / Math.PI)
    if (hd > 180) hd = 360 - hd
    if (hd > 10) extra += (hd - 10) * 0.28
  }
  return base + extra
}

function isSkinLab(lab) {
  const c = labChroma(lab)
  return lab.L >= 38 && lab.L <= 86 && lab.a >= 6 && lab.a <= 30 && lab.b >= 6 && lab.b <= 34 && c >= 12 && c <= 40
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

/** 把每格吸到 k 个 Lab 中心，映射色卡前先收掉杂色。 */
function snapToKMeans(cellLab, k) {
  const n = cellLab.length
  k = Math.max(1, Math.min(k | 0, n))
  if (k >= n) return cellLab
  const centers = kmeansLab(cellLab, k)
  const out = new Array(n)
  for (let i = 0; i < n; i++) {
    let best = 0
    let bd = Infinity
    const src = cellLab[i]
    for (let j = 0; j < centers.length; j++) {
      const d = deltaE(src, centers[j], 'lab76')
      if (d < bd) {
        bd = d
        best = j
      }
    }
    out[i] = centers[best]
  }
  return out
}

function nearestCatalogIndex(lab, labs, metric) {
  let best = 0
  let bd = Infinity
  for (let j = 0; j < labs.length; j++) {
    const d = matchCost(lab, labs[j], metric)
    if (d < bd) {
      bd = d
      best = j
    }
  }
  return best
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
  const greedy = greedyCoverIndices(cost, candidates, k, weights)
  const chosen = refinePaletteSwaps(cost, greedy, candidates, catalogLab, weights, 2, 8)
  const dedupeAt = Math.min(2.5, 2.0)
  return dedupePaletteIndices(chosen, catalogLab, metric, dedupeAt)
}

/**
 * 局部替换：把每个已选色依次试换成色卡里与它最近的若干候选，加权总误差下降就换。
 * 维护每格最近/次近距离，单次试换只需 O(n)。
 */
function refinePaletteSwaps(cost, chosen, candidates, catalogLab, weights, sweeps, neighbors) {
  const n = cost.rows
  const cols = cost.cols
  const pal = chosen.slice()
  if (pal.length < 2) return pal
  const best = new Float32Array(n)
  const second = new Float32Array(n)
  const owner = new Int32Array(n)
  const recompute = () => {
    for (let i = 0; i < n; i++) {
      let b = Infinity
      let s = Infinity
      let o = -1
      const row = i * cols
      for (let j = 0; j < pal.length; j++) {
        const d = cost.data[row + pal[j]]
        if (d < b) {
          s = b
          b = d
          o = j
        } else if (d < s) s = d
      }
      best[i] = b
      second[i] = s
      owner[i] = o
    }
  }
  recompute()
  let total = 0
  for (let i = 0; i < n; i++) total += weights[i] * best[i]

  const neighborsOf = (ci) => {
    const lab = catalogLab[ci]
    return candidates
      .filter((c) => c !== ci)
      .map((c) => [c, deltaE(lab, catalogLab[c], 'lab76')])
      .sort((a, b) => a[1] - b[1])
      .slice(0, neighbors)
      .map((p) => p[0])
  }

  for (let sweep = 0; sweep < sweeps; sweep++) {
    let improved = false
    for (let j = 0; j < pal.length; j++) {
      const inPal = new Set(pal)
      let bestC = -1
      let bestTotal = total - 1e-6 * total
      for (const c of neighborsOf(pal[j])) {
        if (inPal.has(c)) continue
        let t = 0
        for (let i = 0; i < n; i++) {
          const keep = owner[i] === j ? second[i] : best[i]
          const d = cost.data[i * cols + c]
          t += weights[i] * (d < keep ? d : keep)
          if (t >= bestTotal) break
        }
        if (t < bestTotal) {
          bestTotal = t
          bestC = c
        }
      }
      if (bestC >= 0) {
        pal[j] = bestC
        total = bestTotal
        recompute()
        improved = true
      }
    }
    if (!improved) break
  }
  return pal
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

  /** 用已有代价矩阵的若干列（keepCols）与新色列拼出新矩阵，避免整表重算 CIEDE2000 */
  _reshapeCost(keepCols, newCatalogIndices) {
    const n = this.cellLab.length
    const old = this.cost
    const addLab = newCatalogIndices.map((ci) => this.catalog.colors[ci].lab)
    const m = keepCols.length + addLab.length
    const data = new Float32Array(n * m)
    for (let i = 0; i < n; i++) {
      const src = i * old.cols
      const dst = i * m
      for (let j = 0; j < keepCols.length; j++) data[dst + j] = old.data[src + keepCols[j]]
      const a = this.cellLab[i]
      for (let j = 0; j < addLab.length; j++) data[dst + keepCols.length + j] = matchCost(a, addLab[j], this.metric)
    }
    this.cost = { data, rows: n, cols: m }
    this.labels = new Int32Array(n)
    for (let i = 0; i < n; i++) {
      let best = 0
      let bd = Infinity
      const row = i * m
      for (let j = 0; j < m; j++) {
        const d = data[row + j]
        if (d < bd) {
          bd = d
          best = j
        }
      }
      this.labels[i] = best
    }
  }

  drop(removeSet) {
    const remove = new Set(removeSet)
    if (!remove.size || remove.size >= this.chosen.length) return
    const keep = []
    for (let i = 0; i < this.chosen.length; i++) {
      if (!remove.has(i)) keep.push(i)
    }
    const prev = this.labels
    const newIndex = new Int32Array(this.chosen.length).fill(-1)
    keep.forEach((oldJ, newJ) => {
      newIndex[oldJ] = newJ
    })
    this.chosen = keep.map((i) => this.chosen[i])
    this._reshapeCost(keep, [])
    // 只有用了被删颜色的格子改投最近色，其余格子沿用已经调整过的色号
    for (let i = 0; i < prev.length; i++) {
      const mapped = newIndex[prev[i]]
      if (mapped >= 0) this.labels[i] = mapped
    }
  }

  appendColors(catalogIndices) {
    if (!catalogIndices.length) return
    const keep = this.chosen.map((_, i) => i)
    this.chosen = this.chosen.concat(catalogIndices)
    this._reshapeCost(keep, catalogIndices)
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

/** 与已选色中最近一色的 CIEDE2000 色差 */
function minDeltaETo(lab, chosen, catalogLab) {
  let m = Infinity
  for (const ci of chosen) {
    const d = deltaE(lab, catalogLab[ci], 'ciede2000')
    if (d < m) m = d
  }
  return m
}

/**
 * 调色板里两色色差低于 minDe 即肉眼分不开，同时存在会让同一片颜色混用两个色号。
 * 反复取最接近的一对，删去用量较少者，其格子改投剩余最近色。
 */
function mergeIndistinctColors(state, minDe) {
  if (!(minDe > 0)) return 0
  let merged = 0
  for (;;) {
    const pal = state.chosen.map((ci) => state.catalog.colors[ci].lab)
    if (pal.length < 2) break
    let bi = -1
    let bj = -1
    let bd = minDe
    for (let i = 0; i < pal.length; i++) {
      for (let j = i + 1; j < pal.length; j++) {
        const d = deltaE(pal[i], pal[j], 'ciede2000')
        if (d < bd) {
          bd = d
          bi = i
          bj = j
        }
      }
    }
    if (bi < 0) break
    const counts = state.counts()
    state.drop([counts[bi] >= counts[bj] ? bj : bi])
    merged++
  }
  return merged
}

function fillPaletteToBudget(state, maxColors, catalogLab, coverCost, minDe) {
  const need = maxColors - state.chosen.length
  if (need <= 0) return 0
  const cost = coverCost || deltaEMatrix(state.cellLab, catalogLab, 'lab76')
  const sep = minDe > 0 ? minDe : 0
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
  const candidates = Array.from(nearest).filter(
    (c) => !used.has(c) && (!sep || minDeltaETo(catalogLab[c], state.chosen, catalogLab) >= sep)
  )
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
      if (sep && minDeltaETo(catalogLab[col], added, catalogLab) < sep) continue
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

/**
 * 灰度保护：调色板里带色调的色，若服务的格子本身是中性灰（平均彩度 < grayCellChroma），
 * 换成色卡中彩度最低、且这些格子拟合代价不更差的替代色。
 * 应对纯灰断档（L45~52 无纯灰）时最近色是带青/黄灰的情况。
 */
function replaceTintedForGrayCells(state, grayCellChroma, grayPalChroma) {
  const cellChroma = grayCellChroma != null ? grayCellChroma : 6
  const palChroma = grayPalChroma != null ? grayPalChroma : 4
  const pal = state.chosen.map((ci) => state.catalog.colors[ci].lab)
  const counts = state.counts()
  // 每个已选色服务的格子的彩度加权和
  const chromaSum = new Float32Array(state.chosen.length)
  for (let i = 0; i < state.cellLab.length; i++) {
    const l = state.labels[i]
    if (l >= 0) chromaSum[l] += labChroma(state.cellLab[i])
  }
  const catalogLab = state.catalog.colors.map((c) => c.lab)
  let replaced = 0
  for (let j = 0; j < state.chosen.length; j++) {
    const cp = labChroma(pal[j])
    if (cp <= palChroma || counts[j] === 0) continue
    if (chromaSum[j] / counts[j] >= cellChroma) continue // 服务的格子本身有色，保留
    // 该色主要服务灰格子：找彩度更低、代价不更差的替代
    const rows = []
    for (let i = 0; i < state.cellLab.length; i++) if (state.labels[i] === j) rows.push(i)
    let stay = 0
    for (const i of rows) stay += state.cost.data[i * state.cost.cols + j]
    stay /= rows.length
    let bestCi = -1
    let bestCost = Infinity
    for (let ci = 0; ci < catalogLab.length; ci++) {
      if (state.chosen.includes(ci)) continue
      if (labChroma(catalogLab[ci]) > palChroma) continue
      let c = 0
      for (const i of rows) c += matchCost(state.cellLab[i], catalogLab[ci], state.metric)
      c /= rows.length
      if (c < bestCost) {
        bestCost = c
        bestCi = ci
      }
    }
    // 色卡纯灰断档处，最近色是带色调的灰、纯灰候选亮度差较大；
    // 灰图不该出现原图没有的色调，宁可亮度偏一点也用纯灰，容忍到 +12
    if (bestCi >= 0 && bestCost <= stay + 12) {
      state.chosen[j] = bestCi
      pal[j] = catalogLab[bestCi]
      replaced++
    }
  }
  if (replaced) state._rebuildCost()
  return replaced
}

/**
 * 明暗两端各保一个名额：高光/暗部格子若整体拟合还差（色差 > tol），
 * 从色卡补进能压低误差的色；超预算时替换掉用量最少且非新补的色。
 */
function reserveExtremeSlots(state, maxColors, tol) {
  if (!(tol > 0)) return 0
  const n = state.cellLab.length
  if (!n) return 0
  const sorted = Array.from({ length: n }, (_, i) => i).sort((a, b) => state.cellLab[a].L - state.cellLab[b].L)
  const groupN = Math.max(3, Math.round(n * 0.15))
  const groups = [sorted.slice(0, groupN), sorted.slice(n - groupN)]
  const catalogLab = state.catalog.colors.map((c) => c.lab)
  const used = new Set(state.chosen)
  const errors = state.currentError()
  const addedAt = []
  let added = 0
  for (const group of groups) {
    let errSum = 0
    for (const i of group) errSum += errors[i]
    if (errSum / group.length <= tol) continue
    let bestCi = -1
    let bestRed = 0
    for (let ci = 0; ci < catalogLab.length; ci++) {
      if (used.has(ci)) continue
      const lab = catalogLab[ci]
      let red = 0
      for (const i of group) red += Math.max(errors[i] - matchCost(state.cellLab[i], lab, state.metric), 0)
      if (red > bestRed) {
        bestRed = red
        bestCi = ci
      }
    }
    if (bestCi < 0) continue
    if (state.chosen.length >= maxColors) {
      const counts = state.counts()
      let dropJ = -1
      let dropC = Infinity
      for (let j = 0; j < state.chosen.length; j++) {
        if (addedAt.includes(j)) continue
        if (counts[j] < dropC) {
          dropC = counts[j]
          dropJ = j
        }
      }
      if (dropJ < 0) break
      used.delete(state.chosen[dropJ])
      state.drop([dropJ])
      for (let t = 0; t < addedAt.length; t++) if (addedAt[t] > dropJ) addedAt[t]--
    }
    state.appendColors([bestCi])
    used.add(bestCi)
    addedAt.push(state.chosen.length - 1)
    added++
  }
  return added
}

module.exports = {
  CHUNK,
  deltaEMatrix,
  selectPaletteIndices,
  PaletteState,
  dropRareColors,
  fillPaletteToBudget,
  mergeIndistinctColors,
  minDeltaETo,
  replaceTintedForGrayCells,
  reserveExtremeSlots,
  rgbToLab,
  kmeansLab,
  snapToKMeans,
  nearestCatalogIndex,
  matchCost
}
