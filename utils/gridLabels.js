function encodeLabels(labels) {
  const out = []
  const rows = labels || []
  for (let i = 0; i < rows.length;) {
    const value = Number(rows[i])
    let count = 1
    const end = Math.min(rows.length, i + 65535)
    while (i + count < end && Number(rows[i + count]) === value) count++
    out.push(value, count)
    i += count
  }
  return out
}

function decodeLabels(grid) {
  const width = Number(grid && grid.cells_w) || 0
  const height = Number(grid && grid.cells_h) || 0
  const total = width * height
  if (Array.isArray(grid && grid.labels) && grid.labels.length) {
    return grid.labels.map((n) => Number(n))
  }
  const encoded = (grid && grid.labels_rle) || []
  const labels = new Array(total)
  let cursor = 0
  for (let i = 0; i < encoded.length; i += 2) {
    const value = Number(encoded[i])
    const count = Number(encoded[i + 1]) || 0
    for (let n = 0; n < count && cursor < total; n++) labels[cursor++] = value
  }
  return labels
}

module.exports = {
  encodeLabels,
  decodeLabels
}
