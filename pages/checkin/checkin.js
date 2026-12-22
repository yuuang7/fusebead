const api = require('../../utils/api')
const jobs = require('../../utils/jobs')
const invite = require('../../utils/invite')
const saveCredits = require('../../utils/saveCredits')
const { isReviewEnv } = require('../../utils/reviewAccess')

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

function pad(n) {
  return n < 10 ? '0' + n : '' + n
}

function chinaToday() {
  const t = new Date(Date.now() + 8 * 60 * 60 * 1000)
  const year = t.getUTCFullYear()
  const month = t.getUTCMonth() + 1
  const date = t.getUTCDate()
  return { year: year, month: month, key: year + '-' + pad(month) + '-' + pad(date) }
}

function monthCells(year, month, signed, todayKey) {
  const first = new Date(year, month - 1, 1)
  const lead = (first.getDay() + 6) % 7
  const count = new Date(year, month, 0).getDate()
  const cells = []
  for (let i = 0; i < lead; i++) cells.push({ empty: true, key: 'e' + i })
  let signedCount = 0
  for (let day = 1; day <= count; day++) {
    const key = year + '-' + pad(month) + '-' + pad(day)
    const isSigned = !!signed[key]
    const future = key > todayKey
    if (isSigned) signedCount++
    cells.push({
      empty: false,
      key: key,
      day: day,
      signed: isSigned,
      today: key === todayKey,
      future: future,
      missed: !isSigned && !future && key < todayKey
    })
  }
  return { cells: cells, signedCount: signedCount }
}

function computeStreak(signed, todayKey) {
  const set = signed || {}
  let streak = 0
  const parts = todayKey.split('-').map(Number)
  const d = new Date(parts[0], parts[1] - 1, parts[2])
  if (!set[todayKey]) d.setDate(d.getDate() - 1)
  for (let i = 0; i < 400; i++) {
    const key = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
    if (!set[key]) break
    streak++
    d.setDate(d.getDate() - 1)
  }
  return streak
}

Page({
  data: {
    points: 0,
    checkedIn: false,
    busy: false,
    activeCount: 0,
    weekdays: WEEKDAYS,
    year: 0,
    month: 0,
    monthTitle: '',
    cells: [],
    monthSigned: 0,
    canNext: false,
    grantingAd: false,
    streakDays: 0,
    adEnvHint: ''
  },

  onLoad() {
    const today = chinaToday()
    this._signed = {}
    this._today = today.key
    this._jobsVisible = true
    this.unsubscribe = jobs.subscribe((list) => this.onJobs(list))
    this.showMonth(today.year, today.month)
  },

  onJobs(list) {
    if (!this._jobsVisible) {
      this._pendingJobs = list
      return
    }
    const activeCount = (list || []).filter(jobs.isActive).length
    if (activeCount !== this.data.activeCount) this.setData({ activeCount })
  },

  onHide() {
    this._jobsVisible = false
  },

  onUnload() {
    if (this.unsubscribe) this.unsubscribe()
  },

  onShow() {
    this._jobsVisible = true
    if (this._pendingJobs) {
      const pending = this._pendingJobs
      this._pendingJobs = null
      this.onJobs(pending)
    }
    saveCredits.preloadRewardedAd()
    this.reload()
  },

  showMonth(year, month) {
    const today = chinaToday()
    const built = monthCells(year, month, this._signed || {}, today.key)
    const canNext = year < today.year || (year === today.year && month < today.month)
    this.setData({
      year: year,
      month: month,
      monthTitle: year + '年' + month + '月',
      cells: built.cells,
      monthSigned: built.signedCount,
      canNext: canNext
    })
  },

  applyStatus(status) {
    const signed = {}
    const days = (status && status.checkInDays) || []
    for (let i = 0; i < days.length; i++) signed[days[i]] = true
    const today = chinaToday()
    if (status && status.checkedIn) signed[today.key] = true
    this._signed = signed
    this._today = today.key
    this.setData({
      points: (status && status.points) || 0,
      checkedIn: !!(status && status.checkedIn) || !!signed[today.key],
      streakDays: computeStreak(signed, today.key),
      adEnvHint: isReviewEnv() ? '开发版/体验版常无广告，正式版或真机预览更稳定' : ''
    })
    this.showMonth(this.data.year || today.year, this.data.month || today.month)
  },

  async reload() {
    try {
      this.applyStatus(await invite.load())
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
    }
  },

  onPrevMonth() {
    let year = this.data.year
    let month = this.data.month - 1
    if (month < 1) {
      month = 12
      year -= 1
    }
    this.showMonth(year, month)
  },

  onNextMonth() {
    if (!this.data.canNext) return
    let year = this.data.year
    let month = this.data.month + 1
    if (month > 12) {
      month = 1
      year += 1
    }
    this.showMonth(year, month)
  },

  async onCheckIn() {
    if (this.data.checkedIn || this.data.busy) return
    this.setData({ busy: true })
    try {
      const status = await api.checkIn()
      this.applyStatus(status)
      wx.showToast({ title: '签到成功，+1 积分', icon: 'success' })
    } catch (e) {
      const msg = (e && e.message) || '签到失败'
      if (msg.indexOf('已经签到') >= 0) this.setData({ checkedIn: true })
      wx.showToast({ title: msg, icon: 'none' })
    }
    this.setData({ busy: false })
  },

  async onWatchAd() {
    if (this._grantingAd) return
    this._grantingAd = true
    this.setData({ grantingAd: true })
    try {
      const status = await saveCredits.watchForCredit()
      this.applyStatus(status)
      wx.showToast({ title: '积分 +1，当前 ' + saveCredits.pointsOf(status), icon: 'none' })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '需看完广告才能获得积分', icon: 'none' })
    }
    this._grantingAd = false
    this.setData({ grantingAd: false })
  },

  onGoInvite() {
    const app = getApp()
    app.globalData.openInviteOnMine = true
    wx.switchTab({ url: '/pages/mine/mine' })
  }
})
