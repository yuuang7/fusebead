const https = require('https')

const HOST = 'pixnote.net'
const MAX_EDGE = 104
const MAX_BYTES = 512 * 1024
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function slug(value) {
  const text = String(value || '').trim().toLowerCase()
  if (!SLUG.test(text)) throw new Error('素材编号无效')
  return text
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 15000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume()
        reject(new Error('素材暂时打不开'))
        return
      }
      const chunks = []
      let size = 0
      res.on('data', (buf) => {
        size += buf.length
        if (size > MAX_BYTES) {
          req.destroy()
          reject(new Error('素材太大'))
          return
        }
        chunks.push(buf)
      })
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch (e) {
          reject(new Error('素材格式不对'))
        }
      })
    })
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('素材暂时打不开'))
    })
    req.on('error', () => reject(new Error('素材暂时打不开')))
  })
}

function parseHex(hex) {
  const s = String(hex || '').trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return null
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)]
}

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

function applyVariant(shape, variantId) {
  const id = String(variantId || '').trim().toLowerCase()
  if (!id) return shape
  const found = (Array.isArray(shape.variants) ? shape.variants : []).find((row) => {
    return String(row && row.id || '').trim().toLowerCase() === id
  })
  if (!found || !found.colors) throw new Error('没有这个配色')
  const palette = {}
  Object.keys(shape.palette || {}).forEach((key) => {
    palette[key] = Object.assign({}, shape.palette[key])
  })
  Object.keys(found.colors).forEach((key) => {
    if (!palette[key]) return
    const hex = String(found.colors[key] || '').trim()
    if (!/^#?[0-9a-fA-F]{6}$/.test(hex)) return
    palette[key].color = hex.charAt(0) === '#' ? hex : '#' + hex
  })
  return Object.assign({}, shape, { palette })
}

function shapeToGrid(shape, colors) {
  const frame = shape && Array.isArray(shape.frames) ? shape.frames[0] : null
  if (!Array.isArray(frame) || !frame.length) throw new Error('这张素材没有图案')
  const height = frame.length
  const width = String(frame[0] || '').length
  if (!width || height > MAX_EDGE || width > MAX_EDGE) throw new Error('这张素材超过 104 格')
  const inks = shape.palette || {}
  const used = new Map()
  const palette = []
  const labels = new Array(width * height).fill(-1)
  for (let y = 0; y < height; y++) {
    const row = String(frame[y] || '')
    for (let x = 0; x < width; x++) {
      const ch = row.charAt(x)
      if (!ch || ch === '.') continue
      const rgb = parseHex(inks[ch] && inks[ch].color)
      if (!rgb) continue
      const ci = nearestColor(rgb, colors)
      let si = used.get(ci)
      if (si == null) {
        const bead = colors[ci]
        si = palette.length
        used.set(ci, si)
        palette.push({
          code: bead.code,
          name: bead.name,
          group: bead.group || '',
          rgb: bead.rgb
        })
      }
      labels[y * width + x] = si
    }
  }
  if (!palette.length) throw new Error('这张素材是空的')
  const name = (shape.name && (shape.name.en || shape.name.ja)) || shape.id || '素材'
  return cropGrid({
    name,
    cellsW: width,
    cellsH: height,
    labels,
    palette
  })
}

function cropGrid(grid) {
  const width = grid.cellsW
  const height = grid.cellsH
  const labels = grid.labels
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (labels[y * width + x] < 0) continue
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
  }
  const nextW = maxX - minX + 1
  const nextH = maxY - minY + 1
  if (nextW === width && nextH === height) return grid
  const next = new Array(nextW * nextH).fill(-1)
  for (let y = 0; y < nextH; y++) {
    for (let x = 0; x < nextW; x++) {
      next[y * nextW + x] = labels[(y + minY) * width + (x + minX)]
    }
  }
  return Object.assign({}, grid, { cellsW: nextW, cellsH: nextH, labels: next })
}

async function loadShapeGrid(category, id, colors, variant) {
  const safeCategory = slug(category)
  const safeId = slug(id)
  const safeVariant = variant ? slug(variant) : ''
  const url = 'https://' + HOST + '/pixels/shapes/' + safeCategory + '/' + safeId + '.json'
  const shape = await getJson(url)
  if (String(shape.id || '') !== safeId) throw new Error('素材编号对不上')
  return shapeToGrid(applyVariant(shape, safeVariant), colors)
}

module.exports = {
  applyVariant,
  shapeToGrid,
  loadShapeGrid
}
