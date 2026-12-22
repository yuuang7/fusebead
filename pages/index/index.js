const env = require('../../config/env')
const jobs = require('../../utils/jobs')
const share = require('../../utils/share')
const invite = require('../../utils/invite')
const api = require('../../utils/api')
const fuseBeadGrid = require('../../utils/fuseBeadGrid')
const beadForm = require('../../utils/beadForm')
const beadLibrary = require('../../utils/beadLibrary')
const saveCredits = require('../../utils/saveCredits')
const privacy = require('../../utils/privacy')
const beadPalettes = require('../../utils/fuseBeadPalettes')

const app = getApp()

const DEFAULT_GRID = beadForm.DEFAULT_GRID
const RENDER_STYLES_FALLBACK = beadForm.RENDER_STYLES_FALLBACK
const paramsFromMeta = beadForm.paramsFromMeta
const buildBeadMetaView = beadForm.buildBeadMetaView

function blankGridOf(shape, edge) {
  if (shape === 'portrait') return fuseBeadGrid.gridForImage(3, 4, edge)
  if (shape === 'landscape') return fuseBeadGrid.gridForImage(4, 3, edge)
  return { grid_width: edge, grid_height: edge }
}

function blankPreviewOf(grid) {
  const max = 420
  const w = grid.grid_width
  const h = grid.grid_height
  const scale = max / Math.max(w, h)
  return {
    blankPreviewW: Math.max(120, Math.round(w * scale)),
    blankPreviewH: Math.max(120, Math.round(h * scale)),
    blankCellW: (100 / w).toFixed(4),
    blankCellH: (100 / h).toFixed(4),
    blankGridText: w + '×' + h
  }
}

const INITIAL_BEAD_META = buildBeadMetaView()

function summaryText(data) {
  const p = (data && data.fuseParams) || {}
  const meta = (data && data.beadMeta) || {}
  const styles = meta.renderStyles || RENDER_STYLES_FALLBACK
  const row = styles.find((s) => s.id === p.render_style)
  const catalogs = meta.paletteCatalogs || []
  const cat = catalogs[data.paletteIndex || 0]
  const style = (row && row.label) || '自动'
  const palette = (cat && cat.label) || ''
  const grid = (p.grid_width || DEFAULT_GRID) + '×' + (p.grid_height || DEFAULT_GRID)
  let text = palette ? style + ' · ' + grid + ' · ' + palette : style + ' · ' + grid
  const lib = beadLibrary.applyToCatalog(p.palette_catalog)
  if (lib.enabled) text += ' · 手头 ' + lib.ownedCount + ' 色'
  return text
}

Page({
  data: {
    filePath: '',
    uploadId: '',
    fuseParams: paramsFromMeta(null),
    renderStyleHint: RENDER_STYLES_FALLBACK[1].description,
    beadMeta: INITIAL_BEAD_META,
    paletteIndex: 0,
    beadSpecIndex: 0,
    statusText: '选择照片即可生成拼豆图',
    grantingAd: false,
    metaLoading: false,
    canGenerate: false,
    generateText: '配置并生成',
    imageWidth: 0,
    imageHeight: 0,
    activeGridPreset: DEFAULT_GRID,
    activeCount: 0,
    maxUploadMb: env.maxUploadMb,
    ownedSwatches: [],
    ownedOn: {},
    ownedCount: 0,
    summaryText: summaryText({
      fuseParams: paramsFromMeta(null),
      beadMeta: INITIAL_BEAD_META,
      paletteIndex: 0
    }),
    fromShare: false,
    notices: [],
    noticeOpen: {},
    blankOpen: false,
    blankSize: 29,
    blankSizes: [29, 52, 78, 104],
    blankShape: 'square',
    blankShapes: [
      { id: 'square', label: '正方形' },
      { id: 'portrait', label: '竖图' },
      { id: 'landscape', label: '横图' }
    ],
    blankCatalogs: beadPalettes.PALETTE_CATALOGS,
    blankCatalogId: 'mard-221',
    blankPreviewW: 420,
    blankPreviewH: 420,
    blankCellW: '3.4483',
    blankCellH: '3.4483',
    blankGridText: '29×29',
    blankCreating: false,
    blankCatalog: 'MARD 221 色'
  },

  onLoad(query) {
    const code = invite.rememberCode(query && query.code)
    this.setData({
      fromShare: !!(query && (query.from === 'share' || code))
    })
    this._jobsVisible = true
    this.unsubscribe = jobs.subscribe((list) => this.onJobs(list))
    this.boot()
  },

  onUnload() {
    if (this.unsubscribe) this.unsubscribe()
  },

  onShow() {
    this._jobsVisible = true
    if (this._pendingJobs) {
      const pending = this._pendingJobs
      this._pendingJobs = null
      this.syncJobs(pending)
    }
    saveCredits.preloadRewardedAd()
    this.refreshInvite()
    this.loadNotices()
    this.setData({ summaryText: summaryText(this.data) })
  },

  onHide() {
    this._jobsVisible = false
  },

  onJobs(list) {
    if (!this._jobsVisible) {
      this._pendingJobs = list
      return
    }
    this.syncJobs(list)
  },

  onShareAppMessage() {
    const code = this._inviteCode || ''
    const message = share.onShareAppMessage()
    if (!code) return message
    return {
      title: '我的拼豆邀请码 ' + code,
      path: '/pages/index/index?from=share&code=' + code,
      imageUrl: share.COVER
    }
  },

  onShareTimeline() {
    const code = this._inviteCode || ''
    const message = share.onShareTimeline()
    if (!code) return message
    return {
      title: message.title,
      imageUrl: message.imageUrl,
      query: 'from=share&code=' + code
    }
  },

  async onWatchAd() {
    if (this._grantingAd) return
    this._grantingAd = true
    this.setData({ grantingAd: true })
    try {
      const status = await saveCredits.watchForCredit()
      const points = saveCredits.pointsOf(status)
      wx.showToast({ title: '积分 +1，当前 ' + points, icon: 'none' })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '需看完广告才能获得积分', icon: 'none' })
    }
    this._grantingAd = false
    this.setData({ grantingAd: false })
  },

  async refreshInvite() {
    try {
      const status = await invite.load()
      this._inviteCode = (status && status.code) || ''
    } catch (e) {
      console.warn(e)
    }
  },

  onToggleNoticeImage(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    const noticeOpen = Object.assign({}, this.data.noticeOpen)
    noticeOpen[id] = !noticeOpen[id]
    this.setData({ noticeOpen })
  },

  noop() {},

  onOpenPhoto() {
    if (!this.data.filePath) {
      this.chooseImage()
      return
    }
    if (!this.data.canGenerate) {
      wx.showToast({ title: this.data.generateText || '请稍候', icon: 'none' })
      return
    }
    this.onOpenConfig()
  },

  syncBlank(patch) {
    const next = Object.assign({
      blankShape: this.data.blankShape,
      blankSize: this.data.blankSize
    }, patch || {})
    const grid = blankGridOf(next.blankShape, next.blankSize)
    this.setData(Object.assign({}, next, blankPreviewOf(grid), { blankGrid: grid }))
  },

  onOpenBlank() {
    const catalogs = (this.data.beadMeta && this.data.beadMeta.paletteCatalogs) || beadPalettes.PALETTE_CATALOGS
    const id = (this.data.fuseParams && this.data.fuseParams.palette_catalog) || 'mard-221'
    const row = catalogs.find((item) => item.id === id) || catalogs[0]
    const grid = blankGridOf(this.data.blankShape, this.data.blankSize)
    this.setData(Object.assign({
      blankOpen: true,
      blankCatalogs: catalogs,
      blankCatalogId: (row && row.id) || 'mard-221',
      blankCatalog: (row && (row.short || row.label)) || 'MARD 221 色',
      blankGrid: grid
    }, blankPreviewOf(grid)))
  },

  onCloseBlank() {
    if (this.data.blankCreating) return
    this.setData({ blankOpen: false })
  },

  onBlankShape(e) {
    const shape = e.currentTarget.dataset.shape
    if (!shape) return
    this.syncBlank({ blankShape: shape })
  },

  onBlankSize(e) {
    const size = Number(e.currentTarget.dataset.size)
    if (!size) return
    this.syncBlank({ blankSize: size })
  },

  onBlankCatalog(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    const catalogs = this.data.blankCatalogs || []
    const row = catalogs.find((item) => item.id === id)
    this.setData({
      blankCatalogId: id,
      blankCatalog: (row && (row.short || row.label)) || id
    })
  },

  async onCreateBlank() {
    if (this._blankCreating) return
    this._blankCreating = true
    this.setData({ blankCreating: true })
    try {
      const grid = this.data.blankGrid || blankGridOf(this.data.blankShape, this.data.blankSize)
      const job = await api.createBlankSheet(grid.grid_width, grid.grid_height, this.data.blankCatalogId)
      jobs.replace(job)
      this.setData({ blankOpen: false, blankCreating: false })
      wx.navigateTo({ url: '/pages/bead-draw/bead-draw?id=' + job.id })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '暂时打不开空白画布', icon: 'none' })
      this.setData({ blankCreating: false })
    }
    this._blankCreating = false
  },

  onPreviewNotice(e) {
    const src = e.currentTarget.dataset.src
    if (!src) return
    wx.previewImage({ current: src, urls: [src] })
  },

  async loadNotices() {
    try {
      const data = await api.getAnnouncement()
      this.setData({ notices: (data && data.notices) || [], noticeOpen: {} })
    } catch (e) {
      const message = (e && e.message) || ''
      if (!/未知操作|未部署/.test(message)) console.warn(e)
    }
  },

  async boot() {
    const cached = app.cachedMeta()
    if (cached) {
      this.applyMeta(cached)
      this.setData({ statusText: '上传照片后进入配置页' })
      this.refreshCanGenerate()
    }
    await this.loadMeta({ quiet: !!cached, skipIfSame: cached })
    if (!cached) this.setData({ statusText: '上传照片后进入配置页' })
    this.refreshCanGenerate()
  },

  async loadMeta(opts) {
    const o = opts || {}
    if (!o.quiet) this.setData({ metaLoading: true })
    try {
      const meta = await app.loadMeta()
      if (!(o.skipIfSame && JSON.stringify(o.skipIfSame) === JSON.stringify(meta))) {
        this.applyMeta(meta)
      }
    } catch (e) {
      if (!o.quiet) {
        this.setData({
          statusText: (e && e.message) || '加载拼豆参数失败'
        })
      }
    }
    if (!o.quiet) this.setData({ metaLoading: false })
    this.refreshCanGenerate()
  },

  applyMeta(raw) {
    try {
      const meta = raw && typeof raw === 'object' ? raw : {}
      const svc = meta._service || {}
      if (!svc.handler || String(svc.handler).indexOf('fuse-bead-') !== 0) {
        throw new Error(
          '云函数 memes 未更新：请在开发者工具右键 functions/memes → 上传并部署（handler 建议 fuse-bead-106+）'
        )
      }
      if (Number(String(svc.handler).replace('fuse-bead-', '')) < 105) {
        console.warn('[index] memes handler 较旧:', svc.handler, '请部署最新 memes 以同步网格上限 104')
      }
      if (meta.min_grid == null && meta.max_grid == null) {
        throw new Error('拼豆下游 meta 无效，请检查 ' + (svc.upstream_origin || 'FUSE_BEAD_ORIGIN'))
      }
      const fuseParams = paramsFromMeta(meta)
      const imageWidth = this.data.imageWidth || 0
      const imageHeight = this.data.imageHeight || 0
      if (imageWidth && imageHeight) {
        Object.assign(fuseParams, fuseBeadGrid.gridForImage(imageWidth, imageHeight, DEFAULT_GRID))
      }
      const view = buildBeadMetaView(meta)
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
      const activeGridPreset = fuseBeadGrid.matchingPreset(
        imageWidth,
        imageHeight,
        fuseParams.grid_width,
        fuseParams.grid_height
      )
      const patch = {
        fuseParams,
        activeGridPreset,
        beadMeta: view,
        paletteIndex,
        beadSpecIndex,
        renderStyleHint: (styleRow && styleRow.description) || ''
      }
      patch.summaryText = summaryText(Object.assign({}, this.data, patch))
      this.setData(patch)
    } catch (e) {
      this.setData({
        statusText: (e && e.message) || '加载拼豆参数失败'
      })
    }
  },

  syncJobs(list) {
    const activeCount = (list || []).filter(jobs.isActive).length
    const full = activeCount > 0
    if (activeCount !== this.data.activeCount) this.setData({ activeCount })
    if (full !== this._jobsFull) {
      this._jobsFull = full
      this.refreshCanGenerate()
    }
  },

  refreshCanGenerate() {
    const busy = this.data.metaLoading
    const full = !jobs.canSubmit()
    const canGenerate = !!(this.data.filePath && !busy)
    let generateText = '配置并生成'
    if (busy) generateText = '请稍候…'
    else if (full) generateText = '有任务生成中，请等待完成'
    this.setData({ canGenerate: canGenerate && !full, generateText })
  },

  applyImagePath(path, options) {
    const opts = options || {}
    const commit = (patch) => {
      patch.summaryText = summaryText(Object.assign({}, this.data, patch))
      this.setData(patch, () => {
        this.refreshCanGenerate()
        if (opts.openConfig) this.onOpenConfig()
      })
    }
    wx.getImageInfo({
      src: path,
      success: (info) => {
        const w = info.width || 0
        const h = info.height || 0
        const longEdge = this.data.activeGridPreset || DEFAULT_GRID
        const fit = w && h ? fuseBeadGrid.gridForImage(w, h, longEdge) : null
        const patch = {
          filePath: path,
          uploadId: '',
          imageWidth: w,
          imageHeight: h,
          previewSize: w && h ? w + '×' + h : '',
          statusText: opts.statusText || '照片已就绪，正在打开配置'
        }
        if (fit) {
          patch.fuseParams = Object.assign({}, this.data.fuseParams, fit)
          patch.activeGridPreset = fuseBeadGrid.matchingPreset(w, h, fit.grid_width, fit.grid_height)
        }
        commit(patch)
      },
      fail: () => {
        commit({
          filePath: path,
          uploadId: '',
          imageWidth: 0,
          imageHeight: 0,
          previewSize: '',
          statusText: opts.statusText || '照片已就绪，正在打开配置'
        })
      }
    })
  },

  onReplacePhoto() {
    this.openAlbum({ replaceOnly: true })
  },

  chooseImage() {
    this.openAlbum()
  },

  async openAlbum(options) {
    const opts = options || {}
    const allowed = await privacy.ensure()
    if (!allowed) return
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: (res) => {
        this._privacyRetried = false
        const file = res.tempFiles && res.tempFiles[0]
        if (!file || !file.tempFilePath) {
          wx.showToast({ title: '没有选到照片', icon: 'none' })
          return
        }
        if (file.size > env.maxUploadBytes) {
          wx.showToast({ title: '图片不能超过 ' + env.maxUploadMb + 'MB', icon: 'none' })
          return
        }
        const replaceOnly = !!opts.replaceOnly
        this.applyImagePath(file.tempFilePath, {
          openConfig: !replaceOnly,
          statusText: replaceOnly ? '已更换照片，点右侧生成继续' : undefined
        })
      },
      fail: (err) => {
        const msg = (err && err.errMsg) || ''
        if (/cancel/i.test(msg)) return
        if (privacy.isPrivacyDeny(err)) {
          privacy.ensure()
          return
        }
        if (privacy.isScopeDeny(err)) {
          privacy.openSettingModal('需要相册或相机权限', '选图需要允许访问相册或相机。')
          return
        }
        wx.showToast({ title: '无法打开相册', icon: 'none' })
      }
    })
  },

  applyReturnedDraft(data) {
    if (!data) return
    const patch = {}
    ;[
      'fuseParams',
      'ownedSwatches',
      'ownedOn',
      'ownedCount',
      'paletteIndex',
      'beadSpecIndex',
      'activeGridPreset',
      'renderStyleHint',
      'uploadId'
    ].forEach((key) => {
      if (data[key] !== undefined) patch[key] = data[key]
    })
    patch.summaryText = summaryText(Object.assign({}, this.data, patch))
    this.setData(patch)
  },

  onOpenConfig() {
    if (!this.data.filePath) {
      wx.showToast({ title: '请先选择图片', icon: 'none' })
      return
    }
    if (!jobs.canSubmit()) {
      wx.showToast({ title: '有任务正在生成，请等待完成', icon: 'none' })
      return
    }
    const draft = {
      filePath: this.data.filePath,
      uploadId: this.data.uploadId,
      imageWidth: this.data.imageWidth,
      imageHeight: this.data.imageHeight,
      fuseParams: this.data.fuseParams,
      ownedSwatches: this.data.ownedSwatches,
      ownedOn: this.data.ownedOn,
      ownedCount: this.data.ownedCount,
      paletteIndex: this.data.paletteIndex,
      beadSpecIndex: this.data.beadSpecIndex,
      activeGridPreset: this.data.activeGridPreset,
      renderStyleHint: this.data.renderStyleHint,
      beadMeta: this.data.beadMeta
    }
    wx.navigateTo({
      url: '/pages/bead-config/bead-config',
      events: {
        draft: (data) => this.applyReturnedDraft(data)
      },
      success: (res) => {
        res.eventChannel.emit('draft', draft)
      }
    })
  }
})
