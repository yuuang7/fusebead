/** 生成风格：卡通（平涂+保线） vs 写实（保细节铺格） */

const RENDER_STYLES = [
  {
    id: 'cartoon',
    label: '卡通 / 表情包',
    description: '色块平涂、描边连续，适合线条清晰的插画与表情'
  },
  {
    id: 'realistic',
    label: '写实 / 照片',
    description: '按格对原图超采样像素取色（不平涂分区），适合照片'
  }
]

/** 写实：Lanczos 超采样后每格截尾均值，不做 Kuwahara 区域平涂 */
const LEGACY_REALISTIC = {
  region_flatten: false,
  sample_mode: 'area_mean',
  smooth_passes: 1,
  sharpen_amount: 0,
  boundary_refine_passes: 2,
  boundary_smooth_weight: 0.35,
  min_region_cells: 2,
  detail_tolerance: 3.0
}

const PRESETS = {
  cartoon: {
    region_flatten: true,
    sample_mode: 'area_mean',
    smooth_passes: 1,
    sharpen_amount: 0,
    boundary_refine_passes: 3,
    boundary_smooth_weight: 0.42,
    min_region_cells: 2,
    detail_tolerance: 3.0,
    line_dark_l: 34,
    ink_pixel_l: 33,
    ink_cell_l: 38,
    ink_cell_contrast: 12
  },
  realistic: LEGACY_REALISTIC
}

const DEFAULT_STYLE = 'realistic'

function normalizeRenderStyle(id) {
  const s = String(id || '').trim().toLowerCase()
  if (s === 'realistic' || s === 'photo' || s === 'real') return 'realistic'
  return 'cartoon'
}

function applyRenderStyle(opts) {
  if (!opts || typeof opts !== 'object') return opts
  const style = normalizeRenderStyle(opts.render_style)
  opts.render_style = style
  const preset = PRESETS[style]
  if (preset) Object.assign(opts, preset)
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
