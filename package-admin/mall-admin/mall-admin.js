const api = require('../../utils/api')
const storage = require('../../utils/storage')

function blankForm() {
  return {
    _id: '',
    title: '',
    cost: '',
    days: '7',
    detail: '',
    kind: '',
    contactMessage: '',
    sort: '100',
    enabled: true
  }
}

function formFrom(item) {
  return {
    _id: item._id,
    title: item.title || '',
    cost: String(item.cost || ''),
    days: String(item.days || ''),
    detail: item.detail || '',
    kind: item.kind === 'contact' ? 'contact' : '',
    contactMessage: item.contactMessage || '',
    sort: String(item.sort || 0),
    enabled: item.enabled !== false
  }
}

function goodPayload(item, enabled) {
  return {
    _id: item._id,
    title: item.title,
    cost: item.cost,
    days: item.days,
    detail: item.detail || '',
    kind: item.kind === 'contact' ? 'contact' : '',
    contactMessage: item.contactMessage || '',
    sort: item.sort,
    enabled: enabled !== undefined ? enabled : item.enabled !== false
  }
}

Page({
  data: {
    goods: [],
    form: null,
    saving: false,
    errorText: '',
    openidText: ''
  },

  onShow() {
    this.reload()
  },

  async reload() {
    let openidText = ''
    try {
      const me = await api.getMe()
      if (me) storage.saveUser(me)
      openidText = (me && (me.openid || me.openId)) || ''
    } catch (e) {}
    this.setData({ openidText })
    try {
      const data = await api.listMallGoods()
      this.setData({ goods: (data && data.goods) || [], errorText: '' })
    } catch (e) {
      const message = (e && e.message) || '加载失败'
      this.setData({
        errorText: /未知操作|未部署/.test(message)
          ? '云函数 memes 还是旧版本，请在开发者工具里上传并部署后再打开这一页。'
          : message
      })
    }
  },

  onCreate() {
    this.setData({ form: blankForm() })
  },

  onEdit(e) {
    const id = e.currentTarget.dataset.id
    const item = (this.data.goods || []).find((row) => row._id === id)
    if (!item) return
    this.setData({ form: formFrom(item) })
  },

  onCloseForm() {
    this.setData({ form: null })
  },

  onField(e) {
    const key = e.currentTarget.dataset.field
    this.setData({ ['form.' + key]: e.detail.value })
  },

  onKind(e) {
    this.setData({ 'form.kind': e.currentTarget.dataset.kind || '' })
  },

  onEnabled(e) {
    this.setData({ 'form.enabled': !!e.detail.value })
  },

  async onSave() {
    if (this.data.saving || !this.data.form) return
    const form = this.data.form
    this.setData({ saving: true })
    try {
      const data = await api.saveMallGood({
        _id: form._id,
        title: form.title,
        cost: form.cost,
        days: form.days,
        detail: form.detail,
        kind: form.kind,
        contactMessage: form.contactMessage,
        sort: form.sort,
        enabled: form.enabled
      })
      this.setData({ goods: (data && data.goods) || [], form: null })
      wx.showToast({ title: '已保存', icon: 'success' })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '保存失败', icon: 'none' })
    }
    this.setData({ saving: false })
  },

  onRemove() {
    const form = this.data.form
    if (!form || !form._id || this.data.saving) return
    wx.showModal({
      title: '删除商品',
      content: '删除后商城里不再显示。已经兑换过的会员不受影响。',
      confirmText: '删除',
      success: async (res) => {
        if (!res.confirm) return
        this.setData({ saving: true })
        try {
          const data = await api.removeMallGood(form._id)
          this.setData({ goods: (data && data.goods) || [], form: null })
          wx.showToast({ title: '已删除', icon: 'success' })
        } catch (e) {
          wx.showToast({ title: (e && e.message) || '删除失败', icon: 'none' })
        }
        this.setData({ saving: false })
      }
    })
  }
})
