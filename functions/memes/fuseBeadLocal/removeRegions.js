const { connectedRegions, regionSizes } = require('./connected')

/** 每个连通域的格子下标（行优先升序），一次扫描建好 */
function regionMembers(regions, w, h) {
  const members = new Map()
  for (let y = 0; y < h; y++) {
    const row = regions[y]
    for (let x = 0; x < w; x++) {
      const id = row[x]
      if (id < 0) continue
      let list = members.get(id)
      if (!list) {
        list = []
        members.set(id, list)
      }
      list.push(y * w + x)
    }
  }
  return members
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
  const k = cost2d[0][0].length
  const isMember = new Uint8Array(w * h)
  const totalCost = new Float32Array(k)

  for (let round = 0; round < R; round++) {
    const regions = connectedRegions(cur, mask2d)
    const sizes = regionSizes(regions)
    const small = []
    for (const [rid, size] of sizes.entries()) {
      if (size < minSize) small.push({ rid, size })
    }
    if (!small.length) break
    small.sort((a, b) => a.size - b.size)
    const membersById = regionMembers(regions, w, h)

    for (let si = 0; si < Math.min(small.length, maxR); si++) {
      const members = membersById.get(small[si].rid)
      if (!members || !members.length) continue
      const memberCount = members.length
      for (let m = 0; m < memberCount; m++) isMember[members[m]] = 1

      totalCost.fill(0)
      for (let m = 0; m < memberCount; m++) {
        const p = members[m]
        const c = cost2d[(p / w) | 0][p % w]
        for (let j = 0; j < k; j++) totalCost[j] += c[j]
      }
      let best = 0
      let bestC = totalCost[0]
      for (let j = 1; j < k; j++) {
        if (totalCost[j] < bestC) {
          bestC = totalCost[j]
          best = j
        }
      }

      // 四邻域外环（与旧版 dilate 等价），按行优先顺序收集邻居色以保持并列时的取舍一致
      const ring = []
      for (let m = 0; m < memberCount; m++) {
        const p = members[m]
        const y = (p / w) | 0
        const x = p - y * w
        if (y > 0) ring.push(p - w)
        if (y < h - 1) ring.push(p + w)
        if (x > 0) ring.push(p - 1)
        if (x < w - 1) ring.push(p + 1)
      }
      ring.sort((a, b) => a - b)
      const neighSet = new Set()
      let ringAny = false
      for (let r = 0; r < ring.length; r++) {
        const q = ring[r]
        if (isMember[q]) continue
        const qy = (q / w) | 0
        const qx = q - qy * w
        if (!mask2d[qy][qx]) continue
        ringAny = true
        const lab = cur[qy][qx]
        if (lab >= 0) neighSet.add(lab)
      }
      if (ringAny && neighSet.size) {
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

      const p0 = members[0]
      const curId = cur[(p0 / w) | 0][p0 % w]
      let skip = false
      if (curId >= 0 && curId < k && keepDe > 0) {
        let staySum = 0
        for (let m = 0; m < memberCount; m++) {
          const p = members[m]
          staySum += cost2d[(p / w) | 0][p % w][curId]
        }
        const stay = staySum / memberCount
        const go = totalCost[best] / memberCount
        if (go > stay + keepDe) skip = true
      }

      if (!skip) {
        for (let m = 0; m < memberCount; m++) {
          const p = members[m]
          cur[(p / w) | 0][p % w] = best
        }
        removed++
      }
      for (let m = 0; m < memberCount; m++) isMember[members[m]] = 0
    }
  }
  return { labels: cur, removed }
}

module.exports = {
  removeSmallRegions
}
