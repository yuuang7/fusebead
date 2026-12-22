/** 按原图相邻色差估算同色阈值。纯计算，供配置页和本地测试共用。 */

function srgbToLinear(c) {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

function labF(t) {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116
}

function rgbToLab(r, g, b) {
  const R = srgbToLinear(r)
  const G = srgbToLinear(g)
  const B = srgbToLinear(b)
  let x = R * 0.4124564 + G * 0.3575761 + B * 0.1804375
  let y = R * 0.2126729 + G * 0.7151522 + B * 0.072175
  let z = R * 0.0193339 + G * 0.119192 + B * 0.9503041
  x /= 0.95047
  z /= 1.08883
  const fx = labF(x)
  const fy = labF(y)
  const fz = labF(z)
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) }
}

function deltaE76(a, b) {
  const dL = a.L - b.L
  const da = a.a - b.a
  const db = a.b - b.b
  return Math.sqrt(dL * dL + da * da + db * db)
}

function round2(n) {
  return Math.round(n * 100) / 100
}

/**
 * 色差小于 12 的相邻格里，取 70 分位，保留两位小数。
 * @param {Uint8ClampedArray|Uint8Array|number[]} rgba 连续 RGBA
 * @param {number} width
 * @param {number} height
 * @returns {number} 0–12
 */
function suggestMergeDeltaE(rgba, width, height) {
  const w = width | 0
  const h = height | 0
  if (w < 2 || h < 2 || !rgba) return 3
  const labs = new Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const o = i * 4
    labs[i] = rgbToLab(rgba[o], rgba[o + 1], rgba[o + 2])
  }
  const deltas = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (x + 1 < w) deltas.push(deltaE76(labs[i], labs[i + 1]))
      if (y + 1 < h) deltas.push(deltaE76(labs[i], labs[i + w]))
    }
  }
  if (!deltas.length) return 3
  const quiet = []
  for (let i = 0; i < deltas.length; i++) if (deltas[i] < 12) quiet.push(deltas[i])
  quiet.sort((a, b) => a - b)
  const t = quiet.length ? quiet[Math.floor(quiet.length * 0.7)] : 3
  return round2(Math.max(0, Math.min(12, t)))
}

function mergeHint(suggested, current) {
  const head =
    suggested != null
      ? '已按这张图算出 ' +
        suggested +
        (current != null && current !== suggested ? '，当前用 ' + current : '') +
        '。单位是 ΔE：不超过这个色差的颜色收成同一个色号。'
      : ''
  return (
    head +
    '调高：相近的颜色更愿意收成同一个色号，大色块更整，细微深浅会少一些。调低：很小的色差也会分成不同色号，过渡更细，色号更多。'
  )
}

module.exports = {
  suggestMergeDeltaE,
  mergeHint
}
