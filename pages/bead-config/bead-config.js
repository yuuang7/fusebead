const api = require('../../utils/api')
const files = require('../../utils/files')
const jobs = require('../../utils/jobs')
const fuseBeadGrid = require('../../utils/fuseBeadGrid')
const beadForm = require('../../utils/beadForm')
const beadLibrary = require('../../utils/beadLibrary')

const app = getApp()
const DEFAULT_GRID = beadForm.DEFAULT_GRID
const RENDER_STYLES_FALLBACK = beadForm.RENDER_STYLES_FALLBACK

Page({
  data: {
    ready: false,
    filePath: '',
    uploadId: '',
    imageWidth: 0,
    imageHeight: 0,
    fuseParams: beadForm.paramsFromMeta(null),
    renderStyleHint: RENDER_STYLES_FALLBACK[1].description,
    beadMeta: beadForm.buildBeadMetaView(),
    paletteIndex: 0,
    beadSpecIndex: 0,
    activeGridPreset: DEFAULT_GRID,
    ownedSwatches: [],
    ownedOn: {},
    ownedCount: 0,
    submitting: false,
    canGenerate: false,
    generateText: '开始生成',
    gridEdge: DEFAULT_GRID
  },

  onLoad() {
    this.unsubscribe = jobs.subscribe(() => this.refreshCanGenerate())
    this._channel = this.getOpenerEventChannel()
    if (this._channel && this._channel.on) {
      this._channel.on('draft', (draft) => this.applyDraft(draft))
    }
  },

  onShow() {
    if (!this._submitting && this.data.submitting) {
      this.setData({ submitting: false })
      this.refreshCanGenerate()
    }
  },

  onUnload() {
    this.emitDraft()
    if (this.unsubscribe) this.unsubscribe()
  },

  applyDraft(draft) {
    const next = draft || {}
    if (!next.filePath) {
      wx.showToast({ title: '请先选择图片', icon: 'none' })
      setTimeout(() => wx.navigateBack(), 600)
      return
    }
    const fuseParams = Object.assign({}, next.fuseParams || beadForm.paramsFromMeta(null))
    const owned = beadLibrary.applyToCatalog(fuseParams.palette_catalog)
    fuseParams.limit_colors = owned.enabled
    this.setData({
      ready: true,
      filePath: next.filePath,
      uploadId: next.uploadId || '',
      imageWidth: next.imageWidth || 0,
      imageHeight: next.imageHeight || 0,
      fuseParams,
      renderStyleHint: next.renderStyleHint || '',
      beadMeta: next.beadMeta || beadForm.buildBeadMetaView(),
      paletteIndex: next.paletteIndex || 0,
      beadSpecIndex: next.beadSpecIndex || 0,
      activeGridPreset: next.activeGridPreset || DEFAULT_GRID,
      ownedSwatches: owned.ownedSwatches,
      ownedOn: owned.ownedOn,
      ownedCount: owned.ownedCount
    })
    this.syncGridEdge()
    this.refreshCanGenerate()
  },

  syncGridEdge() {
    const p = this.data.fuseParams || {}
    const edge = Math.max(Number(p.grid_width) || 0, Number(p.grid_height) || 0) || DEFAULT_GRID
    if (edge !== this.data.gridEdge) this.setData({ gridEdge: edge })
  },

  emitDraft() {
    if (!this._channel || !this._channel.emit || !this.data.ready) return
    this._channel.emit('draft', {
      fuseParams: this.data.fuseParams,
      ownedSwatches: this.data.ownedSwatches,
      ownedOn: this.data.ownedOn,
      ownedCount: this.data.ownedCount,
      paletteIndex: this.data.paletteIndex,
      beadSpecIndex: this.data.beadSpecIndex,
      activeGridPreset: this.data.activeGridPreset,
      renderStyleHint: this.data.renderStyleHint,
      uploadId: this.data.uploadId
    })
  },

  refreshCanGenerate() {
    const full = !jobs.canSubmit()
    const canGenerate = !!(this.data.ready && this.data.filePath && !this.data.submitting && !full)
    this.setData({
      canGenerate,
      generateText: this.data.submitting ? '正在提交…' : full ? '有任务生成中，请等待完成' : '开始生成'
    })
  },

  async onResetDefaults() {
    wx.showLoading({ title: '恢复默认', mask: true })
    try {
      const meta = await app.loadMeta()
      const fuseParams = beadForm.paramsFromMeta(meta)
      const w = this.data.imageWidth
      const h = this.data.imageHeight
      if (w && h) Object.assign(fuseParams, fuseBeadGrid.gridForImage(w, h, DEFAULT_GRID))
      const view = beadForm.buildBeadMetaView(meta)
      let paletteIndex = 0
      let beadSpecIndex = 0
      const catalogs = view.paletteCatalogs || []
      const specs = view.beadSpecs || []
      for (let i = 0; i < catalogs.length; i++) {
        if (catalogs[i].id === fuseParams.palette_catalog) paletteIndex = i
      }
      for (let j = 0; j < specs.length; j++) {
        const sid = specs[j].id || specs[j]
        if (sid === fuseParams.bead_spec) beadSpecIndex = j
      }
      const styles = view.renderStyles || RENDER_STYLES_FALLBACK
      const styleRow = styles.find((s) => s.id === fuseParams.render_style) || styles[0]
      const owned = beadLibrary.applyToCatalog(fuseParams.palette_catalog)
      fuseParams.limit_colors = owned.enabled
      this.setData({
        fuseParams,
        beadMeta: view,
        paletteIndex,
        beadSpecIndex,
        activeGridPreset: fuseBeadGrid.matchingPreset(w, h, fuseParams.grid_width, fuseParams.grid_height),
        renderStyleHint: (styleRow && styleRow.description) || '',
        ownedSwatches: owned.ownedSwatches,
        ownedOn: owned.ownedOn,
        ownedCount: owned.ownedCount
      })
      this.syncGridEdge()
      wx.showToast({ title: '已恢复默认', icon: 'success' })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '失败', icon: 'none' })
    }
    wx.hideLoading()
  },

  onRenderStyle(e) {
    const id = e.currentTarget.dataset.style
    if (!id) return
    const styles = (this.data.beadMeta && this.data.beadMeta.renderStyles) || RENDER_STYLES_FALLBACK
    const row = styles.find((s) => s.id === id) || styles[0]
    const fuseParams = Object.assign({}, this.data.fuseParams, { render_style: id })
    if (id === 'realistic') {
      fuseParams.dither = false
    }
    this.setData({
      fuseParams,
      renderStyleHint: (row && row.description) || ''
    })
  },

  onGridSize(e) {
    const size = Number(e.currentTarget.dataset.size)
    if (!size) return
    const fit = fuseBeadGrid.gridForImage(this.data.imageWidth, this.data.imageHeight, size)
    const fuseParams = Object.assign({}, this.data.fuseParams, fit)
    this.setData({
      fuseParams,
      activeGridPreset: fuseBeadGrid.matchingPreset(
        this.data.imageWidth,
        this.data.imageHeight,
        fit.grid_width,
        fit.grid_height
      )
    })
    this.syncGridEdge()
  },

  onGridPresetStep(e) {
    const dir = Number(e.currentTarget.dataset.dir) || 0
    if (!dir) return
    const sizes = (this.data.beadMeta && this.data.beadMeta.gridSizes) || []
    if (!sizes.length) return
    let idx = sizes.indexOf(this.data.activeGridPreset)
    if (idx < 0) idx = sizes.findIndex((n) => n >= this.data.gridEdge)
    if (idx < 0) idx = 0
    idx = Math.max(0, Math.min(sizes.length - 1, idx + dir))
    const size = sizes[idx]
    if (!size) return
    this.onGridSize({ currentTarget: { dataset: { size } } })
  },

  onMaxColorsStep(e) {
    const dir = Number(e.currentTarget.dataset.dir) || 0
    if (!dir) return
    const min = (this.data.beadMeta && this.data.beadMeta.minColors) || 6
    const max = (this.data.beadMeta && this.data.beadMeta.maxColors) || 48
    const next = Math.max(min, Math.min(max, Number(this.data.fuseParams.max_colors) + dir))
    this.setData({
      fuseParams: Object.assign({}, this.data.fuseParams, { max_colors: next })
    })
  },

  onPaletteChip(e) {
    const idx = Number(e.currentTarget.dataset.index)
    if (!Number.isFinite(idx)) return
    this.onPaletteChange({ detail: { value: idx } })
  },

  onBeadSpecChip(e) {
    const idx = Number(e.currentTarget.dataset.index)
    if (!Number.isFinite(idx)) return
    this.onBeadSpecChange({ detail: { value: idx } })
  },

  onGoBeadLibrary() {
    wx.navigateTo({ url: '/pages/bead-library/bead-library' })
  },

  setGrid(fuseParams) {
    this.setData({
      fuseParams,
      activeGridPreset: fuseBeadGrid.matchingPreset(
        this.data.imageWidth,
        this.data.imageHeight,
        fuseParams.grid_width,
        fuseParams.grid_height
      )
    })
    this.syncGridEdge()
  },

  onCustomGridWidth(e) {
    this.setGrid(
      Object.assign({}, this.data.fuseParams, {
        grid_width: beadForm.parseGridInput(e.detail.value, this.data.fuseParams.grid_width)
      })
    )
  },

  onCustomGridWidthBlur(e) {
    this.setGrid(
      Object.assign({}, this.data.fuseParams, {
        grid_width: beadForm.clampGrid(e.detail.value, this.data.fuseParams.grid_width || DEFAULT_GRID)
      })
    )
  },

  onCustomGridHeight(e) {
    this.setGrid(
      Object.assign({}, this.data.fuseParams, {
        grid_height: beadForm.parseGridInput(e.detail.value, this.data.fuseParams.grid_height)
      })
    )
  },

  onCustomGridHeightBlur(e) {
    this.setGrid(
      Object.assign({}, this.data.fuseParams, {
        grid_height: beadForm.clampGrid(e.detail.value, this.data.fuseParams.grid_height || DEFAULT_GRID)
      })
    )
  },

  onMaxColors(e) {
    this.setData({
      fuseParams: Object.assign({}, this.data.fuseParams, { max_colors: Number(e.detail.value) })
    })
  },

  onPaletteChange(e) {
    const idx = Number(e.detail.value) || 0
    const catalogs = this.data.beadMeta.paletteCatalogs || []
    const item = catalogs[idx]
    if (!item) return
    const fuseParams = Object.assign({}, this.data.fuseParams, { palette_catalog: item.id })
    const owned = beadLibrary.applyToCatalog(item.id)
    fuseParams.limit_colors = owned.enabled
    this.setData({
      paletteIndex: idx,
      fuseParams,
      ownedSwatches: owned.ownedSwatches,
      ownedOn: owned.ownedOn,
      ownedCount: owned.ownedCount
    })
  },

  onBeadSpecChange(e) {
    const idx = Number(e.detail.value) || 0
    const specs = this.data.beadMeta.beadSpecs || []
    const item = specs[idx]
    const id = item && (item.id || item)
    if (!id) return
    this.setData({
      beadSpecIndex: idx,
      fuseParams: Object.assign({}, this.data.fuseParams, { bead_spec: id })
    })
  },

  onRemoveBg(e) {
    this.setData({
      fuseParams: Object.assign({}, this.data.fuseParams, { remove_background: !!e.detail.value })
    })
  },

  onDither(e) {
    this.setData({
      fuseParams: Object.assign({}, this.data.fuseParams, { dither: !!e.detail.value })
    })
  },

  onLimitColors(e) {
    const on = !!e.detail.value
    beadLibrary.setEnabled(on)
    const fuseParams = Object.assign({}, this.data.fuseParams, { limit_colors: on })
    const owned = beadLibrary.applyToCatalog(fuseParams.palette_catalog)
    this.setData({
      fuseParams,
      ownedSwatches: owned.ownedSwatches,
      ownedOn: owned.ownedOn,
      ownedCount: owned.ownedCount
    })
  },

  rememberOwned(ownedOn, fuseParams) {
    const params = fuseParams || this.data.fuseParams
    beadLibrary.save(params.palette_catalog, ownedOn, this.data.ownedSwatches, params.limit_colors)
  },

  onToggleOwned(e) {
    const code = e.currentTarget.dataset.code
    if (!code || !this.data.ownedOn) return
    const on = !this.data.ownedOn[code]
    const ownedOn = Object.assign({}, this.data.ownedOn, { [code]: on })
    const ownedCount = this.data.ownedCount + (on ? 1 : -1)
    this.setData({ ownedOn, ownedCount })
    this.rememberOwned(ownedOn)
  },

  onOwnedAll() {
    const ownedOn = {}
    const list = this.data.ownedSwatches || []
    list.forEach((s) => {
      ownedOn[s.code] = true
    })
    this.setData({ ownedOn, ownedCount: list.length })
    this.rememberOwned(ownedOn)
  },

  onOwnedNone() {
    const ownedOn = {}
    ;(this.data.ownedSwatches || []).forEach((s) => {
      ownedOn[s.code] = false
    })
    this.setData({ ownedOn, ownedCount: 0 })
    this.rememberOwned(ownedOn)
  },

  async generate() {
    if (this._submitting || !this.data.canGenerate) return
    if (!this.data.filePath) {
      wx.showToast({ title: '请先选择图片', icon: 'none' })
      return
    }
    if (!jobs.canSubmit()) {
      wx.showToast({ title: '有任务正在生成，请等待完成', icon: 'none' })
      return
    }
    this._submitting = true
    this.setData({ submitting: true, generateText: '正在提交…' })
    let allowedCodes
    if (this.data.fuseParams.limit_colors) {
      allowedCodes = (this.data.ownedSwatches || [])
        .filter((s) => this.data.ownedOn[s.code])
        .map((s) => s.code)
      if (allowedCodes.length < 2) {
        this._submitting = false
        this.setData({ submitting: false })
        this.refreshCanGenerate()
        wx.showToast({ title: '至少勾选 2 个色号', icon: 'none' })
        return
      }
      if (allowedCodes.length === this.data.ownedSwatches.length) allowedCodes = undefined
    }

    const p = Object.assign({}, this.data.fuseParams, {
      grid_width: beadForm.clampGrid(this.data.fuseParams.grid_width, DEFAULT_GRID),
      grid_height: beadForm.clampGrid(this.data.fuseParams.grid_height, DEFAULT_GRID)
    })
    try {
      const uploadId = this.data.uploadId
      const jobPayload = {
        grid_width: p.grid_width,
        grid_height: p.grid_height,
        max_colors: p.max_colors,
        merge_delta_e: p.merge_delta_e,
        bead_spec: p.bead_spec,
        palette_catalog: p.palette_catalog,
        remove_background: p.remove_background,
        draw_codes: true,
        render_style: p.render_style || 'auto',
        dither: false,
        allowed_codes: allowedCodes,
        sync: false
      }
      this.setData({ generateText: '正在生成…' })
      const timings = { started_at: Date.now() }
      const job = await api.createGenerationFromFile(this.data.filePath, jobPayload, null, null, timings)
      if (job.upload_id && job.upload_id !== uploadId) this.setData({ uploadId: job.upload_id })
      const styleLabel = p.render_style === 'cartoon' ? '卡通' : p.render_style === 'realistic' ? '写实' : '自动'
      jobs.track(job, {
        timings,
        filePath: this.data.filePath,
        styleName: styleLabel + ' ' + p.grid_width + '×' + p.grid_height,
        kind: 'bead',
        preview: {
          gridWidth: p.grid_width,
          gridHeight: p.grid_height,
          maxColors: p.max_colors,
          paletteCatalog: p.palette_catalog,
          renderStyle: p.render_style || 'auto',
          dither: false,
          allowedCodes: allowedCodes || []
        }
      })
      this.emitDraft()
      this._submitting = false
      const full = !jobs.canSubmit()
      this.setData({
        submitting: false,
        canGenerate: !!(this.data.ready && this.data.filePath && !full),
        generateText: full ? '有任务生成中，请等待完成' : '开始生成'
      })
      const prefetch = job.status === 'succeeded' && job.result && job.result.download_url
      if (prefetch) files.warmCloudUrl(job.result.download_url).catch(() => {})
      wx.navigateTo({ url: '/pages/result/result?id=' + job.id })
    } catch (e) {
      this._submitting = false
      const message = (e && e.message) || '生成失败'
      if (message.length > 18) wx.showModal({ title: '没能开始生成', content: message, showCancel: false })
      else wx.showToast({ title: message, icon: 'none' })
      this.setData({ submitting: false })
      this.refreshCanGenerate()
    }
  }
})
