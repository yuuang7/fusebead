/** 生成风格：卡通（平涂+保线） vs 写实（保细节铺格） */

const RENDER_STYLES = [
  {
    id: 'auto',
    label: '自动',
    description: '保留原图颜色与边界，减少相近区域的换色；现成图纸优先读格线'
  },
  {
    id: 'cartoon',
    label: '卡通 / 表情包',
    description: '色块平涂、描边连续，适合线条清晰的插画与表情'
  },
  {
    id: 'realistic',
    label: '写实 / 照片',
    description: '贴近原图色调和明暗，减少相近区域的换色；可在结果页调节同色阈值'
  }
]

/** 写实与自动共享原图采样，由配色优化统一处理邻格关系。 */
const REALISTIC = {
  region_flatten: false,
  sample_mode: 'area_mean',
  smooth_passes: 0,
  sharpen_amount: 0,
  contrast_amount: 0,
  boundary_refine_passes: 0,
  boundary_smooth_weight: 0,
  min_region_cells: 1,
  detail_tolerance: 0,
  dither: false,
  prequant: false,
  focus_weight: 0
}

const PRESETS = {
  cartoon: {
    region_flatten: true,
    sample_mode: 'area_mean',
    smooth_passes: 1,
    sharpen_amount: 0.3,
    contrast_amount: 0.12,
    boundary_refine_passes: 3,
    boundary_smooth_weight: 0.42,
    min_region_cells: 2,
    detail_tolerance: 3.0,
    line_dark_l: 34,
    ink_pixel_l: 33,
    ink_cell_l: 38,
    ink_cell_contrast: 12
  },
  realistic: REALISTIC
}

const DEFAULT_STYLE = 'auto'

function normalizeRenderStyle(id) {
  const s = String(id || '').trim().toLowerCase()
  if (s === 'cartoon' || s === 'illustration') return 'cartoon'
  if (s === 'realistic' || s === 'photo' || s === 'real' || s === 'outline' || s === 'contour' || s === 'line') {
    return 'realistic'
  }
  return 'auto'
}

function applyRenderStyle(opts) {
  if (!opts || typeof opts !== 'object') return opts
  const style = normalizeRenderStyle(opts.render_style)
  opts.render_style = style
  if (style === 'auto') return opts
  const preset = PRESETS[style]
  if (preset) Object.assign(opts, preset)
  if (style === 'realistic') {
    opts.dither = false
    opts.prequant = false
  }
  return opts
}

function renderStyleOptions() {
  return RENDER_STYLES.map((s) => ({
    id: s.id,
    label: s.label,
    description: s.description
  }))
}

function renderStyleLabel(id) {
  const style = normalizeRenderStyle(id)
  const row = RENDER_STYLES.find((s) => s.id === style)
  return row ? row.label : style
}

/** 下游 Python 无 region_flatten 时，用锐化/匀色近似 */
function remoteStyleOverrides(renderStyle) {
  const style = normalizeRenderStyle(renderStyle)
  if (style === 'realistic') {
    return { sharpen_amount: 0, smooth_passes: 1 }
  }
  return { sharpen_amount: 0, smooth_passes: 2 }
}

module.exports = {
  DEFAULT_STYLE,
  RENDER_STYLES,
  normalizeRenderStyle,
  applyRenderStyle,
  renderStyleOptions,
  renderStyleLabel,
  remoteStyleOverrides
}
