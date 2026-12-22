// 多尺度代价以「原图窗口平均 Lab」为参照。直接约束成图，不改写采样或预先把图涂平。
function makePools(source, labels, palette, w, scales) {
  const membership = Array.from({ length: source.length }, () => [])
  const pools = []
  for (const [span, strength] of scales) {
    for (const offset of new Set([0, (span / 2) | 0])) {
      const tiles = new Map()
      for (let i = 0; i < source.length; i++) {
        if (labels[i] < 0) continue
        const x = ((i % w + offset) / span) | 0
        const y = (((i / w | 0) + offset) / span) | 0
        const key = y * (w + 1) + x
        let id = tiles.get(key)
        if (id == null) {
          id = pools.length
          tiles.set(key, id)
          pools.push({ L: 0, a: 0, b: 0, n: 0, strength })
        }
        const pool = pools[id]
        const src = source[i]
        const bead = palette[labels[i]]
        pool.L += bead.L - src.L
        pool.a += bead.a - src.a
        pool.b += bead.b - src.b
        pool.n++
        membership[i].push(id)
      }
    }
  }
  return { pools, membership }
}

function imageScales(w, h) {
  const size = Math.min(w, h)
  return [
    [Math.max(3, Math.round(size / 18)), 0.18],
    [Math.max(5, Math.round(size / 7)), 0.22],
    [Math.max(9, Math.round(size / 3.5)), 0.24],
    [Math.max(w, h), 0.15]
  ]
}

function poolChange(d, affected, pools) {
  const norm = d.L ** 2 + 0.35 * (d.a ** 2 + d.b ** 2)
  let delta = 0
  for (const [id, n] of affected) {
    const pool = pools[id]
    const dot = pool.L * d.L + 0.35 * (pool.a * d.a + pool.b * d.b)
    delta += pool.strength * n * (2 * dot + n * norm) / pool.n
  }
  return delta
}

function applyPoolChange(d, affected, pools) {
  for (const [id, n] of affected) {
    pools[id].L += n * d.L
    pools[id].a += n * d.a
    pools[id].b += n * d.b
  }
}

function boundaryOf(cells, labels, marks, stamp, w, edges) {
  const boundary = []
  const push = (i, j, weight, de) => {
    if (labels[j] >= 0 && marks[j] !== stamp) boundary.push({ i, j, label: labels[j], weight, de })
  }
  for (const i of cells) {
    const x = i % w
    if (x > 0) push(i, i - 1, edges.right[i - 1], edges.rightDe[i - 1])
    if (x + 1 < w) push(i, i + 1, edges.right[i], edges.rightDe[i])
    push(i, i - w, edges.down[i - w], edges.downDe[i - w])
    push(i, i + w, edges.down[i], edges.downDe[i])
  }
  return boundary
}

/**
 * 联合考虑单格、边界及多个尺度的整体色调。块移动一次可调整一片同色格，
 * 但每个格都必须允许这个色号，且不能在原图平滑处增加换色边。
 */
function optimizeAcrossScales({ source, labels, rows, candidates, unary, w, h, palette, edges, edgeCost }) {
  const k = palette.length
  const size = Math.min(w, h)
  const { pools, membership } = makePools(source, labels, palette, w, imageScales(w, h))
  const degree = new Uint8Array(labels.length)
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] < 0) continue
    for (const j of [i % w + 1 < w ? i + 1 : -1, i + w]) {
      if (labels[i] !== labels[j]) continue
      degree[i]++
      degree[j]++
    }
  }
  const marks = new Int32Array(labels.length)
  let stamp = 0
  const tryMove = (cells, from) => {
    let allowed = candidates[rows[cells[0]]]
    // 选最短列表作为交集的起点；只有一个选择时这组格不可能换色。
    for (const i of cells) {
      const list = candidates[rows[i]]
      if (list.length < allowed.length) allowed = list
    }
    if (allowed.length <= 1) return
    const common = allowed.filter(j => j !== from && cells.every(i => candidates[rows[i]].includes(j)))
    if (!common.length) return
    stamp++
    const affected = new Map()
    for (const i of cells) {
      marks[i] = stamp
      for (const id of membership[i]) affected.set(id, (affected.get(id) || 0) + 1)
    }
    const boundary = boundaryOf(cells, labels, marks, stamp, w, edges)
    let best = from
    let bestGain = -1e-6
    let bestChanges
    const shift = to => {
      const a = palette[from]
      const b = palette[to]
      return { L: b.L - a.L, a: b.a - a.a, b: b.b - a.b }
    }
    for (const to of common) {
      let quietSwaps = 0
      let delta = 0
      const degreesChanged = new Map()
      for (const edge of boundary) {
        const change = Number(to === edge.label) - Number(from === edge.label)
        if (change) {
          if (edge.de <= 4) quietSwaps -= change
          degreesChanged.set(edge.i, (degreesChanged.get(edge.i) || 0) + change)
          degreesChanged.set(edge.j, (degreesChanged.get(edge.j) || 0) + change)
        }
        delta += edgeCost(to, edge.label, edge.weight, edge.de) - edgeCost(from, edge.label, edge.weight, edge.de)
      }
      if (quietSwaps > 0) continue
      let isolated = 0
      for (const [i, change] of degreesChanged) {
        isolated += Number(degree[i] + change === 0) - Number(degree[i] === 0)
      }
      if (isolated > 0) continue
      delta += isolated * 1.5
      for (const i of cells) delta += unary[rows[i] * k + to] - unary[rows[i] * k + from]
      delta += poolChange(shift(to), affected, pools)
      if (delta < bestGain) {
        bestGain = delta
        best = to
        bestChanges = degreesChanged
      }
    }
    if (best === from) return
    applyPoolChange(shift(best), affected, pools)
    for (const [i, change] of bestChanges) degree[i] += change
    for (const i of cells) labels[i] = best
  }

  const sizes = [Math.max(3, Math.round(size / 11)), Math.max(2, Math.round(size / 26)), 1]
  for (const span of sizes) {
    for (const shift of new Set([0, (span / 2) | 0])) {
      for (let y = -shift; y < h; y += span) {
        for (let x = -shift; x < w; x += span) {
          const groups = new Map()
          for (let cy = Math.max(y, 0); cy < Math.min(y + span, h); cy++) {
            for (let cx = Math.max(x, 0); cx < Math.min(x + span, w); cx++) {
              const i = cy * w + cx
              const label = labels[i]
              if (label < 0) continue
              if (!groups.has(label)) groups.set(label, [])
              groups.get(label).push(i)
            }
          }
          for (const [label, cells] of groups) tryMove(cells, label)
        }
      }
    }
  }
}

module.exports = { optimizeAcrossScales }
