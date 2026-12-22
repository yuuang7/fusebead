/**
 * 施工图逐轮优化：统一相近色调 → 清理少用色 → 优化轮廓（去孤立小块 + 多数邻居平滑）。
 * level 越高阈值越大，可在上一轮结果上累计执行。
 */
const { rgbToLab, deltaE2000 } = require('./color')
const { unifyIndistinct } = require('./perceptualLabels')
const C = require('./constants')

const N8 = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
const N4 = [[0, -1], [-1, 0], [1, 0], [0, 1]]

function planLevel(level) {
  const lv = Math.max(1, level)
  return {
    toneDe: Math.min(4 + 2 * lv, 18),
    mergeShare: 0.2,
    rareShare: Math.min(0.0015 * lv, 0.012),
    minRegion: Math.min(1 + lv, 6),
    smoothDe: Math.min(8 + 3 * lv, 26)
  }
}

function countLabels(labels, k) {
  const c = new Int32Array(k)
  for (let i = 0; i < labels.length; i++) if (labels[i] >= 0) c[labels[i]]++
  return c
}

/** 统一相近色调：ΔE2000 小于阈值的色对，用量少的并入用量多的；每轮最多并掉约 20% 的色 */
function unifyTones(labels, labs, P) {
  const k = labs.length
  const counts = countLabels(labels, k)
  const alive = []
  for (let i = 0; i < k; i++) if (counts[i] > 0) alive.push(i)
  const pairs = []
  for (let a = 0; a < alive.length; a++) {
    for (let b = a + 1; b < alive.length; b++) {
      const d = deltaE2000(labs[alive[a]], labs[alive[b]])
      if (d < P.toneDe) pairs.push({ i: alive[a], j: alive[b], d })
    }
  }
  pairs.sort((x, y) => x.d - y.d)
  const target = new Int32Array(k).map((_, i) => i)
  const touched = new Uint8Array(k)
  const budget = Math.max(1, Math.floor(alive.length * P.mergeShare))
  let merged = 0
  for (const p of pairs) {
    if (merged >= budget) break
    if (touched[p.i] || touched[p.j]) continue
    const keep = counts[p.i] >= counts[p.j] ? p.i : p.j
    const drop = keep === p.i ? p.j : p.i
    target[drop] = keep
    touched[p.i] = 1
    touched[p.j] = 1
    merged++
  }
  if (!merged) return 0
  for (let i = 0; i < labels.length; i++) if (labels[i] >= 0) labels[i] = target[labels[i]]
  return merged
}

/** 清理少用色：用量低于阈值的色，逐格改成周围最多的常用色，否则改成最近的常用色 */
function dropRareColors(labels, labs, W, H, P) {
  const k = labs.length
  const counts = countLabels(labels, k)
  let total = 0
  let alive = 0
  for (let i = 0; i < k; i++) {
    total += counts[i]
    if (counts[i] > 0) alive++
  }
  const minCount = Math.max(2, Math.round(total * P.rareShare))
  const rare = new Uint8Array(k)
  let rareN = 0
  for (let i = 0; i < k; i++) {
    if (counts[i] > 0 && counts[i] < minCount) {
      rare[i] = 1
      rareN++
    }
  }
  if (!rareN || alive - rareN < 2) return 0
  const keepers = []
  for (let i = 0; i < k; i++) if (counts[i] > 0 && !rare[i]) keepers.push(i)
  const out = Int32Array.from(labels)
  let changed = 0
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x
      const li = labels[idx]
      if (li < 0 || !rare[li]) continue
      const votes = new Map()
      for (const [dx, dy] of N8) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
        const nl = labels[ny * W + nx]
        if (nl < 0 || rare[nl]) continue
        votes.set(nl, (votes.get(nl) || 0) + 1)
      }
      let best = -1
      let bestScore = -Infinity
      votes.forEach((n, nl) => {
        const score = n * 10 - deltaE2000(labs[li], labs[nl])
        if (score > bestScore) {
          bestScore = score
          best = nl
        }
      })
      if (best < 0) {
        let bestD = Infinity
        for (const c of keepers) {
          const d = deltaE2000(labs[li], labs[c])
          if (d < bestD) {
            bestD = d
            best = c
          }
        }
      }
      out[idx] = best
      changed++
    }
  }
  labels.set(out)
  return rareN
}

/** 去掉面积不超过 minRegion 的四连通小块，改成边界上最多的邻居色 */
function removeSpecks(labels, labs, W, H, P) {
  const seen = new Uint8Array(W * H)
  const stack = []
  const member = []
  let removed = 0
  for (let start = 0; start < W * H; start++) {
    if (seen[start] || labels[start] < 0) continue
    const li = labels[start]
    member.length = 0
    stack.push(start)
    seen[start] = 1
    while (stack.length) {
      const p = stack.pop()
      member.push(p)
      const x = p % W
      const y = (p / W) | 0
      for (const [dx, dy] of N4) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
        const q = ny * W + nx
        if (!seen[q] && labels[q] === li) {
          seen[q] = 1
          stack.push(q)
        }
      }
    }
    if (member.length > P.minRegion) continue
    const votes = new Map()
    for (const p of member) {
      const x = p % W
      const y = (p / W) | 0
      for (const [dx, dy] of N8) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
        const nl = labels[ny * W + nx]
        if (nl >= 0 && nl !== li) votes.set(nl, (votes.get(nl) || 0) + 1)
      }
    }
    let best = -1
    let bestScore = -Infinity
    votes.forEach((n, nl) => {
      const score = n * 4 - deltaE2000(labs[li], labs[nl])
      if (score > bestScore) {
        bestScore = score
        best = nl
      }
    })
    if (best < 0) continue
    for (const p of member) labels[p] = best
    removed++
  }
  return removed
}

/** 轮廓平滑：8 邻域里有 ≥5 格同为另一种色且色差不大时，改成该色，消除锯齿和毛边 */
function smoothOutline(labels, labs, W, H, P) {
  const out = Int32Array.from(labels)
  let changed = 0
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x
      const li = labels[idx]
      if (li < 0) continue
      const votes = new Map()
      for (const [dx, dy] of N8) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
        const nl = labels[ny * W + nx]
        if (nl >= 0) votes.set(nl, (votes.get(nl) || 0) + 1)
      }
      let top = -1
      let topN = 0
      votes.forEach((n, nl) => {
        if (n > topN) {
          topN = n
          top = nl
        }
      })
      if (top >= 0 && top !== li && topN >= 5 && deltaE2000(labs[li], labs[top]) < P.smoothDe) {
        out[idx] = top
        changed++
      }
    }
  }
  labels.set(out)
  return changed
}

/** 去掉未使用的色并重排下标 */
function compact(labels, palette) {
  const counts = countLabels(labels, palette.length)
  const remap = new Int32Array(palette.length).fill(-1)
  const next = []
  for (let i = 0; i < palette.length; i++) {
    if (counts[i] > 0) {
      remap[i] = next.length
      next.push(palette[i])
    }
  }
  for (let i = 0; i < labels.length; i++) if (labels[i] >= 0) labels[i] = remap[labels[i]]
  return next
}

/** 一键优化也走同色整理：原图看不出差别的相邻格，统一成同一色号 */
function unifySameToneCells(labels, labs, W, H) {
  const labels2d = []
  const mask2d = []
  const cellLab2d = []
  const k = labs.length
  const zero = () => new Float32Array(k)
  for (let y = 0; y < H; y++) {
    const lr = new Int32Array(W)
    const mr = new Uint8Array(W)
    const cr = []
    const zr = []
    for (let x = 0; x < W; x++) {
      const li = labels[y * W + x]
      lr[x] = li
      mr[x] = li >= 0 ? 1 : 0
      cr.push(li >= 0 ? labs[li] : { L: 100, a: 0, b: 0 })
      zr.push(zero())
    }
    labels2d.push(lr)
    mask2d.push(mr)
    cellLab2d.push(cr)
  }
  const cost2d = labels2d.map((r) => r.map(() => zero()))
  const sameDe = C.DEFAULT_MERGE_DELTA_E
  const { changed } = unifyIndistinct(labels2d, cost2d, mask2d, cellLab2d, {
    sameDe,
    distinctDe: sameDe + 3
  })
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) labels[y * W + x] = labels2d[y][x]
  return changed
}

/**
 * @param {{cellsW:number,cellsH:number,labels:number[],palette:object[],render:object}} gridData
 * @param {number} level 第几轮优化（1 起）
 */
function optimizeGrid(gridData, level) {
  const W = gridData.cellsW
  const H = gridData.cellsH
  const labels = Int32Array.from(gridData.labels)
  const palette = gridData.palette
  const labs = palette.map((c) => rgbToLab(c.rgb.r, c.rgb.g, c.rgb.b))
  const P = planLevel(level)
  const before = Int32Array.from(labels)

  const stats = {
    level,
    unified_colors: unifyTones(labels, labs, P),
    dropped_colors: dropRareColors(labels, labs, W, H, P),
    removed_specks: removeSpecks(labels, labs, W, H, P),
    smoothed_cells: smoothOutline(labels, labs, W, H, P)
  }
  stats.removed_specks += removeSpecks(labels, labs, W, H, P)
  stats.unified_cells = unifySameToneCells(labels, labs, W, H)

  let changedCells = 0
  for (let i = 0; i < labels.length; i++) if (labels[i] !== before[i]) changedCells++
  stats.changed_cells = changedCells

  const nextPalette = compact(labels, palette)
  return {
    gridData: Object.assign({}, gridData, { labels: Array.from(labels), palette: nextPalette }),
    stats
  }
}

module.exports = { optimizeGrid }
