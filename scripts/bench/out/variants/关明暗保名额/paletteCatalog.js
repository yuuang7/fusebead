const fs = require('fs')
const path = require('path')
const { rgbToLab } = require('./color')

const DATA_DIR = path.join(__dirname, 'data')

/** 与 fishes `palette_catalog.py` → `_CATALOG_FILES` 一致 */
const CATALOG_FILES = {
  'mard-221': ['mard_221.json', 'MARD 221 色', '国内最主流参考色卡'],
  'mard-291': ['mard-291-github.json', 'MARD 扩展色卡', 'MARD 291 色版本'],
  'artkal-m221': ['artkal-m-221-official.json', 'Artkal M 系列', 'Artkal Midi 5mm'],
  'artkal-c197': ['artkal-c-197-official.json', 'Artkal C 系列', 'Artkal Mini 2.6mm'],
  'coco-291': ['coco-291.json', 'COCO 色卡', 'COCO / 可可平价色卡']
}

function describeColorZh(rgb) {
  const [r, g, b] = rgb
  if (r > 200 && g > 200 && b > 200) return '浅色'
  if (r < 60 && g < 60 && b < 60) return '深色'
  return ''
}

function loadFileColors(filePath) {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  const colors = []
  const seen = new Set()
  for (const item of raw.colors || []) {
    const code = String(item.code || '').trim().toUpperCase()
    const rgb = item.rgb || []
    if (!code || seen.has(code) || rgb.length !== 3) continue
    const r = Math.max(0, Math.min(255, parseInt(rgb[0], 10)))
    const g = Math.max(0, Math.min(255, parseInt(rgb[1], 10)))
    const b = Math.max(0, Math.min(255, parseInt(rgb[2], 10)))
    seen.add(code)
    const name = String(item.name || '').trim() || describeColorZh([r, g, b])
    const lab = rgbToLab(r, g, b)
    colors.push({
      code,
      name,
      group: String(item.group || '').trim().toUpperCase(),
      rgb: { r, g, b },
      lab
    })
  }
  return colors
}

const catalogCache = {}

/** 色卡只读，云函数容器复用时直接命中缓存 */
function loadCatalog(catalogId) {
  const cid = String(catalogId || 'mard-221').trim().toLowerCase()
  const key = cid in CATALOG_FILES ? cid : 'mard-221'
  if (!catalogCache[key]) catalogCache[key] = readCatalog(key)
  return catalogCache[key]
}

function readCatalog(cid) {
  const entry = CATALOG_FILES[cid] || CATALOG_FILES['mard-221']
  const [filename, title, description] = entry
  const filePath = path.join(DATA_DIR, filename)
  if (!fs.existsSync(filePath)) {
    throw new Error('本地色卡不存在: ' + filePath + '（请从 fishes 复制 data/*.json）')
  }
  const colors = loadFileColors(filePath)
  if (colors.length < 80) {
    throw new Error('色卡 ' + cid + ' 加载异常，仅 ' + colors.length + ' 条色号')
  }
  return {
    catalog_id: cid in CATALOG_FILES ? cid : 'mard-221',
    title,
    description,
    colors,
    get lab() {
      return colors.map((c) => c.lab)
    }
  }
}

function catalogOptions() {
  return Object.keys(CATALOG_FILES).map((id) => {
    try {
      const c = loadCatalog(id)
      return { id, label: c.title + '（' + c.colors.length + ' 色）', description: c.description }
    } catch (e) {
      return null
    }
  }).filter(Boolean)
}

module.exports = {
  loadCatalog,
  catalogOptions,
  DATA_DIR,
  CATALOG_FILES
}
