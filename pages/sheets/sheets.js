const jobs = require('../../utils/jobs')
const share = require('../../utils/share')
const pixnote = require('../../utils/pixnoteCatalog')
const preview = require('../../utils/pixnotePreview')
const { showInterstitialAd } = require('../../utils/interstitial-ad')

const PAGE_SIZE = 24

function tileOf(item) {
  return {
    id: item.id,
    category: item.category,
    sizeText: item.w + '×' + item.h,
    nickname: item.name
  }
}

Page({
  data: {
    items: [],
    hasMore: true,
    loading: true,
    refreshing: false,
    activeCount: 0,
    emptyDots: [1, 2, 3, 4, 5, 6],
    genres: [{ id: '', label: '全部' }].concat(pixnote.GENRES),
    genre: 'kawaii',
    query: '',
    emptyTitle: '',
    emptySub: ''
  },

  onLoad() {
    this._jobsVisible = true
    this.unsubscribe = jobs.subscribe((list) => this.onJobs(list))
    this.showList(true)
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
  },

  onHide() {
    this._jobsVisible = false
  },

  onUnload() {
    if (this.unsubscribe) this.unsubscribe()
  },

  onShareAppMessage: share.onShareAppMessage,
  onShareTimeline: share.onShareTimeline,

  onGenre(e) {
    const id = e.currentTarget.dataset.id || ''
    if (id === this.data.genre) return
    this.setData({ genre: id }, () => this.showList(true))
  },

  onQuery(e) {
    this.setData({ query: (e.detail && e.detail.value) || '' }, () => this.showList(true))
  },

  showList(reset) {
    const genre = this.data.genre
    const query = String(this.data.query || '').trim().toLowerCase()
    const all = []
    const shapes = pixnote.SHAPES
    for (let i = 0; i < shapes.length; i++) {
      const item = shapes[i]
      if (genre && item.genre !== genre) continue
      if (query) {
        const name = String(item.name || '').toLowerCase()
        if (name.indexOf(query) < 0 && item.id.indexOf(query) < 0) continue
      }
      all.push(item)
    }
    this._all = all
    const shown = reset ? Math.min(PAGE_SIZE, all.length) : Math.min(this._shown || PAGE_SIZE, all.length)
    this._shown = shown
    const emptyTitle = query
      ? '没有这个名字'
      : genre
        ? '这个分类下暂时没有素材'
        : '暂时没有可展示的素材'
    const emptySub = query
      ? '换个英文词试试，或清空搜索'
      : '试试其他分类，或切到「全部」'
    this.setData({
      items: all.slice(0, shown).map(tileOf),
      hasMore: shown < all.length,
      loading: false,
      refreshing: false,
      emptyTitle,
      emptySub
    }, () => this.paintTiles())
  },

  paintTiles() {
    wx.nextTick(() => {
      wx.createSelectorQuery()
        .in(this)
        .selectAll('.tile-canvas')
        .fields({ node: true, dataset: true, size: true })
        .exec((res) => {
          const nodes = (res && res[0]) || []
          nodes.forEach((el) => {
            const id = el && el.dataset && el.dataset.id
            if (!el || !el.node || !id) return
            preview.drawCell(el.node, id, el.width || 72)
          })
        })
    })
  },

  onRefresh() {
    this.setData({ refreshing: true })
    this.showList(true)
  },

  onLoadMore() {
    if (this._loadingMore || !this._all || this._shown >= this._all.length) return
    this._loadingMore = true
    const start = this._shown
    this._shown = Math.min(this._all.length, start + PAGE_SIZE)
    const extra = this._all.slice(start, this._shown).map(tileOf)
    const patch = { hasMore: this._shown < this._all.length }
    extra.forEach((item, index) => {
      patch['items[' + (start + index) + ']'] = item
    })
    this.setData(patch, () => {
      this._loadingMore = false
      this.paintTiles()
    })
  },

  openItem(e) {
    const id = e.currentTarget.dataset.id
    const category = e.currentTarget.dataset.category
    if (!id || !category) return
    wx.navigateTo({ url: '/package-studio/pixnote/pixnote?id=' + id + '&category=' + category })
  }
})