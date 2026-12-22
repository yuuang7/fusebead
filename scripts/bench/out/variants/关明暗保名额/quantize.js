const {
  rgbToLab,
  deltaEMatrix,
  selectPaletteIndices,
  PaletteState,
  dropRareColors,
  fillPaletteToBudget,
  mergeIndistinctColors,
  reserveExtremeSlots
} = require('./paletteMatrix')
const { buildCellGrid } = require('./gridBuild')
const { smoothLabels } = require('./harmonize')
const { unifyIndistinct } = require('./perceptualLabels')

/** 原图色差超过「同色阈值 + 该余量」视为肉眼分得开，不再施加同色约束 */
const DISTINCT_MARGIN = 3
/** 调色板内两色至少相差这么多（且不低于同色阈值），否则肉眼分不开 */
const MIN_PALETTE_SEPARATION = 2
const { removeSmallRegions } = require('./removeRegions')
const {
  ensureDistinctRegions,
  boundaryCellWeights,
  boundaryRefineLabels
} = require('./labelRefine')
const C = require('./constants')
const { mbdSaliency } = require('./saliency')
const { deltaE } = require('./color')

function flattenMask(grid) {
  const cellLab = []
  const cellIdx = []
  const { cellsW, cellsH, mask, rgb } = grid
  for (let y = 0; y < cellsH; y++) {
    for (let x = 0; x < cellsW; x++) {
      const i = y * cellsW + x
      if (!mask[i]) continue
      const o = i * 3
      cellLab.push(rgbToLab(rgb[o], rgb[o + 1], rgb[o + 2]))
      cellIdx.push(i)
    }
  }
  return { cellLab, cellIdx }
}

/** 格子级显著性，主体格在选色时更占权重；抠掉的背景格按白色参与 */
function cellSaliency(cellLab, cellIdx, cellsW, cellsH) {
  const white = { L: 100, a: 0, b: 0 }
  const labFlat = new Array(cellsW * cellsH).fill(white)
  for (let fi = 0; fi < cellIdx.length; fi++) labFlat[cellIdx[fi]] = cellLab[fi]
  return mbdSaliency(labFlat, cellsW, cellsH, { smooth: 1, blur: 1 })
}

/**
 * 写实可选：蛇形 Floyd–Steinberg 误差扩散，渐变处用相邻色交错过渡。
 * 误差按 strength 衰减并限幅，避免大面积噪点。
 */
function ditherLabels(labels2d, mask2d, cellLab2d, paletteLab, strength) {
  const h = labels2d.length
  const w = labels2d[0].length
  const s = strength != null ? strength : 0.55
  const LIMIT = 14
  const DEAD_ZONE = 3
  const err = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)]
  const out = labels2d.map((r) => Int32Array.from(r))
  const push = (x, y, eL, ea, eb, f) => {
    if (x < 0 || x >= w || y >= h || !mask2d[y][x]) return
    const i = y * w + x
    err[0][i] += eL * f
    err[1][i] += ea * f
    err[2][i] += eb * f
  }
  for (let y = 0; y < h; y++) {
    const ltr = y % 2 === 0
    const dir = ltr ? 1 : -1
    for (let k = 0; k < w; k++) {
      const x = ltr ? k : w - 1 - k
      if (!mask2d[y][x]) continue
      const i = y * w + x
      const src = cellLab2d[y][x]
      const target = { L: src.L + err[0][i], a: src.a + err[1][i], b: src.b + err[2][i] }
      let best = out[y][x]
      let bd = Infinity
      for (let j = 0; j < paletteLab.length; j++) {
        const d = deltaE(target, paletteLab[j], 'ciede2000')
        if (d < bd) {
          bd = d
          best = j
        }
      }
      out[y][x] = best
      const p = paletteLab[best]
      if (deltaE(src, p, 'ciede2000') < DEAD_ZONE) continue
      const eL = Math.max(-LIMIT, Math.min(LIMIT, (target.L - p.L) * s))
      const ea = Math.max(-LIMIT, Math.min(LIMIT, (target.a - p.a) * s))
      const eb = Math.max(-LIMIT, Math.min(LIMIT, (target.b - p.b) * s))
      push(x + dir, y, eL, ea, eb, 7 / 16)
      push(x - dir, y + 1, eL, ea, eb, 3 / 16)
      push(x, y + 1, eL, ea, eb, 5 / 16)
      push(x + dir, y + 1, eL, ea, eb, 1 / 16)
    }
  }
  return out
}

function to2d(state, cellLab, cellIdx, mask, cellsW, cellsH) {
  const k = state.chosen.length
  const labels2d = Array.from({ length: cellsH }, () => new Int32Array(cellsW).fill(-1))
  const mask2d = Array.from({ length: cellsH }, (_, y) =>
    Uint8Array.from({ length: cellsW }, (_, x) => (mask[y * cellsW + x] ? 1 : 0))
  )
  const cost2d = Array.from({ length: cellsH }, () =>
    Array.from({ length: cellsW }, () => new Float32Array(k))
  )
  const cellLab2d = Array.from({ length: cellsH }, () =>
    Array.from({ length: cellsW }, () => ({ L: 0, a: 0, b: 0 }))
  )
  for (let fi = 0; fi < cellIdx.length; fi++) {
    const i = cellIdx[fi]
    const y = Math.floor(i / cellsW)
    const x = i % cellsW
    labels2d[y][x] = state.labels[fi]
    cellLab2d[y][x] = cellLab[fi]
    for (let j = 0; j < k; j++) {
      cost2d[y][x][j] = state.cost.data[fi * state.cost.cols + j]
    }
  }
  return { labels2d, mask2d, cost2d, cellLab2d }
}

function labelsFrom2d(labels2d, cellIdx, cellsW) {
  const out = new Int32Array(cellIdx.length)
  for (let fi = 0; fi < cellIdx.length; fi++) {
    const i = cellIdx[fi]
    out[fi] = labels2d[Math.floor(i / cellsW)][i % cellsW]
  }
  return out
}

function quantizeCells(grid, catalog, opts) {
  const mask = grid.mask
  const cellsW = grid.cellsW
  const cellsH = grid.cellsH
  const metric = opts.color_metric || 'ciede2000'
  const catalogLab = catalog.colors.map((c) => c.lab)
  const { cellLab, cellIdx } = flattenMask(grid)
  if (!cellLab.length) throw new Error('主体为空，无法生成图纸')

  const extraWeights = boundaryCellWeights(grid, cellIdx, cellLab)
  const focus = opts.focus_weight != null ? opts.focus_weight : 0.8
  if (focus > 0) {
    const sal = cellSaliency(cellLab, cellIdx, cellsW, cellsH)
    for (let fi = 0; fi < cellIdx.length; fi++) extraWeights[fi] *= 1 + focus * sal[cellIdx[fi]]
  }
  const coverCost = deltaEMatrix(cellLab, catalogLab, 'lab76')
  const dither = !!opts.dither
  const sameDe = opts.merge_delta_e != null ? opts.merge_delta_e : C.DEFAULT_MERGE_DELTA_E
  const perceptual = !dither && sameDe > 0
  const paletteSep = Math.max(MIN_PALETTE_SEPARATION, sameDe)
  let chosen = selectPaletteIndices(cellLab, catalogLab, opts.max_colors, metric, coverCost, extraWeights)
  if (!chosen || !chosen.length) chosen = [0]

  const state = new PaletteState(cellLab, catalog, chosen, metric)
  state.pruneUnused()
  let dropped = dropRareColors(state, opts.min_usage_cells != null ? opts.min_usage_cells : 2, C.MIN_COLORS)
  const distinctAdded = ensureDistinctRegions(
    state,
    grid,
    cellLab,
    cellIdx,
    catalogLab,
    opts.max_colors,
    grid.distinctDe != null ? grid.distinctDe : 12,
    paletteSep
  )
  const filled = fillPaletteToBudget(state, opts.max_colors, catalogLab, coverCost, paletteSep) + distinctAdded
  // 高光/暗部整体拟合差时各保一个名额，色卡灰阶断档处不再只剩两三个台阶
  0
  dropped += mergeIndistinctColors(state, paletteSep)

  let pack = to2d(state, cellLab, cellIdx, mask, cellsW, cellsH)
  const paletteLab = state.chosen.map((ci) => catalog.colors[ci].lab)
  const before = pack.labels2d.map((r) => Int32Array.from(r))
  if (dither) {
    pack.labels2d = ditherLabels(pack.labels2d, pack.mask2d, pack.cellLab2d, paletteLab, opts.dither_strength)
  }
  const smoothPasses = dither ? 0 : opts.smooth_passes != null ? opts.smooth_passes : 1
  if (smoothPasses > 0) {
    pack.labels2d = smoothLabels(pack.labels2d, pack.cost2d, pack.mask2d, {
      paletteLab,
      cellLab2d: pack.cellLab2d,
      merge_delta_e: opts.merge_delta_e != null ? opts.merge_delta_e : 5,
      smooth_passes: smoothPasses,
      detail_tolerance: opts.detail_tolerance != null ? opts.detail_tolerance : 3
    })
  }
  let localAdjusted = 0
  for (let y = 0; y < cellsH; y++) {
    for (let x = 0; x < cellsW; x++) {
      if (pack.mask2d[y][x] && pack.labels2d[y][x] !== before[y][x]) localAdjusted++
    }
  }

  const refinePasses = dither ? 0 : opts.boundary_refine_passes != null ? opts.boundary_refine_passes : 2
  if (refinePasses > 0) {
    pack.labels2d = boundaryRefineLabels(
      pack.labels2d,
      pack.cost2d,
      pack.mask2d,
      pack.cellLab2d,
      refinePasses,
      opts.boundary_edge_de != null ? opts.boundary_edge_de : 10,
      opts.boundary_smooth_weight != null ? opts.boundary_smooth_weight : 0.35
    )
  }

  if (perceptual) {
    pack.labels2d = unifyIndistinct(pack.labels2d, pack.cost2d, pack.mask2d, pack.cellLab2d, {
      sameDe,
      distinctDe: sameDe + DISTINCT_MARGIN,
      lambda: opts.unify_lambda
    }).labels
  }

  const cleaned = removeSmallRegions(
    pack.labels2d,
    pack.cost2d,
    pack.mask2d,
    opts.min_region_cells != null ? opts.min_region_cells : 2
  )
  pack.labels2d = cleaned.labels


  state.labels = labelsFrom2d(pack.labels2d, cellIdx, cellsW)
  dropped += dropRareColors(state, opts.min_usage_cells != null ? opts.min_usage_cells : 1, C.MIN_COLORS)
  state.pruneUnused()

  pack = to2d(state, cellLab, cellIdx, mask, cellsW, cellsH)
  let labelsFlat = new Int32Array(cellsW * cellsH).fill(-1)
  for (let y = 0; y < cellsH; y++) {
    for (let x = 0; x < cellsW; x++) {
      labelsFlat[y * cellsW + x] = pack.labels2d[y][x]
    }
  }

  // 最终灰度清理：输出里仍是带色调色、但原图格为中性灰的，改投调色板中彩度最低的可接受色。
  // 色卡纯灰断档（L40~55、L58~72）处最近色常是青/黄灰，灰图不该出现原图没有的色调。
  // 仅当图像整体接近灰度（主体平均彩度低）时才清理：黑白/线稿不用带色调的灰，
  // 彩色照片里带一点暖/冷的灰调是正常的，不动。
  let chromaSum = 0
  for (let fi = 0; fi < cellLab.length; fi++) chromaSum += Math.hypot(cellLab[fi].a, cellLab[fi].b)
  const mostlyGray = cellLab.length > 0 && chromaSum / cellLab.length < 8
  const palLab = state.chosen.map((ci) => catalog.colors[ci].lab)
  const palChroma = palLab.map((l) => Math.hypot(l.a, l.b))
  let grayFixed = 0
  for (let y = 0; y < cellsH && mostlyGray; y++) {
    for (let x = 0; x < cellsW; x++) {
      const gi = y * cellsW + x
      const li = labelsFlat[gi]
      if (li < 0 || palChroma[li] < 3) continue
      const src = pack.cellLab2d[y][x]
      if (Math.hypot(src.a, src.b) >= 6) continue
      const stay = deltaE(src, palLab[li], 'ciede2000')
      let best = -1
      let bd = Infinity
      for (let j = 0; j < palLab.length; j++) {
        if (palChroma[j] > 3) continue
        const d = deltaE(src, palLab[j], 'ciede2000')
        if (d < bd) {
          bd = d
          best = j
        }
      }
      if (best >= 0 && bd <= stay + 6) {
        labelsFlat[gi] = best
        pack.labels2d[y][x] = best
        grayFixed++
      }
    }
  }
  if (grayFixed) state.labels = labelsFrom2d(pack.labels2d, cellIdx, cellsW)

  const counts = state.counts()
  const errors = state.currentError()
  let meanDe = 0
  let maxDe = 0
  for (let i = 0; i < errors.length; i++) {
    meanDe += errors[i]
    if (errors[i] > maxDe) maxDe = errors[i]
  }
  meanDe = errors.length ? meanDe / errors.length : 0

  return {
    labels: labelsFlat,
    labels2d: pack.labels2d,
    mask,
    cellsW,
    cellsH,
    palette: state.chosen.map((ci) => catalog.colors[ci]),
    counts,
    total_beads: counts.reduce((a, b) => a + b, 0),
    color_count: state.chosen.length,
    mean_delta_e: meanDe,
    max_delta_e: maxDe,
    stats: {
      merged_colors: localAdjusted,
      dropped_colors: dropped,
      filled_colors: filled,
      cleaned_regions: cleaned.removed,
      subject_cells: cellIdx.length,
      local_adjusted_cells: localAdjusted
    }
  }
}

module.exports = {
  buildCellGrid,
  quantizeCells
}
