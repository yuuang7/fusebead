/** 四邻域同值连通域（对齐 fishes `segmentation.connected_regions`） */

function connectedRegions(values2d, valid2d) {
  const h = values2d.length
  const w = values2d[0].length
  const n = h * w
  const parent = new Int32Array(n)
  for (let i = 0; i < n; i++) parent[i] = i

  function find(x) {
    let r = x
    while (parent[r] !== r) r = parent[r]
    return r
  }
  function union(a, b) {
    let ra = find(a)
    let rb = find(b)
    if (ra === rb) return
    if (ra < rb) parent[rb] = ra
    else parent[ra] = rb
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!valid2d[y][x]) continue
      const v = values2d[y][x]
      if (x + 1 < w && valid2d[y][x + 1] && values2d[y][x + 1] === v) union(i, i + 1)
      if (y + 1 < h && valid2d[y + 1][x] && values2d[y + 1][x] === v) union(i, i + w)
    }
  }

  const roots = new Int32Array(n)
  for (let i = 0; i < n; i++) roots[i] = find(i)

  const regions = Array.from({ length: h }, () => new Int32Array(w).fill(-1))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!valid2d[y][x]) continue
      regions[y][x] = roots[y * w + x]
    }
  }
  return regions
}

function regionSizes(regions2d) {
  const counts = new Map()
  for (let y = 0; y < regions2d.length; y++) {
    for (let x = 0; x < regions2d[y].length; x++) {
      const id = regions2d[y][x]
      if (id < 0) continue
      counts.set(id, (counts.get(id) || 0) + 1)
    }
  }
  return counts
}

module.exports = {
  connectedRegions,
  regionSizes
}
