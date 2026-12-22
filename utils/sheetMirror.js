/**
 * 只左右对调施工图格子里的图案。色号、行列编号、底部色号和数量保持原样。
 * 网格线本身留在原位，两根线之间的颜色和色号整格搬走，避免缝上留下一条旧颜色。
 */

function near(r, g, b, rgb, tol) {
  return Math.abs(r - rgb[0]) <= tol && Math.abs(g - rgb[1]) <= tol && Math.abs(b - rgb[2]) <= tol
}

function isGridPixel(r, g, b) {
  if (near(r, g, b, [214, 214, 218], 4) && Math.abs(r - g) <= 6 && Math.abs(g - b) <= 8) return true
  return near(r, g, b, [110, 110, 118], 4) && Math.abs(r - g) <= 6
}

function isBoardPixel(r, g, b) {
  return near(r, g, b, [220, 38, 38], 12) && r - Math.max(g, b) >= 120
}

function thinStarts(data, width, height, vertical, pixelTest) {
  const length = vertical ? width : height
  const span = vertical ? height : width
  const scores = new Int32Array(length)
  for (let i = 0; i < length; i++) {
    let run = 0
    let best = 0
    for (let j = 0; j < span; j++) {
      const x = vertical ? i : j
      const y = vertical ? j : i
      const o = (y * width + x) * 4
      if (pixelTest(data[o], data[o + 1], data[o + 2])) {
        run++
        if (run > best) best = run
      } else {
        run = 0
      }
    }
    scores[i] = best
  }
  let max = 0
  for (let i = 0; i < length; i++) if (scores[i] > max) max = scores[i]
  if (max < 24) return []
  const min = Math.max(24, Math.floor(max * 0.82))
  const starts = []
  let group = -1
  for (let i = 0; i <= length; i++) {
    const on = i < length && scores[i] >= min
    if (on) {
      if (group < 0) group = i
    } else if (group >= 0) {
      if (i - group <= 3) starts.push(group)
      group = -1
    }
  }
  return starts
}

function hasStart(starts, at) {
  for (let i = 0; i < starts.length; i++) {
    if (Math.abs(starts[i] - at) <= 1) return true
  }
  return false
}

function regularStarts(starts, bridges) {
  if (!starts || starts.length < 4) return null
  const buckets = Object.create(null)
  for (let i = 1; i < starts.length; i++) {
    const gap = starts[i] - starts[i - 1]
    if (gap < 8 || gap > 64) continue
    buckets[gap] = (buckets[gap] || 0) + 1
  }
  let step = 0
  let votes = 0
  for (const key in buckets) {
    if (buckets[key] > votes) {
      votes = buckets[key]
      step = Number(key)
    }
  }
  if (!step || votes < 3) return null
  let best = null
  for (let i = 0; i < starts.length; i++) {
    const run = [starts[i]]
    let prev = starts[i]
    for (let j = i + 1; j < starts.length; j++) {
      const gap = starts[j] - prev
      if (gap < step) continue
      const hops = gap / step
      if (gap % step !== 0 || hops > 3) break
      let bridged = true
      for (let k = 1; k < hops; k++) {
        const at = prev + k * step
        if (!hasStart(bridges, at)) {
          bridged = false
          break
        }
        run.push(at)
      }
      if (!bridged) break
      run.push(starts[j])
      prev = starts[j]
    }
    if (!best || run.length > best.length) best = run
  }
  if (!best || best.length < 5) return null
  return { step: step, starts: best }
}

function axisRuns(data, width, height, vertical) {
  const gray = thinStarts(data, width, height, vertical, isGridPixel)
  const red = thinStarts(data, width, height, vertical, isBoardPixel)
  return regularStarts(gray, red)
}

function swapRects(data, width, ax, ay, bx, by, rw, rh) {
  const bytes = rw * 4
  const tmp = new Uint8Array(bytes)
  for (let row = 0; row < rh; row++) {
    const a = ((ay + row) * width + ax) * 4
    const b = ((by + row) * width + bx) * 4
    tmp.set(data.subarray(a, a + bytes))
    data.set(data.subarray(b, b + bytes), a)
    data.set(tmp, b)
  }
}

function readPixel(data, width, x, y) {
  const o = (y * width + x) * 4
  return [data[o], data[o + 1], data[o + 2]]
}

function sameColor(a, b) {
  return Math.abs(a[0] - b[0]) <= 2 && Math.abs(a[1] - b[1]) <= 2 && Math.abs(a[2] - b[2]) <= 2
}

function thickAt(data, width, height, along, across, vertical) {
  const limit = vertical ? width : height
  if (along + 2 >= limit) return 1
  const next = vertical ? readPixel(data, width, along + 1, across) : readPixel(data, width, across, along + 1)
  const after = vertical ? readPixel(data, width, along + 2, across) : readPixel(data, width, across, along + 2)
  if (!(isGridPixel(next[0], next[1], next[2]) || isBoardPixel(next[0], next[1], next[2]))) return 1
  if (sameColor(next, after)) return 1
  return 2
}

function lineThickness(data, width, height, starts, crossStarts, vertical) {
  const thick = []
  for (let i = 0; i < starts.length - 1; i++) {
    let votes = 0
    for (let k = 0; k < crossStarts.length - 1; k++) {
      const across = crossStarts[k] + Math.floor((crossStarts[k + 1] - crossStarts[k]) / 2)
      if (thickAt(data, width, height, starts[i], across, vertical) === 2) votes++
    }
    thick.push(votes * 2 >= crossStarts.length - 1 ? 2 : 1)
  }
  return thick
}

function fillSolid(data, width, x, y, rw, rh, sampleX, sampleY) {
  const o = (sampleY * width + sampleX) * 4
  const r = data[o]
  const g = data[o + 1]
  const b = data[o + 2]
  const a = data[o + 3]
  for (let row = 0; row < rh; row++) {
    let i = ((y + row) * width + x) * 4
    for (let col = 0; col < rw; col++, i += 4) {
      data[i] = r
      data[i + 1] = g
      data[i + 2] = b
      data[i + 3] = a
    }
  }
}

function mirrorGridPixels(data, width, height) {
  if (!data || !width || !height) return null
  const vertical = axisRuns(data, width, height, true)
  const horizontal = axisRuns(data, width, height, false)
  if (!vertical || !horizontal || vertical.step !== horizontal.step) return null
  const cols = vertical.starts.length - 1
  const rows = horizontal.starts.length - 1
  const step = vertical.step
  if (cols < 4 || rows < 4 || step < 8) return null
  const thickV = lineThickness(data, width, height, vertical.starts, horizontal.starts, true)
  const thickH = lineThickness(data, width, height, horizontal.starts, vertical.starts, false)
  for (let row = 0; row < rows; row++) {
    const y = horizontal.starts[row] + thickH[row]
    const rh = horizontal.starts[row + 1] - y
    if (rh < 4) continue
    for (let col = 0; col < cols; col++) {
      const other = cols - 1 - col
      if (other <= col) continue
      const ax = vertical.starts[col] + thickV[col]
      const bx = vertical.starts[other] + thickV[other]
      const aw = vertical.starts[col + 1] - ax
      const bw = vertical.starts[other + 1] - bx
      if (aw < 4 || bw < 4) continue
      const rw = Math.min(aw, bw)
      const aCopy = ax + (aw - rw)
      const bCopy = bx + (bw - rw)
      swapRects(data, width, aCopy, y, bCopy, y, rw, rh)
      if (aw > rw) fillSolid(data, width, ax, y, aw - rw, rh, aCopy, y)
      if (bw > rw) fillSolid(data, width, bx, y, bw - rw, rh, bCopy, y)
    }
  }
  return {
    cols: cols,
    rows: rows,
    step: step,
    vLines: vertical.starts,
    hLines: horizontal.starts,
    thickV: thickV,
    thickH: thickH
  }
}

module.exports = { mirrorGridPixels }
