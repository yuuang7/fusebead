/**
 * 按原图相邻色差估算同色阈值。第一次生成用这个数，结果页用户改过之后不再覆盖。
 */
const { decodeImage } = require('./decode')
const { rgbToLab, deltaE } = require('./color')

const SAMPLE = 48

function round2(n) {
  return Math.round(n * 100) / 100
}

/** 色差小于 10 的相邻格里，用 CIEDE2000 取 45 分位并限幅到 3.5，防止自动估算过高把照片过渡涂平。 */
function suggestMergeDeltaE(rgba, width, height) {
  const w = width | 0
  const h = height | 0
  if (w < 2 || h < 2 || !rgba) return 2.5
  const labs = new Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const o = i * 4
    labs[i] = rgbToLab(rgba[o], rgba[o + 1], rgba[o + 2])
  }
  const deltas = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (x + 1 < w) deltas.push(deltaE(labs[i], labs[i + 1], 'ciede2000'))
      if (y + 1 < h) deltas.push(deltaE(labs[i], labs[i + w], 'ciede2000'))
    }
  }
  if (!deltas.length) return 2.5
  const quiet = []
  for (let i = 0; i < deltas.length; i++) if (deltas[i] < 10) quiet.push(deltas[i])
  quiet.sort((a, b) => a - b)
  const t = quiet.length ? quiet[Math.floor(quiet.length * 0.45)] : 2.5
  return round2(Math.max(0, Math.min(3.5, t)))
}

/** 缩到 48×48 后估算。失败时退回 3。 */
function suggestMergeFromBuffer(imageBuffer) {
  try {
    const img = decodeImage(imageBuffer)
    const rgba = new Uint8Array(SAMPLE * SAMPLE * 4)
    for (let y = 0; y < SAMPLE; y++) {
      const sy = Math.min(img.height - 1, Math.floor(((y + 0.5) * img.height) / SAMPLE))
      for (let x = 0; x < SAMPLE; x++) {
        const sx = Math.min(img.width - 1, Math.floor(((x + 0.5) * img.width) / SAMPLE))
        const so = (sy * img.width + sx) * 4
        const o = (y * SAMPLE + x) * 4
        rgba[o] = img.data[so]
        rgba[o + 1] = img.data[so + 1]
        rgba[o + 2] = img.data[so + 2]
        rgba[o + 3] = 255
      }
    }
    return suggestMergeDeltaE(rgba, SAMPLE, SAMPLE)
  } catch (e) {
    return 3
  }
}

module.exports = {
  suggestMergeDeltaE,
  suggestMergeFromBuffer
}
