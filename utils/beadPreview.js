/**
 * 手机端拼豆快速预览：原图按格截尾平均，先收到目标色数，再用 Lab ΔE 映射色卡。
 * 只用于云端精细施工图返回前的占位展示。
 */
const PALETTE_DATA = require('./beadPaletteData')

const paletteCache = {}

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v
}

function srgbToLinear(v) {
  v /= 255
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

function labF(t) {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116
}

function rgbToLab(r, g, b) {
  const R = srgbToLinear(r)
  const G = srgbToLinear(g)
  const B = srgbToLinear(b)
  const x = labF((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047)
  const y = labF(R * 0.2126 + G * 0.7152 + B * 0.0722)
  const z = labF((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

function labChroma(lab) {
  return Math.sqrt(lab[1] * lab[1] + lab[2] * lab[2])
}

function deltaE76sq(a, b) {
  const dl = a[0] - b[0]
  const da = a[1] - b[1]
  const db = a[2] - b[2]
  return dl * dl + da * da + db * db
}

function deltaE2000(lab1, lab2) {
  const L1 = lab1[0]
  const a1 = lab1[1]
  const b1 = lab1[2]
  const L2 = lab2[0]
  const a2 = lab2[1]
  const b2 = lab2[2]
  const C1 = Math.sqrt(a1 * a1 + b1 * b1)
  const C2 = Math.sqrt(a2 * a2 + b2 * b2)
  const Cab = (C1 + C2) / 2
  const G = 0.5 * (1 - Math.sqrt(Math.pow(Cab, 7) / (Math.pow(Cab, 7) + Math.pow(25, 7))))
  const a1p = (1 + G) * a1
  const a2p = (1 + G) * a2
  const C1p = Math.sqrt(a1p * a1p + b1 * b1)
  const C2p = Math.sqrt(a2p * a2p + b2 * b2)
  const h1p = Math.atan2(b1, a1p) * (180 / Math.PI)
  const h2p = Math.atan2(b2, a2p) * (180 / Math.PI)
  const dLp = L2 - L1
  const dCp = C2p - C1p
  let dhp = h2p - h1p
  if (dhp > 180) dhp -= 360
  if (dhp < -180) dhp += 360
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * Math.PI) / 360)
  const Lp = (L1 + L2) / 2
  const Cp = (C1p + C2p) / 2
  let hp = h1p + h2p
  if (Math.abs(h1p - h2p) > 180) hp += 360
  hp /= 2
  const T =
    1 -
    0.17 * Math.cos(((hp - 30) * Math.PI) / 180) +
    0.24 * Math.cos((2 * hp * Math.PI) / 180) +
    0.32 * Math.cos(((3 * hp + 6) * Math.PI) / 180) -
    0.2 * Math.cos(((4 * hp - 63) * Math.PI) / 180)
  const SL = 1 + (0.015 * (Lp - 50) * (Lp - 50)) / Math.sqrt(20 + (Lp - 50) * (Lp - 50))
  const SC = 1 + 0.045 * Cp
  const SH = 1 + 0.015 * Cp * T
  const dRo = 30 * Math.exp(-(((hp - 275) / 25) * ((hp - 275) / 25)))
  const RC = 2 * Math.sqrt(Math.pow(Cp, 7) / (Math.pow(Cp, 7) + Math.pow(25, 7)))
  const RT = -RC * Math.sin((2 * dRo * Math.PI) / 180)
  return Math.sqrt((dLp / SL) * (dLp / SL) + (dCp / SC) * (dCp / SC) + (dHp / SH) * (dHp / SH) + RT * (dCp / SC) * (dHp / SH))
}

function matchCost(src, pal) {
  const base = deltaE2000(src, pal)
  const cs = labChroma(src)
  const cp = labChroma(pal)
  let extra = 0
  if (cs >= 12) {
    if (cp < cs * 0.55) extra += (cs - cp) * 0.55
    if (Math.min(cs, cp) >= 10) {
      let hd = Math.abs(Math.atan2(src[2], src[1]) - Math.atan2(pal[2], pal[1])) * (180 / Math.PI)
      if (hd > 180) hd = 360 - hd
      if (hd > 18) extra += (hd - 18) * 0.16
    }
  } else if (cs < 6 && cp > cs + 3) {
    extra += (cp - cs - 3) * 1.05
  }
  const skin = src[0] >= 38 && src[0] <= 86 && src[1] >= 6 && src[1] <= 30 && src[2] >= 6 && src[2] <= 34 && cs >= 12 && cs <= 40
  if (skin) {
    if (pal[1] < 1) extra += (1 - pal[1]) * 1.15
    if (cp < 8) extra += (8 - cp) * 0.7
    let hd = Math.abs(Math.atan2(src[2], src[1]) - Math.atan2(pal[2], pal[1])) * (180 / Math.PI)
    if (hd > 180) hd = 360 - hd
    if (hd > 10) extra += (hd - 10) * 0.28
  }
  return base + extra
}

function nearest(lab, candidates, palLab, fine) {
  let best = candidates[0]
  let bestD = Infinity
  for (let k = 0; k < candidates.length; k++) {
    const p = palLab[candidates[k]]
    const d = fine ? matchCost(lab, p) : deltaE76sq(lab, p)
    if (d < bestD) {
      bestD = d
      best = candidates[k]
    }
  }
  return best
}

function loadPalette(catalogId) {
  const id = PALETTE_DATA[catalogId] ? catalogId : 'mard-221'
  if (paletteCache[id]) return paletteCache[id]
  const rgb = []
  const lab = []
  const codes = []
  PALETTE_DATA[id].split(',').forEach((item) => {
    const parts = item.split(':')
    const code = String(parts[0] || '').toUpperCase()
    const hex = parts[1] || ''
    const r = parseInt(hex.slice(0, 2), 16)
    const g = parseInt(hex.slice(2, 4), 16)
    const b = parseInt(hex.slice(4, 6), 16)
    codes.push(code)
    rgb.push([r, g, b])
    lab.push(rgbToLab(r, g, b))
  })
  paletteCache[id] = { rgb, lab, codes }
  return paletteCache[id]
}

function candidateIndices(pal, allowedCodes) {
  const all = pal.lab.map((_, i) => i)
  if (!allowedCodes || !allowedCodes.length) return all
  const allow = {}
  allowedCodes.forEach((c) => {
    allow[String(c || '').toUpperCase()] = 1
  })
  const picked = []
  for (let i = 0; i < pal.codes.length; i++) if (allow[pal.codes[i]]) picked.push(i)
  return picked.length >= 2 ? picked : all
}

function contrastPixels(data, amount) {
  if (amount <= 0) return
  const gain = 1 + amount
  for (let i = 0; i < data.length; i += 4) {
    data[i] = clampByte((data[i] - 128) * gain + 128)
    data[i + 1] = clampByte((data[i + 1] - 128) * gain + 128)
    data[i + 2] = clampByte((data[i + 2] - 128) * gain + 128)
  }
}

function sharpenPixels(data, w, h, amount) {
  if (amount <= 0 || w < 3 || h < 3) return
  const src = new Uint8Array(data.length)
  src.set(data)
  const strength = 0.35 + amount * 0.65
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let r = 0
      let g = 0
      let b = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const j = ((y + dy) * w + (x + dx)) * 4
          r += src[j]
          g += src[j + 1]
          b += src[j + 2]
        }
      }
      const i = (y * w + x) * 4
      data[i] = clampByte(src[i] + strength * (src[i] - r / 9))
      data[i + 1] = clampByte(src[i + 1] + strength * (src[i + 1] - g / 9))
      data[i + 2] = clampByte(src[i + 2] + strength * (src[i + 2] - b / 9))
    }
  }
}

function trimmedRgb(data, sw, sh, x0, x1, y0, y1) {
  const pw = Math.max(1e-6, x1 - x0)
  const ph = Math.max(1e-6, y1 - y0)
  const budget = Math.min(256, Math.max(1, Math.ceil(pw) * Math.ceil(ph)))
  let sxN = Math.max(1, Math.min(Math.ceil(pw), Math.round(Math.sqrt(budget * (pw / ph))) || 1))
  let syN = Math.max(1, Math.min(Math.ceil(ph), Math.ceil(budget / sxN)))
  while (sxN * syN > 256) {
    if (sxN >= syN && sxN > 1) sxN--
    else if (syN > 1) syN--
    else break
  }
  const rs = []
  const gs = []
  const bs = []
  const lumas = []
  for (let iy = 0; iy < syN; iy++) {
    const sy = Math.min(sh - 1, Math.floor(y0 + ((iy + 0.5) * ph) / syN))
    for (let ix = 0; ix < sxN; ix++) {
      const sx = Math.min(sw - 1, Math.floor(x0 + ((ix + 0.5) * pw) / sxN))
      const o = (sy * sw + sx) * 4
      const r = data[o]
      const g = data[o + 1]
      const b = data[o + 2]
      rs.push(r)
      gs.push(g)
      bs.push(b)
      lumas.push(0.2126 * r + 0.7152 * g + 0.0722 * b)
    }
  }
  const m = rs.length
  const order = lumas.map((_, i) => i).sort((a, b) => lumas[a] - lumas[b])
  const lo = Math.floor(0.1 * m)
  const hi = Math.max(lo + 1, Math.ceil(0.9 * m))
  let sr = 0
  let sg = 0
  let sb = 0
  let n = 0
  for (let k = lo; k < hi; k++) {
    const t = order[k]
    sr += rs[t]
    sg += gs[t]
    sb += bs[t]
    n++
  }
  return [sr / n, sg / n, sb / n]
}

function yieldMain() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function cancelled(options) {
  return !!(options && typeof options.cancelled === 'function' && options.cancelled())
}

async function snapLabs(labs, k, options) {
  const n = labs.length
  k = Math.max(1, Math.min(k, n))
  if (k >= n) return labs
  const centers = [labs[(n * 17) % n]]
  const closest = new Array(n)
  for (let i = 0; i < n; i++) closest[i] = deltaE76sq(labs[i], centers[0])
  for (let c = 1; c < k; c++) {
    let total = 0
    for (let i = 0; i < n; i++) total += closest[i]
    let pick = 0
    let acc = 0
    const target = total * ((c * 37) % 97) / 97
    for (let i = 0; i < n; i++) {
      acc += closest[i]
      if (acc >= target) {
        pick = i
        break
      }
    }
    centers.push(labs[pick])
    for (let i = 0; i < n; i++) {
      const d = deltaE76sq(labs[i], centers[c])
      if (d < closest[i]) closest[i] = d
    }
  }
  const labels = new Array(n)
  for (let iter = 0; iter < 8; iter++) {
    if (cancelled(options)) throw new Error('preview-cancelled')
    const sum = Array.from({ length: k }, () => [0, 0, 0, 0])
    for (let i = 0; i < n; i++) {
      let best = 0
      let bd = Infinity
      for (let j = 0; j < k; j++) {
        const d = deltaE76sq(labs[i], centers[j])
        if (d < bd) {
          bd = d
          best = j
        }
      }
      labels[i] = best
      sum[best][0] += labs[i][0]
      sum[best][1] += labs[i][1]
      sum[best][2] += labs[i][2]
      sum[best][3]++
    }
    for (let j = 0; j < k; j++) {
      if (!sum[j][3]) continue
      centers[j] = [sum[j][0] / sum[j][3], sum[j][1] / sum[j][3], sum[j][2] / sum[j][3]]
    }
    await yieldMain()
  }
  return labels.map((j) => centers[j])
}

function loadImage(canvas, src) {
  return new Promise((resolve, reject) => {
    const img = canvas.createImage()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

/**
 * @returns {Promise<{cellsW:number, cellsH:number, cells:Int16Array, rgb:number[][]}>}
 *   cells 为每格色卡下标，-1 表示留白
 */
async function computePreview({ filePath, gridWidth, gridHeight, maxColors, paletteCatalog, renderStyle, dither, allowedCodes, cancelled: isCancelled }) {
  const options = { cancelled: isCancelled }
  const cellsW = gridWidth
  const cellsH = gridHeight
  const probe = wx.createOffscreenCanvas({ type: '2d', width: 1, height: 1 })
  const img = await loadImage(probe, filePath)
  const ratio = Math.min(cellsW / img.width, cellsH / img.height)
  const cw = Math.max(1, Math.min(cellsW, Math.round(img.width * ratio)))
  const ch = Math.max(1, Math.min(cellsH, Math.round(img.height * ratio)))
  const long = Math.max(img.width, img.height)
  const edge = Math.max(Math.max(cw, ch), Math.min(long, 960))
  let scale = edge / long
  const projectedPixels = img.width * scale * img.height * scale
  if (projectedPixels > 600000) scale *= Math.sqrt(600000 / projectedPixels)
  const sw = Math.max(1, Math.round(img.width * scale))
  const sh = Math.max(1, Math.round(img.height * scale))

  const canvas = wx.createOffscreenCanvas({ type: '2d', width: sw, height: sh })
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, sw, sh)
  ctx.drawImage(img, 0, 0, sw, sh)
  const data = ctx.getImageData(0, 0, sw, sh).data
  if (cancelled(options)) throw new Error('preview-cancelled')
  const cartoon = renderStyle === 'cartoon'
  contrastPixels(data, cartoon ? 0.12 : 0.06)
  if (cartoon) sharpenPixels(data, sw, sh, 0.3)

  const pal = loadPalette(paletteCatalog)
  const candidates = candidateIndices(pal, allowedCodes)
  const limit = Math.max(2, Math.min(maxColors || 24, candidates.length))
  const cellLab = new Array(cw * ch)
  for (let y = 0; y < ch; y++) {
    if (cancelled(options)) throw new Error('preview-cancelled')
    const y0 = (y * sh) / ch
    const y1 = ((y + 1) * sh) / ch
    for (let x = 0; x < cw; x++) {
      const rgb = trimmedRgb(data, sw, sh, (x * sw) / cw, ((x + 1) * sw) / cw, y0, y1)
      cellLab[y * cw + x] = rgbToLab(rgb[0], rgb[1], rgb[2])
    }
    if (y % 8 === 7) await yieldMain()
  }

  const cellIdx = new Int16Array(cw * ch)
  if (dither) {
    const errL = new Float32Array(cw * ch)
    const errA = new Float32Array(cw * ch)
    const errB = new Float32Array(cw * ch)
    const push = (x, y, e0, e1, e2, f) => {
      if (x < 0 || x >= cw || y < 0 || y >= ch) return
      const j = y * cw + x
      errL[j] += e0 * f
      errA[j] += e1 * f
      errB[j] += e2 * f
    }
    for (let y = 0; y < ch; y++) {
      if (cancelled(options)) throw new Error('preview-cancelled')
      const ltr = y % 2 === 0
      for (let k = 0; k < cw; k++) {
        const x = ltr ? k : cw - 1 - k
        const i = y * cw + x
        const src = cellLab[i]
        const target = [src[0] + errL[i], src[1] + errA[i], src[2] + errB[i]]
        const best = nearest(target, candidates, pal.lab, false)
        cellIdx[i] = best
        const p = pal.lab[best]
        const e0 = Math.max(-14, Math.min(14, (target[0] - p[0]) * 0.55))
        const e1 = Math.max(-14, Math.min(14, (target[1] - p[1]) * 0.55))
        const e2 = Math.max(-14, Math.min(14, (target[2] - p[2]) * 0.55))
        const dir = ltr ? 1 : -1
        push(x + dir, y, e0, e1, e2, 7 / 16)
        push(x - dir, y + 1, e0, e1, e2, 3 / 16)
        push(x, y + 1, e0, e1, e2, 5 / 16)
        push(x + dir, y + 1, e0, e1, e2, 1 / 16)
      }
      if (y % 8 === 7) await yieldMain()
    }
  } else {
    const snapped = await snapLabs(cellLab, limit, options)
    const beadOf = new Map()
    for (let i = 0; i < snapped.length; i++) {
      const key = snapped[i]
      let bead = beadOf.get(key)
      if (bead == null) {
        bead = nearest(key, candidates, pal.lab, true)
        beadOf.set(key, bead)
      }
      cellIdx[i] = bead
    }
  }

  const cells = new Int16Array(cellsW * cellsH).fill(-1)
  const offX = Math.floor((cellsW - cw) / 2)
  const offY = Math.floor((cellsH - ch) / 2)
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      cells[(offY + y) * cellsW + offX + x] = cellIdx[y * cw + x]
    }
  }
  return { cellsW, cellsH, cells, rgb: pal.rgb }
}

/** 把预览画到页面上的 type="2d" canvas（按 CSS 宽度自适应高度） */
function drawPreview(canvas, preview, cssWidth) {
  const { cellsW, cellsH, cells, rgb } = preview
  const dpr = wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : 2
  const cell = cssWidth / cellsW
  const cssHeight = cell * cellsH
  canvas.width = Math.round(cssWidth * dpr)
  canvas.height = Math.round(cssHeight * dpr)
  const ctx = canvas.getContext('2d')
  ctx.scale(dpr, dpr)
  ctx.fillStyle = '#f6faf6'
  ctx.fillRect(0, 0, cssWidth, cssHeight)
  const radius = cell * 0.44
  const byColor = {}
  for (let i = 0; i < cells.length; i++) {
    const idx = cells[i]
    if (idx < 0) continue
    ;(byColor[idx] || (byColor[idx] = [])).push(i)
  }
  Object.keys(byColor).forEach((idx) => {
    const c = rgb[idx]
    ctx.fillStyle = 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'
    ctx.beginPath()
    byColor[idx].forEach((i) => {
      const cx = ((i % cellsW) + 0.5) * cell
      const cy = (Math.floor(i / cellsW) + 0.5) * cell
      ctx.moveTo(cx + radius, cy)
      ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    })
    ctx.fill()
  })
  return cssHeight
}

module.exports = {
  computePreview,
  drawPreview
}
