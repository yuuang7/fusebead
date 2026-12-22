/** 工作分辨率与区域阈值：随原图尺寸、格数、长宽比动态调整 */

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

/**
 * 每格在源图里大约多少像素；越小说明原图越小/越扁，需要更高超采样。
 */
function sourcePixelsPerCell(sw, sh, cw, ch) {
  return Math.min(sw / Math.max(1, cw), sh / Math.max(1, ch))
}

function planSupersample(sw, sh, cw, ch, opts) {
  const maxEdge = opts.work_max_edge != null ? opts.work_max_edge : 1280
  let ss = Math.max(4, Math.min(20, Math.floor(2400 / Math.max(cw, ch)) || 4))
  const spc = sourcePixelsPerCell(sw, sh, cw, ch)
  if (spc < 8) ss = Math.max(ss, Math.min(22, Math.ceil(56 / spc)))
  if (spc < 4) ss = Math.max(ss, Math.min(24, Math.ceil(72 / spc)))
  const aspect = Math.min(sw, sh) / Math.max(sw, sh)
  if (aspect < 0.42) ss += 2
  const tw = cw * ss
  const th = ch * ss
  const edge = Math.max(tw, th)
  if (edge > maxEdge) ss = Math.max(4, Math.floor(maxEdge / Math.max(cw, ch)))
  return { supersample: ss, srcPerCell: spc, useNearestUpscale: spc < 5.5 }
}

module.exports = {
  planSupersample,
  sourcePixelsPerCell
}
