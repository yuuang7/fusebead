const { deltaE } = require('./color')
const { connectedRegions, regionSizes } = require('./connected')

const CARD = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1]
]

function meanLabOf(ids, cellLabAt) {
  let L = 0
  let a = 0
  let b = 0
  let n = 0
  for (let k = 0; k < ids.length; k++) {
    const lab = cellLabAt[ids[k]]
    if (!lab) continue
    L += lab.L
    a += lab.a
    b += lab.b
    n++
  }
  if (!n) return null
  return { L: L / n, a: a / n, b: b / n }
}

function buildRegions(cur, mask, cellsW, cellsH) {
  const labels2d = Array.from({ length: cellsH }, () => new Int32Array(cellsW).fill(-1))
  const valid2d = Array.from({ length: cellsH }, () => new Uint8Array(cellsW))
  for (let y = 0; y < cellsH; y++) {
    for (let x = 0; x < cellsW; x++) {
      const i = y * cellsW + x
      valid2d[y][x] = mask[i] && cur[i] >= 0 ? 1 : 0
      labels2d[y][x] = valid2d[y][x] ? cur[i] : -1
    }
  }
  const regions = connectedRegions(labels2d, valid2d)
  const sizes = regionSizes(regions)
  const members = new Map()
  for (let y = 0; y < cellsH; y++) {
    for (let x = 0; x < cellsW; x++) {
      const rid = regions[y][x]
      if (rid < 0) continue
      if (!members.has(rid)) members.set(rid, [])
      members.get(rid).push(y * cellsW + x)
    }
  }
  const adj = new Map()
  members.forEach((_, rid) => adj.set(rid, new Set()))
  for (let y = 0; y < cellsH; y++) {
    for (let x = 0; x < cellsW; x++) {
      const rid = regions[y][x]
      if (rid < 0) continue
      for (let d = 0; d < CARD.length; d++) {
        const ny = y + CARD[d][0]
        const nx = x + CARD[d][1]
        if (ny < 0 || nx < 0 || ny >= cellsH || nx >= cellsW) continue
        const other = regions[ny][nx]
        if (other >= 0 && other !== rid) adj.get(rid).add(other)
      }
    }
  }
  return { members, sizes, adj }
}

/**
 * 邻格原图 ΔE 不超过阈值才同色；和四周都差得大的局部色块保留。
 */
function mergeSimilarLabels(labelsFlat, cellLabAt, mask, cellsW, cellsH, threshold) {
  if (!(threshold > 0)) return { labels: labelsFlat, merged: 0 }
  const cur = Int32Array.from(labelsFlat)
  let merged = 0

  const locked = new Uint8Array(cellsW * cellsH)
  for (let y = 0; y < cellsH; y++) {
    for (let x = 0; x < cellsW; x++) {
      const i = y * cellsW + x
      if (!mask[i] || cur[i] < 0 || !cellLabAt[i]) continue
      let minDe = Infinity
      for (let d = 0; d < CARD.length; d++) {
        const ny = y + CARD[d][0]
        const nx = x + CARD[d][1]
        if (ny < 0 || nx < 0 || ny >= cellsH || nx >= cellsW) continue
        const j = ny * cellsW + nx
        if (!mask[j] || !cellLabAt[j]) continue
        const de = deltaE(cellLabAt[i], cellLabAt[j], 'ciede2000')
        if (de < minDe) minDe = de
      }
      if (minDe > threshold) locked[i] = 1
    }
  }

  for (let pass = 0; pass < 4; pass++) {
    let changed = 0
    const nxt = Int32Array.from(cur)
    for (let y = 0; y < cellsH; y++) {
      for (let x = 0; x < cellsW; x++) {
        const i = y * cellsW + x
        if (locked[i]) continue
        if (!mask[i] || cur[i] < 0 || !cellLabAt[i]) continue
        let bestJ = -1
        let bestDe = threshold + 1e-6
        for (let d = 0; d < CARD.length; d++) {
          const ny = y + CARD[d][0]
          const nx = x + CARD[d][1]
          if (ny < 0 || nx < 0 || ny >= cellsH || nx >= cellsW) continue
          const j = ny * cellsW + nx
          if (!mask[j] || cur[j] < 0 || !cellLabAt[j]) continue
          const de = deltaE(cellLabAt[i], cellLabAt[j], 'ciede2000')
          if (de <= threshold && de < bestDe) {
            bestDe = de
            bestJ = j
          }
        }
        if (bestJ >= 0 && cur[bestJ] !== cur[i]) {
          nxt[i] = cur[bestJ]
          changed++
        }
      }
    }
    for (let i = 0; i < cur.length; i++) cur[i] = nxt[i]
    merged += changed
    if (!changed) break
  }

  const { members, sizes, adj } = buildRegions(cur, mask, cellsW, cellsH)
  const means = new Map()
  members.forEach((ids, rid) => means.set(rid, meanLabOf(ids, cellLabAt)))
  const remapRid = new Map()
  const order = Array.from(members.keys()).sort((a, b) => (sizes.get(a) || 0) - (sizes.get(b) || 0))
  order.forEach((rid) => remapRid.set(rid, rid))
  function rootRid(rid) {
    let r = rid
    while (remapRid.get(r) !== r) r = remapRid.get(r)
    return r
  }

  for (let k = 0; k < order.length; k++) {
    const rid = order[k]
    const lab = means.get(rid)
    if (!lab) continue
    if ((members.get(rid) || []).some((idx) => locked[idx])) continue
    let best = -1
    let bestDe = threshold
    adj.get(rid).forEach((oid) => {
      const o = rootRid(oid)
      if (o === rid) return
      const olab = means.get(o)
      if (!olab) return
      const de = deltaE(lab, olab, 'ciede2000')
      if (de <= bestDe) {
        bestDe = de
        best = o
      }
    })
    if (best >= 0) {
      const dstLabel = cur[members.get(best)[0]]
      const ids = members.get(rid)
      for (let t = 0; t < ids.length; t++) {
        if (cur[ids[t]] !== dstLabel) {
          cur[ids[t]] = dstLabel
          merged++
        }
      }
      remapRid.set(rid, best)
    }
  }

  return { labels: cur, merged }
}

module.exports = {
  mergeSimilarLabels
}
