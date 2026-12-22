/** RGBA uint8/float  Lanczos3 缩放（对齐 Pillow LANCZOS 用途） */

function lanczosKernel(x, a) {
  if (x === 0) return 1
  if (x <= -a || x >= a) return 0
  const px = Math.PI * x
  const pa = px / a
  return (a * Math.sin(px) * Math.sin(pa)) / (px * px)
}

/** 每个目标坐标对应的源下标与 Lanczos 权重（2a 个抽头，越界下标钳到边缘） */
function lanczosTaps(srcLen, dstLen, a) {
  const scale = srcLen / dstLen
  const n = 2 * a
  const idx = new Int32Array(dstLen * n)
  const w = new Float64Array(dstLen * n)
  const wsum = new Float64Array(dstLen)
  for (let t = 0; t < dstLen; t++) {
    const s = (t + 0.5) * scale - 0.5
    const i0 = Math.floor(s - a + 1)
    let sum = 0
    for (let k = 0; k < n; k++) {
      const i = i0 + k
      const kw = lanczosKernel(s - i, a)
      idx[t * n + k] = i < 0 ? 0 : i >= srcLen ? srcLen - 1 : i
      w[t * n + k] = kw
      sum += kw
    }
    wsum[t] = sum
  }
  return { idx, w, wsum, n }
}

/** 可分离实现：先横向再纵向，与逐像素二维求和数学等价 */
function resizeChannelLanczos(src, sw, sh, tw, th, channels) {
  const a = 3
  const tx = lanczosTaps(sw, tw, a)
  const ty = lanczosTaps(sh, th, a)
  const C = channels

  const tmp = new Float64Array(sh * tw * C)
  const txn = tx.n
  const txw = tx.w
  const txi = tx.idx
  for (let y = 0; y < sh; y++) {
    const rowBase = y * sw
    const tmpBase = y * tw
    for (let x = 0; x < tw; x++) {
      const tBase = x * txn
      const o = (tmpBase + x) * C
      if (C === 3) {
        let s0 = 0
        let s1 = 0
        let s2 = 0
        for (let k = 0; k < txn; k++) {
          const kw = txw[tBase + k]
          if (kw === 0) continue
          const si = (rowBase + txi[tBase + k]) * 3
          s0 += src[si] * kw
          s1 += src[si + 1] * kw
          s2 += src[si + 2] * kw
        }
        tmp[o] = s0
        tmp[o + 1] = s1
        tmp[o + 2] = s2
      } else if (C === 1) {
        let s0 = 0
        for (let k = 0; k < txn; k++) {
          const kw = txw[tBase + k]
          if (kw === 0) continue
          s0 += src[rowBase + txi[tBase + k]] * kw
        }
        tmp[o] = s0
      } else {
        for (let k = 0; k < txn; k++) {
          const kw = txw[tBase + k]
          if (kw === 0) continue
          const si = (rowBase + txi[tBase + k]) * C
          for (let c = 0; c < C; c++) tmp[o + c] += src[si + c] * kw
        }
      }
    }
  }

  const out = new Float32Array(tw * th * C)
  const acc = new Float64Array(tw * C)
  for (let y = 0; y < th; y++) {
    acc.fill(0)
    const tBase = y * ty.n
    for (let k = 0; k < ty.n; k++) {
      const kw = ty.w[tBase + k]
      if (kw === 0) continue
      const rowO = ty.idx[tBase + k] * tw * C
      for (let j = 0; j < tw * C; j++) acc[j] += tmp[rowO + j] * kw
    }
    const wy = ty.wsum[y]
    const outBase = y * tw * C
    for (let x = 0; x < tw; x++) {
      const norm = wy * tx.wsum[x]
      for (let c = 0; c < C; c++) {
        const j = x * C + c
        out[outBase + j] = norm > 0 ? acc[j] / norm : 0
      }
    }
  }
  return out
}

/**
 * 面积盒式采样：目标像素等于源矩形的覆盖加权平均。
 * 缩小时不会出现 Lanczos 振铃，也不会像 drawImage 先滤成糊块。
 */
function resizeChannelBox(src, sw, sh, tw, th, channels) {
  const C = channels
  const out = new Float32Array(tw * th * C)
  const acc = new Float64Array(C)
  for (let y = 0; y < th; y++) {
    const y0 = (y * sh) / th
    const y1 = ((y + 1) * sh) / th
    const iy0 = Math.floor(y0)
    const iy1 = Math.min(sh, Math.ceil(y1))
    for (let x = 0; x < tw; x++) {
      const x0 = (x * sw) / tw
      const x1 = ((x + 1) * sw) / tw
      const ix0 = Math.floor(x0)
      const ix1 = Math.min(sw, Math.ceil(x1))
      acc.fill(0)
      let wsum = 0
      for (let sy = iy0; sy < iy1; sy++) {
        const wy = Math.min(sy + 1, y1) - Math.max(sy, y0)
        if (wy <= 0) continue
        const row = sy * sw
        for (let sx = ix0; sx < ix1; sx++) {
          const wx = Math.min(sx + 1, x1) - Math.max(sx, x0)
          if (wx <= 0) continue
          const w = wx * wy
          const si = (row + sx) * C
          for (let c = 0; c < C; c++) acc[c] += src[si + c] * w
          wsum += w
        }
      }
      const oi = (y * tw + x) * C
      if (wsum > 0) {
        for (let c = 0; c < C; c++) out[oi + c] = acc[c] / wsum
      }
    }
  }
  return out
}

function resizeChannelNearest(src, sw, sh, tw, th, channels) {
  const out = new Float32Array(tw * th * channels)
  for (let y = 0; y < th; y++) {
    const sy = Math.min(sh - 1, Math.floor(((y + 0.5) * sh) / th))
    for (let x = 0; x < tw; x++) {
      const sx = Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / tw))
      const si = (sy * sw + sx) * channels
      const oi = (y * tw + x) * channels
      for (let c = 0; c < channels; c++) out[oi + c] = src[si + c]
    }
  }
  return out
}

function resizeRgbaUint8(rgba, sw, sh, tw, th) {
  const src = new Float32Array(sw * sh * 4)
  for (let i = 0; i < sw * sh * 4; i++) src[i] = rgba[i]
  const scaled = resizeChannelLanczos(src, sw, sh, tw, th, 4)
  const out = new Uint8Array(tw * th * 4)
  for (let i = 0; i < tw * th * 4; i++) {
    out[i] = Math.max(0, Math.min(255, Math.round(scaled[i])))
  }
  return out
}

function resizeGrayFloat(gray, sw, sh, tw, th) {
  return resizeChannelLanczos(gray, sw, sh, tw, th, 1)
}

module.exports = {
  resizeChannelLanczos,
  resizeChannelBox,
  resizeChannelNearest,
  resizeRgbaUint8,
  resizeGrayFloat
}
