const api = require('../../utils/api')
const files = require('../../utils/files')
const privacy = require('../../utils/privacy')
const share = require('../../utils/share')
const format = require('../../utils/format')
const saveCredits = require('../../utils/saveCredits')
const membership = require('../../utils/membership')
const invite = require('../../utils/invite')
const { showInterstitialAd } = require('../../utils/interstitial-ad')

Page({
  data: {
    galleryId: '',
    imagePath: '',
    nickname: '',
    timeText: '',
    sizeText: '',
    downloadCount: 0,
    likeCount: 0,
    liked: false,
    mine: false,
    loading: true,
    saveCredits: 0,
    grantingCredit: false,
    member: false,
    reviewAccess: false,
    titleText: '',
    metaLine: '',
    authorNote: '',
    colorCount: 0
  },

  onLoad(query) {
    this.galleryId = (query && query.id) || ''
    if (!this.galleryId) {
      wx.showToast({ title: '参数缺失', icon: 'none' })
      setTimeout(() => wx.navigateBack(), 800)
      return
    }
    this.setData({ galleryId: this.galleryId })
    saveCredits.preloadRewardedAd()
    this.refreshPoints()
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
    this.load()
  },

  onShow() {
    showInterstitialAd()
    this.refreshPoints()
  },

  syncSaveCredits(status) {
    this.setData({
      saveCredits: saveCredits.pointsOf(status),
      member: !!(status && status.member),
      reviewAccess: !!(status && status.reviewAccess)
    })
  },

  refreshPoints() {
    invite.load().then((status) => {
      if (status && status.unavailable) {
        this.setData({ member: membership.active() })
        return
      }
      this.syncSaveCredits(status)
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

  warmShareCover(src) {
    if (!src) return
    share.prepareCover(src).then((path) => {
      this._shareImage = path
    })
  },

  sharePayload() {
    return {
      title: '来看这张拼豆图纸，你也可以做一张',
      path: '/pages/gallery-detail/gallery-detail?id=' + this.galleryId + '&from=share',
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

  onMakeOwn() {
    wx.reLaunch({ url: '/pages/index/index?from=share' })
  },

  onShareTimeline() {
    return {
      title: '拼豆图库 · ' + (this.data.sizeText || '施工图'),
      imageUrl: this._shareImage || share.COVER
    }
  },

  applyItem(item) {
    const gw = item.grid_width || 0
    const gh = item.grid_height || 0
    const caption = String(item.caption || '').trim()
    const gridPart = gw && gh ? gw + ' × ' + gh + ' 格' : ''
    const colorCount = Number(item.color_count) || 0
    let titleText = '拼豆图'
    if (caption && caption.indexOf('拼豆 ') !== 0 && caption.length <= 24) titleText = caption
    else if (gridPart) titleText = gridPart.replace(' 格', '') + ' 拼豆图'
    const metaLine = [item.nickname || '拼豆玩家', gridPart, colorCount ? colorCount + ' 色' : ''].filter(Boolean).join(' · ')
    let authorNote = ''
    if (caption && caption.length > 20 && caption.indexOf('拼豆 ') === 0) authorNote = caption
    else if (caption && caption.indexOf('拼豆 ') !== 0 && caption.length > 24) authorNote = caption
    this._fileID = item.download_url || ''
    this.setData({
      nickname: item.nickname || '拼豆玩家',
      timeText: format.shareTime(item.created_at),
      sizeText: gw && gh ? gw + '×' + gh + (colorCount ? ' · ' + colorCount + '色' : '') : '拼豆图',
      titleText,
      metaLine,
      authorNote,
      colorCount,
      downloadCount: item.download_count || 0,
      likeCount: item.like_count || 0,
      liked: !!item.liked,
      mine: !!item.mine,
      imagePath: item.download_url || '',
      loading: false
    })
  },

  async load() {
    this.setData({ loading: true })
    try {
      const item = await api.getGalleryItem(this.galleryId)
      this.applyItem(item)
    } catch (e) {
      this.setData({ loading: false, imagePath: '' })
      wx.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
    }
  },

  async onLike() {
    if (!this.galleryId) return
    try {
      const next = await api.toggleGalleryLike(this.galleryId)
      this.setData({
        liked: !!(next && next.liked),
        likeCount: (next && next.like_count) || this.data.likeCount
      })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '点赞失败', icon: 'none' })
    }
  },

  noop() {},

  onImageError() {
    if (!this.data.imagePath || this._imageBroken) return
    this._imageBroken = true
    this.setData({ imagePath: '' })
  },

  onSave() {
    this.saveSheet(false)
  },

  onSaveMirror() {
    this.saveSheet(true)
  },

  async saveSheet(mirror) {
    if (this._saving || (!this._fileID && !this.data.imagePath && !this._localImage)) return
    this._saving = true
    const allowed = await privacy.ensure()
    if (!allowed) {
      this._saving = false
      return
    }
    let hold = null
    let saved = false
    try {
      hold = await saveCredits.commitSave()
      this.syncSaveCredits(hold)
      const remote = this._fileID || this.data.imagePath
      const filePath = await files.resolveSheetPath(this._localImage, remote)
      this._localImage = filePath
      await files.saveToAlbum(filePath, { mirror })
      saved = true
      if (hold && hold.saveSpent) {
        try {
          hold = await saveCredits.confirmSave()
          this.syncSaveCredits(hold)
        } catch (err) {}
      }
      try {
        const next = await api.incrementGalleryDownload(this.galleryId)
        this.setData({ downloadCount: (next && next.download_count) || this.data.downloadCount + 1 })
      } catch (e) {}
      const left = saveCredits.pointsOf(hold)
      const done = mirror ? '镜像已保存到相册' : '已保存到相册'
      wx.showToast({
        title:
          hold && hold.member
            ? done
            : left > 0
              ? (mirror ? '镜像已保存，还剩 ' + left + ' 积分' : '已保存，还剩 ' + left + ' 积分')
              : done,
        icon: 'success'
      })
    } catch (e) {
      if (!saved && hold && hold.saveSpent) {
        try {
          this.syncSaveCredits(await saveCredits.refundSave())
        } catch (err) {}
      }
      const msg = (e && (e.errMsg || e.message)) || ''
      if (!(privacy.isPrivacyDeny(e) || privacy.isScopeDeny(e) || /未同意隐私|需要相册写入权限/.test(msg))) {
        wx.showToast({ title: files.errorText(e, '保存失败，积分已退回'), icon: 'none', duration: 2800 })
      }
    }
    this._saving = false
  },

  onRemove() {
    wx.showModal({
      title: '从库中撤下',
      content: '撤下后其他人将无法再看到这张图，确定吗？',
      confirmText: '撤下',
      success: async (res) => {
        if (!res.confirm) return
        try {
          await api.removeGallery(this.galleryId)
          wx.showToast({ title: '已撤下', icon: 'success' })
          setTimeout(() => {
            wx.navigateBack({
              fail: () => wx.reLaunch({ url: '/pages/gallery/gallery' })
            })
          }, 400)
        } catch (e) {
          wx.showToast({ title: (e && e.message) || '撤下失败', icon: 'none' })
        }
      }
    })
  }
})
