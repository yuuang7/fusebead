// node scripts/bench/balanced-quality.js
const fs = require('node:fs')
const path = require('node:path')
const engine = '../../functions/memes/fuseBeadLocal/'
const { buildCellGrid, quantizeCells, quantizeLegacyCells } = require(engine + 'quantize')
const { extractSubject } = require(engine + 'segmentation')
const { fromApiParams } = require(engine + 'processOptions')
const { loadCatalog } = require(engine + 'paletteCatalog')
const { rgbToLab, deltaE2000 } = require(engine + 'color')
const { suggestMergeFromBuffer } = require(engine + 'mergeSuggest')

function measure(input, source, out) {
  const { cellsW: w, labels, palette } = out
  let similar = 0, swaps = 0, jumps = 0, singles = 0
  let gridCells = 0, error = 0
  let edgeCount = 0, retainedEdges = 0
  const labs = palette.map(c => c.lab)
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] < 0) continue
    gridCells++
    error += deltaE2000(source[i], labs[labels[i]])
    let same = false
    const side = i % w
    const neighbors = [side > 0 ? i - 1 : -1, side < w - 1 ? i + 1 : -1, i - w, i + w]
    for (const j of neighbors) {
      if (!input.mask[j]) continue
      if (labels[i] === labels[j]) same = true
      if (j < i) continue
      const d = deltaE2000(source[i], source[j])
      const mismatch = labels[i] !== labels[j]
      if (d <= 4) {
        similar++
        if (mismatch) swaps++
        if (mismatch && deltaE2000(labs[labels[i]], labs[labels[j]]) > d + 6) jumps++
      } else if (d >= 12) {
        edgeCount++
        if (mismatch && deltaE2000(labs[labels[i]], labs[labels[j]]) >= d * 0.6) retainedEdges++
      }
    }
    if (!same) singles++
  }
  const percent = (n, d) => +(100 * n / Math.max(d, 1)).toFixed(2)
  return {
    meanDE: +(error / gridCells).toFixed(2),
    colors: palette.length,
    quietSwaps: percent(swaps, similar),
    fakeJumps: percent(jumps, similar),
    isolated: percent(singles, gridCells),
    retainedEdges: percent(retainedEdges, edgeCount)
  }
}

const catalog = loadCatalog('mard-221')
for (const name of fs.readdirSync(path.join(__dirname, 'img')).sort()) {
  const buffer = fs.readFileSync(path.join(__dirname, 'img', name))
  const merge = suggestMergeFromBuffer(buffer)
  const opts = fromApiParams({ grid_width: 78, grid_height: 78, render_style: 'realistic', merge_delta_e: merge })
  const grid = buildCellGrid(extractSubject(buffer, opts), opts)
  const source = Array.from(grid.mask, (_, i) => rgbToLab(...grid.rgb.subarray(i * 3, i * 3 + 3)))
  const before = measure(grid, source, quantizeLegacyCells(grid, catalog, opts))
  const t = Date.now()
  const result = quantizeCells(grid, catalog, opts)
  const ms = Date.now() - t
  const after = measure(grid, source, result)
  const withoutMerging = measure(grid, source, quantizeCells(grid, catalog, { ...opts, merge_delta_e: 0 }))
  console.log(JSON.stringify({ name, merge, before, withoutMerging, after, ms }))
}
