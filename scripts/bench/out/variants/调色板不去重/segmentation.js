const { decodeImage } = require('./decode')
const { rgbToLab, deltaE } = require('./color')
const { kmeansLab } = require('./paletteMatrix')
const { connectedRegions, regionSizes } = require('./connected')
const { resizeChannelLanczos, resizeChannelNearest } = require('./resize')
const { mbdSaliency, otsuThreshold } = require('./saliency')

const MASK_EDGE = 320
const COLOR_EDGE = 1536

function resizeRgbaAlpha(rgba, alpha, sw, sh, maxEdge) {
  if (Math.max(sw, sh) <= maxEdge) return { rgba, alpha, width: sw, height: sh }
  const scale = maxEdge / Math.max(sw, sh)
  const tw = Math.max(1, Math.round(sw * scale))
  const th = Math.max(1, Math.round(sh * scale))
  const rgb = new Float32Array(sw * sh * 3)
  for (let i = 0; i < sw * sh; i++) {
    rgb[i * 3] = rgba[i * 4]
    rgb[i * 3 + 1] = rgba[i * 4 + 1]
    rgb[i * 3 + 2] = rgba[i * 4 + 2]
  }
  const rgbO = resizeChannelNearest(rgb, sw, sh, tw, th, 3)
  const aO = resizeChannelNearest(alpha, sw, sh, tw, th, 1)
  const out = new Float32Array(tw * th * 4)
  for (let i = 0; i < tw * th; i++) {
    out[i * 4] = rgbO[i * 3]
    out[i * 4 + 1] = rgbO[i * 3 + 1]
    out[i * 4 + 2] = rgbO[i * 3 + 2]
    out[i * 4 + 3] = Math.round(aO[i] * 255)
  }
  return { rgba: out, alpha: aO, width: tw, height: th }
}

function touchesBorder(mask2d) {
  const h = mask2d.length
  const w = mask2d[0].length
  const values = Array.from({ length: h }, (_, y) => Int32Array.from(mask2d[y]))
  const valid = Array.from({ length: h }, (_, y) => Uint8Array.from(mask2d[y]))
  const regions = connectedRegions(values, valid)
  const borderIds = new Set()
  for (let x = 0; x < w; x++) {
    if (regions[0][x] >= 0) borderIds.add(regions[0][x])
    if (regions[h - 1][x] >= 0) borderIds.add(regions[h - 1][x])
  }
  for (let y = 0; y < h; y++) {
    if (regions[y][0] >= 0) borderIds.add(regions[y][0])
    if (regions[y][w - 1] >= 0) borderIds.add(regions[y][w - 1])
  }
  const out = Array.from({ length: h }, () => new Uint8Array(w))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      out[y][x] = borderIds.has(regions[y][x]) ? 1 : 0
    }
  }
  return out
}

function fillHoles(mask2d) {
  const h = mask2d.length
  const w = mask2d[0].length
  const holes = Array.from({ length: h }, (_, y) => Uint8Array.from(mask2d[y], (v) => (v ? 0 : 1)))
  const touch = touchesBorder(holes)
  const out = Array.from({ length: h }, (_, y) => new Uint8Array(w))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      out[y][x] = mask2d[y][x] || (holes[y][x] && !touch[y][x]) ? 1 : 0
    }
  }
  return out
}

function keepLargeParts(mask2d, minRatio, keepLargest, minOfLargest) {
  const h = mask2d.length
  const w = mask2d[0].length
  const values = Array.from({ length: h }, () => new Int32Array(w))
  const valid = Array.from({ length: h }, (_, y) => Uint8Array.from(mask2d[y]))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) values[y][x] = mask2d[y][x] ? 1 : 0
  const regions = connectedRegions(values, valid)
  const sizes = regionSizes(regions)
  if (!sizes.size) return mask2d
  let biggest = 0
  let biggestSize = 0
  for (const [rid, size] of sizes.entries()) {
    if (size > biggestSize) {
      biggestSize = size
      biggest = rid
    }
  }
  const total = h * w
  const keep = new Set()
  if (keepLargest) {
    keep.add(biggest)
  } else {
    const minSize = Math.max(total * minRatio, biggestSize * (minOfLargest || 0))
    for (const [rid, size] of sizes.entries()) {
      if (size >= minSize) keep.add(rid)
    }
    if (!keep.size) keep.add(biggest)
  }
  const out = Array.from({ length: h }, () => new Uint8Array(w))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      out[y][x] = keep.has(regions[y][x]) ? 1 : 0
    }
  }
  return out
}

function borderReferenceLab(labFlat, w, h, ring) {
  const r = Math.max(1, Math.min(ring, Math.floor(h / 4), Math.floor(w / 4)))
  const samples = []
  for (let y = 0; y < r; y++) {
    for (let x = 0; x < w; x++) samples.push(labFlat[(y * w + x)])
  }
  for (let y = h - r; y < h; y++) {
    for (let x = 0; x < w; x++) samples.push(labFlat[(y * w + x)])
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < r; x++) samples.push(labFlat[(y * w + x)])
    for (let x = w - r; x < w; x++) samples.push(labFlat[(y * w + x)])
  }
  let border = samples
  if (border.length > 4000) {
    const step = Math.floor(border.length / 4000) + 1
    border = border.filter((_, i) => i % step === 0)
  }
  const k = border.length >= 60 ? 3 : 1
  return kmeansLab(border, k)
}

/** 强阈值像素为核，向外吸纳与之相连的弱阈值像素 */
function hysteresisMask(sal, w, h, strong, weak) {
  const out = new Uint8Array(w * h)
  const stack = []
  for (let i = 0; i < w * h; i++) {
    if (sal[i] > strong) {
      out[i] = 1
      stack.push(i)
    }
  }
  while (stack.length) {
    const i = stack.pop()
    const x = i % w
    const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i + w < w * h ? i + w : -1]
    for (const j of nb) {
      if (j < 0 || out[j] || sal[j] <= weak) continue
      out[j] = 1
      stack.push(j)
    }
  }
  return out
}

function maskCoverage(mask2d) {
  let sum = 0
  let n = 0
  for (const row of mask2d) {
    for (let x = 0; x < row.length; x++) sum += row[x]
    n += row.length
  }
  return sum / n
}

/** 背景容差越大抠得越狠：阈值随容差相对默认值 12 缩放 */
function saliencySubjectMask(labFlat, w, h, opts) {
  const sal = mbdSaliency(labFlat, w, h)
  const scale = Math.sqrt(Math.max(2, Math.min(40, opts.background_tolerance || 12)) / 12)
  const strong = Math.min(0.9, otsuThreshold(sal) * scale)
  const flat = hysteresisMask(sal, w, h, strong, strong * 0.65)
  const mask2d = Array.from({ length: h }, (_, y) => flat.subarray(y * w, (y + 1) * w))
  return keepLargeParts(fillHoles(mask2d), 0.004, !!opts.keep_largest_subject, 0.12)
}

function borderColorSubjectMask(labFlat, ww, wh, opts) {
  const refs = borderReferenceLab(labFlat, ww, wh, 3)
  const tol = opts.background_tolerance || 12
  const dist = new Float32Array(ww * wh)
  for (let i = 0; i < ww * wh; i++) {
    let best = Infinity
    for (let r = 0; r < refs.length; r++) {
      const d = deltaE(labFlat[i], refs[r], 'ciede2000')
      if (d < best) best = d
    }
    dist[i] = best
  }
  const low = Array.from({ length: wh }, (_, y) =>
    Uint8Array.from({ length: ww }, (_, x) => (dist[y * ww + x] <= tol ? 1 : 0))
  )
  const background = touchesBorder(low)
  const fgInit = Array.from({ length: wh }, (_, y) =>
    Uint8Array.from({ length: ww }, (_, x) => (background[y][x] ? 0 : 1))
  )
  return keepLargeParts(fillHoles(fgInit), 0.004, !!opts.keep_largest_subject)
}

const COVERAGE_MIN = 0.06
const COVERAGE_MAX = 0.97

function alphaUsable(alpha) {
  let hi = 0
  for (let i = 0; i < alpha.length; i++) if (alpha[i] > 0.4) hi++
  const ratio = hi / alpha.length
  let min = 1
  for (let i = 0; i < alpha.length; i++) if (alpha[i] < min) min = alpha[i]
  return min < 0.9 && ratio > 0.02 && ratio < 0.995
}

function upscaleMask(mask2d, tw, th) {
  const sh = mask2d.length
  const sw = mask2d[0].length
  const src = new Float32Array(sw * sh)
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) src[y * sw + x] = mask2d[y][x]
  const out = resizeChannelLanczos(src, sw, sh, tw, th, 1)
  return out
}

function cropToMask(rgb, alpha, w, h, removed, note) {
  let y0 = h
  let y1 = 0
  let x0 = w
  let x1 = 0
  let found = false
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (alpha[y * w + x] > 0.05) {
        found = true
        if (y < y0) y0 = y
        if (y >= y1) y1 = y + 1
        if (x < x0) x0 = x
        if (x >= x1) x1 = x + 1
      }
    }
  }
  if (!found) {
    return {
      width: w,
      height: h,
      rgba: rgb,
      alpha,
      hasTransparency: true,
      note: '未找到主体，已保留整图',
      removed_background: false
    }
  }
  const cw = x1 - x0
  const ch = y1 - y0
  const rgba = new Float32Array(cw * ch * 4)
  const aOut = new Float32Array(cw * ch)
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const si = ((y0 + y) * w + (x0 + x)) * 4
      const di = (y * cw + x) * 4
      rgba[di] = rgb[si]
      rgba[di + 1] = rgb[si + 1]
      rgba[di + 2] = rgb[si + 2]
      rgba[di + 3] = rgb[si + 3]
      aOut[y * cw + x] = alpha[(y0 + y) * w + (x0 + x)]
    }
  }
  let cov = 0
  for (let i = 0; i < aOut.length; i++) if (aOut[i] > 0.05) cov++
  return {
    width: cw,
    height: ch,
    rgba,
    alpha: aOut,
    hasTransparency: true,
    note,
    removed_background: removed,
    coverage: cov / aOut.length
  }
}

function extractSubject(imageBuffer, opts) {
  const img = decodeImage(imageBuffer)
  let { width, height, data } = img
  const rgba0 = new Float32Array(width * height * 4)
  const alpha0 = new Float32Array(width * height)
  let hasTransparency = false
  for (let i = 0; i < width * height; i++) {
    const o = i * 4
    const r = data[o]
    const g = data[o + 1]
    const b = data[o + 2]
    let a = data[o + 3] / 255
    if (a < 1 / 255 && (r > 0 || g > 0 || b > 0)) a = 1
    rgba0[o] = r
    rgba0[o + 1] = g
    rgba0[o + 2] = b
    rgba0[o + 3] = Math.round(a * 255)
    alpha0[i] = a
    if (a < 0.999) hasTransparency = true
  }

  if (!opts.remove_background) {
    const keep = alphaUsable(alpha0) ? alpha0 : new Float32Array(width * height).fill(1)
    return {
      width,
      height,
      rgba: rgba0,
      alpha: keep,
      hasTransparency,
      note: '整图映射（未抠图、未裁切）',
      removed_background: false
    }
  }

  let { rgba, alpha, width: w, height: h } = resizeRgbaAlpha(rgba0, alpha0, width, height, COLOR_EDGE)

  const work = resizeRgbaAlpha(rgba, alpha, w, h, MASK_EDGE)
  const ww = work.width
  const wh = work.height
  const workAlpha = work.alpha

  if (alphaUsable(workAlpha)) {
    const mask2d = []
    for (let y = 0; y < wh; y++) {
      const row = new Uint8Array(ww)
      for (let x = 0; x < ww; x++) row[x] = workAlpha[y * ww + x] > 0.4 ? 1 : 0
      mask2d.push(row)
    }
    let mask = fillHoles(mask2d)
    mask = keepLargeParts(mask, 0.004, !!opts.keep_largest_subject)
    const up = upscaleMask(mask, w, h)
    const alphaOut = new Float32Array(w * h)
    for (let i = 0; i < w * h; i++) alphaOut[i] = up[i] > 0.5 ? alpha[i] : 0
    return cropToMask(rgba, alphaOut, w, h, true, '沿用原图透明通道')
  }

  const labFlat = []
  for (let i = 0; i < ww * wh; i++) {
    const o = i * 4
    labFlat.push(rgbToLab(work.rgba[o], work.rgba[o + 1], work.rgba[o + 2]))
  }
  let mask = saliencySubjectMask(labFlat, ww, wh, opts)
  let coverage = maskCoverage(mask)
  if (coverage < COVERAGE_MIN || coverage > COVERAGE_MAX) {
    mask = borderColorSubjectMask(labFlat, ww, wh, opts)
    coverage = maskCoverage(mask)
  }
  if (coverage < COVERAGE_MIN || coverage > COVERAGE_MAX) {
    return {
      width: w,
      height: h,
      rgba,
      alpha: new Float32Array(w * h).fill(1),
      hasTransparency,
      note: '背景与主体色接近，已保留整图（可调「背景容差」或先自行抠图）',
      removed_background: false
    }
  }
  const up = upscaleMask(mask, w, h)
  const alphaOut = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) alphaOut[i] = up[i] > 0.5 ? 1 : 0
  return cropToMask(rgba, alphaOut, w, h, true, '已自动抠除背景')
}

module.exports = {
  extractSubject,
  saliencySubjectMask,
  borderColorSubjectMask
}
