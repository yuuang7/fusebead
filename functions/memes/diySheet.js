const { PNG } = require('pngjs')

function patternOriginFromGrid(obj, sheetW, sheetH, patW, patH) {
  if (!obj || typeof obj !== 'object') return null
  if (obj.layout && obj.layout.pattern) {
    const l = obj.layout.pattern
    if (l.x != null && l.y != null) return { x: Number(l.x), y: Number(l.y) }
    if (l.left != null && l.top != null) return { x: Number(l.left), y: Number(l.top) }
  }
  if (obj.render && obj.render.pattern_x != null) {
    return { x: Number(obj.render.pattern_x), y: Number(obj.render.pattern_y || 0) }
  }
  const rect = obj.pattern_rect || obj.pattern_bbox || obj.bead_rect || obj.grid_rect
  if (Array.isArray(rect) && rect.length >= 2) {
    return { x: Number(rect[0]), y: Number(rect[1]) }
  }
  const x =
    obj.pattern_offset_x != null
      ? obj.pattern_offset_x
      : obj.pattern_x != null
        ? obj.pattern_x
        : obj.grid_x != null
          ? obj.grid_x
          : obj.margin_left
  const y =
    obj.pattern_offset_y != null
      ? obj.pattern_offset_y
      : obj.pattern_y != null
        ? obj.pattern_y
        : obj.grid_y != null
          ? obj.grid_y
          : obj.margin_top
  if (x != null && y != null) return { x: Number(x), y: Number(y) }
  return {
    x: Math.max(0, Math.floor((sheetW - patW) / 2)),
    y: Math.max(0, Math.floor((sheetH - patH) / 2))
  }
}

function rgbFromPaletteItem(item) {
  if (!item) return { r: 204, g: 204, b: 204 }
  if (item.rgb && typeof item.rgb === 'object' && item.rgb.r != null) {
    return { r: item.rgb.r, g: item.rgb.g, b: item.rgb.b }
  }
  if (Array.isArray(item.rgb) && item.rgb.length >= 3) {
    return { r: Number(item.rgb[0]), g: Number(item.rgb[1]), b: Number(item.rgb[2]) }
  }
  return { r: 204, g: 204, b: 204 }
}

function renderPatternPng(cells, palette, width, height) {
  const rows = cells.length
  const cols = rows ? cells[0].length : 0
  const png = new PNG({ width, height })
  const cellW = width / cols
  const cellH = height / rows
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = cells[r][c]
      const rgb = rgbFromPaletteItem(palette[idx])
      const x0 = Math.max(0, Math.floor(c * cellW))
      const y0 = Math.max(0, Math.floor(r * cellH))
      const x1 = Math.min(width, Math.max(x0 + 1, Math.floor((c + 1) * cellW)))
      const y1 = Math.min(height, Math.max(y0 + 1, Math.floor((r + 1) * cellH)))
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * width + x) << 2
          png.data[i] = rgb.r
          png.data[i + 1] = rgb.g
          png.data[i + 2] = rgb.b
          png.data[i + 3] = 255
        }
      }
    }
  }
  return png
}

function locatePatternInSheet(sheet, pattern, hint) {
  if (hint && hint.x != null && hint.y != null) return hint
  const sw = sheet.width
  const sh = sheet.height
  const pw = pattern.width
  const ph = pattern.height
  if (pw > sw || ph > sh) return { x: 0, y: 0 }

  const samples = [
    [0, 0],
    [pw - 1, 0],
    [0, ph - 1],
    [pw - 1, ph - 1],
    [Math.floor(pw / 2), Math.floor(ph / 2)]
  ]

  let bestX = Math.max(0, Math.floor((sw - pw) / 2))
  let bestY = Math.max(0, Math.floor((sh - ph) / 2))
  let bestScore = Infinity
  const step = Math.max(2, Math.floor(Math.min(sw, sh) / 120))

  for (let y = 0; y <= sh - ph; y += step) {
    for (let x = 0; x <= sw - pw; x += step) {
      let score = 0
      for (let s = 0; s < samples.length; s++) {
        const sx = samples[s][0]
        const sy = samples[s][1]
        const si = (sy * pattern.width + sx) << 2
        const di = ((y + sy) * sw + (x + sx)) << 2
        const dr = sheet.data[di] - pattern.data[si]
        const dg = sheet.data[di + 1] - pattern.data[si + 1]
        const db = sheet.data[di + 2] - pattern.data[si + 2]
        score += dr * dr + dg * dg + db * db
      }
      if (score < bestScore) {
        bestScore = score
        bestX = x
        bestY = y
      }
    }
  }
  return { x: bestX, y: bestY }
}

function blitPng(dst, src, dx, dy) {
  for (let y = 0; y < src.height; y++) {
    const dyPos = dy + y
    if (dyPos < 0 || dyPos >= dst.height) continue
    for (let x = 0; x < src.width; x++) {
      const dxPos = dx + x
      if (dxPos < 0 || dxPos >= dst.width) continue
      const si = (y * src.width + x) << 2
      const di = (dyPos * dst.width + dxPos) << 2
      dst.data[di] = src.data[si]
      dst.data[di + 1] = src.data[si + 1]
      dst.data[di + 2] = src.data[si + 2]
      dst.data[di + 3] = src.data[si + 3] || 255
    }
  }
}

function buildDiySheet(sheetBuf, patternBuf, gridJson, cells, palette) {
  const sheet = PNG.sync.read(sheetBuf)
  const patternRef = PNG.sync.read(patternBuf)
  const rendered = renderPatternPng(cells, palette, patternRef.width, patternRef.height)
  const hint = patternOriginFromGrid(gridJson, sheet.width, sheet.height, patternRef.width, patternRef.height)
  const origin = locatePatternInSheet(sheet, patternRef, hint)
  blitPng(sheet, rendered, origin.x, origin.y)
  const out = PNG.sync.write(sheet)
  return { buf: out, width: sheet.width, height: sheet.height }
}

module.exports = {
  buildDiySheet
}
