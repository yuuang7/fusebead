const env = require('./config/env')
const auth = require('./utils/auth')
const jobs = require('./utils/jobs')
const api = require('./utils/api')

const META_CACHE_KEY = 'bead_meta_v1'

function applyUpstreamPollLimits(meta) {
  if (!meta || typeof meta !== 'object') return
  const taskSec = Number(meta.task_ttl_sec) || 300
  env.jobWaitMaxMs = Math.max(120000, taskSec * 1000 + 60000)
  env.pollMaxAttempts = Math.max(40, Math.ceil((taskSec * 1000) / env.pollIntervalMs) + 6)
}

App({
  applyUpstreamPollLimits,

  globalData: {
    user: null,
    ready: false,
    launchedAt: 0,
    privacyResolve: null
  },

  onLaunch() {
    this.globalData.launchedAt = Date.now()
    if (wx.onNeedPrivacyAuthorization) {
      wx.onNeedPrivacyAuthorization((resolve) => {
        this.globalData.privacyResolve = resolve
        const privacy = require('./utils/privacy')
        const view = privacy.currentView()
        if (view && typeof view.reveal === 'function') view.reveal()
        else setTimeout(() => {
          const later = privacy.currentView()
          if (later && typeof later.reveal === 'function') later.reveal()
        }, 60)
      })
    }
    if (!wx.cloud) {
      wx.showToast({ title: '请升级微信基础库', icon: 'none' })
      return
    }
    wx.cloud.init({
      env: env.cloudEnv,
      traceUser: true
    })
    this.boot()
  },

  /** 本地缓存的 meta，首屏直接用它渲染，避免等云函数 */
  cachedMeta() {
    try {
      const m = wx.getStorageSync(META_CACHE_KEY)
      return m && typeof m === 'object' ? m : null
    } catch (e) {
      return null
    }
  },

  /** 同一次启动内只请求一次 meta；失败后允许重试 */
  loadMeta() {
    if (!this._metaP) {
      this._metaP = api.fuseBeadMeta().then(
        (meta) => {
          applyUpstreamPollLimits(meta)
          try {
            wx.setStorageSync(META_CACHE_KEY, meta)
          } catch (e) {}
          return meta
        },
        (e) => {
          this._metaP = null
          throw e
        }
      )
    }
    return this._metaP
  },

  async boot() {
    applyUpstreamPollLimits(this.cachedMeta())
    // meta 不阻塞 ready：登录与任务恢复完成即可进入页面
    this.loadMeta().catch((e) => {
      console.warn('读取拼豆 meta 失败，使用默认轮询上限', e)
    })
    const loginP = auth
      .ensureLogin()
      .then((user) => {
        this.globalData.user = user
      })
      .catch((e) => {
        console.error('登录失败', e)
        wx.showToast({ title: (e && e.message) || '登录失败', icon: 'none', duration: 2500 })
      })
    const restoreP = jobs.restore().catch((e) => {
      console.warn('恢复任务列表失败（可忽略）', e)
    })
    await Promise.all([loginP, restoreP])
    this.globalData.ready = true
    const waiters = this._readyWaiters || []
    this._readyWaiters = []
    waiters.forEach((fn) => fn())
    setTimeout(() => {
      try {
        require('./utils/saveCredits').preloadRewardedAd()
      } catch (e) {}
    }, 1200)
  },

  whenReady() {
    if (this.globalData.ready) return Promise.resolve()
    return new Promise((resolve) => {
      this._readyWaiters = this._readyWaiters || []
      this._readyWaiters.push(resolve)
    })
  },

  onShow() {
    if (!this.globalData.ready) return
    try {
      jobs.refreshActiveFromCloud()
    } catch (e) {}
  }
})
