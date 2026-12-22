const C = require('./constants')
const { loadCatalog } = require('./paletteCatalog')
const { DEFAULT_STYLE, normalizeRenderStyle, applyRenderStyle } = require('./renderStyles')

/** 对齐 fishes `FuseBeadProcessOptions` + `_validate` */
function defaultProcessOptions(overrides) {
  const o = {
    grid_width: C.DEFAULT_GRID,
    grid_height: C.DEFAULT_GRID,
    bead_spec: 'midi_5mm',
    palette_catalog: 'mard-221',
    max_colors: 36,
    remove_background: false,
    draw_codes: true,
    merge_delta_e: C.DEFAULT_MERGE_DELTA_E,
    margin_cells: 0,
    min_usage_cells: 2,
    smooth_passes: 1,
    detail_tolerance: 3.0,
    keep_largest_subject: false,
    min_region_cells: 2,
    sample_mode: 'area_mean',
    region_flatten: true,
    boundary_refine_passes: 2,
    boundary_edge_de: 10,
    boundary_smooth_weight: 0.35,
    color_metric: 'ciede2000',
    map_full_image: true,
    background_tolerance: 12.0,
    coverage_threshold: 0.45,
    sharpen_amount: 0,
    contrast_amount: 0,
    prequant: false,
    linear_average: true,
    allowed_codes: [],
    draw_axes: true,
    draw_board_lines: true,
    bold_every: 10,
    sheet_cell_px: 0,
    pattern_cell_px: 16,
    spare_ratio: 0.08,
    dither: false,
    dither_strength: 0.55,
    render_style: DEFAULT_STYLE
  }
  for (const [k, v] of Object.entries(overrides || {})) {
    if (v !== undefined) o[k] = v
  }
  return applyRenderStyle(o)
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v))
}

function validateProcessOptions(opts) {
  opts.grid_width = clamp(Math.round(opts.grid_width), C.MIN_GRID, C.MAX_GRID)
  opts.grid_height = clamp(Math.round(opts.grid_height), C.MIN_GRID, C.MAX_GRID)
  const catalog = loadCatalog(opts.palette_catalog)
  const upper = Math.min(C.MAX_COLORS, catalog.colors.length)
  opts.max_colors = clamp(Math.round(opts.max_colors), C.MIN_COLORS, upper)
  opts.margin_cells = clamp(Math.round(opts.margin_cells), 0, 8)
  if (opts.margin_cells * 2 >= Math.min(opts.grid_width, opts.grid_height)) {
    opts.margin_cells = Math.max(0, Math.floor(Math.min(opts.grid_width, opts.grid_height) / 4))
  }
  if (opts.color_metric !== 'ciede2000' && opts.color_metric !== 'lab76' && opts.color_metric !== 'weighted_rgb') {
    opts.color_metric = 'ciede2000'
  }
  if (
    opts.sample_mode !== 'dominant' &&
    opts.sample_mode !== 'area_mean' &&
    opts.sample_mode !== 'center' &&
    opts.sample_mode !== 'precise'
  ) {
    opts.sample_mode = 'area_mean'
  }
  opts.background_tolerance = clamp(opts.background_tolerance, 2, 40)
  opts.coverage_threshold = clamp(opts.coverage_threshold, 0.1, 0.9)
  opts.sharpen_amount = clamp(opts.sharpen_amount, 0, 1.5)
  opts.contrast_amount = clamp(Number(opts.contrast_amount) || 0, 0, 0.45)
  opts.prequant = !!opts.prequant
  opts.linear_average = opts.linear_average !== false
  opts.allowed_codes = Array.isArray(opts.allowed_codes)
    ? opts.allowed_codes
        .map((c) => String(c || '').trim().toUpperCase())
        .filter(Boolean)
        .slice(0, 400)
    : []
  opts.merge_delta_e = clamp(opts.merge_delta_e, 0, 12)
  opts.min_usage_cells = clamp(Math.round(opts.min_usage_cells), 0, 200)
  opts.smooth_passes = clamp(Math.round(opts.smooth_passes), 0, 4)
  opts.detail_tolerance = clamp(opts.detail_tolerance, 0, 12)
  opts.min_region_cells = clamp(Math.round(opts.min_region_cells), 1, 12)
  opts.bold_every = clamp(Math.round(opts.bold_every), 2, 20)
  opts.sheet_cell_px = opts.sheet_cell_px > 0 ? clamp(Math.round(opts.sheet_cell_px), 10, 48) : 0
  opts.pattern_cell_px = clamp(Math.round(opts.pattern_cell_px), 4, 40)
  opts.spare_ratio = clamp(opts.spare_ratio, 0, 0.3)
  opts.boundary_refine_passes = clamp(Math.round(opts.boundary_refine_passes != null ? opts.boundary_refine_passes : 2), 0, 6)
  opts.render_style = normalizeRenderStyle(opts.render_style)
  opts.dither = !!opts.dither && opts.render_style === 'realistic'
  opts.mirror = !!opts.mirror
  if (opts.render_style === 'realistic') {
    opts.dither = false
    opts.prequant = false
    opts.smooth_passes = 0
    opts.boundary_refine_passes = 0
    opts.focus_weight = 0
  }
  opts.draw_codes = true
  opts.dither_strength = clamp(Number(opts.dither_strength) || 0, 0, 1)
  return opts
}

function fromApiParams(api) {
  const apiObj = api || {}
  return validateProcessOptions(
    defaultProcessOptions({
      grid_width: apiObj.grid_width,
      grid_height: apiObj.grid_height,
      max_colors: apiObj.max_colors,
      merge_delta_e: apiObj.merge_delta_e,
      palette_catalog: apiObj.palette_catalog,
      bead_spec: apiObj.bead_spec,
      remove_background: apiObj.remove_background,
      draw_codes: apiObj.draw_codes,
      dither: apiObj.dither,
      mirror: apiObj.mirror,
      render_style: apiObj.render_style,
      allowed_codes: apiObj.allowed_codes,
      prequant: apiObj.prequant
    })
  )
}

module.exports = {
  defaultProcessOptions,
  validateProcessOptions,
  fromApiParams
}
