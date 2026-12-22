const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { execFileSync } = require('child_process')
const { PNG } = require('../functions/memes/node_modules/pngjs')

const DCSS = '/tmp/open-sheets/dcss/crawl-tiles Oct-5-2010'
const SRC = '/tmp/open-sheets/src'
const PNG_DIR = path.join(__dirname, '../functions/memes/openSheets')
const PREVIEW_DIR = path.join(__dirname, '../functions/memes/sheetPreviews')
const CATALOG = path.join(__dirname, '../utils/openSheetCatalog.js')
const CELL = 32
const COLS = 16
const MAX_ROWS = 32

const PACKS = [
  { id: 'dcss', label: '地牢 32', note: '地牢素材，CC0，色号按 MARD 221。下载到相册就能照着拼。' },
  { id: 'kenney', label: 'Kenney', note: 'Kenney 素材，CC0，色号按 MARD 221。下载到相册就能照着拼。' },
  { id: 'dawn', label: 'DawnLike', note: '作者 DragonDePlatino，配色 DawnBringer。色号按 MARD 221。下载到相册就能照着拼。' },
  { id: 'hyp', label: 'Hyptosis', note: '作者 Hyptosis，炸弹引线 Zabin。色号按 MARD 221。下载到相册就能照着拼。' },
  { id: 'fill', label: '底纹', note: '8×8.me 底纹，CC0，色号按 MARD 221。下载到相册就能照着拼。' }
]

const DCSS_FOLDERS = [
  ['dc-mon/animals', 'animal', '动物'],
  ['dc-mon/draco', 'dragon', '龙'],
  ['dc-mon/undead', 'undead', '亡灵'],
  ['dc-mon/undead/skeletons', 'undead', '亡灵'],
  ['dc-mon/fungi_plants', 'plant', '植物'],
  ['dc-mon/demons', 'monster', '怪物'],
  ['dc-mon/panlord', 'monster', '怪物'],
  ['dc-mon/unique', 'monster', '怪物'],
  ['dc-mon/nonliving', 'monster', '怪物'],
  ['dc-mon/holy', 'monster', '怪物'],
  ['dc-mon/spriggan', 'monster', '怪物'],
  ['dc-mon/statues', 'statue', '雕像'],
  ['dc-mon', 'monster', '怪物'],
  ['item/food', 'food', '食物'],
  ['item/weapon', 'gear', '装备'],
  ['item/weapon/ranged', 'gear', '装备'],
  ['item/armour', 'gear', '装备'],
  ['item/armour/shields', 'gear', '装备'],
  ['item/armour/headgear', 'gear', '装备'],
  ['item/armour/bardings', 'gear', '装备'],
  ['item/staff', 'gear', '装备'],
  ['item/rod', 'gear', '装备'],
  ['item/book', 'goods', '道具'],
  ['item/amulet', 'goods', '道具'],
  ['item/ring', 'goods', '道具'],
  ['item/wand', 'goods', '道具'],
  ['item/potion', 'goods', '道具'],
  ['item/scroll', 'goods', '道具'],
  ['item/misc', 'goods', '道具'],
  ['item/misc/runes', 'goods', '道具'],
  ['dc-dngn/shops', 'place', '场景'],
  ['dc-dngn/gateways', 'place', '场景'],
  ['dc-dngn/altars', 'place', '场景']
]

const FILL_GENRES = [
  ['01-Dither', 'dither', '抖动'],
  ['02-Dots', 'dots', '圆点'],
  ['03-Dashes', 'dashes', '虚线'],
  ['04-Lines', 'lines', '线条'],
  ['05-Waves', 'waves', '波浪'],
  ['06-Grid', 'grid', '网格'],
  ['07-Checked', 'checked', '棋盘'],
  ['08-Rectilinear', 'rect', '折线'],
  ['09-Radial', 'radial', '放射'],
  ['10-Round', 'round', '圆角'],
  ['11-Woven', 'woven', '编织'],
  ['12-Architecture', 'arch', '建筑'],
  ['13-Nature', 'nature', '自然'],
  ['14-Symbols', 'symbol', '符号'],
  ['15-Other', 'other', '其他']
]

function slug(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

function titleOf(filename) {
  return filename.replace(/\.png$/i, '').replace(/^dngn_/, '').split(/[_-]+/).filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ')
}

function readPng(file) {
  const buf = fs.readFileSync(file)
  try { return PNG.sync.read(buf) } catch (e) {}
  const mark = buf.lastIndexOf(Buffer.from('IEND'))
  if (mark >= 0) {
    try { return PNG.sync.read(buf.slice(0, mark + 8)) } catch (e) {}
  }
  const cache = path.join('/tmp/open-sheets/norm', crypto.createHash('md5').update(file).digest('hex') + '.png')
  fs.mkdirSync(path.dirname(cache), { recursive: true })
  if (!fs.existsSync(cache)) {
    execFileSync('sips', ['-s', 'format', 'png', file, '--out', cache], { stdio: 'ignore' })
  }
  return PNG.sync.read(fs.readFileSync(cache))
}

function crop(src, x, y, w, h) {
  const out = new PNG({ width: w, height: h })
  PNG.bitblt(src, out, x, y, w, h, 0, 0)
  return out
}

function trimPng(src) {
  let minX = src.width
  let minY = src.height
  let maxX = -1
  let maxY = -1
  let opaque = 0
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      if (src.data[(y * src.width + x) * 4 + 3] < 32) continue
      opaque += 1
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
  }
  if (maxX < 0) return null
  const width = maxX - minX + 1
  const height = maxY - minY + 1
  const out = new PNG({ width, height })
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const si = ((y + minY) * src.width + (x + minX)) * 4
      const di = (y * width + x) * 4
      out.data[di] = src.data[si]
      out.data[di + 1] = src.data[si + 1]
      out.data[di + 2] = src.data[si + 2]
      out.data[di + 3] = src.data[si + 3] < 32 ? 0 : 255
    }
  }
  out.opaque = opaque
  return out
}

function hashPng(png) {
  return crypto.createHash('sha1').update(png.data).digest('hex')
}

function sliceGrid(file, tile, gap) {
  const src = readPng(file)
  const step = tile + gap
  const cols = Math.floor((src.width + gap) / step)
  const rows = Math.floor((src.height + gap) / step)
  const cells = []
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) cells.push(crop(src, col * step, row * step, tile, tile))
  }
  return cells
}

function stamp(dst, src, ox, oy, scale) {
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const si = (y * src.width + x) * 4
      if (src.data[si + 3] < 32) continue
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const di = ((oy + y * scale + dy) * dst.width + ox + x * scale + dx) * 4
          dst.data[di] = src.data[si]
          dst.data[di + 1] = src.data[si + 1]
          dst.data[di + 2] = src.data[si + 2]
          dst.data[di + 3] = 255
        }
      }
    }
  }
}

function previewScale(png) {
  const edge = Math.max(png.width, png.height)
  if (edge > CELL) return CELL / edge
  return Math.max(1, Math.floor(CELL / edge))
}

function main() {
  fs.rmSync(PNG_DIR, { recursive: true, force: true })
  fs.rmSync(PREVIEW_DIR, { recursive: true, force: true })
  fs.mkdirSync(PNG_DIR, { recursive: true })
  fs.mkdirSync(PREVIEW_DIR, { recursive: true })
  const seen = new Set()
  const usedIds = new Set()
  const items = []
  const genreOrder = {}

  function add(pack, genre, label, name, png) {
    if (!png || png.opaque < 8 || png.width < 4 || png.height < 4) return
    if (png.width > 104 || png.height > 104) return
    const key = hashPng(png)
    if (seen.has(key)) return
    seen.add(key)
    let id = slug(pack + '-' + genre + '-' + name)
    if (!id) return
    let n = 2
    while (usedIds.has(id)) id = slug(pack + '-' + genre + '-' + name + '-' + n++)
    usedIds.add(id)
    if (!genreOrder[pack]) genreOrder[pack] = []
    if (!genreOrder[pack].some((row) => row.id === genre)) genreOrder[pack].push({ id: genre, label, count: 0 })
    genreOrder[pack].find((row) => row.id === genre).count += 1
    items.push({ id, pack, genre, name, w: png.width, h: png.height, png })
  }

  DCSS_FOLDERS.forEach(([folder, genre, label]) => {
    const dir = path.join(DCSS, folder)
    if (!fs.existsSync(dir)) return
    const grouped = new Map()
    fs.readdirSync(dir).forEach((filename) => {
      if (!/\.png$/i.test(filename)) return
      const full = path.join(dir, filename)
      if (!fs.statSync(full).isFile()) return
      const stem = filename.replace(/\.png$/i, '').replace(/_?\d+$/, '')
      const rank = /_?\d+$/.test(filename.replace(/\.png$/i, '')) ? Number(filename.match(/(\d+)\.png$/i)[1]) : -1
      const prev = grouped.get(stem)
      if (!prev || rank < prev.rank) grouped.set(stem, { filename, rank })
    })
    Array.from(grouped.values()).sort((a, b) => a.filename.localeCompare(b.filename)).forEach((row) => {
      try { add('dcss', genre, label, titleOf(row.filename), trimPng(readPng(path.join(dir, row.filename)))) } catch (e) {}
    })
  })

  sliceGrid(path.join(SRC, 'unpack/kenney1/Tilesheet/colored_transparent_packed.png'), 16, 0).forEach((cell, index) => {
    add('kenney', 'bit', '1-Bit', '1-Bit ' + (index + 1), trimPng(cell))
  })
  sliceGrid(path.join(SRC, 'unpack/roguelike/Spritesheet/roguelikeSheet_transparent.png'), 16, 1).forEach((cell, index) => {
    add('kenney', 'rpg', '地牢', '地牢 ' + (index + 1), trimPng(cell))
  })
  ;[
    ['Tiles/Characters', 'hero', '平台角色'],
    ['Tiles/Backgrounds', 'backdrop', '平台背景'],
    ['Tiles', 'ground', '平台地砖']
  ].forEach(([folder, genre, label]) => {
    const dir = path.join(SRC, 'unpack/platform', folder)
    fs.readdirSync(dir).filter((name) => /\.png$/i.test(name)).sort().forEach((filename) => {
      const num = filename.match(/(\d+)/)
      add('kenney', genre, label, label + ' ' + (num ? String(Number(num[1])) : titleOf(filename)), trimPng(readPng(path.join(dir, filename))))
    })
  })

  const dawnRoot = path.join(SRC, 'unpack/dawn/dawnlike-master')
  ;[
    ['Characters', 'hero', '角色'],
    ['Commissions', 'hero', '角色'],
    ['Items', 'item', '道具'],
    ['Objects', 'scene', '场景']
  ].forEach(([folder, genre, label]) => {
    const dir = path.join(dawnRoot, folder)
    fs.readdirSync(dir).filter((name) => /\.png$/i.test(name) && name !== 'Template.png' && name !== 'Icons.png').sort().forEach((filename) => {
      const sheet = readPng(path.join(dir, filename))
      if (sheet.width % 16 || sheet.height % 16) return
      const base = titleOf(filename)
      let n = 0
      for (let y = 0; y < sheet.height; y += 16) {
        for (let x = 0; x < sheet.width; x += 16) {
          n += 1
          add('dawn', genre, label, base + ' ' + n, trimPng(crop(sheet, x, y, 16, 16)))
        }
      }
    })
  })

  ;[
    ['hyp1.png', 32, 'tile', '地砖', '地砖一'],
    ['hyp2.png', 32, 'tile', '地砖', '地砖二'],
    ['hyp3.png', 32, 'tile', '地砖', '地砖三'],
    ['hyp4.png', 32, 'tile', '地砖', '地砖四'],
    ['hyp5.png', 16, 'small', '小图', '小图'],
    ['hyp6.png', 32, 'sprite', '角色', '角色']
  ].forEach(([file, tile, genre, label, prefix]) => {
    sliceGrid(path.join(SRC, file), tile, 0).forEach((cell, index) => {
      add('hyp', genre, label, prefix + ' ' + (index + 1), trimPng(cell))
    })
  })

  const fillRoot = path.join(SRC, 'unpack/x8/8x8.me-main')
  FILL_GENRES.forEach(([folder, genre, label]) => {
    const dir = path.join(fillRoot, folder, 'png')
    if (!fs.existsSync(dir)) return
    fs.readdirSync(dir).filter((name) => /\.png$/i.test(name)).sort().forEach((filename) => {
      add('fill', genre, label, titleOf(filename), trimPng(readPng(path.join(dir, filename))))
    })
  })

  const sheets = []
  let sheet = null
  items.forEach((item) => {
    if (!sheet || (sheet.rows >= MAX_ROWS && sheet.count % COLS === 0)) {
      sheet = new PNG({ width: COLS * CELL, height: MAX_ROWS * CELL })
      sheet.rows = 0
      sheet.count = 0
      sheet.file = 'sheet-' + sheets.length + '.png'
      sheets.push(sheet)
    }
    const col = sheet.count % COLS
    const row = Math.floor(sheet.count / COLS)
    const edge = Math.max(item.png.width, item.png.height)
    const scale = edge > CELL ? 1 : Math.max(1, Math.floor(CELL / edge))
    const drawnW = Math.min(CELL, item.png.width * scale)
    const drawnH = Math.min(CELL, item.png.height * scale)
    const ox = col * CELL + Math.floor((CELL - drawnW) / 2)
    const oy = row * CELL + Math.floor((CELL - drawnH) / 2)
    if (edge > CELL) {
      const fitted = new PNG({ width: CELL, height: CELL })
      const sx = item.png.width / CELL
      const sy = item.png.height / CELL
      for (let y = 0; y < CELL; y++) {
        for (let x = 0; x < CELL; x++) {
          const si = (Math.min(item.png.height - 1, Math.floor(y * sy)) * item.png.width + Math.min(item.png.width - 1, Math.floor(x * sx))) * 4
          const di = (y * CELL + x) * 4
          fitted.data[di] = item.png.data[si]
          fitted.data[di + 1] = item.png.data[si + 1]
          fitted.data[di + 2] = item.png.data[si + 2]
          fitted.data[di + 3] = item.png.data[si + 3]
        }
      }
      stamp(sheet, fitted, col * CELL, row * CELL, 1)
    } else {
      stamp(sheet, item.png, ox, oy, scale)
    }
    item.sheet = sheets.length - 1
    item.col = col
    item.row = row
    sheet.count += 1
    sheet.rows = row + 1
    fs.writeFileSync(path.join(PNG_DIR, item.id + '.png'), PNG.sync.write(item.png))
    delete item.png
  })

  const sheetMeta = sheets.map((pic) => {
    const cropped = new PNG({ width: pic.width, height: pic.rows * CELL })
    PNG.bitblt(pic, cropped, 0, 0, cropped.width, cropped.height, 0, 0)
    fs.writeFileSync(path.join(PREVIEW_DIR, pic.file), PNG.sync.write(cropped, { deflateLevel: 9 }))
    return { file: pic.file, cols: COLS, rows: pic.rows }
  })

  const names = {}
  const lines = items.map((item) => {
    names[item.id] = item.name
    return [item.id, item.pack, item.genre, item.name, item.w, item.h, item.sheet, item.col, item.row].join('\t')
  })
  fs.writeFileSync(path.join(PNG_DIR, 'names.json'), JSON.stringify(names))
  const body = [
    'const PACKS = ' + JSON.stringify(PACKS),
    'const SHEETS = ' + JSON.stringify(sheetMeta),
    'const GENRES = ' + JSON.stringify(genreOrder),
    'const RAW = ' + JSON.stringify(lines.join('\n')),
    'const SHAPES = RAW ? RAW.split("\\n").map((line) => {',
    '  const row = line.split("\\t")',
    '  const sheet = SHEETS[Number(row[6])]',
    '  return { id: row[0], category: row[1], pack: row[1], genre: row[2], name: row[3], w: Number(row[4]), h: Number(row[5]), sheet: sheet.file, cols: sheet.cols, rows: sheet.rows, col: Number(row[7]), row: Number(row[8]) }',
    '}) : []',
    'function noteOf(pack) {',
    '  for (let i = 0; i < PACKS.length; i++) if (PACKS[i].id === pack) return PACKS[i].note',
    '  return ""',
    '}',
    'module.exports = { PACKS, SHEETS, GENRES, SHAPES, noteOf }',
    ''
  ].join('\n')
  fs.writeFileSync(CATALOG, body)
  const previewBytes = fs.readdirSync(PREVIEW_DIR).reduce((sum, name) => sum + fs.statSync(path.join(PREVIEW_DIR, name)).size, 0)
  const pngBytes = fs.readdirSync(PNG_DIR).reduce((sum, name) => sum + fs.statSync(path.join(PNG_DIR, name)).size, 0)
  console.log('shapes', items.length, 'sheets', sheets.length, 'preview', previewBytes, 'png', pngBytes, 'catalog', fs.statSync(CATALOG).size)
  PACKS.forEach((pack) => {
    const rows = genreOrder[pack.id] || []
    console.log(pack.id, rows.reduce((sum, row) => sum + row.count, 0), rows.map((row) => row.label + row.count).join(' '))
  })
}

main()
