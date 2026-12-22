/**
 * 格级修整：保细线连续、暗线匀、弱边界丝滑。
 */

const { rgbToLab } = require('./color')

function luma(rgb, i) {
  return rgbToLab(rgb[i], rgb[i + 1], rgb[i + 2]).L
}

function labDe(a, b) {
  const dL = a.L - b.L
  const da = a.a - b.a
  const db = a.b - b.b
  return Math.sqrt(dL * dL + da * da + db * db)
}

function isLineCell(rgb, ci, darkL, inkHint) {
  if (inkHint && inkHint[ci]) return true
  return luma(rgb, ci * 3) < darkL
}

function medianRgb(rgb, indices) {
  const rs = []
  const gs = []
  const bs = []
  for (let k = 0; k < indices.length; k++) {
    const j = indices[k]
    rs.push(rgb[j * 3])
    gs.push(rgb[j * 3 + 1])
    bs.push(rgb[j * 3 + 2])
  }
  rs.sort((a, b) => a - b)
  gs.sort((a, b) => a - b)
  bs.sort((a, b) => a - b)
  const m = (rs.length / 2) | 0
  return [rs[m], gs[m], bs[m]]
}

/** 沿行/列/对角在暗格之间补 2～4 格空隙（细线被平涂吃掉时） */
function spanFillInkGaps(rgb, cw, ch, darkL, inkHint, cellMinL) {
  const n = cw * ch
  const line = new Uint8Array(n)
  for (let i = 0; i < n; i++) line[i] = isLineCell(rgb, i, darkL, inkHint) ? 1 : 0

  const minLAt = (ci) => (cellMinL && cellMinL[ci] < 100 ? cellMinL[ci] : luma(rgb, ci * 3))
  const canFill = (ci) => {
    if (line[ci]) return false
    const ml = minLAt(ci)
    if (ml < darkL + 18) return true
    if (inkHint && inkHint[ci] && ml < darkL + 26) return true
    return false
  }

  const dirs = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1]
  ]
  for (let d = 0; d < dirs.length; d++) {
    const dx = dirs[d][0]
    const dy = dirs[d][1]
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const a = y * cw + x
        if (!line[a]) continue
        for (let gap = 2; gap <= 4; gap++) {
          const bx = x + dx * gap
          const by = y + dy * gap
          if (bx < 0 || by < 0 || bx >= cw || by >= ch) continue
          const b = by * cw + bx
          if (!line[b]) continue
          let ok = true
          const mids = []
          for (let s = 1; s < gap; s++) {
            const mx = x + dx * s
            const my = y + dy * s
            const m = my * cw + mx
            if (!canFill(m)) {
              ok = false
              break
            }
            mids.push(m)
          }
          if (!ok || !mids.length) continue
          const c = medianRgb(rgb, [a, b])
          for (let k = 0; k < mids.length; k++) {
            const m = mids[k]
            rgb[m * 3] = c[0]
            rgb[m * 3 + 1] = c[1]
            rgb[m * 3 + 2] = c[2]
            line[m] = 1
            if (inkHint) inkHint[m] = 1
          }
        }
      }
    }
  }
}

/** 补 1 格断点：两端是暗线、中间空一格时接上 */
function bridgeLineGaps(rgb, cw, ch, darkL, inkHint) {
  const n = cw * ch
  const line = new Uint8Array(n)
  for (let i = 0; i < n; i++) line[i] = isLineCell(rgb, i, darkL, inkHint) ? 1 : 0

  const dirs = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1]
  ]
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const ci = y * cw + x
      if (line[ci]) continue
      for (let d = 0; d < dirs.length; d++) {
        const dx = dirs[d][0]
        const dy = dirs[d][1]
        const j1 = (y + dy) * cw + (x + dx)
        const j2 = (y - dy) * cw + (x - dx)
        if (j1 < 0 || j2 < 0 || j1 >= n || j2 >= n) continue
        if (!line[j1] || !line[j2]) continue
        const allow = inkHint && (inkHint[ci] || inkHint[j1] || inkHint[j2])
        const la = luma(rgb, ci * 3)
        if (!allow && la < darkL + 8) continue
        if (!allow && la > darkL + 22) continue
        const c = medianRgb(rgb, [j1, j2])
        rgb[ci * 3] = c[0]
        rgb[ci * 3 + 1] = c[1]
        rgb[ci * 3 + 2] = c[2]
        line[ci] = 1
        if (inkHint) inkHint[ci] = 1
        break
      }
    }
  }

  // 对角 2 格台阶：暗线呈 └ 形时补拐角
  for (let y = 1; y < ch - 1; y++) {
    for (let x = 1; x < cw - 1; x++) {
      const ci = y * cw + x
      if (line[ci]) continue
      const patches = [
        [y * cw + (x - 1), (y - 1) * cw + x],
        [y * cw + (x + 1), (y - 1) * cw + x],
        [y * cw + (x - 1), (y + 1) * cw + x],
        [y * cw + (x + 1), (y + 1) * cw + x]
      ]
      for (let p = 0; p < patches.length; p++) {
        const j1 = patches[p][0]
        const j2 = patches[p][1]
        if (!line[j1] || !line[j2]) continue
        const c = medianRgb(rgb, [j1, j2])
        rgb[ci * 3] = c[0]
        rgb[ci * 3 + 1] = c[1]
        rgb[ci * 3 + 2] = c[2]
        line[ci] = 1
        if (inkHint) inkHint[ci] = 1
        break
      }
    }
  }
}

function unifyDarkLines(rgb, cw, ch, darkL, inkHint) {
  const n = cw * ch
  const dark = new Uint8Array(n)
  for (let i = 0; i < n; i++) dark[i] = isLineCell(rgb, i, darkL, inkHint) ? 1 : 0
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const ci = y * cw + x
        if (!dark[ci]) continue
        const idx = []
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx
            const ny = y + dy
            if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue
            const j = ny * cw + nx
            if (dark[j]) idx.push(j)
          }
        }
        if (idx.length < 2) continue
        const c = medianRgb(rgb, idx)
        rgb[ci * 3] = c[0]
        rgb[ci * 3 + 1] = c[1]
        rgb[ci * 3 + 2] = c[2]
      }
    }
  }
}

function despeckleRegions(rgb, regionId, cw, ch, darkL, inkHint) {
  if (!regionId) return
  const n = cw * ch
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const ci = y * cw + x
        if (isLineCell(rgb, ci, darkL, inkHint)) continue
        const rid = regionId[ci]
        if (rid < 0) continue
        const votes = new Map()
        let same = 0
        let total = 0
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue
            const nx = x + dx
            const ny = y + dy
            if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue
            const j = ny * cw + nx
            if (isLineCell(rgb, j, darkL, inkHint)) continue
            const r = regionId[j]
            if (r < 0) continue
            total++
            if (r === rid) same++
            votes.set(r, (votes.get(r) || 0) + 1)
          }
        }
        if (total < 4 || same >= 2) continue
        let best = rid
        let bestN = 0
        votes.forEach((cnt, r) => {
          if (cnt > bestN) {
            bestN = cnt
            best = r
          }
        })
        if (best === rid) continue
        regionId[ci] = best
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx
            const ny = y + dy
            if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue
            const j = ny * cw + nx
            if (regionId[j] === best) {
              rgb[ci * 3] = rgb[j * 3]
              rgb[ci * 3 + 1] = rgb[j * 3 + 1]
              rgb[ci * 3 + 2] = rgb[j * 3 + 2]
              break
            }
          }
        }
      }
    }
  }
}

function softenMicroSeams(rgb, regionId, cw, ch, maxDe, darkL, inkHint) {
  if (!regionId) return
  const n = cw * ch
  const lab = new Array(n)
  for (let i = 0; i < n; i++) {
    lab[i] = rgbToLab(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])
  }
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const ci = y * cw + x
      if (isLineCell(rgb, ci, darkL, inkHint)) continue
      const la = lab[ci]
      let bestJ = -1
      let bestPop = 0
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        const nx = x + dx
        const ny = y + dy
        if (nx >= cw || ny >= ch) continue
        const j = ny * cw + nx
        if (isLineCell(rgb, j, darkL, inkHint)) continue
        if (labDe(la, lab[j]) > maxDe) continue
        if (regionId[j] === regionId[ci]) continue
        let pop = 0
        for (let dy2 = -1; dy2 <= 1; dy2++) {
          for (let dx2 = -1; dx2 <= 1; dx2++) {
            const tx = x + dx2
            const ty = y + dy2
            if (tx < 0 || ty < 0 || tx >= cw || ty >= ch) continue
            if (regionId[ty * cw + tx] === regionId[j]) pop++
          }
        }
        if (pop > bestPop) {
          bestPop = pop
          bestJ = j
        }
      }
      if (bestJ < 0 || bestPop < 4) continue
      rgb[ci * 3] = rgb[bestJ * 3]
      rgb[ci * 3 + 1] = rgb[bestJ * 3 + 1]
      rgb[ci * 3 + 2] = rgb[bestJ * 3 + 2]
      regionId[ci] = regionId[bestJ]
    }
  }
}

function polishCellGrid(rgb, regionId, cw, ch, opts, inkHint, cellMinL) {
  const darkL = opts.line_dark_l != null ? opts.line_dark_l : 34
  spanFillInkGaps(rgb, cw, ch, darkL, inkHint, cellMinL)
  bridgeLineGaps(rgb, cw, ch, darkL, inkHint)
  unifyDarkLines(rgb, cw, ch, darkL, inkHint)
  bridgeLineGaps(rgb, cw, ch, darkL, inkHint)
  despeckleRegions(rgb, regionId, cw, ch, darkL, inkHint)
  softenMicroSeams(rgb, regionId, cw, ch, opts.seam_max_de != null ? opts.seam_max_de : 6, darkL, inkHint)
}

module.exports = {
  polishCellGrid,
  bridgeLineGaps
}
