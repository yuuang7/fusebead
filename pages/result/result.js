const env = require('../../config/env')
const api = require('../../utils/api')
const jobs = require('../../utils/jobs')
const files = require('../../utils/files')
const privacy = require('../../utils/privacy')
const format = require('../../utils/format')
const profile = require('../../utils/profile')
const share = require('../../utils/share')
const beadPreview = require('../../utils/beadPreview')
const saveCredits = require('../../utils/saveCredits')
const invite = require('../../utils/invite')
const { beadSpecShort } = require('../../utils/beadSpec')

function buildResultView(job, fuseParams, ready) {
  const meta = (job && job.bead_meta) || {}
  const params = fuseParams || {}
  const gw = Number(meta.grid_width || params.grid_width) || 0
  const gh = Number(meta.grid_height || params.grid_height) || 0
  const styleId = meta.render_style || params.render_style
  const styleLabel = styleId === 'cartoon' ? '卡通' : styleId === 'auto' ? '自动' : '写实'
  const specShort = beadSpecShort(params.bead_spec || 'midi_5mm')
  const caption = (job && (job.caption || (job.result && job.result.caption))) || ''
  let resultTitle = '拼豆图纸'
  if (job && job.prompt && String(job.prompt).trim()) resultTitle = String(job.prompt).trim()
  else if (meta.message && String(meta.message).trim()) resultTitle = String(meta.message).trim()
  let resultMeta = ''
  if (gw && gh) resultMeta = '完整 ' + gw + '×' + gh + ' · ' + styleLabel + ' · ' + specShort
  else if (caption.indexOf('拼豆 ') === 0) resultMeta = caption.replace(/^拼豆\s*/, '完整 ').replace(/色/g, ' 色').replace(/豆/g, ' 豆')
  const palette = ready && Array.isArray(meta.palette) ? meta.palette : []
  const colorChips = palette
    .filter((p) => p && (p.code || p.hex))
    .slice(0, 24)
    .map((p) => ({
      code: p.code || '',
      name: p.name || '',
      hex: p.hex || '#cccccc',
      count: p.count != null && p.count > 0 ? p.count : ''
    }))
  const total = Number(meta.total_beads) || 0
  const kinds = Number(meta.color_count) || colorChips.length
  let colorSummary = ''
  if (ready && (total || kinds)) {
    colorSummary = '合计 ' + (total || '—') + ' 颗 · 用到 ' + (kinds || '—') + ' 种颜色'
  }
  return { resultTitle, resultMeta, colorChips, colorSummary }
}

const pageDef = {
  data: {
    jobId: '',
    status: '',
    statusText: '准备中',
    statusClass: 'busy',
    hintText: '正在准备生成',
    timingText: '',
    caption: '',
    resultTitle: '',
    resultMeta: '',
    colorChips: [],
    colorSummary: '',
    scrollIntoView: '',
    errorMessage: '',
    imagePath: '',
    sourceImagePath: '',
    ready: false,
    waiting: true,
    inGallery: false,
    galleryId: '',
    sharingGallery: false,
    showPreview: false,
    previewH: 0,
    retentionMax: env.jobRetentionMax || 50,
    showShareAuth: false,
    shareNickname: '',
    substitutionText: '',
    catalogAdviceText: '',
    saveCredits: 0,
    grantingCredit: false,
    member: false,
    reviewAccess: false,
    canAdjust: false,
    canEdit: false,
    blankCanvas: false,
    adjusting: false,
    mergeDelta: 3,
    mergeInput: '3',
    mergeAuto: false
  },

  onLoad(query) {
    this.jobId = (query && query.id) || ''
    if (!this.jobId) {
      wx.showToast({ title: '参数缺失', icon: 'none' })
      this._leaveTimer = setTimeout(() => {
        this._leaveTimer = null
        wx.navigateBack()
      }, 800)
      return
    }
    this.unsubscribe = jobs.subscribe((list, map) => {
      const job = map[this.jobId]
      if (job) this.applyJob(job)
    })
    saveCredits.preloadRewardedAd()
    this.refreshMember()
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
    const existing = jobs.get(this.jobId)
    if (existing) this.applyJob(existing)
    const meta = existing && existing.bead_meta
    if (!existing || existing.can_optimize !== true || !meta || !meta.grid_width) {
      jobs.fetchAndTrack(this.jobId).catch((e) => {
        const fallback = existing ? '图纸详情没有读到，请稍后重开' : '任务不存在'
        wx.showToast({ title: (e && e.message) || fallback, icon: 'none' })
      })
    }
  },

  onShow() {
    this.refreshMember()
  },

  onContinueDraw() {
    if (!this.jobId) return
    wx.navigateTo({ url: '/pages/bead-draw/bead-draw?id=' + this.jobId })
  },

  onOpenEdit() {
    if (!this.jobId || !this.data.ready || !this.data.canEdit) return
    wx.navigateTo({ url: '/pages/bead-draw/bead-draw?id=' + this.jobId + '&adjust=1' })
  },

  onNavAdjust() {
    if (this.data.ready && this.data.canEdit) {
      this.onOpenEdit()
      return
    }
    if (this.data.canAdjust) {
      this.setData({ scrollIntoView: 'res-merge' })
      setTimeout(() => this.setData({ scrollIntoView: '' }), 400)
    }
  },

  onOpenManualAdjust() {
    if (!this.jobId || !this.data.ready || !this.data.canEdit) return
    wx.navigateTo({ url: '/pages/bead-draw/bead-draw?id=' + this.jobId + '&adjust=1' })
  },

  onRedoMerge() {
    if (this.data.adjusting || !this.data.canAdjust) return
    this.onApplyMerge()
  },

  syncSaveCredits(status) {
    this.setData({
      saveCredits: saveCredits.pointsOf(status),
      member: !!(status && status.member),
      reviewAccess: !!(status && status.reviewAccess)
    })
  },

  refreshMember() {
    invite.load().then((status) => {
      const max = (status && status.retentionMax) || this.data.retentionMax
      const member = !!(status && status.member)
      const patch = {
        member,
        reviewAccess: !!(status && status.reviewAccess),
        retentionMax: max,
        saveCredits: status && status.unavailable ? this.data.saveCredits : saveCredits.pointsOf(status)
      }
      if (this.data.ready && this.data.hintText && this.data.hintText.indexOf('云端最多保留') === 0) {
        patch.hintText = '云端最多保留 ' + max + ' 张，超出后会删除较早的图纸'
      }
      this.setData(patch)
    }).catch(() => {})
  },

  async onGrantSaveCredit() {
    if (this._granting) return
    this._granting = true
    this.setData({ grantingCredit: true })
    try {
      const status = await saveCredits.watchForCredit()
      this.syncSaveCredits(status)
      wx.showToast({ title: '已增加，还可保存 ' + saveCredits.pointsOf(status) + ' 次', icon: 'none' })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '需看完广告才能增加次数', icon: 'none' })
    }
    this._granting = false
    this.setData({ grantingCredit: false })
  },

  onUnload() {
    if (this._leaveTimer) clearTimeout(this._leaveTimer)
    this._previewToken = (this._previewToken || 0) + 1
    if (this.unsubscribe) this.unsubscribe()
  },

  warmShareCover(src) {
    if (!src) return
    share.prepareCover(src).then((path) => {
      this._shareImage = path
    })
  },

  sharePayload() {
    return {
      title: this.data.caption || '我做好了一张拼豆图纸，你也来试试',
      path: '/pages/index/index?from=share',
      imageUrl: this._shareImage || share.COVER
    }
  },

  onShareAppMessage() {
    const payload = this.sharePayload()
    const src = this._localImage || ''
    if (!this._shareImage && src) {
      payload.promise = share.prepareCover(src).then((imageUrl) => {
        this._shareImage = imageUrl
        return {
          title: payload.title,
          path: payload.path,
          imageUrl
        }
      })
    }
    return payload
  },

  onShareTimeline() {
    const payload = this.sharePayload()
    return {
      title: payload.title,
      imageUrl: payload.imageUrl
    }
  },

  applyJob(job) {
    const downloadUrl = (job.result && job.result.download_url) || ''
    const sourceUrl = job.source_download_url || ''
    const ready = job.status === 'succeeded' && !!downloadUrl
    const tips = (job.bead_meta && job.bead_meta.tips) || []
    const substitutionText = tips.filter((t) => String(t).indexOf('缺色近似') === 0).join(' ')
    const catalogAdviceText = tips.filter((t) => String(t).indexOf('色卡建议') === 0).join(' ')
    const fuseParams = job.fuse_bead_params || {}
    const patch = {
      jobId: job.id,
      status: job.status,
      statusText: format.progressText(job),
      statusClass: format.statusClass(job.status),
      caption: job.caption || (job.result && job.result.caption) || '',
      errorMessage: job.error_message || '',
      ready,
      inGallery: !!job.gallery_id,
      galleryId: job.gallery_id || '',
      canAdjust: ready && !!job.source_download_url,
      canEdit: ready && !!job.can_optimize && !(job.bead_meta && job.bead_meta.blank),
      blankCanvas: ready && !!(job.bead_meta && job.bead_meta.blank),
      waiting: job.status === 'queued' || job.status === 'processing',
      hintText: ready
        ? '云端最多保留 ' + (env.jobRetentionMax || 50) + ' 张，超出后会删除较早的图纸'
        : (job.fuse_bead_message ||
          (job.fuse_bead_task_status === 'queued'
            ? '下游已入队，正在排队算图…'
            : (job.status === 'processing'
              ? '正在铺拼豆格，请保持页面打开'
              : (job.status === 'queued' ? '已提交，正在排队...' : '生成完成后会显示在这里')))),
      substitutionText: ready ? substitutionText : '',
      catalogAdviceText: ready ? catalogAdviceText : ''
    }
    Object.assign(patch, buildResultView(job, fuseParams, ready))
    const params = fuseParams
    const serverMerge = params.merge_delta_e != null ? Number(params.merge_delta_e) : NaN
    if (!this.data.adjusting && !this._mergeEditing && Number.isFinite(serverMerge)) {
      patch.mergeDelta = serverMerge
      patch.mergeInput = String(serverMerge)
      patch.mergeAuto = params.merge_source === 'auto'
      this._mergeDelta = serverMerge
    }
    if (job.status === 'succeeded' && downloadUrl && this._lastDownloadUrl !== downloadUrl) {
      this._lastDownloadUrl = downloadUrl
      this._localImage = ''
      this._imageBroken = ''
    }
    if (ready && downloadUrl && downloadUrl !== this.data.imagePath && this._imageBroken !== downloadUrl) {
      patch.imagePath = downloadUrl
    } else if (!ready && job._local && job._local.filePath && job._local.filePath !== this.data.imagePath) {
      patch.imagePath = job._local.filePath
    }
    if (sourceUrl && sourceUrl !== this.data.sourceImagePath && this._sourceBroken !== sourceUrl) {
      patch.sourceImagePath = sourceUrl
    }
    if (this.data.waiting && !patch.waiting) {
      patch.showPreview = false
      this._previewToken = (this._previewToken || 0) + 1
    }
    const changed = {}
    Object.keys(patch).forEach((key) => {
      if (this.data[key] !== patch[key]) changed[key] = patch[key]
    })
    if (Object.keys(changed).length) this.setData(changed)
    if (ready && downloadUrl) this.warmSheetLocal()

    this._timingJob = job
    if (ready && !this._readyAt) {
      const started = job._local && job._local.timings && job._local.timings.started_at
      if (started && Date.now() - started < 120000) this._readyAt = Date.now()
    }
    if (env.isDev) this.refreshTiming()

    if (patch.waiting && !this._previewStarted && job._local && job._local.preview && job._local.filePath) {
      this._previewStarted = true
      this.renderPreview(job._local.filePath, job._local.preview)
    }
  },

  onImageLoad() {
    this.warmSheetLocal()
    if (!this.data.ready || !this._readyAt || this._imageShownAt) return
    this._imageShownAt = Date.now()
    this.refreshTiming()
  },

  /** 开发版只显示从点击生成到图纸出现的总时间。 */
  refreshTiming() {
    if (!env.isDev) return
    const job = this._timingJob
    const local = (job && job._local && job._local.timings) || {}
    const end = this._imageShownAt || this._readyAt
    if (!local.started_at || !end) return
    const timingText = '耗时：' + ((end - local.started_at) / 1000).toFixed(1) + 's'
    if (timingText !== this.data.timingText) this.setData({ timingText })
  },

  onImageError() {
    const src = this.data.imagePath
    if (!src || this._imageBroken === src) return
    this._imageBroken = src
    this.setData({ imagePath: '' })
  },

  onSourceError() {
    const src = this.data.sourceImagePath
    if (!src || this._sourceBroken === src) return
    this._sourceBroken = src
    this.setData({ sourceImagePath: '' })
  },

  async renderPreview(filePath, opts) {
    const token = (this._previewToken || 0) + 1
    this._previewToken = token
    try {
      const preview = await beadPreview.computePreview(Object.assign({}, opts, {
        filePath,
        cancelled: () => token !== this._previewToken || !this.data.waiting
      }))
      if (token !== this._previewToken || !this.data.waiting) return
      const win = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
      const cssWidth = (win.windowWidth * 622) / 750
      const previewH = (cssWidth * preview.cellsH) / preview.cellsW
      this.setData({ showPreview: true, previewH }, () => {
        wx.createSelectorQuery()
          .in(this)
          .select('#previewCanvas')
          .fields({ node: true })
          .exec((res) => {
            const canvas = res && res[0] && res[0].node
            if (canvas) beadPreview.drawPreview(canvas, preview, cssWidth)
          })
      })
    } catch (e) {
      if (e && e.message === 'preview-cancelled') return
      console.warn('bead preview failed', e)
    }
  },

  noop() {},

  onMergeInput(e) {
    this._mergeEditing = true
    this.setData({ mergeInput: e.detail.value })
  },

  async onApplyMerge() {
    if (this.data.adjusting || !this.data.canAdjust) return
    this._mergeEditing = false
    const raw = String(this.data.mergeInput == null ? '' : this.data.mergeInput).trim().replace(/。/g, '.')
    const value = Number(raw)
    if (!raw || !Number.isFinite(value) || value < 0 || value > 12) {
      wx.showToast({ title: '请输入 0 到 12 的数字', icon: 'none' })
      return
    }
    const merge = Math.round(value * 100) / 100
    if (merge === this._mergeDelta) {
      this.setData({ mergeInput: String(merge) })
      return
    }
    const previous = this._mergeDelta
    this._mergeDelta = merge
    this.setData({ adjusting: true, mergeDelta: merge, mergeInput: String(merge) })
    try {
      const job = await api.adjustMergeDeltaE(this.jobId, merge)
      if (job && job.id) jobs.replace(job)
    } catch (err) {
      this._mergeDelta = previous
      this.setData({ mergeDelta: previous, mergeInput: String(previous) })
      wx.showToast({ title: (err && err.message) || '调整失败', icon: 'none', duration: 2500 })
    }
    this.setData({ adjusting: false })
  },

  onShareGallery() {
    if (!this.data.ready || this.data.sharingGallery) return
    if (this.data.inGallery && this.data.galleryId) {
      wx.navigateTo({ url: '/pages/gallery-detail/gallery-detail?id=' + this.data.galleryId })
      return
    }
    const nickname = profile.currentNickname()
    if (nickname) {
      this.doShare(nickname)
      return
    }
    this.setData({ showShareAuth: true, shareNickname: '' })
  },

  onShareNickname(e) {
    const name = String((e.detail && e.detail.value) || '').trim()
    this.setData({ shareNickname: name })
  },

  onCloseShareAuth() {
    if (this.data.sharingGallery) return
    this.setData({ showShareAuth: false })
  },

  onConfirmShareAuth() {
    const nickname = profile.persistNickname(this.data.shareNickname)
    if (!nickname) {
      wx.showToast({ title: '请点击填写微信昵称', icon: 'none' })
      return
    }
    this.doShare(nickname)
  },

  async doShare(nickname) {
    if (this.data.sharingGallery) return
    this.setData({ sharingGallery: true })
    wx.showLoading({ title: '正在分享', mask: true })
    const finish = (title, icon) => {
      wx.hideLoading({
        complete: () => wx.showToast({ title, icon: icon || 'none' })
      })
    }
    try {
      const item = await api.shareToGallery(this.jobId, nickname)
      const galleryId = item && item.id
      this.setData({
        inGallery: true,
        galleryId: galleryId || '',
        showShareAuth: false,
        sharingGallery: false
      })
      const live = jobs.get(this.jobId)
      if (live) live.gallery_id = galleryId
      finish('已分享到图库', 'success')
    } catch (e) {
      this.setData({ sharingGallery: false })
      finish((e && e.message) || '分享失败', 'none')
    }
  },

  onSave() {
    this.saveSheet(false)
  },

  onSaveMirror() {
    this.saveSheet(true)
  },

  sheetDownloadRef() {
    const job = jobs.get(this.jobId)
    const fromJob = job && job.result && job.result.download_url
    const shown = String(this.data.imagePath || '').trim()
    if (files.isValidDownloadRef(fromJob)) return fromJob
    if (files.isValidDownloadRef(shown) && (shown.indexOf('cloud://') === 0 || shown.indexOf('http') === 0)) return shown
    if (files.isValidDownloadRef(this._lastDownloadUrl)) return this._lastDownloadUrl
    return ''
  },

  async ensureSheetRemote() {
    let remote = this.sheetDownloadRef()
    if (files.isValidDownloadRef(remote)) return remote
    let job = await jobs.fetchAndTrack(this.jobId)
    this.applyJob(job)
    remote = this.sheetDownloadRef()
    if (files.isValidDownloadRef(remote)) return remote
    try {
      job = await api.fetchBeadSheet(this.jobId)
      jobs.replace(job)
      this.applyJob(job)
      remote = this.sheetDownloadRef()
      if (files.isValidDownloadRef(remote)) return remote
    } catch (e) {}
    throw new Error('施工图地址无效，请返回记录页再打开一次')
  },

  warmSheetLocal() {
    if (this._localImage && files.isValidDownloadRef(this._localImage) && String(this._localImage).indexOf('cloud://') !== 0) {
      return
    }
    const remote = this.sheetDownloadRef()
    if (!files.isValidDownloadRef(remote) || String(remote).indexOf('cloud://') !== 0) return
    const preview = String(this.data.imagePath || '').trim()
    if (!preview) return
    files
      .imageInfoLocalPath(preview)
      .then((path) => {
        this._localImage = path
      })
      .catch(() => {
        files.resolveSheetPath('', remote, preview).then((path) => {
          this._localImage = path
        })
      })
  },

  async saveSheet(mirror) {
    if (this._saving) return
    this._saving = true
    const allowed = await privacy.ensure()
    if (!allowed) {
      this._saving = false
      return
    }
    let hold = null
    let saved = false
    wx.showLoading({ title: '正在准备图片', mask: true })
    try {
      const filePath = await api.pullSheetViaCloud(this.jobId)
      this._localImage = filePath
      wx.hideLoading()
      hold = await saveCredits.commitSave()
      this.syncSaveCredits(hold)
      await files.saveToAlbum(filePath, { mirror })
      saved = true
      if (hold && hold.saveSpent) {
        try {
          hold = await saveCredits.confirmSave()
          this.syncSaveCredits(hold)
        } catch (err) {}
      }
      const left = saveCredits.pointsOf(hold)
      const done = mirror ? '镜像已保存到相册' : '已保存到相册'
      wx.showToast({
        title: hold && hold.member ? done : left > 0 ? (mirror ? '镜像已保存，还剩 ' + left + ' 积分' : '已保存，还剩 ' + left + ' 积分') : done,
        icon: 'success'
      })
    } catch (e) {
      wx.hideLoading()
      if (!saved) await this.restoreSaveHold(hold)
      const msg = (e && (e.errMsg || e.message)) || ''
      if (!(privacy.isPrivacyDeny(e) || privacy.isScopeDeny(e) || /未同意隐私|需要相册写入权限/.test(msg))) {
        wx.showToast({
          title: files.errorText(e, '保存失败，积分已退回'),
          icon: 'none',
          duration: 2800
        })
      }
    }
    this._saving = false
  },

  async restoreSaveHold(hold) {
    if (!hold || !hold.saveSpent) return
    try {
      this.syncSaveCredits(await saveCredits.refundSave())
    } catch (e) {}
  },

  async onCancel() {
    try {
      await jobs.cancel(this.jobId)
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '无法取消', icon: 'none' })
    }
  },

  onDelete() {
    wx.showModal({
      title: '删除记录',
      content: '删除后无法恢复，确定删除吗？',
      confirmText: '删除',
      success: async (res) => {
        if (!res.confirm) return
        try {
          await jobs.remove(this.jobId)
          wx.showToast({ title: '已删除', icon: 'success' })
          setTimeout(() => {
            wx.navigateBack({
              fail: () => wx.reLaunch({ url: '/pages/history/history' })
            })
          }, 400)
        } catch (e) {
          wx.showToast({ title: (e && e.message) || '删除失败', icon: 'none' })
        }
      }
    })
  },

  goCreate() {
    wx.switchTab({ url: '/pages/index/index' })
  }
}

// Object.assign(pageDef, beadDiy.methods) // DIY 改色已暂时关闭
Page(pageDef)
