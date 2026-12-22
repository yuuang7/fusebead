/** 小程序产品网格规格（与 memes fuseBeadLocal/constants 一致，不跟下游 meta 走） */

const GRID_MIN = 16
const GRID_MAX = 104
const DEFAULT_GRID = 78
const GRID_PRESETS = [29, 52, 78, 104]

function clampGrid(val, fallback) {
  const n = Number(val)
  if (Number.isNaN(n)) return fallback != null ? fallback : DEFAULT_GRID
  return Math.max(GRID_MIN, Math.min(GRID_MAX, Math.round(n)))
}

/** 最长边固定，另一边按图片宽高比取整；无尺寸时退回正方形 */
function gridForImage(imgW, imgH, longEdge) {
  const edge = clampGrid(longEdge, DEFAULT_GRID)
  const w = Number(imgW) || 0
  const h = Number(imgH) || 0
  if (w <= 0 || h <= 0) return { grid_width: edge, grid_height: edge }
  if (w >= h) {
    return { grid_width: edge, grid_height: clampGrid(Math.round((edge * h) / w)) }
  }
  return { grid_width: clampGrid(Math.round((edge * w) / h)), grid_height: edge }
}

/** 当前宽高正好对应某个预设最长边时返回该预设，否则 0 */
function matchingPreset(imgW, imgH, gridW, gridH) {
  const gw = Number(gridW)
  const gh = Number(gridH)
  for (let i = 0; i < GRID_PRESETS.length; i++) {
    const fit = gridForImage(imgW, imgH, GRID_PRESETS[i])
    if (fit.grid_width === gw && fit.grid_height === gh) return GRID_PRESETS[i]
  }
  return 0
}

module.exports = {
  GRID_MIN,
  GRID_MAX,
  DEFAULT_GRID,
  GRID_PRESETS,
  clampGrid,
  gridForImage,
  matchingPreset
}
