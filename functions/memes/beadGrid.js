function parseHex(hex) {
  if (!hex) return null
  let s = String(hex).trim().replace('#', '')
  if (s.length === 3) {
    s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2]
  }
  if (s.length !== 6) return null
  return {
    r: parseInt(s.slice(0, 2), 16),
    g: parseInt(s.slice(2, 4), 16),
    b: parseInt(s.slice(4, 6), 16)
  }
}

function rgbToHex(r, g, b) {
  const h = (n) => {
    const v = Math.max(0, Math.min(255, Math.round(n)))
    return (v < 16 ? '0' : '') + v.toString(16)
  }
  return '#' + h(r) + h(g) + h(b)
}

function rgbFromItem(item) {
  if (!item) return null
  const hex = item.hex || item.color
  if (hex) return parseHex(hex)
  const rgb = item.rgb
  if (Array.isArray(rgb) && rgb.length >= 3) {
    return { r: Number(rgb[0]), g: Number(rgb[1]), b: Number(rgb[2]) }
  }
  if (rgb && typeof rgb === 'object') {
    const r = Number(rgb.r)
    const g = Number(rgb.g)
    const b = Number(rgb.b)
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return { r, g, b }
  }
  return null
}

function normalizePalette(raw) {
  const list = (raw || []).map((item, index) => {
    const rgb = rgbFromItem(item)
    if (!rgb) return null
    const hexRaw = (item && (item.hex || item.color)) || ''
    const hex = hexRaw
      ? hexRaw.charAt(0) === '#'
        ? hexRaw
        : '#' + hexRaw
      : rgbToHex(rgb.r, rgb.g, rgb.b)
    return {
      index: item.index != null ? item.index : index,
      code: (item && item.code) || '',
      name: (item && item.name) || '',
      hex,
      rgb
    }
  }).filter(Boolean)
  return list
}

/** 下发给画板：保留槽位顺序，避免滤掉缺色后格子索引错位 */
function paletteForClient(raw) {
  return (raw || []).map((item, index) => {
    const rgb = rgbFromItem(item) || { r: 204, g: 204, b: 204 }
    const hexRaw = (item && (item.hex || item.color)) || ''
    const hex = hexRaw
      ? hexRaw.charAt(0) === '#'
        ? hexRaw
        : '#' + hexRaw
      : rgbToHex(rgb.r, rgb.g, rgb.b)
    return {
      index: item && item.index != null ? item.index : index,
      code: (item && item.code) || '',
      name: (item && item.name) || '',
      hex,
      rgb
    }
  })
}

function paletteFromGridJson(obj) {
  if (!obj || typeof obj !== 'object') return []
  const p = obj.palette || obj.colors || obj.palette_colors
  return Array.isArray(p) ? p : []
}

function nearestPaletteIndex(rgb, palette) {
  if (!palette || !palette.length) return 0
  const q = {
    r: Math.round(rgb.r),
    g: Math.round(rgb.g),
    b: Math.round(rgb.b)
  }
  let best = 0
  let dist = Infinity
  for (let i = 0; i < palette.length; i++) {
    const p = palette[i].rgb
    const dr = q.r - p.r
    const dg = q.g - p.g
    const db = q.b - p.b
    const d = dr * dr + dg * dg + db * db
    if (d < dist) {
      dist = d
      best = i
    }
  }
  return best
}

function buildPaletteLookup(palette) {
  const byCatalogIndex = new Map()
  const byCode = new Map()
  for (let i = 0; i < palette.length; i++) {
    byCatalogIndex.set(i, i)
    const p = palette[i]
    if (p.index != null && p.index !== '') byCatalogIndex.set(Number(p.index), i)
    if (p.code) {
      const code = String(p.code)
      byCode.set(code, i)
      byCode.set(code.toUpperCase(), i)
    }
  }
  return { byCatalogIndex, byCode }
}

function resolveMatrixCellIndex(cell, palette, lookup) {
  if (cell == null || !palette.length) return 0
  if (typeof cell === 'object') {
    if (cell.code) return resolveMatrixCellIndex(cell.code, palette, lookup)
    if (cell.palette_index != null) return resolveMatrixCellIndex(cell.palette_index, palette, lookup)
    if (cell.catalog_index != null) return resolveMatrixCellIndex(cell.catalog_index, palette, lookup)
    if (cell.color_index != null) return resolveMatrixCellIndex(cell.color_index, palette, lookup)
    if (cell.index != null) return resolveMatrixCellIndex(cell.index, palette, lookup)
    if (cell.hex || cell.color) {
      const hex = cell.hex || cell.color
      return nearestPaletteIndex(parseHex(hex) || { r: 0, g: 0, b: 0 }, palette)
    }
    return 0
  }
  if (typeof cell === 'string') {
    const s = cell.trim()
    if (!s) return 0
    if (s.charAt(0) === '#') return nearestPaletteIndex(parseHex(s) || { r: 0, g: 0, b: 0 }, palette)
    if (lookup.byCode.has(s)) return lookup.byCode.get(s)
    if (lookup.byCode.has(s.toUpperCase())) return lookup.byCode.get(s.toUpperCase())
    const found = palette.findIndex((p) => String(p.code).toUpperCase() === s.toUpperCase())
    return found >= 0 ? found : 0
  }
  if (typeof cell === 'number') {
    const n = cell
    if (lookup.byCatalogIndex.has(n)) return lookup.byCatalogIndex.get(n)
    const byField = palette.findIndex((p) => Number(p.index) === n)
    if (byField >= 0) return byField
    if (n >= 0 && n < palette.length) return n
    if (lookup.byCatalogIndex.has(n - 1)) return lookup.byCatalogIndex.get(n - 1)
    const byField1 = palette.findIndex((p) => Number(p.index) === n - 1)
    if (byField1 >= 0) return byField1
    return 0
  }
  return 0
}

function extractMatrixRaw(obj) {
  if (!obj || typeof obj !== 'object') return null
  let m = obj.matrix || obj.grid || obj.cells || obj.data || obj.bead_grid
  if (!m && obj.grid_data) m = obj.grid_data.matrix || obj.grid_data.grid || obj.grid_data.cells
  if (!m && Array.isArray(obj.beads)) {
    const w = Number(obj.grid_width) || 0
    const h = Number(obj.grid_height) || 0
    if (w > 0 && h > 0 && obj.beads.length === w * h) {
      m = []
      for (let r = 0; r < h; r++) {
        const row = []
        for (let c = 0; c < w; c++) row.push(obj.beads[r * w + c])
        m.push(row)
      }
    }
  }
  return m
}

function matrixFromGridJson(obj, palette) {
  if (!obj || typeof obj !== 'object' || !palette.length) return null
  const m = extractMatrixRaw(obj)
  if (!Array.isArray(m) || !m.length) return null
  const rows = m.length
  const cols = Array.isArray(m[0]) ? m[0].length : 0
  if (!cols) return null
  const lookup = buildPaletteLookup(palette)
  const cells = []
  for (let r = 0; r < rows; r++) {
    const row = []
    for (let c = 0; c < cols; c++) {
      const idx = resolveMatrixCellIndex(m[r][c], palette, lookup)
      row.push(Math.max(0, Math.min(palette.length - 1, idx)))
    }
    cells.push(row)
  }
  return { rows, cols, cells }
}

module.exports = {
  normalizePalette,
  paletteForClient,
  paletteFromGridJson,
  matrixFromGridJson
}
