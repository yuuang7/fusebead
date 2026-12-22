const { connectedRegions, regionSizes } = require('./connected')

function dilate(mask2d) {
  const h = mask2d.length
  const w = mask2d[0].length
  const out = mask2d.map((row) => Uint8Array.from(row))
  const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]]
  for (const [dy, dx] of dirs) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!mask2d[y][x]) continue
        const ny = y + dy
        const nx = x + dx
        if (ny >= 0 && nx >= 0 && ny < h && nx < w) out[ny][nx] = 1
      }
    }
  }
  return out
}

function removeSmallRegions(labels2d, cost2d, mask2d, minSize, rounds, maxPerRound, keepDeltaE) {
  if (minSize <= 1) return { labels: labels2d.map((r) => r.slice()), removed: 0 }
  const h = labels2d.length
  const w = labels2d[0].length
  const cur = labels2d.map((r) => r.slice())
  let removed = 0
  const R = rounds || 3
  const maxR = maxPerRound || 2500
  const keepDe = keepDeltaE != null ? keepDeltaE : 6.0

  for (let round = 0; round < R; round++) {
    const valid2d = mask2d
    const regions = connectedRegions(cur, valid2d)
    const sizes = regionSizes(regions)
    const small = []
    for (const [rid, size] of sizes.entries()) {
      if (size < minSize) small.push({ rid, size })
    }
    if (!small.length) break
    small.sort((a, b) => a.size - b.size)
    for (let si = 0; si < Math.min(small.length, maxR); si++) {
      const rid = small[si].rid
      const member = Array.from({ length: h }, () => new Uint8Array(w))
      let memberCount = 0
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (regions[y][x] === rid) {
            member[y][x] = 1
            memberCount++
          }
        }
      }
      if (!memberCount) continue

      const ringMask = dilate(member)
      const ring = Array.from({ length: h }, () => new Uint8Array(w))
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          ring[y][x] = ringMask[y][x] && mask2d[y][x] && !member[y][x] ? 1 : 0
        }
      }

      const k = cost2d[0][0].length
      const totalCost = new Float32Array(k)
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (!member[y][x]) continue
          for (let j = 0; j < k; j++) totalCost[j] += cost2d[y][x][j]
        }
      }
      let best = 0
      let bestC = totalCost[0]
      for (let j = 1; j < k; j++) {
        if (totalCost[j] < bestC) {
          bestC = totalCost[j]
          best = j
        }
      }

      if (ring.some((row) => row.some((v) => v))) {
        const neighSet = new Set()
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            if (ring[y][x] && cur[y][x] >= 0) neighSet.add(cur[y][x])
          }
        }
        if (neighSet.size) {
          let nb = best
          let nbc = totalCost[best]
          for (const nid of neighSet) {
            if (totalCost[nid] < nbc) {
              nbc = totalCost[nid]
              nb = nid
            }
          }
          best = nb
        }
      }

      let curId = -1
      for (let y = 0; y < h && curId < 0; y++) {
        for (let x = 0; x < w; x++) {
          if (member[y][x]) {
            curId = cur[y][x]
            break
          }
        }
      }
      if (curId >= 0 && curId < k && keepDe > 0) {
        let staySum = 0
        let stayN = 0
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            if (!member[y][x]) continue
            staySum += cost2d[y][x][curId]
            stayN++
          }
        }
        const stay = stayN ? staySum / stayN : 0
        const go = totalCost[best] / Math.max(memberCount, 1)
        if (go > stay + keepDe) continue
      }

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (member[y][x]) cur[y][x] = best
        }
      }
      removed++
    }
  }
  return { labels: cur, removed }
}

module.exports = {
  removeSmallRegions
}
