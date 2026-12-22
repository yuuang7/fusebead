const api = require('../../utils/api')
const env = require('../../config/env')
const imagePrep = require('../../utils/imagePrep')
const privacy = require('../../utils/privacy')

function blankForm() {
  return {
    _id: '',
    title: '',
    body: '',
    image: '',
    imageLocal: '',
    published: false
  }
}

function formFrom(item) {
  return {
    _id: item._id,
    title: item.title || '',
    body: item.body || '',
    image: item.image || '',
    imageLocal: '',
    published: item.published === true
  }
}

function formatNoticeDate(ts) {
  const n = Number(ts) || 0
  if (!n) return ''
  const d = new Date(n)
  return d.getMonth() + 1 + '月' + d.getDate() + '日'
}

function decorateNotices(rows) {
  return (rows || []).map((item) =>
    Object.assign({}, item, { dateText: formatNoticeDate(item.updatedAt) })
  )
}

function uploadNoticeImage(filePath) {
  return imagePrep.prepareForUpload(filePath).then((uploadPath) => {
    const ext = /\.png$/i.test(uploadPath) ? '.png' : '.jpg'
    const cloudPath = 'notices/' + Date.now() + '-' + Math.random().toString(16).slice(2) + ext
    return imagePrep.uploadLocal(cloudPath, uploadPath)
  })
}

Page({
  data: {
    notices: [],
    form: null,
    saving: false,
    errorText: ''
  },

  onShow() {
    this.reload()
  },

  async reload() {
    try {
      const data = await api.listAnnouncements()
      this.setData({ notices: decorateNotices((data && data.notices) || []), errorText: '' })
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
    const item = (this.data.notices || []).find((row) => row._id === id)
    if (!item) return
    this.setData({ form: formFrom(item) })
  },

  async onTogglePublished(e) {
    if (this.data.saving || this.data.form) return
    const id = e.currentTarget.dataset.id
    const item = (this.data.notices || []).find((row) => row._id === id)
    if (!item) return
    const next = !item.published
    if (next && !item.body && !item.image) {
      wx.showToast({ title: '先填写内容或上传图片', icon: 'none' })
      this.setData({ form: formFrom(item) })
      return
    }
    this.setData({ saving: true })
    try {
      const data = await api.saveAnnouncement({
        _id: item._id,
        title: item.title,
        body: item.body,
        image: item.image,
        published: next
      })
      this.setData({
        notices: decorateNotices((data && data.notices) || []),
        errorText: ''
      })
      wx.showToast({ title: next ? '已发布' : '已下线', icon: 'success' })
    } catch (err) {
      wx.showToast({ title: (err && err.message) || '操作失败', icon: 'none' })
    }
    this.setData({ saving: false })
  },

  onCloseForm() {
    this.setData({ form: null })
  },

  onField(e) {
    const field = e.currentTarget.dataset.field
    const form = Object.assign({}, this.data.form)
    form[field] = e.detail.value
    this.setData({ form })
  },

  onPublished(e) {
    const form = Object.assign({}, this.data.form)
    form.published = !!(e.detail && e.detail.value)
    this.setData({ form })
  },

  async onChooseImage() {
    if (this.data.saving) return
    const allowed = await privacy.ensure()
    if (!allowed) return
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0]
        if (!file || !file.tempFilePath) return
        if (file.size > env.maxUploadBytes) {
          wx.showToast({ title: '图片不能超过 ' + env.maxUploadMb + 'MB', icon: 'none' })
          return
        }
        const form = Object.assign({}, this.data.form, { imageLocal: file.tempFilePath })
        this.setData({ form })
      },
      fail: (err) => {
        const msg = (err && err.errMsg) || ''
        if (/cancel/i.test(msg)) return
        if (privacy.isPrivacyDeny(err)) {
          privacy.ensure()
          return
        }
        if (privacy.isScopeDeny(err)) {
          privacy.openSettingModal('需要相册或相机权限', '选图需要允许访问相册或相机。')
          return
        }
        wx.showToast({ title: '无法打开相册', icon: 'none' })
      }
    })
  },

  onClearImage() {
    if (this.data.saving || !this.data.form) return
    const form = Object.assign({}, this.data.form, { image: '', imageLocal: '' })
    this.setData({ form })
  },

  onPreviewFormImage() {
    const form = this.data.form
    const src = form && (form.imageLocal || form.image)
    if (!src) return
    wx.previewImage({ current: src, urls: [src] })
  },

  async onSave() {
    if (this.data.saving || !this.data.form) return
    this.setData({ saving: true })
    try {
      const form = Object.assign({}, this.data.form)
      if (form.imageLocal) form.image = await uploadNoticeImage(form.imageLocal)
      const data = await api.saveAnnouncement({
        _id: form._id,
        title: form.title,
        body: form.body,
        image: form.image,
        published: form.published
      })
      this.setData({
        notices: decorateNotices((data && data.notices) || []),
        form: null,
        errorText: ''
      })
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
      title: '删除公告',
      content: '删除后创作页不再显示这条公告。',
      confirmText: '删除',
      success: async (res) => {
        if (!res.confirm) return
        this.setData({ saving: true })
        try {
          const data = await api.removeAnnouncement(form._id)
          this.setData({
            notices: decorateNotices((data && data.notices) || []),
            form: null,
            errorText: ''
          })
          wx.showToast({ title: '已删除', icon: 'success' })
        } catch (e) {
          wx.showToast({ title: (e && e.message) || '删除失败', icon: 'none' })
        }
        this.setData({ saving: false })
      }
    })
  }
})
