/** 下游拼豆 API 支持的 bead_spec */
const BEAD_SPECS = [
  {
    id: 'midi_5mm',
    label: '5mm 标准豆（Midi）',
    edgeMm: 5.0,
    hint: '单颗边长 5.0 mm · 分板参考 29×29 格/块'
  },
  {
    id: 'mini_2_6mm',
    label: '2.6mm 迷你豆（Mini）',
    edgeMm: 2.6,
    hint: '单颗边长 2.6 mm · 分板参考 57×57 格/块'
  }
]

const BY_ID = {}
BEAD_SPECS.forEach((row) => {
  BY_ID[row.id] = row
})

function formatBeadSpecOption(row) {
  if (!row) return null
  return {
    id: row.id,
    label: row.label,
    hint: row.hint || ''
  }
}

function defaultBeadSpecOptions() {
  return BEAD_SPECS.map(formatBeadSpecOption)
}

function enrichBeadSpecs(apiList) {
  const fromApi = (apiList || []).map((x) => {
    if (typeof x === 'string') return { id: x, label: x }
    return { id: x.id || x.value || '', label: x.label || x.name || '' }
  })
  const order = fromApi.length ? fromApi.map((x) => x.id).filter(Boolean) : BEAD_SPECS.map((p) => p.id)
  const seen = {}
  const out = []
  order.forEach((id) => {
    if (!id || seen[id]) return
    seen[id] = true
    const known = BY_ID[id]
    if (known) {
      out.push(formatBeadSpecOption(known))
      return
    }
    const api = fromApi.find((x) => x.id === id)
    out.push({ id, label: (api && api.label) || id, hint: '' })
  })
  return out.length ? out : defaultBeadSpecOptions()
}

function beadSpecHint(id) {
  const row = BY_ID[id]
  return row ? row.hint : ''
}

module.exports = {
  BEAD_SPECS,
  defaultBeadSpecOptions,
  enrichBeadSpecs,
  beadSpecHint
}
