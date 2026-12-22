/**
 * 有效图纸范围：有豆子的外接矩形，四边各保留 pad 排无色格（label < 0）。
 */

function effectiveRect(labels, cellsW, cellsH, padEmpty) {
  const pad = Math.max(0, Number(padEmpty) || 0)
  let minX = cellsW
  let minY = cellsH
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < cellsH; y++) {
    for (let x = 0; x < cellsW; x++) {
      if (labels[y * cellsW + x] < 0) continue
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
  }
  if (maxX < 0) {
    return { x0: 0, y0: 0, cellsW, cellsH, hasContent: false }
  }
  const x0 = Math.max(0, minX - pad)
  const y0 = Math.max(0, minY - pad)
  const x1 = Math.min(cellsW - 1, maxX + pad)
  const y1 = Math.min(cellsH - 1, maxY + pad)
  return {
    x0,
    y0,
    cellsW: x1 - x0 + 1,
    cellsH: y1 - y0 + 1,
    hasContent: true
  }
}

function cropGridToEffective(gridData, padEmpty) {
  const cellsW = Number(gridData.cellsW) || 0
  const cellsH = Number(gridData.cellsH) || 0
  const labels = Array.isArray(gridData.labels) ? gridData.labels : []
  if (!cellsW || !cellsH || labels.length !== cellsW * cellsH) {
    return { grid: gridData, changed: false }
  }
  const rect = effectiveRect(labels, cellsW, cellsH, padEmpty)
  if (rect.x0 === 0 && rect.y0 === 0 && rect.cellsW === cellsW && rect.cellsH === cellsH) {
    return { grid: gridData, changed: false }
  }
  const next = new Array(rect.cellsW * rect.cellsH).fill(-1)
  for (let y = 0; y < rect.cellsH; y++) {
    for (let x = 0; x < rect.cellsW; x++) {
      next[y * rect.cellsW + x] = labels[(y + rect.y0) * cellsW + (x + rect.x0)]
    }
  }
  return {
    grid: Object.assign({}, gridData, { cellsW: rect.cellsW, cellsH: rect.cellsH, labels: next }),
    changed: true,
    rect
  }
}

module.exports = { effectiveRect, cropGridToEffective }