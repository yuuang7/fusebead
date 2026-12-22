// node scripts/bench/compare-source.js <image> <output-dir> [color-cap]
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const engine = '../../functions/memes/fuseBeadLocal/'
const { processFuseBeadImage, renderGridThumbnail, suggestMergeFromBuffer } = require(engine)
const { buildCellGrid } = require(engine + 'gridBuild')
const { extractSubject } = require(engine + 'segmentation')
const { fromApiParams } = require(engine + 'processOptions')
const { rgbToLab, deltaE2000 } = require(engine + 'color')

const [file, out, cap = '24'] = process.argv.slice(2)
assert.ok(file && out, '需要原图路径与输出目录')
const buffer = fs.readFileSync(file)
const settings = {
  grid_width: 78,
  grid_height: 104,
  max_colors: Number(cap),
  palette_catalog: 'mard-221',
  render_style: 'realistic',
  remove_background: false,
  merge_delta_e: suggestMergeFromBuffer(buffer)
}
const result = processFuseBeadImage(buffer, settings)
const grid = buildCellGrid(extractSubject(buffer, settings), fromApiParams(settings))
const { labels, palette, cellsW: w, cellsH: h } = result.gridData
assert.deepEqual([w, h], [grid.cellsW, grid.cellsH], '对照必须使用相同网格')
const source = Array.from(labels, (_, i) => rgbToLab(...grid.rgb.subarray(i * 3, i * 3 + 3)))
const colors = palette.map(c => rgbToLab(c.rgb.r, c.rgb.g, c.rgb.b))
const target = labels.map(i => colors[i])
let quiet = 0, swaps = 0, isolated = 0, strong = 0, retained = 0
for (let i = 0; i < labels.length; i++) {
  if (!target[i]) continue
  const x = i % w
  const neighbors = [x > 0 ? i - 1 : -1, x + 1 < w ? i + 1 : -1, i - w, i + w]
  if (!neighbors.some(j => labels[j] === labels[i])) isolated++
  for (const j of neighbors) {
    if (j < i || !target[j]) continue
    const d = deltaE2000(source[i], source[j])
    if (d <= 4) {
      quiet++
      if (labels[i] !== labels[j]) swaps++
    } else if (d >= 12) {
      strong++
      if (deltaE2000(target[i], target[j]) >= 0.6 * d) retained++
    }
  }
}

function patchError(span) {
  let total = 0, count = 0
  for (let y = 0; y + span <= h; y += span >> 1) {
    for (let x = 0; x + span <= w; x += span >> 1) {
      const a = { L: 0, a: 0, b: 0 }, b = { L: 0, a: 0, b: 0 }
      let n = 0
      for (let dy = 0; dy < span; dy++) {
        for (let dx = 0; dx < span; dx++) {
          const i = (y + dy) * w + x + dx
          if (!target[i]) continue
          for (const key of ['L', 'a', 'b']) {
            a[key] += source[i][key]
            b[key] += target[i][key]
          }
          n++
        }
      }
      if (!n) continue
      for (const key of ['L', 'a', 'b']) { a[key] /= n; b[key] /= n }
      total += deltaE2000(a, b) * n
      count += n
    }
  }
  return +(total / count).toFixed(2)
}

const metrics = {
  settings,
  colors: result.meta.color_count,
  cellDE: result.meta.mean_delta_e,
  patchDE: [4, 10, 20].map(patchError),
  quietSwaps: +(100 * swaps / Math.max(1, quiet)).toFixed(2),
  isolated,
  retainedEdges: +(100 * retained / Math.max(1, strong)).toFixed(2),
  quantizeMs: result.meta.timings_ms.quantize
}
fs.mkdirSync(out, { recursive: true })
fs.writeFileSync(path.join(out, 'preview.png'), renderGridThumbnail(result.gridData, 416))
fs.writeFileSync(path.join(out, 'sheet.png'), result.sheetPng)
fs.writeFileSync(path.join(out, 'metrics.json'), JSON.stringify(metrics, null, 2))
console.log(JSON.stringify(metrics))
