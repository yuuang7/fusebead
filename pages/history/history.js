const env = require('../../config/env')
const api = require('../../utils/api')
const jobs = require('../../utils/jobs')
const format = require('../../utils/format')
const share = require('../../utils/share')
const { friendlyCloudError } = require('../../utils/cloudErrors')
const { cardTitle, jobGridLine } = require('../../utils/jobCard')
const { beadSpecShort } = require('../../utils/beadSpec')
const { showInterstitialAd } = require('../../utils/interstitial-ad')

const STALE_MS = 60000

function directImage(url) {
  return url && String(url).indexOf('cloud://') === 0 ? url : ''
}


function statusNote(job) {
  if (job.status === 'succeeded') return '仅云端保留'
  if (job.status === 'failed') return '生成失败'
  if (job.status === 'cancelled') return '已取消'
  if (jobs.isActive(job)) return '生成中'
  return format.progressText(job)
}

function toItem(job) {
  const localPath = job._local && (job._local.previewPath || job._local.filePath)
  const result = job.result || {}
  const caption = job.caption || (job.result && job.result.caption) || ''
  const sizeLine = jobGridLine(job, caption)
  return {
    id: job.id,
    status: job.status,
    statusText: format.progressText(job),
    statusClass: format.statusClass(job.status),
    statusNote: statusNote(job),
    kindText: '拼豆图',
    caption,
    titleText: cardTitle(caption),
    metaLine: [sizeLine, beadSpecShort(job)].filter(Boolean).join(' · '),
    timeText: format.shareTime(jobs.jobTimeMs(job)),
    downloadUrl: result.download_url || '',
    imagePath: directImage(result.thumb_url) || localPath || '',
    createdAt: jobs.jobTimeMs(job)
  }
}

function byNewest(a, b) {
  return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0) || String(b.id).localeCompare(String(a.id))
}

function jobsSignature(list) {
  return (list || [])
    .map((j) => j.id + ':' + j.status)
    .sort()
    .join(',')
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
    activeCount: 0,
    retentionMax: env.jobRetentionMax || 50,
    emptyDots: [1, 2, 3, 4, 5, 6, 7, 8, 9]
  },

  onLoad() {
    this._jobsVisible = true
    this.unsubscribe = jobs.subscribe((list) => this.onJobs(list))
  },

  onJobs(list) {
    if (!this._jobsVisible) {
      this._pendingJobs = list
      return
    }
    const activeCount = list.filter(jobs.isActive).length
    if (activeCount !== this.data.activeCount) this.setData({ activeCount })
    const sig = jobsSignature(list)
    if (sig !== this._jobsSig) {
      this._jobsSig = sig
      this._dirty = true
    }
    this.mergeLiveStatus(list)
  },

  onShow() {
    this._jobsVisible = true
    if (this._pendingJobs) {
      const pending = this._pendingJobs
      this._pendingJobs = null
      this.onJobs(pending)
    }
    showInterstitialAd()
    // tab 页常驻：仅在任务集合变化或数据过期时重新拉取
    if (!this._loadedAt || this._dirty || Date.now() - this._loadedAt > STALE_MS) this.reload()
  },

  onHide() {
    this._jobsVisible = false
  },

  onUnload() {
    if (this.unsubscribe) this.unsubscribe()
  },

  onShareAppMessage: share.onShareAppMessage,
  onShareTimeline: share.onShareTimeline,

  mergeLiveStatus(list) {
    if (!this.data.items.length) return
    const map = {}
    ;(list || []).forEach((job) => {
      map[job.id] = job
    })
    const patch = {}
    this.data.items.forEach((item, i) => {
      const live = map[item.id]
      if (!live) return
      const next = toItem(live)
      if (!directImage(live.result && live.result.thumb_url)) next.imagePath = item.imagePath || next.imagePath
      if (this._broken && this._broken[item.id]) next.imagePath = ''
      Object.keys(next).forEach((k) => {
        if (next[k] !== item[k]) patch['items[' + i + '].' + k] = next[k]
      })
    })
    if (!Object.keys(patch).length) return
    this.setData(patch)
  },

  cachedItems() {
    return (jobs.listAll() || [])
      .filter((job) => job && job.id)
      .map((job) => {
        const item = toItem(job)
        if (this._broken && this._broken[item.id]) item.imagePath = ''
        return item
      })
      .sort(byNewest)
  },

  async reload() {
    const token = (this._reloadToken || 0) + 1
    this._reloadToken = token
    this._dirty = false
    this.setData({ loading: true, page: 1, hasMore: true, errorText: '' })
    try {
      await this.fetchPage(1, true, token)
      if (token !== this._reloadToken) return
      this._loadedAt = Date.now()
    } catch (e) {
      if (token !== this._reloadToken) return
      const items = this.cachedItems()
      this.setData({
        items,
        hasMore: false,
        errorText: items.length ? '' : friendlyCloudError(e, '加载失败')
      })
    } finally {
      if (token === this._reloadToken) this.setData({ loading: false, refreshing: false })
    }
  },

  mergeById(cloudItems) {
    const map = {}
    const cloudIds = {}
    ;(cloudItems || []).forEach((item) => {
      if (item && item.id) cloudIds[item.id] = true
    })
    ;(jobs.listAll() || []).forEach((job) => {
      if (!job || !job.id) return
      if (!cloudIds[job.id] && !jobs.isActive(job)) return
      map[job.id] = toItem(job)
    })
    ;(cloudItems || []).forEach((item) => {
      const prev = map[item.id]
      map[item.id] = Object.assign({}, item, prev && prev.imagePath ? { imagePath: prev.imagePath } : {})
    })
    return Object.keys(map)
      .map((id) => map[id])
      .sort(byNewest)
  },

  async fetchPage(page, replace, token) {
    const data = await api.listGenerations(page, 12)
    if (token != null && token !== this._reloadToken) return
    jobs.noteRetainedTotal(data && data.total)
    const incoming = ((data && data.items) || []).map((row) => {
      const item = toItem(row)
      if (this._broken && this._broken[item.id]) item.imagePath = ''
      return item
    })
    const merged = (replace ? this.mergeById(incoming) : this.data.items.concat(incoming)).sort(byNewest)
    this.setData({
      items: merged,
      page,
      hasMore: incoming.length >= 12,
      errorText: '',
      retentionMax: (data && data.retention_max) || this.data.retentionMax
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

  openJob(e) {
    const id = e.currentTarget.dataset.id
    wx.navigateTo({ url: '/pages/result/result?id=' + id })
  },

  onTileError(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    this._broken = this._broken || {}
    this._broken[id] = true
    const i = this.data.items.findIndex((row) => row.id === id)
    if (i >= 0 && this.data.items[i].imagePath) this.setData({ ['items[' + i + '].imagePath']: '' })
  },

  onDelete(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    wx.showModal({
      title: '删除记录',
      content: '删除后无法恢复，确定删除吗？',
      confirmText: '删除',
      success: async (res) => {
        if (!res.confirm) return
        try {
          await jobs.remove(id)
          const items = this.data.items.filter((item) => item.id !== id)
          this.setData({ items })
          wx.showToast({ title: '已删除', icon: 'success' })
        } catch (err) {
          wx.showToast({ title: (err && err.message) || '删除失败', icon: 'none' })
        }
      }
    })
  }
})
