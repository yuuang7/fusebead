/**
 * 主体显著性：以图片边缘为种子的最小屏障距离（FastMBD，Zhang et al. 2015），
 * 像素需要跨过明显的颜色屏障才能从边缘到达，才视为主体。
 */

function labPlanes(labFlat) {
  const n = labFlat.length
  const L = new Float32Array(n)
  const A = new Float32Array(n)
  const B = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    L[i] = labFlat[i].L
    A[i] = labFlat[i].a
    B[i] = labFlat[i].b
  }
  return [L, A, B]
}

function mbdChannel(I, w, h, seeds, passes) {
  const n = w * h
  const D = new Float32Array(n).fill(Infinity)
  const U = new Float32Array(n)
  const Lo = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    U[i] = I[i]
    Lo[i] = I[i]
    if (seeds[i]) D[i] = 0
  }
  const relax = (i, j) => {
    const v = I[i]
    const u = U[j] > v ? U[j] : v
    const l = Lo[j] < v ? Lo[j] : v
    const d = u - l
    if (d < D[i]) {
      D[i] = d
      U[i] = u
      Lo[i] = l
    }
  }
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (y > 0) relax(i, i - w)
        if (x > 0) relax(i, i - 1)
      }
    }
    for (let y = h - 1; y >= 0; y--) {
      for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x
        if (y < h - 1) relax(i, i + w)
        if (x < w - 1) relax(i, i + 1)
      }
    }
  }
  return D
}

function borderSeeds(w, h, ring) {
  const seeds = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (y < ring || y >= h - ring || x < ring || x >= w - ring) seeds[y * w + x] = 1
    }
  }
  return seeds
}

function boxBlur(src, w, h, r) {
  if (r <= 0) return src
  const tmp = new Float32Array(w * h)
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    let acc = 0
    let cnt = 0
    for (let x = -r; x < w; x++) {
      const xa = x + r
      if (xa < w) {
        acc += src[y * w + xa]
        cnt++
      }
      const xr = x - r - 1
      if (xr >= 0) {
        acc -= src[y * w + xr]
        cnt--
      }
      if (x >= 0) tmp[y * w + x] = acc / cnt
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0
    let cnt = 0
    for (let y = -r; y < h; y++) {
      const ya = y + r
      if (ya < h) {
        acc += tmp[ya * w + x]
        cnt++
      }
      const yr = y - r - 1
      if (yr >= 0) {
        acc -= tmp[yr * w + x]
        cnt--
      }
      if (y >= 0) out[y * w + x] = acc / cnt
    }
  }
  return out
}

/** 0–1 取值的 Otsu 阈值 */
function otsuThreshold(values) {
  const bins = 256
  const hist = new Float64Array(bins)
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    hist[Math.max(0, Math.min(bins - 1, Math.floor(v * bins)))]++
  }
  const total = values.length
  let sumAll = 0
  for (let b = 0; b < bins; b++) sumAll += b * hist[b]
  let wB = 0
  let sumB = 0
  let best = 0
  let bestT = bins / 2
  for (let b = 0; b < bins; b++) {
    wB += hist[b]
    if (!wB) continue
    const wF = total - wB
    if (!wF) break
    sumB += b * hist[b]
    const mB = sumB / wB
    const mF = (sumAll - sumB) / wF
    const between = wB * wF * (mB - mF) * (mB - mF)
    if (between > best) {
      best = between
      bestT = b
    }
  }
  return (bestT + 1) / bins
}

function normalize01(arr) {
  let max = 0
  for (let i = 0; i < arr.length; i++) if (arr[i] > max) max = arr[i]
  if (max > 0) for (let i = 0; i < arr.length; i++) arr[i] /= max
  return arr
}

function invert3(m) {
  const [a, b, c, d, e, f, g, h, k] = m
  const A = e * k - f * h
  const B = -(d * k - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  if (Math.abs(det) < 1e-9) return null
  const inv = 1 / det
  return [
    A * inv, -(b * k - c * h) * inv, (b * f - c * e) * inv,
    B * inv, (a * k - c * g) * inv, -(a * f - c * d) * inv,
    C * inv, -(a * h - b * g) * inv, (a * e - b * d) * inv
  ]
}

/**
 * 边缘对比（MBD+ 的 backgroundness）：像素与四条边各自颜色分布的马氏距离，
 * 去掉差异最大的一条边后求和，主体贴住某一边时不至于被整体判成背景。
 */
function borderContrast(planes, w, h, ringRatio) {
  const n = w * h
  const rw = Math.max(2, Math.round(w * ringRatio))
  const rh = Math.max(2, Math.round(h * ringRatio))
  const sides = [
    (x, y) => y < rh,
    (x, y) => y >= h - rh,
    (x, y) => x < rw,
    (x, y) => x >= w - rw
  ]
  const dists = []
  for (const inSide of sides) {
    const mu = [0, 0, 0]
    let cnt = 0
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!inSide(x, y)) continue
        const i = y * w + x
        mu[0] += planes[0][i]
        mu[1] += planes[1][i]
        mu[2] += planes[2][i]
        cnt++
      }
    }
    for (let c = 0; c < 3; c++) mu[c] /= cnt
    const cov = new Array(9).fill(0)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!inSide(x, y)) continue
        const i = y * w + x
        const v = [planes[0][i] - mu[0], planes[1][i] - mu[1], planes[2][i] - mu[2]]
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cov[r * 3 + c] += v[r] * v[c]
      }
    }
    for (let j = 0; j < 9; j++) cov[j] = cov[j] / cnt + (j % 4 === 0 ? 4 : 0)
    const inv = invert3(cov) || [1, 0, 0, 0, 1, 0, 0, 0, 1]
    const d = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const v0 = planes[0][i] - mu[0]
      const v1 = planes[1][i] - mu[1]
      const v2 = planes[2][i] - mu[2]
      const q =
        v0 * (inv[0] * v0 + inv[1] * v1 + inv[2] * v2) +
        v1 * (inv[3] * v0 + inv[4] * v1 + inv[5] * v2) +
        v2 * (inv[6] * v0 + inv[7] * v1 + inv[8] * v2)
      d[i] = Math.sqrt(Math.max(0, q))
    }
    dists.push(normalize01(d))
  }
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let sum = 0
    let max = 0
    for (let k = 0; k < 4; k++) {
      const v = dists[k][i]
      sum += v
      if (v > max) max = v
    }
    out[i] = sum - max
  }
  return normalize01(out)
}

function centerPrior(w, h, strength) {
  const out = new Float32Array(w * h)
  const cx = (w - 1) / 2
  const cy = (h - 1) / 2
  const norm = Math.sqrt(cx * cx + cy * cy) || 1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy)) / norm
      out[y * w + x] = 1 - strength * d
    }
  }
  return out
}

/** 返回归一化到 0–1 的显著性图 */
function mbdSaliency(labFlat, w, h, opts) {
  const o = opts || {}
  const ring = o.ring || 1
  const seeds = o.seeds || borderSeeds(w, h, ring)
  const smoothR = o.smooth == null ? Math.max(1, Math.round(Math.max(w, h) / 100)) : o.smooth
  const planes = labPlanes(labFlat).map((p) => boxBlur(p, w, h, smoothR))
  const sal = new Float32Array(w * h)
  for (let c = 0; c < 3; c++) {
    const D = mbdChannel(planes[c], w, h, seeds, o.passes || 3)
    for (let i = 0; i < sal.length; i++) sal[i] += Number.isFinite(D[i]) ? D[i] : 0
  }
  normalize01(sal)
  const bc = borderContrast(planes, w, h, o.ringRatio || 0.08)
  const cp = centerPrior(w, h, o.centerStrength == null ? 0.35 : o.centerStrength)
  const wb = o.contrastWeight == null ? 0.5 : o.contrastWeight
  for (let i = 0; i < sal.length; i++) sal[i] = ((1 - wb) * sal[i] + wb * bc[i]) * cp[i]
  return normalize01(boxBlur(sal, w, h, o.blur == null ? 1 : o.blur))
}

module.exports = {
  mbdChannel,
  mbdSaliency,
  borderSeeds,
  boxBlur,
  otsuThreshold
}
