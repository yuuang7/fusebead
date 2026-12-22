const beadForm = require('../../utils/beadForm')
const beadLibrary = require('../../utils/beadLibrary')
const fusePalettes = require('../../utils/fuseBeadPalettes')

const GROUPS = [
  { id: 'pink', title: '粉色 Pink', keys: 'PR' },
  { id: 'yellow', title: '黄色 Yellow', keys: 'YO' },
  { id: 'green', title: '绿色 Green', keys: 'LG' },
  { id: 'blue', title: '蓝色 Blue', keys: 'B' },
  { id: 'neutral', title: '中性 Neutral', keys: '' }
]

function groupIdForCode(code) {
  const c = String(code || '').charAt(0).toUpperCase()
  if (c === 'P' || c === 'R') return 'pink'
  if (c === 'Y' || c === 'O') return 'yellow'
  if (c === 'L' || c === 'G') return 'green'
  if (c === 'B') return 'blue'
  return 'neutral'
}

function matchesSearch(code, query) {
  if (!query) return true
  return String(code || '').toUpperCase().indexOf(query) >= 0
}

function buildDisplayGroups(swatches, ownedOn, query) {
  const q = String(query || '').trim().toUpperCase()
  const buckets = {}
  GROUPS.forEach((g) => {
    buckets[g.id] = []
  })
  ;(swatches || []).forEach((s) => {
    if (!s || !s.code) return
    if (!matchesSearch(s.code, q)) return
    const gid = groupIdForCode(s.code)
    buckets[gid].push(s)
  })
  return GROUPS.map((g) => ({
    id: g.id,
    title: g.title,
    colors: buckets[g.id] || []
  })).filter((g) => g.colors.length > 0)
}

function catalogTotalFor(id, catalogs) {
  const apiRow = (catalogs || []).find((c) => c.id === id)
  const known = fusePalettes.PALETTE_CATALOGS.find((c) => c.id === id)
  if (known && known.colorCount) return known.colorCount
  if (apiRow && apiRow.label) {
    const m = String(apiRow.label).match(/(\d+)\s*色/)
    if (m) return Number(m[1])
  }
  return swatchCountFallback(id)
}

function swatchCountFallback(id) {
  const owned = beadForm.ownedFromCatalog(id)
  return (owned.ownedSwatches && owned.ownedSwatches.length) || 221
}

Page({
  data: {
    beadMeta: beadForm.buildBeadMetaView(),
    paletteIndex: 0,
    catalogId: 'mard-221',
    catalogTotal: 221,
    enabled: false,
    ownedSwatches: [],
    ownedOn: {},
    ownedCount: 0,
    searchQuery: '',
    displayGroups: []
  },

  onLoad() {
    const app = getApp()
    const cached = app.globalData && app.globalData.beadMetaView
    if (cached) this.setData({ beadMeta: cached })
    this.loadCatalog(0, 'mard-221')
  },

  refreshGroups() {
    const displayGroups = buildDisplayGroups(
      this.data.ownedSwatches,
      this.data.ownedOn,
      this.data.searchQuery
    )
    this.setData({ displayGroups })
  },

  loadCatalog(paletteIndex, catalogId) {
    const owned = beadLibrary.applyToCatalog(catalogId)
    const catalogs = this.data.beadMeta.paletteCatalogs || []
    const total = catalogTotalFor(catalogId, catalogs)
    this.setData({
      paletteIndex,
      catalogId,
      catalogTotal: total,
      enabled: owned.enabled,
      ownedSwatches: owned.ownedSwatches,
      ownedOn: owned.ownedOn,
      ownedCount: owned.ownedCount,
      searchQuery: ''
    }, () => this.refreshGroups())
  },

  onPaletteChange(e) {
    const idx = Number(e.detail.value) || 0
    const catalogs = this.data.beadMeta.paletteCatalogs || []
    const item = catalogs[idx]
    if (!item) return
    this.loadCatalog(idx, item.id)
  },

  onSearchInput(e) {
    const searchQuery = (e.detail && e.detail.value) || ''
    this.setData({ searchQuery }, () => this.refreshGroups())
  },

  onEnabled(e) {
    const enabled = !!e.detail.value
    beadLibrary.setEnabled(enabled)
    this.setData({ enabled })
  },

  remember(ownedOn) {
    beadLibrary.save(this.data.catalogId, ownedOn, this.data.ownedSwatches, this.data.enabled)
  },

  onToggleOwned(e) {
    const code = e.currentTarget.dataset.code
    if (!code) return
    const on = !this.data.ownedOn[code]
    const ownedOn = Object.assign({}, this.data.ownedOn, { [code]: on })
    const ownedCount = this.data.ownedCount + (on ? 1 : -1)
    this.setData({ ownedOn, ownedCount }, () => this.refreshGroups())
    this.remember(ownedOn)
  },

  onOwnedAll() {
    const ownedOn = {}
    const list = this.data.ownedSwatches || []
    list.forEach((s) => {
      ownedOn[s.code] = true
    })
    this.setData({ ownedOn, ownedCount: list.length }, () => this.refreshGroups())
    this.remember(ownedOn)
  },

  onOwnedNone() {
    const ownedOn = {}
    ;(this.data.ownedSwatches || []).forEach((s) => {
      ownedOn[s.code] = false
    })
    this.setData({ ownedOn, ownedCount: 0 }, () => this.refreshGroups())
    this.remember(ownedOn)
  },

  onGoGenerate() {
    if (this.data.ownedCount > 0) {
      beadLibrary.setEnabled(true)
      this.setData({ enabled: true })
    }
    this.remember(this.data.ownedOn)
    const pages = getCurrentPages()
    if (pages.length > 1) wx.navigateBack()
    else wx.switchTab({ url: '/pages/index/index' })
  }
})