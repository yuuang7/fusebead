const api = require('../../utils/api')
const invite = require('../../utils/invite')
const membership = require('../../utils/membership')

function presentGoods(list) {
  return (list || []).map((item) => {
    if (item.kind !== 'contact') return item
    return Object.assign({}, item, {
      contactMessage: item.contactMessage || item.title
    })
  })
}

Page({
  data: {
    points: 0,
    member: false,
    memberText: '',
    goods: [],
    busyId: ''
  },

  onShow() {
    this.refresh()
  },

  async refresh() {
    try {
      const status = await invite.load()
      const until = status && status.memberUntil
      this.setData({
        points: (status && status.points) || 0,
        member: !!(status && status.member),
        memberText: status && status.member ? '会员至 ' + membership.untilText(until) : '还不是会员',
        goods: presentGoods(status && status.goods)
      })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '加载失败', icon: 'none' })
    }
  },

  onLockedContact(e) {
    if (this._contacting) return
    const cost = Number(e.currentTarget.dataset.cost) || 0
    const id = e.currentTarget.dataset.id
    if (this.data.points < cost) {
      wx.showToast({ title: '积分不够', icon: 'none' })
      return
    }
    this._contacting = true
    api.recordMallRedeem(id).then((status) => {
      this.setData({
        points: status && status.points != null ? status.points : Math.max(0, this.data.points - cost),
        goods: status && status.goods ? presentGoods(status.goods) : this.data.goods
      })
      wx.showToast({ title: '已扣除 ' + cost + ' 积分', icon: 'none' })
    }).catch((err) => {
      wx.showToast({ title: (err && err.message) || '兑换失败', icon: 'none' })
    }).then(() => {
      this._contacting = false
    })
  },

  onRedeem(e) {
    const id = e.currentTarget.dataset.id
    const goods = (this.data.goods || []).find((item) => item.id === id)
    if (!goods || goods.kind === 'contact' || this.data.busyId) return
    if (this.data.points < goods.cost) {
      wx.showToast({ title: '积分不够', icon: 'none' })
      return
    }
    const extra = '已有会员会从到期日往后加。'
    wx.showModal({
      title: '兑换' + goods.title,
      content: '花费 ' + goods.cost + ' 积分。' + goods.detail + '。' + extra,
      confirmText: '兑换',
      success: (res) => {
        if (res.confirm) this.redeem(goods)
      }
    })
  },

  async redeem(goods) {
    this.setData({ busyId: goods.id })
    try {
      const status = await api.redeemMall(goods.id)
      membership.remember(status)
      const until = status && status.memberUntil
      this.setData({
        points: (status && status.points) || 0,
        member: !!(status && status.member),
        memberText: status && status.member ? '会员至 ' + membership.untilText(until) : '还不是会员',
        goods: status && status.goods ? presentGoods(status.goods) : this.data.goods
      })
      wx.showToast({ title: '已兑换', icon: 'success' })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '兑换失败', icon: 'none' })
    }
    this.setData({ busyId: '' })
  }
})
