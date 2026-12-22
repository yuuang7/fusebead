const { loadCatalog, restrictCatalog, catalogOptions } = require('./paletteCatalog')
const { fromApiParams, defaultProcessOptions } = require('./processOptions')
const { extractSubject } = require('./segmentation')
const { sharpenRgba, contrastRgba } = require('./sharpen')
const { buildCellGrid, quantizeCells } = require('./quantize')
const { getBeadSpec } = require('./specs')
const { buildColorRows, buildBoards, buildTips } = require('./report')
const { renderConstructionSheet } = require('./render')
const C = require('./constants')
const { renderStyleOptions, applyRenderStyle } = require('./renderStyles')
const { recognizeChart } = require('./chartRecognize')
const { decodeImage } = require('./decode')
const { catalogAdvice } = require('./catalogAdvice')
const { rgbToLab } = require('./color')

function getLocalMetaDefaults() {
  return {
    min_grid: C.MIN_GRID,
    max_grid: C.MAX_GRID,
    grid_sizes: C.ALLOWED_GRID,
    min_colors: C.MIN_COLORS,
    max_color_count: C.MAX_COLORS,
    color_sizes: C.ALLOWED_COLORS,
    min_merge_delta_e: C.MIN_MERGE_DELTA_E,
    max_merge_delta_e: C.MAX_MERGE_DELTA_E,
    palette_catalogs: catalogOptions(),
    bead_specs: [
      { id: 'midi_5mm', label: '5mm 标准豆（Midi）' },
      { id: 'mini_2_6mm', label: '2.6mm 迷你豆（Mini）' }
    ],
    defaults: defaultProcessOptions(),
    render_styles: renderStyleOptions(),
    engine: 'local-js-full',
    reference: 'fuseBeadLocal aligned pipeline'
  }
}

function createStageTimer() {
  const start = Date.now()
  let last = start
  const stages = {}
  return {
    mark(name) {
      const now = Date.now()
      stages[name] = now - last
      last = now
    },
    result() {
      return Object.assign({ total: Date.now() - start }, stages)
    }
  }
}

/**
 * 施工图单格像素：标色号时取“最长色号恰好放得下”的宽度（5×7 字模，字宽 5 + 间距 1，左右各留 2），
 * 不标色号时随网格变小。小网格保持较大格子以免成图过小。
 */
function autoSheetCellPx(opts, palette) {
  const maxEdge = Math.max(opts.grid_width, opts.grid_height)
  const roomy = Math.min(32, Math.floor(960 / maxEdge))
  if (opts.draw_codes) {
    let longest = 1
    for (const c of palette) longest = Math.max(longest, Math.min(4, String(c.code || '').length))
    return Math.max(20, longest * 6 + 3, roomy)
  }
  return maxEdge > 96 ? 10 : maxEdge > 64 ? 12 : Math.max(14, roomy)
}

/** 抠图会把白格子抠掉，图纸识别要看解码后的原图像素。 */
function chartSource(imageBuffer, subject, opts) {
  if (!opts.remove_background) {
    return { rgba: subject.rgba, width: subject.width, height: subject.height }
  }
  const img = decodeImage(imageBuffer)
  const rgba = new Float32Array(img.width * img.height * 4)
  for (let i = 0; i < img.width * img.height; i++) {
    const o = i * 4
    rgba[o] = img.data[o]
    rgba[o + 1] = img.data[o + 1]
    rgba[o + 2] = img.data[o + 2]
    rgba[o + 3] = img.data[o + 3]
  }
  return { rgba, width: img.width, height: img.height }
}

function processFuseBeadImage(imageBuffer, apiOptions) {
  const timer = createStageTimer()
  const opts = fromApiParams(apiOptions || {})
  const loaded = loadCatalog(opts.palette_catalog)
  const restricted = restrictCatalog(loaded, opts.allowed_codes)
  const catalog = restricted.catalog
  opts.reference_catalog = restricted.reference
  const spec = getBeadSpec(opts.bead_spec)
  const notes = []
  const subject = extractSubject(imageBuffer, opts)
  timer.mark('decode_segment')
  const chartSrc = chartSource(imageBuffer, subject, opts)
  const chart = recognizeChart(chartSrc.rgba, chartSrc.width, chartSrc.height, catalog.colors)
  let grid = null
  let quantized = null
  if (chart) {
    opts.grid_width = chart.cellsW
    opts.grid_height = chart.cellsH
    opts.render_style = 'realistic'
    quantized = chart.result
    notes.push(chart.note)
    timer.mark('grid')
    timer.mark('quantize')
  }
  if (!quantized) {
    if (opts.render_style === 'auto') {
      opts.render_style = 'realistic'
      applyRenderStyle(opts)
    }
    if (opts.render_style === 'realistic' && opts.region_flatten !== false) {
      opts.region_flatten = false
    }
    if (subject.note) notes.push(subject.note)
    if (opts.contrast_amount > 0) {
      contrastRgba(subject.rgba, subject.width, subject.height, opts.contrast_amount)
    }
    if (opts.sharpen_amount > 0) {
      sharpenRgba(subject.rgba, subject.width, subject.height, opts.sharpen_amount)
    }

    grid = buildCellGrid(subject, opts)
    timer.mark('grid')
    quantized = quantizeCells(grid, catalog, opts)
    timer.mark('quantize')
  }
  // 限定了自有色号时缺色是用户自己的选择，不再建议换整套色卡
  if (!opts.reference_catalog && grid) {
    const cellLab = []
    for (let i = 0; i < grid.mask.length; i++) {
      if (grid.mask[i]) cellLab.push(rgbToLab(grid.rgb[i * 3], grid.rgb[i * 3 + 1], grid.rgb[i * 3 + 2]))
    }
    const advice = catalogAdvice(cellLab, catalog.catalog_id, spec.id)
    if (advice) notes.push(advice)
    timer.mark('catalog_advice')
  }
  const substitutions = quantized.substitutions || []
  if (substitutions.length) {
    notes.push(
      '缺色近似：' +
        substitutions
          .slice(0, 6)
          .map((s) => s.wanted_code + '→' + s.used_code)
          .join('、')
    )
  }

  const cellPx = opts.sheet_cell_px || autoSheetCellPx(opts, quantized.palette)

  const gridData = {
    cellsW: quantized.cellsW,
    cellsH: quantized.cellsH,
    labels: Array.from(quantized.labels),
    palette: quantized.palette.map((c) => ({ code: c.code, name: c.name, group: c.group || '', rgb: c.rgb })),
    render: {
      cellPx,
      beadSpec: spec.id,
      drawBoardLines: !!opts.draw_board_lines,
      drawCodes: true,
      drawAxes: opts.draw_axes !== false,
      boldEvery: opts.bold_every,
      spareRatio: opts.spare_ratio
    }
  }
  const rendered = renderGridSheet(gridData, quantized.counts, notes)
  const { sheetPng, rows, boards, tips } = rendered
  timer.mark('render_png')
  const timings = timer.result()
  console.log('[fuseBeadLocal] timings_ms', JSON.stringify(timings))

  const cw = grid ? grid.subjectCells[0] : quantized.cellsW
  const ch = grid ? grid.subjectCells[1] : quantized.cellsH
  const widthMm = Math.round(cw * spec.bead_mm * 10) / 10
  const heightMm = Math.round(ch * spec.bead_mm * 10) / 10

  const meta = {
    grid_width: opts.grid_width,
    grid_height: opts.grid_height,
    color_count: quantized.color_count,
    total_beads: quantized.total_beads,
    mean_delta_e: Math.round(quantized.mean_delta_e * 100) / 100,
    max_delta_e: Math.round(quantized.max_delta_e * 100) / 100,
    substitutions,
    palette: rows.map((r) => ({
      index: r.index,
      code: r.code,
      name: r.name,
      hex: r.hex,
      rgb: r.rgb
    })),
    boards,
    tips,
    message:
      '本地 ' +
      opts.grid_width +
      '×' +
      opts.grid_height +
      ' · ' +
      quantized.color_count +
      '色 · ' +
      quantized.total_beads +
      '豆 · 同色阈值 ' +
      opts.merge_delta_e,
    palette_catalog: catalog.catalog_id,
    bead_spec: spec.id,
    render_style: opts.render_style,
    physical_size_mm: [widthMm, heightMm],
    engine: 'local-js-full',
    stats: quantized.stats,
    timings_ms: timings
  }

  return { sheetPng, meta, gridData }
}

function countLabels(labels, k) {
  const counts = new Array(k).fill(0)
  for (let i = 0; i < labels.length; i++) if (labels[i] >= 0) counts[labels[i]]++
  return counts
}

/** 由网格数据（每格色号下标 + 色板）出施工图；优化/回退后复用 */
function renderGridSheet(gridData, counts, extraTips) {
  const r = gridData.render || {}
  const spec = getBeadSpec(r.beadSpec)
  const labels = Int32Array.from(gridData.labels)
  const cnt = counts || countLabels(labels, gridData.palette.length)
  const rows = buildColorRows(gridData.palette, cnt, r.spareRatio != null ? r.spareRatio : 0.08)
  const boards = buildBoards(gridData.cellsW, gridData.cellsH, spec.board_cells)
  const tips = buildTips(rows, spec, boards, r.drawBoardLines).concat(extraTips || [])
  const sheetPng = renderConstructionSheet(
    {
      labels,
      cellsW: gridData.cellsW,
      cellsH: gridData.cellsH,
      palette: gridData.palette,
      counts: cnt
    },
    {
      cellPx: r.cellPx || 14,
      boardCells: r.drawBoardLines ? spec.board_cells : 0,
      drawCodes: true,
      drawAxes: r.drawAxes !== false,
      boldEvery: r.boldEvery || 10
    }
  )
  const total = cnt.reduce((a, b) => a + b, 0)
  const colorCount = cnt.filter((n) => n > 0).length
  return { sheetPng, rows, boards, tips, counts: cnt, total, colorCount }
}

/** 列表用缩略图：只画色格，不带色号/坐标/图例，体积通常只有几 KB */
function renderGridThumbnail(gridData, maxEdge) {
  const { PNG } = require('pngjs')
  const W = gridData.cellsW
  const H = gridData.cellsH
  const cell = Math.max(2, Math.floor((maxEdge || 320) / Math.max(W, H)))
  const png = new PNG({ width: W * cell, height: H * cell })
  const data = png.data
  const paper = C.PAPER_RGB
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const li = gridData.labels[y * W + x]
      const c = li >= 0 && gridData.palette[li] ? gridData.palette[li].rgb : { r: paper[0], g: paper[1], b: paper[2] }
      for (let py = 0; py < cell; py++) {
        let o = ((y * cell + py) * W * cell + x * cell) * 4
        for (let px = 0; px < cell; px++, o += 4) {
          data[o] = c.r
          data[o + 1] = c.g
          data[o + 2] = c.b
          data[o + 3] = 255
        }
      }
    }
  }
  return PNG.sync.write(png, { filterType: 4, deflateLevel: 6, deflateStrategy: 0 })
}

module.exports = {
  processFuseBeadImage,
  renderGridSheet,
  renderGridThumbnail,
  getLocalMetaDefaults
}
