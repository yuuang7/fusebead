/** 下游拼豆 API 支持的 palette_catalog（与 fuse-bead-api 一致） */
const PALETTE_CATALOGS = [
  {
    id: 'mard-221',
    label: 'MARD 221 色',
    colorCount: 221,
    hint: '默认；国内常用，色号如 H2、A5、F12'
  },
  {
    id: 'mard-291',
    label: 'MARD 扩展色卡',
    colorCount: 291,
    hint: 'MARD 291 色版，色系更全'
  },
  {
    id: 'artkal-m221',
    label: 'Artkal M 系列',
    colorCount: 220,
    hint: 'Artkal 官方 5mm（Midi），色号如 MA1'
  },
  {
    id: 'artkal-c197',
    label: 'Artkal C 系列',
    colorCount: 188,
    hint: 'Artkal 官方 2.6mm（Mini），色号如 CA1'
  },
  {
    id: 'coco-291',
    label: 'COCO 色卡',
    colorCount: 291,
    hint: 'COCO / 可可类平价色卡'
  }
]

const BY_ID = {}
PALETTE_CATALOGS.forEach((row) => {
  BY_ID[row.id] = row
})

function formatPaletteOption(row) {
  if (!row) return null
  const count = row.colorCount != null ? row.colorCount : ''
  const label = count ? row.label + '（' + count + '色）' : row.label
  return {
    id: row.id,
    label,
    hint: row.hint || ''
  }
}

function defaultPaletteOptions() {
  return PALETTE_CATALOGS.map(formatPaletteOption)
}

/**
 * 用本地色卡表补全 / 覆盖展示名；API 返回的 id 顺序优先，未知 id 保留原 label。
 */
function enrichPaletteCatalogs(apiList) {
  const fromApi = (apiList || []).map((x) => {
    if (typeof x === 'string') return { id: x, label: x }
    return { id: x.id || x.value || '', label: x.label || x.name || '' }
  })
  const order = fromApi.length ? fromApi.map((x) => x.id).filter(Boolean) : PALETTE_CATALOGS.map((p) => p.id)
  const seen = {}
  const out = []
  order.forEach((id) => {
    if (!id || seen[id]) return
    seen[id] = true
    const known = BY_ID[id]
    if (known) {
      out.push(formatPaletteOption(known))
      return
    }
    const api = fromApi.find((x) => x.id === id)
    out.push({ id, label: (api && api.label) || id, hint: '' })
  })
  return out.length ? out : defaultPaletteOptions()
}

function paletteHint(id) {
  const row = BY_ID[id]
  return row ? row.hint : ''
}

module.exports = {
  PALETTE_CATALOGS,
  defaultPaletteOptions,
  enrichPaletteCatalogs,
  paletteHint
}
