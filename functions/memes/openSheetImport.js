const fs = require('fs')
const path = require('path')
const { PNG } = require('pngjs')

const MAX_EDGE = 104
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
let names
let index
let bin

function nearestColor(rgb, colors) {
  let best = 0
  let bestD = Infinity
  for (let i = 0; i < colors.length; i++) {
    const c = colors[i].rgb || {}
    const dr = (c.r || 0) - rgb[0]
    const dg = (c.g || 0) - rgb[1]
    const db = (c.b || 0) - rgb[2]
    const d = dr * dr * 2 + dg * dg * 4 + db * db * 3
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  return best
}

function sheetName(id) {
  if (!names) {
    try {
      names = JSON.parse(fs.readFileSync(path.join(__dirname, 'openSheets', 'names.json'), 'utf8'))
    } catch (e) {
      names = {}
    }
  }
  return names[id] || id
}

function readSprite(id) {
  if (!index) {
    index = JSON.parse(fs.readFileSync(path.join(__dirname, 'openSheets', 'grids.idx.json'), 'utf8'))
    bin = fs.readFileSync(path.join(__dirname, 'openSheets', 'grids.bin'))
  }
  const span = index[id]
  if (!span) throw new Error('素材暂时打不开')
  return PNG.sync.read(bin.subarray(span[0], span[0] + span[1]))
}

function loadPngGrid(id, colors) {
  const safeId = String(id || '').trim().toLowerCase()
  if (!ID.test(safeId)) throw new Error('素材编号无效')
  const png = readSprite(safeId)
  if (!png.width || !png.height || png.width > MAX_EDGE || png.height > MAX_EDGE) {
    throw new Error('这张素材超过 104 格')
  }
  const used = new Map()
  const palette = []
  const labels = new Array(png.width * png.height).fill(-1)
  for (let i = 0; i < png.width * png.height; i++) {
    const p = i * 4
    if (png.data[p + 3] < 32) continue
    const ci = nearestColor([png.data[p], png.data[p + 1], png.data[p + 2]], colors)
    let slot = used.get(ci)
    if (slot == null) {
      const bead = colors[ci]
      slot = palette.length
      used.set(ci, slot)
      palette.push({
        code: bead.code,
        name: bead.name,
        group: bead.group || '',
        rgb: bead.rgb
      })
    }
    labels[i] = slot
  }
  if (!palette.length) throw new Error('这张素材是空的')
  return {
    name: sheetName(safeId),
    cellsW: png.width,
    cellsH: png.height,
    labels,
    palette
  }
}

module.exports = { loadPngGrid }
