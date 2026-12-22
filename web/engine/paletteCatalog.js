const { rgbToLab } = require('./color')

/** 与 fishes `palette_catalog.py` → `_CATALOG_FILES` 一致 */
const CATALOG_FILES = {
  'mard-221': ['mard_221.json', 'MARD 221 色', '国内最主流参考色卡'],
  'mard-291': ['mard-291-github.json', 'MARD 扩展色卡', 'MARD 291 色版本'],
  'artkal-m221': ['artkal-m-221-official.json', 'Artkal M 系列', 'Artkal Midi 5mm'],
  'artkal-c197': ['artkal-c-197-official.json', 'Artkal C 系列', 'Artkal Mini 2.6mm'],
  'coco-291': ['coco-291.json', 'COCO 色卡', 'COCO / 可可平价色卡']
}

let catalogJsonResolver = null

function setCatalogJsonResolver(fn) {
  catalogJsonResolver = typeof fn === 'function' ? fn : null
}

function describeColorZh(rgb) {
  const [r, g, b] = rgb
  if (r > 200 && g > 200 && b > 200) return '浅色'
  if (r < 60 && g < 60 && b < 60) return '深色'
  return ''
}

function parseHex(hex) {
  const s = String(hex || '').trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return null
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)]
}

function parseLab(lab) {
  if (!Array.isArray(lab) || lab.length < 3) return null
  const L = Number(lab[0])
  const a = Number(lab[1])
  const b = Number(lab[2])
  if (![L, a, b].every((n) => Number.isFinite(n))) return null
  return { L, a, b }
}

function loadFileColorsFromRaw(raw) {
  const colors = []
  const seen = new Set()
  for (const item of raw.colors || []) {
    const code = String(item.code || item.id || '').trim().toUpperCase()
    const fromHex = parseHex(item.hex)
    const rgb = item.rgb && item.rgb.length === 3 ? item.rgb : fromHex
    if (!code || seen.has(code) || !rgb || rgb.length !== 3) continue
    const r = Math.max(0, Math.min(255, parseInt(rgb[0], 10)))
    const g = Math.max(0, Math.min(255, parseInt(rgb[1], 10)))
    const b = Math.max(0, Math.min(255, parseInt(rgb[2], 10)))
    if ([r, g, b].some((n) => Number.isNaN(n))) continue
    seen.add(code)
    const name = String(item.name || '').trim() || describeColorZh([r, g, b])
    const lab = parseLab(item.lab) || rgbToLab(r, g, b)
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

function loadCatalog(catalogId) {
  const cid = String(catalogId || 'mard-221').trim().toLowerCase()
  const key = cid in CATALOG_FILES ? cid : 'mard-221'
  if (!catalogCache[key]) catalogCache[key] = readCatalog(key)
  return catalogCache[key]
}

function readCatalog(cid) {
  const entry = CATALOG_FILES[cid] || CATALOG_FILES['mard-221']
  const [filename, title, description] = entry
  if (!catalogJsonResolver) throw new Error('请先 setCatalogJsonResolver')
  const raw = catalogJsonResolver(filename)
  if (!raw) throw new Error('色卡数据缺失: ' + filename)
  const colors = loadFileColorsFromRaw(raw)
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

function restrictCatalog(catalog, allowedCodes) {
  const codes = []
  const seen = new Set()
  for (const raw of allowedCodes || []) {
    const code = String(raw || '').trim().toUpperCase()
    if (!code || seen.has(code)) continue
    seen.add(code)
    codes.push(code)
  }
  if (!codes.length || !catalog) return { catalog, reference: null }
  const allow = new Set(codes)
  const colors = catalog.colors.filter((c) => allow.has(c.code))
  if (colors.length < 2) throw new Error('可用颜色至少需要 2 种')
  if (colors.length >= catalog.colors.length) return { catalog, reference: null }
  return {
    catalog: {
      catalog_id: catalog.catalog_id,
      title: catalog.title,
      description: catalog.description,
      colors
    },
    reference: catalog
  }
}

module.exports = {
  loadCatalog,
  catalogOptions,
  restrictCatalog,
  setCatalogJsonResolver,
  CATALOG_FILES
}