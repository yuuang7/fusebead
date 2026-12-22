/** 轻度反锐化，对齐 fishes `UnsharpMask` 默认强度 */

function sharpenRgba(rgba, width, height, amount) {
  if (amount <= 0 || width < 3 || height < 3) return
  const w = width
  const h = height
  const blur = new Float32Array(w * h * 3)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4
      let r = 0
      let g = 0
      let b = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const j = ((y + dy) * w + (x + dx)) * 4
          r += rgba[j]
          g += rgba[j + 1]
          b += rgba[j + 2]
        }
      }
      const o = (y * w + x) * 3
      blur[o] = r / 9
      blur[o + 1] = g / 9
      blur[o + 2] = b / 9
    }
  }
  const strength = 0.35 + amount * 0.65
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4
      const o = (y * w + x) * 3
      rgba[i] = Math.max(0, Math.min(255, rgba[i] + strength * (rgba[i] - blur[o])))
      rgba[i + 1] = Math.max(0, Math.min(255, rgba[i + 1] + strength * (rgba[i + 1] - blur[o + 1])))
      rgba[i + 2] = Math.max(0, Math.min(255, rgba[i + 2] + strength * (rgba[i + 2] - blur[o + 2])))
    }
  }
}

module.exports = {
  sharpenRgba
}
