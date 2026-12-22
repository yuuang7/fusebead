const fusePalettes = require('./fuseBeadPalettes')
const fuseSpecs = require('./fuseBeadSpecs')
const fuseBeadGrid = require('./fuseBeadGrid')
const PALETTE_DATA = require('./beadPaletteData')

const GRID_MIN = fuseBeadGrid.GRID_MIN
const GRID_MAX = fuseBeadGrid.GRID_MAX
const DEFAULT_GRID = fuseBeadGrid.DEFAULT_GRID
const GRID_PRESETS = fuseBeadGrid.GRID_PRESETS

const RENDER_STYLES_FALLBACK = [
  { id: 'auto', label: '自动', description: '保留原图颜色与边界，减少相近区域的换色；现成图纸优先读格线' },
  { id: 'cartoon', label: '卡通 / 表情包', description: '平涂色块、保描边，适合插画与表情' },
  {
    id: 'realistic',
    label: '写实 / 照片',
    description: '贴近原图色调和明暗，减少相近区域的换色；可在结果页调节同色阈值'
  }
]

function canonicalStyle(raw) {
  const rs = String(raw || 'auto').toLowerCase()
  if (rs === 'cartoon' || rs === 'illustration') return 'cartoon'
  if (rs === 'realistic' || rs === 'photo' || rs === 'real') return 'realistic'
  return 'auto'
}

function paramsFromMeta(meta) {
  const d = (meta && meta.defaults) || {}
  const render_style = canonicalStyle(d.render_style || 'auto')
  return {
    grid_width: DEFAULT_GRID,
    grid_height: DEFAULT_GRID,
    max_colors: Number(d.max_colors != null ? d.max_colors : 36),
    merge_delta_e: Number(d.merge_delta_e != null ? d.merge_delta_e : 3),
    bead_spec: d.bead_spec || 'midi_5mm',
    palette_catalog: d.palette_catalog || 'mard-221',
    remove_background: !!d.remove_background,
    draw_codes: true,
    render_style,
    dither: false,
    limit_colors: false,
    sync: false
  }
}

function clampInt(val, min, max, fallback) {
  const n = Number(val)
  if (Number.isNaN(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}

function clampGrid(val, fallback) {
  return clampInt(val, GRID_MIN, GRID_MAX, fallback)
}

function parseGridInput(raw, prev) {
  const s = String(raw == null ? '' : raw).trim()
  if (s === '') return ''
  if (!/^\d+$/.test(s)) return prev
  const n = Number(s)
  if (n > GRID_MAX) return GRID_MAX
  return n
}

function ensureAutoStyle(list) {
  const styles = (list || []).filter((item) => item && item.id && item.id !== 'outline')
  if (!styles.some((item) => item.id === 'auto')) {
    styles.unshift(RENDER_STYLES_FALLBACK[0])
  }
  return styles
}
function ownedFromCatalog(catalogId) {
  const raw = PALETTE_DATA[catalogId] || PALETTE_DATA['mard-221']
  const ownedSwatches = []
  const ownedOn = {}
  String(raw || '').split(',').forEach((item) => {
    const parts = item.split(':')
    const code = parts[0]
    const hex = parts[1]
    if (!code || !hex) return
    ownedSwatches.push({ code, hex: '#' + hex })
    ownedOn[code] = true
  })
  return { ownedSwatches, ownedOn, ownedCount: ownedSwatches.length }
}

function buildBeadMetaView(meta) {
  const m = meta && typeof meta === 'object' ? meta : {}
  const paletteCatalogs = fusePalettes.enrichPaletteCatalogs(m.palette_catalogs)
  const beadSpecs = fuseSpecs.enrichBeadSpecs(m.bead_specs)
  return {
    minGrid: GRID_MIN,
    maxGrid: GRID_MAX,
    gridSizes: GRID_PRESETS,
    minColors: Number(m.min_colors != null ? m.min_colors : 2),
    maxColors: Number(m.max_color_count != null ? m.max_color_count : m.max_colors != null ? m.max_colors : 96),
    minMerge: Number(m.min_merge_delta_e != null ? m.min_merge_delta_e : 0),
    maxMerge: Number(m.max_merge_delta_e != null ? m.max_merge_delta_e : 12),
    paletteCatalogs,
    beadSpecs,
    defaultsLabel: '最长边 ' + DEFAULT_GRID,
    renderStyles: ensureAutoStyle(m.render_styles && m.render_styles.length ? m.render_styles : RENDER_STYLES_FALLBACK)
  }
}

module.exports = {
  GRID_MIN,
  GRID_MAX,
  DEFAULT_GRID,
  GRID_PRESETS,
  RENDER_STYLES_FALLBACK,
  paramsFromMeta,
  clampInt,
  clampGrid,
  parseGridInput,
  ownedFromCatalog,
  buildBeadMetaView
}
