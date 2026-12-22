const storage = require('./storage')
const beadForm = require('./beadForm')

function read() {
  return storage.getBeadLibrary()
}

function applyToCatalog(catalogId) {
  const base = beadForm.ownedFromCatalog(catalogId || 'mard-221')
  const lib = read()
  const saved = lib.catalogs[baseCatalogId(catalogId)]
  if (!Array.isArray(saved)) {
    return {
      enabled: lib.enabled,
      ownedSwatches: base.ownedSwatches,
      ownedOn: base.ownedOn,
      ownedCount: base.ownedCount
    }
  }
  const ownedOn = {}
  let ownedCount = 0
  const allow = {}
  saved.forEach((code) => {
    allow[code] = true
  })
  base.ownedSwatches.forEach((s) => {
    const on = !!allow[s.code]
    ownedOn[s.code] = on
    if (on) ownedCount += 1
  })
  return {
    enabled: lib.enabled,
    ownedSwatches: base.ownedSwatches,
    ownedOn,
    ownedCount
  }
}

function baseCatalogId(catalogId) {
  return catalogId || 'mard-221'
}

/** 全选不写入具体色号，之后色卡新增的颜色会自动算作有。清空才记下空列表。 */
function save(catalogId, ownedOn, swatches, enabled) {
  const lib = read()
  lib.enabled = !!enabled
  const id = baseCatalogId(catalogId)
  const selected = []
  let all = true
  ;(swatches || []).forEach((s) => {
    if (ownedOn && ownedOn[s.code]) selected.push(s.code)
    else all = false
  })
  if (!swatches || !swatches.length || all) delete lib.catalogs[id]
  else lib.catalogs[id] = selected
  storage.saveBeadLibrary(lib)
  return lib
}

function setEnabled(enabled) {
  const lib = read()
  lib.enabled = !!enabled
  storage.saveBeadLibrary(lib)
  return lib
}

module.exports = {
  read,
  applyToCatalog,
  save,
  setEnabled
}
