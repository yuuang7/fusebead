/** 对齐 fishes `report.py` 核心字段 */

function buildColorRows(palette, counts, spareRatio) {
  const total = Math.max(1, counts.reduce((a, b) => a + b, 0))
  const rows = palette.map((bead, i) => {
    const count = counts[i] || 0
    const purchase = count ? Math.ceil(count * (1 + spareRatio) / 10) * 10 : 0
    const hex =
      '#' +
      [bead.rgb.r, bead.rgb.g, bead.rgb.b]
        .map((n) => {
          const h = Math.round(n).toString(16)
          return h.length < 2 ? '0' + h : h
        })
        .join('')
    return {
      index: i,
      code: bead.code,
      name: bead.name,
      group: bead.group || '',
      hex,
      rgb: [bead.rgb.r, bead.rgb.g, bead.rgb.b],
      count,
      percent: Math.round(count * 10000 / total) / 100,
      purchase: Math.max(purchase, count)
    }
  })
  rows.sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : 1))
  return rows
}

function buildBoards(cellsW, cellsH, boardCells) {
  if (boardCells <= 0 || (cellsW <= boardCells && cellsH <= boardCells)) return []
  const boards = []
  const rows = Math.ceil(cellsH / boardCells)
  const cols = Math.ceil(cellsW / boardCells)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = c * boardCells + 1
      const y0 = r * boardCells + 1
      const x1 = Math.min((c + 1) * boardCells, cellsW)
      const y1 = Math.min((r + 1) * boardCells, cellsH)
      boards.push({
        label: String.fromCharCode(65 + r) + (c + 1),
        col_range: [x0, x1],
        row_range: [y0, y1],
        cells: (x1 - x0 + 1) * (y1 - y0 + 1)
      })
    }
  }
  return boards
}

function buildTips(rows, beadSpec, boards, boardLinesDrawn) {
  const tips = ['邻格原图 ΔE 不超过色差合并阈值则同色，差得大的小色块保留']
  if (boardLinesDrawn && boards.length) {
    tips.push('红色虚线为 ' + beadSpec.board_cells + '×' + beadSpec.board_cells + ' 底板拼接线')
  }
  if (rows.length) {
    tips.push('用量最多的色号：' + rows.slice(0, 3).map((r) => r.code).join('、'))
  }
  return tips
}

module.exports = {
  buildColorRows,
  buildBoards,
  buildTips
}
