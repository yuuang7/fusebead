const { PNG } = require('pngjs')
const C = require('./constants')

/** 5×7 单像素无衬线，比 3×5 方块字更细、更干净 */
const FONT_W = 5
const FONT_H = 7
const FONT = {
  '0': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['01110', '10001', '00001', '00110', '00001', '10001', '01110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '10001', '01111', '00001', '01110'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '-': ['00000', '00000', '00000', '01110', '00000', '00000', '00000'],
  '×': ['00000', '10001', '01010', '00100', '01010', '10001', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000']
}

function beadRgb(bead) {
  if (!bead) return null
  const rgb = bead.rgb
  if (!rgb) return null
  if (Array.isArray(rgb)) {
    return { r: rgb[0] | 0, g: rgb[1] | 0, b: rgb[2] | 0 }
  }
  return { r: rgb.r | 0, g: rgb.g | 0, b: rgb.b | 0 }
}

function setPx(data, w, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= w) return
  const i = (y * w + x) * 4
  data[i] = r
  data[i + 1] = g
  data[i + 2] = b
  data[i + 3] = a
}

function fillRect(data, w, h, x0, y0, rw, rh, r, g, b) {
  const xs = Math.max(0, x0)
  const xe = Math.min(w, x0 + rw)
  const ye = Math.min(h, y0 + rh)
  for (let y = Math.max(0, y0); y < ye; y++) {
    let i = (y * w + xs) * 4
    for (let x = xs; x < xe; x++, i += 4) {
      data[i] = r
      data[i + 1] = g
      data[i + 2] = b
      data[i + 3] = 255
    }
  }
}

function drawChar(data, imgW, imgH, ch, x, y, scale, r, g, b) {
  const rows = FONT[ch] || FONT[String(ch).toUpperCase()] || FONT['-']
  for (let row = 0; row < rows.length; row++) {
    const line = rows[row]
    for (let col = 0; col < line.length; col++) {
      if (line[col] !== '1') continue
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          setPx(data, imgW, x + col * scale + sx, y + row * scale + sy, r, g, b, 255)
        }
      }
    }
  }
}

function textPixelWidth(text, scale) {
  const t = String(text)
  if (!t.length) return 0
  return t.length * FONT_W * scale + (t.length - 1) * scale
}

function pickAxisNumberColors(count) {
  const pool = C.AXIS_NUMBER_PALETTE
  const n = pool.length
  const colors = []
  const recent = []
  for (let i = 0; i < count; i++) {
    const blocked = {}
    for (let k = 0; k < recent.length; k++) blocked[recent[k]] = true
    const candidates = []
    for (let j = 0; j < n; j++) {
      if (!blocked[j]) candidates.push(j)
    }
    const opts = candidates.length ? candidates : [0]
    const idx = opts[Math.floor(Math.random() * opts.length)]
    colors.push(pool[idx])
    recent.push(idx)
    if (recent.length > 2) recent.shift()
  }
  return colors
}

function drawLabel(data, imgW, imgH, text, cx, cy, scale, r, g, b) {
  const t = String(text)
  const tw = textPixelWidth(t, scale)
  const th = FONT_H * scale
  const x0 = Math.round(cx - tw / 2)
  const y0 = Math.round(cy - th / 2)
  const charW = FONT_W * scale
  const gap = scale
  for (let i = 0; i < t.length; i++) {
    drawChar(data, imgW, imgH, t[i], x0 + i * (charW + gap), y0, scale, r, g, b)
  }
}

function drawCode(data, imgW, imgH, code, cx, cy, cellPx, rgb) {
  const text = String(code || '').toUpperCase().slice(0, 4)
  if (!text || cellPx < 10) return
  const n = text.length
  const maxW = cellPx - 4
  const maxH = cellPx - 2
  let scale = Math.min(
    Math.max(1, Math.floor(maxW / (n * FONT_W + Math.max(0, n - 1)))),
    Math.max(1, Math.floor(maxH / FONT_H))
  )
  let gap = scale
  let charW = FONT_W * scale
  let totalW = n * charW + (n - 1) * gap
  if (totalW > maxW) {
    gap = 0
    totalW = n * charW
  }
  if (totalW > cellPx - 2) return
  const x0 = Math.round(cx - totalW / 2)
  const y0 = Math.round(cy - (FONT_H * scale) / 2)
  const lum = 0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b
  const fg = lum > 140 ? { r: 28, g: 28, b: 32 } : { r: 248, g: 248, b: 250 }
  for (let i = 0; i < text.length; i++) {
    drawChar(data, imgW, imgH, text[i], x0 + i * (charW + gap), y0, scale, fg.r, fg.g, fg.b)
  }
}

function parseBeadCode(code) {
  const s = String(code || '').toUpperCase()
  const m = s.match(/^([A-Z]+)(\d+)$/)
  if (m) return { prefix: m[1], num: parseInt(m[2], 10), raw: s }
  return { prefix: s, num: 0, raw: s }
}

function compareBeadCodes(a, b) {
  const pa = parseBeadCode(a)
  const pb = parseBeadCode(b)
  if (pa.prefix !== pb.prefix) return pa.prefix < pb.prefix ? -1 : 1
  if (pa.num !== pb.num) return pa.num - pb.num
  if (pa.raw === pb.raw) return 0
  return pa.raw < pb.raw ? -1 : 1
}

function legendEntries(quantized) {
  const palette = quantized.palette || []
  const counts = quantized.counts || []
  const rows = []
  for (let i = 0; i < palette.length; i++) {
    const count = counts[i] || 0
    if (count <= 0) continue
    rows.push({ bead: palette[i], count })
  }
  rows.sort((a, b) => compareBeadCodes(a.bead && a.bead.code, b.bead && b.bead.code))
  return rows
}

function cellPxForCodes(palette, current) {
  let longest = 1
  const list = palette || []
  for (let i = 0; i < list.length; i++) {
    const n = String((list[i] && list[i].code) || '').length
    if (n > longest) longest = Math.min(4, n)
  }
  return Math.max(Number(current) || 14, longest * (FONT_W + 1) + 4)
}

function renderConstructionSheet(quantized, options) {
  const boardCells = options.boardCells || 0
  const drawCodes = options.drawCodes !== false
  const drawAxes = options.drawAxes !== false
  const boldEvery = options.boldEvery || 10
  const { cellsW, cellsH, palette } = quantized
  const cellPx = drawCodes ? cellPxForCodes(palette, options.cellPx || 14) : options.cellPx || 14
  const labels = quantized.labels
  const isFlat = labels instanceof Int32Array
  const gridW = cellsW * cellPx
  const gridH = cellsH * cellPx
  const maxNum = Math.max(cellsW, cellsH)
  const axisScale = cellPx >= 24 && maxNum < 100 ? 2 : 1
  const maxAxisW = textPixelWidth(String(maxNum), axisScale)
  const gutterX = drawAxes ? Math.max(28, maxAxisW + 12) : 8
  const gutterY = drawAxes ? Math.max(22, FONT_H * axisScale + 12) : 8
  const legendItemW = 78
  const legendRowH = 22
  const legendList = legendEntries(quantized)
  const legendFit = Math.max(1, Math.floor(gridW / legendItemW))
  const legendCols = Math.max(1, Math.min(legendList.length || 1, 10, legendFit))
  const legendRows = legendList.length ? Math.ceil(legendList.length / legendCols) : 0
  const legendH = legendRows ? 20 + legendRows * legendRowH : 8
  const legendW = legendCols * legendItemW
  const imgW = gutterX + Math.max(gridW, legendW) + gutterX
  const imgH = gutterY + gridH + gutterY + legendH
  const png = new PNG({ width: imgW, height: imgH })
  fillRect(png.data, imgW, imgH, 0, 0, imgW, imgH, C.PAPER_RGB[0], C.PAPER_RGB[1], C.PAPER_RGB[2])

  const ox = gutterX
  const oy = gutterY

  for (let y = 0; y < cellsH; y++) {
    for (let x = 0; x < cellsW; x++) {
      const idx = y * cellsW + x
      const li = isFlat ? labels[idx] : labels[y][x]
      if (li < 0) continue
      const bead = palette[li]
      const c = beadRgb(bead)
      if (!c) continue
      fillRect(png.data, imgW, imgH, ox + x * cellPx, oy + y * cellPx, cellPx, cellPx, c.r, c.g, c.b)
    }
  }
  if (drawCodes) {
    for (let y = 0; y < cellsH; y++) {
      for (let x = 0; x < cellsW; x++) {
        const idx = y * cellsW + x
        const li = isFlat ? labels[idx] : labels[y][x]
        if (li < 0) continue
        const bead = palette[li]
        const c = beadRgb(bead)
        if (!c) continue
        drawCode(
          png.data,
          imgW,
          imgH,
          bead.code,
          ox + x * cellPx + cellPx / 2,
          oy + y * cellPx + cellPx / 2,
          cellPx,
          c
        )
      }
    }
  }

  const line = (x1, y1, x2, y2, thick, r, g, b) => {
    if (x1 === x2) {
      for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) {
        for (let t = 0; t < thick; t++) setPx(png.data, imgW, x1 + t, y, r, g, b, 255)
      }
    } else {
      for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) {
        for (let t = 0; t < thick; t++) setPx(png.data, imgW, x, y1 + t, r, g, b, 255)
      }
    }
  }

  for (let x = 0; x <= cellsW; x++) {
    const thick = x % boldEvery === 0 ? 2 : 1
    line(ox + x * cellPx, oy, ox + x * cellPx, oy + gridH, thick, C.GRID_LINE_RGB[0], C.GRID_LINE_RGB[1], C.GRID_LINE_RGB[2])
  }
  for (let y = 0; y <= cellsH; y++) {
    const thick = y % boldEvery === 0 ? 2 : 1
    line(ox, oy + y * cellPx, ox + gridW, oy + y * cellPx, thick, C.GRID_LINE_RGB[0], C.GRID_LINE_RGB[1], C.GRID_LINE_RGB[2])
  }

  if (drawAxes) {
    const colColors = pickAxisNumberColors(cellsW)
    const rowColors = pickAxisNumberColors(cellsH)
    for (let x = 0; x < cellsW; x++) {
      const rgb = colColors[x]
      const cx = ox + x * cellPx + cellPx / 2
      drawLabel(png.data, imgW, imgH, String(x + 1), cx, oy - gutterY / 2, axisScale, rgb[0], rgb[1], rgb[2])
      drawLabel(png.data, imgW, imgH, String(x + 1), cx, oy + gridH + gutterY / 2, axisScale, rgb[0], rgb[1], rgb[2])
    }
    for (let y = 0; y < cellsH; y++) {
      const rgb = rowColors[y]
      const cy = oy + y * cellPx + cellPx / 2
      drawLabel(png.data, imgW, imgH, String(y + 1), ox - gutterX / 2, cy, axisScale, rgb[0], rgb[1], rgb[2])
      drawLabel(png.data, imgW, imgH, String(y + 1), ox + gridW + gutterX / 2, cy, axisScale, rgb[0], rgb[1], rgb[2])
    }
  }

  if (boardCells > 0) {
    for (let x = boardCells; x < cellsW; x += boardCells) {
      line(ox + x * cellPx, oy, ox + x * cellPx, oy + gridH, 2, C.BOARD_LINE_RGB[0], C.BOARD_LINE_RGB[1], C.BOARD_LINE_RGB[2])
    }
    for (let y = boardCells; y < cellsH; y += boardCells) {
      line(ox, oy + y * cellPx, ox + gridW, oy + y * cellPx, 2, C.BOARD_LINE_RGB[0], C.BOARD_LINE_RGB[1], C.BOARD_LINE_RGB[2])
    }
  }

  const ly = oy + gridH + gutterY + 8
  for (let i = 0; i < legendList.length; i++) {
    const bead = legendList[i].bead
    const c = beadRgb(bead)
    if (!c) continue
    const row = Math.floor(i / legendCols)
    const col = i % legendCols
    const lx = ox + col * legendItemW
    const yy = ly + row * legendRowH
    fillRect(png.data, imgW, imgH, lx, yy, 14, 14, c.r, c.g, c.b)
    const code = String(bead.code || '') + ' ×' + legendList[i].count
    for (let ci = 0; ci < code.length; ci++) {
      drawChar(png.data, imgW, imgH, code[ci], lx + 18 + ci * (FONT_W + 1), yy + 3, 1, 60, 58, 72)
    }
  }

  // 默认 filterType=-1 会对每行试 5 种滤波，施工图大块平涂用 Sub 即可
  return PNG.sync.write(png, { filterType: 4, deflateLevel: 6, deflateStrategy: 0 })
}

module.exports = {
  renderConstructionSheet
}
