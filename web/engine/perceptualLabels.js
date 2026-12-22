/**
 * 感知统一：原图里相邻且肉眼分不开的格子尽量用同一色号；
 * 分得开的相邻格不受约束，明暗、高光、轮廓按各自最优色保留。
 *
 * 能量：Σ cost(i, l_i) + λ Σ_{相邻 i,j} w_ij·[l_i ≠ l_j]
 * w_ij 由原图色差决定：≤ sameDe 为 1，到 distinctDe 线性降到 0。
 */
const { deltaE } = require('./color')

function edgeWeight(d, sameDe, distinctDe) {
  if (d <= sameDe) return 1
  if (d >= distinctDe) return 0
  return (distinctDe - d) / (distinctDe - sameDe)
}

/**
 * 迭代条件众数（ICM）：每格只在“当前色 + 邻格色”里挑能量最低者，不引入新杂色。
 * @returns {{ labels: Int32Array[], changed: number }}
 */
function unifyIndistinct(labels2d, cost2d, mask2d, cellLab2d, opts) {
  const h = labels2d.length
  const w = labels2d[0].length
  const sameDe = opts.sameDe
  const distinctDe = opts.distinctDe
  const lambda = opts.lambda != null ? opts.lambda : 4
  const passes = opts.passes != null ? opts.passes : 4
  const wr = new Float32Array(w * h)
  const wd = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask2d[y][x]) continue
      const i = y * w + x
      if (x + 1 < w && mask2d[y][x + 1]) {
        wr[i] = edgeWeight(deltaE(cellLab2d[y][x], cellLab2d[y][x + 1], 'ciede2000'), sameDe, distinctDe)
      }
      if (y + 1 < h && mask2d[y + 1][x]) {
        wd[i] = edgeWeight(deltaE(cellLab2d[y][x], cellLab2d[y + 1][x], 'ciede2000'), sameDe, distinctDe)
      }
    }
  }
  const out = labels2d.map((r) => Int32Array.from(r))
  const nl = new Int32Array(4)
  const nw = new Float32Array(4)
  let changed = 0
  for (let pass = 0; pass < passes; pass++) {
    let moved = 0
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!mask2d[y][x]) continue
        const i = y * w + x
        let n = 0
        if (x > 0 && wr[i - 1] > 0) { nl[n] = out[y][x - 1]; nw[n++] = wr[i - 1] }
        if (x + 1 < w && wr[i] > 0) { nl[n] = out[y][x + 1]; nw[n++] = wr[i] }
        if (y > 0 && wd[i - w] > 0) { nl[n] = out[y - 1][x]; nw[n++] = wd[i - w] }
        if (y + 1 < h && wd[i] > 0) { nl[n] = out[y + 1][x]; nw[n++] = wd[i] }
        if (!n) continue
        const cost = cost2d[y][x]
        const energy = (l) => {
          let e = cost[l]
          for (let k = 0; k < n; k++) if (nl[k] !== l) e += lambda * nw[k]
          return e
        }
        const cur = out[y][x]
        let best = cur
        let be = energy(cur)
        for (let k = 0; k < n; k++) {
          const l = nl[k]
          if (l === best) continue
          const e = energy(l)
          if (e < be - 1e-6) {
            be = e
            best = l
          }
        }
        if (best !== cur) {
          out[y][x] = best
          moved++
        }
      }
    }
    changed += moved
    if (!moved) break
  }
  return { labels: out, changed }
}

module.exports = { unifyIndistinct }
