const env = require('../../config/env')
const api = require('../../utils/api')
const auth = require('../../utils/auth')
const jobs = require('../../utils/jobs')
const storage = require('../../utils/storage')
const share = require('../../utils/share')
const invite = require('../../utils/invite')
const profile = require('../../utils/profile')
const privacy = require('../../utils/privacy')
const beadLibrary = require('../../utils/beadLibrary')

function pickOpenid(user) {
  if (!user || typeof user !== 'object') return ''
  const direct = String(user.openid || user.openId || user._openid || '').trim()
  if (direct) return direct
  try {
    const packed = JSON.stringify(user)
    const found = packed.match(/o[A-Za-z0-9_-]{27}/)
    return found ? found[0] : ''
  } catch (e) {
    return ''
  }
}

function viewerIsAdmin(user) {
  const id = pickOpenid(user)
  if (!id) return false
  const list = env.adminOpenids || []
  return list.indexOf(id) >= 0
}

Page({
  data: {
    user: {},
    nicknameInput: '',
    avatarText: '微',
    authorized: false,
    activeCount: 0,
    total: 0,
    inviteCode: '',
    inviteUsed: 0,
    invited: false,
    canFillInvite: false,
    points: 0,
    reviewAccess: false,
    inviteInput: '',
    inviteBusy: false,
    mallAdmin: false,
    member: false,
    memberLine: '未开通会员',
    ownedCount: 0,
    versionText: '',
    showInvite: false
  },

  onLoad() {
    // 任务数量直接取本地任务表（restore 已同步过），不必再为总数单独跑一次云函数
    this._jobsVisible = true
    this.unsubscribe = jobs.subscribe((list) => this.onJobs(list))
    let versionText = '开发版'
    try {
      const info = wx.getAccountInfoSync()
      versionText = (info.miniProgram && info.miniProgram.version) || versionText
    } catch (e) {}
    this.setData({ versionText })
  },

  onJobs(list) {
    if (!this._jobsVisible) {
      this._pendingJobs = list
      return
    }
    const activeCount = list.filter(jobs.isActive).length
    const total = jobs.retainedCount()
    if (activeCount === this.data.activeCount && total === this.data.total) return
    this.setData({ activeCount, total })
  },

  onShow() {
    this._jobsVisible = true
    if (this._pendingJobs) {
      const pending = this._pendingJobs
      this._pendingJobs = null
      this.onJobs(pending)
    }
    const app = getApp()
    if (app.globalData && app.globalData.openInviteOnMine) {
      app.globalData.openInviteOnMine = false
      this.setData({ showInvite: true })
    }
    this.refresh()
  },

  onHide() {
    this._jobsVisible = false
  },

  onUnload() {
    if (this.unsubscribe) this.unsubscribe()
  },

  onShareAppMessage() {
    const code = this.data.inviteCode
    const message = share.onShareAppMessage()
    if (!code) return message
    return {
      title: '我的拼豆邀请码 ' + code,
      path: '/pages/index/index?from=share&code=' + code,
      imageUrl: share.COVER
    }
  },

  onShareTimeline() {
    const code = this.data.inviteCode
    const message = share.onShareTimeline()
    if (!code) return message
    return {
      title: message.title,
      imageUrl: message.imageUrl,
      query: 'from=share&code=' + code
    }
  },

  async refresh() {
    const user = this.mergeUser(storage.getUser() || getApp().globalData.user || {})
    this.applyUser(user)
    if (viewerIsAdmin(user)) this.setData({ mallAdmin: true })
    try {
      const me = await api.getMe()
      storage.saveUser(me)
      const nextUser = this.mergeUser(me)
      this.applyUser(nextUser)
      console.log('[拼豆] 真实 openid =', pickOpenid(me) || '(登录结果里没有)', me)
      this.setData({ mallAdmin: viewerIsAdmin(me) || viewerIsAdmin(nextUser) || this.data.mallAdmin })
    } catch (e) {
      console.warn(e)
    }
    await this.refreshInvite()
  },

  async refreshInvite() {
    try {
      const status = await invite.load()
      const pending = invite.pendingCode()
      const serverOpenid = status && status.openid
      if (serverOpenid) console.log('[拼豆] 云函数 openid =', serverOpenid)
      const owned = beadLibrary.applyToCatalog('mard-221')
      this.setData({
        inviteCode: status.code || '',
        inviteUsed: status.used || 0,
        invited: !!(status && status.invited),
        canFillInvite: !!(status && status.canFillInvite),
        points: status.points || 0,
        member: !!(status && status.member),
        memberLine: status && status.member ? '会员已开通' : '未开通会员',
        ownedCount: owned.ownedCount || 0,
        reviewAccess: !!(status && status.reviewAccess),
        mallAdmin: !!(status && status.admin) || viewerIsAdmin({ openid: serverOpenid }) || viewerIsAdmin(storage.getUser()) || viewerIsAdmin(this.data.user),
        inviteInput: this.data.inviteInput || pending
      })
    } catch (e) {
      console.warn(e)
      this.setData({ mallAdmin: viewerIsAdmin(storage.getUser()) || viewerIsAdmin(this.data.user) })
    }
  },

  onInviteInput(e) {
    this.setData({ inviteInput: invite.normalize(e.detail && e.detail.value) })
  },

  async onRedeemInvite() {
    if (this.data.inviteBusy || !this.data.canFillInvite) return
    const code = invite.normalize(this.data.inviteInput)
    if (!code) {
      wx.showToast({ title: '请填写邀请码', icon: 'none' })
      return
    }
    this.setData({ inviteBusy: true })
    try {
      const status = await api.redeemInvite(code)
      invite.clearPending()
      this.setData({
        inviteCode: status.code || '',
        inviteUsed: status.used || 0,
        invited: true,
        points: status.points || 0,
        reviewAccess: !!(status && status.reviewAccess),
        inviteInput: ''
      })
      wx.showToast({ title: '已记上，对方获得 2 积分', icon: 'success' })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '兑换失败', icon: 'none' })
    }
    this.setData({ inviteBusy: false })
  },

  onCopyInvite() {
    if (!this.data.inviteCode) return
    wx.setClipboardData({ data: this.data.inviteCode })
  },

  onRegenerateInvite() {
    if (this.data.inviteBusy) return
    wx.showModal({
      title: '重新生成邀请码',
      content: '旧邀请码会立即失效。已经开通的人不受影响。已邀请人数会继续累计。',
      confirmText: '重新生成',
      success: async (res) => {
        if (!res.confirm) return
        this.setData({ inviteBusy: true })
        try {
          const status = await api.regenerateInvite()
          this.setData({
            inviteCode: status.code || '',
            inviteUsed: status.used || this.data.inviteUsed || 0
          })
          wx.showToast({ title: '已生成新邀请码', icon: 'success' })
        } catch (e) {
          wx.showToast({ title: (e && e.message) || '生成失败', icon: 'none' })
        }
        this.setData({ inviteBusy: false })
      }
    })
  },

  mergeUser(user) {
    const profile = storage.getProfile() || {}
    const merged = Object.assign({}, user || {}, profile)
    const openid = pickOpenid(user)
    if (openid) merged.openid = openid
    return merged
  },

  applyUser(user) {
    const next = user || {}
    const name = String(next.nickname || '').trim()
    const visibleName = profile.isPlaceholderName(name) ? '' : name
    this._savedNickname = visibleName
    this.setData({
      user: next,
      nicknameInput: visibleName,
      avatarText: visibleName ? visibleName.slice(0, 1) : '微',
      authorized: !!(visibleName && next.avatarUrl)
    })
  },

  persistProfile(patch) {
    const profile = Object.assign({}, storage.getProfile() || {}, patch)
    storage.saveProfile(profile)
    this.applyUser(this.mergeUser(storage.getUser() || {}))
  },

  async onAuthorizeProfile() {
    const allowed = await privacy.ensure()
    if (!allowed) return
    this.explainProfileTap()
  },

  explainProfileTap() {
    wx.showModal({
      title: '填写头像和昵称',
      content: '点左侧头像，选择微信头像；再点昵称，在键盘上方点「用微信昵称」。',
      showCancel: false
    })
  },

  onChooseAvatar(e) {
    const url = e.detail && e.detail.avatarUrl
    if (!url) {
      wx.showToast({ title: '未选择头像', icon: 'none' })
      return
    }
    this.persistProfile({ avatarUrl: url })
    wx.showToast({ title: '头像已更新', icon: 'success' })
  },

  async onNicknameBlur(e) {
    const nickname = String((e.detail && e.detail.value) || '').trim()
    if (!nickname || nickname === this._savedNickname || profile.isPlaceholderName(nickname)) return
    try {
      await api.secCheckMsg(nickname, 1)
      this.persistProfile({ nickname })
    } catch (err) {
      wx.showToast({ title: (err && err.message) || '昵称未通过检测', icon: 'none' })
    }
  },

  onOpenGalleryMine() {
    getApp().globalData.galleryMineOnly = true
    wx.switchTab({ url: '/pages/gallery/gallery' })
  },

  onOpenPointsMall() {
    wx.navigateTo({ url: '/pages/points-mall/points-mall' })
  },

  onOpenMallAdmin() {
    wx.navigateTo({ url: '/package-admin/mall-admin/mall-admin' })
  },

  onOpenNoticeAdmin() {
    wx.navigateTo({ url: '/package-admin/notice-admin/notice-admin' })
  },

  onOpenFeedback() {
    wx.navigateTo({ url: '/pages/feedback/feedback' })
  },

  onToggleInvite() {
    this.setData({ showInvite: !this.data.showInvite })
  },

  onAbout() {
    wx.showModal({
      title: '拼豆图纸吖',
      content: '把照片变成带色号的拼豆施工图。\n当前版本：' + (this.data.versionText || '—'),
      showCancel: false,
      confirmText: '知道了'
    })
  },

  onOpenBeadLibrary() {
    wx.navigateTo({ url: '/pages/bead-library/bead-library' })
  },

  onOpenHistory() {
    wx.switchTab({ url: '/pages/history/history' })
  },

  async onRelogin() {
    wx.showLoading({ title: '登录中', mask: true })
    try {
      const user = await auth.relogin()
      this.applyUser(this.mergeUser(user))
      await jobs.restore()
      wx.hideLoading()
      wx.showToast({ title: '登录成功', icon: 'success' })
    } catch (e) {
      wx.hideLoading()
      wx.showToast({ title: (e && e.message) || '登录失败', icon: 'none' })
    }
  }
})
