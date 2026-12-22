const api = require('../../utils/api')
const jobs = require('../../utils/jobs')
const share = require('../../utils/share')
const format = require('../../utils/format')
const { showInterstitialAd } = require('../../utils/interstitial-ad')
const { friendlyCloudError } = require('../../utils/cloudErrors')
const { cardTitle, gallerySizeText } = require('../../utils/jobCard')

const app = getApp()
const STALE_MS = 60000

function toItem(row) {
  const sizeText = gallerySizeText(row.grid_width, row.grid_height)
  return {
    id: row.id,
    imagePath: row.thumb_url || '',
    sizeText,
    titleText: cardTitle(row.caption, sizeText),
    nickname: row.nickname || '拼豆玩家',
    timeText: format.shareTime(row.created_at),
    mine: !!row.mine,
    liked: !!row.liked,
    like_count: Number(row.like_count || 0),
    download_count: Number(row.download_count || 0)
  }
}

Page({
  data: {
    items: [],
    page: 1,
    hasMore: true,
    loading: false,
    loadingMore: false,
    refreshing: false,
    errorText: '',
    mineOnly: false,
    sort: 'newest',
    activeCount: 0,
    emptyDots: [1, 2, 3, 4, 5, 6, 7, 8, 9]
  },

  onLoad(options) {
    const mine = options && (options.mine === '1' || options.mine === 1 || options.mine === 'true')
    if (mine) this.setData({ mineOnly: true })
    this._jobsVisible = true
    this.unsubscribe = jobs.subscribe((list) => this.onJobs(list))
  },

  onJobs(list) {
    if (!this._jobsVisible) {
      this._pendingJobs = list
      return
    }
    const activeCount = (list || []).filter(jobs.isActive).length
    if (activeCount !== this.data.activeCount) this.setData({ activeCount })
  },

  onShow() {
    this._jobsVisible = true
    if (this._pendingJobs) {
      const pending = this._pendingJobs
      this._pendingJobs = null
      this.onJobs(pending)
    }
    showInterstitialAd()
    const g = app.globalData
    const wantMine = !!g.galleryMineOnly
    g.galleryMineOnly = false
    if (wantMine && !this.data.mineOnly) {
      this.setData({ mineOnly: true })
      this.reload()
      return
    }
    // tab 页常驻：分享/撤下后或数据过期才重新拉取
    if (!this._loadedAt || g.galleryDirty || Date.now() - this._loadedAt > STALE_MS) this.reload()
  },

  onHide() {
    this._jobsVisible = false
  },

  onUnload() {
    if (this.unsubscribe) this.unsubscribe()
  },

  onShareAppMessage: share.onShareAppMessage,
  onShareTimeline: share.onShareTimeline,

  onAll() {
    if (!this.data.mineOnly) return
    this.setData({ mineOnly: false })
    this.reload()
  },

  onMine() {
    if (this.data.mineOnly) return
    this.setData({ mineOnly: true })
    this.reload()
  },

  onSort(e) {
    const sort = e.currentTarget.dataset.sort
    if (!sort || sort === this.data.sort) return
    this.setData({ sort, mineOnly: false })
    this.reload()
  },

  onSortChip(e) {
    const sort = e.currentTarget.dataset.sort
    if (!sort) return
    if (sort === this.data.sort && !this.data.mineOnly) return
    this.setData({ sort, mineOnly: false })
    this.reload()
  },

  async reload() {
    app.globalData.galleryDirty = false
    this.setData({ loading: true, page: 1, hasMore: true, errorText: '' })
    try {
      await this.fetchPage(1, true)
      this._loadedAt = Date.now()
    } catch (e) {
      this.setData({
        items: [],
        errorText: friendlyCloudError(e, '加载失败')
      })
    }
    this.setData({ loading: false, refreshing: false })
  },

  async fetchPage(page, replace) {
    const data = await api.listGallery(page, 12, {
      mine: this.data.mineOnly,
      sort: this.data.sort
    })
    const incoming = ((data && data.items) || []).map((row) => {
      const item = toItem(row)
      if (this._broken && this._broken[item.id]) item.imagePath = ''
      return item
    })
    const hasMore = incoming.length >= 12
    if (!replace) {
      const start = this.data.items.length
      const patch = { page, hasMore, errorText: '' }
      incoming.forEach((item, index) => {
        patch['items[' + (start + index) + ']'] = item
      })
      this.setData(patch)
      return
    }
    this.setData({
      items: incoming,
      page,
      hasMore,
      errorText: ''
    })
  },

  onRefresh() {
    this.setData({ refreshing: true })
    this.reload()
  },

  async onLoadMore() {
    if (!this.data.hasMore || this.data.loadingMore || this.data.loading) return
    this.setData({ loadingMore: true })
    try {
      await this.fetchPage(this.data.page + 1, false)
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
    }
    this.setData({ loadingMore: false })
  },

  onGoCreate() {
    wx.switchTab({ url: '/pages/index/index' })
  },

  openItem(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    wx.navigateTo({ url: '/pages/gallery-detail/gallery-detail?id=' + id })
  },

  onTileError(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    this._broken = this._broken || {}
    this._broken[id] = true
    const i = this.data.items.findIndex((row) => row.id === id)
    if (i >= 0 && this.data.items[i].imagePath) this.setData({ ['items[' + i + '].imagePath']: '' })
  }
})
