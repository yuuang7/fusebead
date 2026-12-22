const { rgbToLab, deltaEMatrix, selectPaletteIndices, PaletteState, dropRareColors, fillPaletteToBudget } = require('./paletteMatrix')
const { buildCellGrid } = require('./gridBuild')
const { smoothLabels } = require('./harmonize')
const { removeSmallRegions } = require('./removeRegions')
const {
  ensureDistinctRegions,
  boundaryCellWeights,
  boundaryRefineLabels
} = require('./labelRefine')
const C = require('./constants')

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
  const coverCost = deltaEMatrix(cellLab, catalogLab, 'lab76')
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
    grid.distinctDe != null ? grid.distinctDe : 12
  )
  const filled = fillPaletteToBudget(state, opts.max_colors, catalogLab, coverCost) + distinctAdded

  let pack = to2d(state, cellLab, cellIdx, mask, cellsW, cellsH)
  const paletteLab = state.chosen.map((ci) => catalog.colors[ci].lab)
  const before = pack.labels2d.map((r) => Int32Array.from(r))
  const smoothPasses = opts.smooth_passes != null ? opts.smooth_passes : 1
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

  const refinePasses = opts.boundary_refine_passes != null ? opts.boundary_refine_passes : 2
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
  const labelsFlat = new Int32Array(cellsW * cellsH).fill(-1)
  for (let y = 0; y < cellsH; y++) {
    for (let x = 0; x < cellsW; x++) {
      labelsFlat[y * cellsW + x] = pack.labels2d[y][x]
    }
  }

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
