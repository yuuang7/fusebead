const { SHAPES } = require('./pixnoteCatalog')

const FILE = '/assets/pixnote/sheet.png'
const COLS = 32
const CELL = 32

const indexById = new Map()
let sheetImage = null
let sheetTask = null

function indexOf(id) {
  if (!indexById.size) {
    for (let i = 0; i < SHAPES.length; i++) indexById.set(SHAPES[i].id, i)
  }
  return indexById.has(id) ? indexById.get(id) : -1
}

function loadSheet() {
  if (sheetImage) return Promise.resolve(sheetImage)
  if (sheetTask) return sheetTask
  sheetTask = new Promise((resolve, reject) => {
    let canvas = null
    try {
      canvas = wx.createOffscreenCanvas({ type: '2d', width: CELL, height: CELL })
    } catch (e) {
      canvas = null
    }
    if (!canvas || typeof canvas.createImage !== 'function') {
      sheetTask = null
      reject(new Error('preview'))
      return
    }
    const img = canvas.createImage()
    img.onload = () => {
      sheetImage = img
      resolve(img)
    }
    img.onerror = () => {
      sheetTask = null
      reject(new Error('preview'))
    }
    img.src = FILE
  })
  return sheetTask
}

function drawCell(canvas, id, cssPx) {
  const index = indexOf(id)
  if (!canvas || index < 0) return Promise.resolve(false)
  const size = Math.max(16, Math.round(cssPx || 72))
  const dpr = Math.min(2, (wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : 2) || 2)
  return loadSheet().then((img) => {
    canvas.width = Math.max(1, Math.round(size * dpr))
    canvas.height = Math.max(1, Math.round(size * dpr))
    const ctx = canvas.getContext('2d')
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.imageSmoothingEnabled = false
    const col = index % COLS
    const row = Math.floor(index / COLS)
    ctx.clearRect(0, 0, size, size)
    ctx.drawImage(img, col * CELL, row * CELL, CELL, CELL, 0, 0, size, size)
    return true
  }).catch(() => false)
}

module.exports = { FILE, drawCell, indexOf }
