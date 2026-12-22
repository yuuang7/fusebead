const api = require('../../utils/api')
const invite = require('../../utils/invite')

function pad(n) {
  return n < 10 ? '0' + n : '' + n
}

function chinaParts(ms) {
  const t = new Date(Number(ms) + 8 * 60 * 60 * 1000)
  return {
    y: t.getUTCFullYear(),
    m: t.getUTCMonth() + 1,
    d: t.getUTCDate(),
    hm: pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes())
  }
}

function formatWhen(ms) {
  if (!ms) return ''
  const now = chinaParts(Date.now())
  const p = chinaParts(ms)
  if (p.y === now.y && p.m === now.m && p.d === now.d) return '今天 ' + p.hm
  const prev = chinaParts(Date.now() - 24 * 60 * 60 * 1000)
  if (p.y === prev.y && p.m === prev.m && p.d === prev.d) return '昨天 ' + p.hm
  if (p.y === now.y) return p.m + '月' + p.d + '日 ' + p.hm
  return p.y + '年' + p.m + '月' + p.d + '日'
}

function decorate(list) {
  return (list || []).map((item) => {
    const author = item.author || ''
    return {
      id: item.id,
      content: item.content || '',
      author: author,
      initial: author ? author.trim().charAt(0) : '',
      when: formatWhen(item.createdAt)
    }
  })
}

const TYPES = [
  { id: 'pattern', label: '图纸不准' },
  { id: 'points', label: '积分问题' },
  { id: 'save', label: '保存失败' },
  { id: 'other', label: '其他' }
]

Page({
  data: {
    types: TYPES,
    category: 'pattern',
    draft: '',
    count: 0,
    canSend: false,
    sending: false,
    admin: false,
    scope: 'mine',
    suggestions: [],
    errorText: ''
  },

  onCategory(e) {
    const id = e.currentTarget.dataset.id
    if (!id || id === this.data.category) return
    this.setData({ category: id })
  },

  onShow() {
    this.prepare()
  },

  async prepare() {
    let admin = this.data.admin
    try {
      const status = await invite.load()
      admin = !!(status && status.admin)
    } catch (e) {}
    const scope = admin ? this.data.scope : 'mine'
    this.setData({ admin, scope })
    await this.reload(scope)
  },

  async reload(scope) {
    const nextScope = scope || this.data.scope
    try {
      const data = await api.listSuggestions(nextScope)
      this.setData({
        suggestions: decorate(data && data.suggestions),
        errorText: ''
      })
    } catch (e) {
      const message = (e && e.message) || '加载失败'
      this.setData({
        suggestions: [],
        errorText: /未知操作|未部署/.test(message)
          ? '云函数 memes 还是旧版本，请在开发者工具里上传并部署后再打开这一页。'
          : message
      })
    }
  },

  onDraft(e) {
    const draft = String((e.detail && e.detail.value) || '')
    const text = draft.trim()
    this.setData({
      draft,
      count: draft.length,
      canSend: text.length >= 2 && !this.data.sending
    })
  },

  onScope(e) {
    const scope = e.currentTarget.dataset.scope === 'all' ? 'all' : 'mine'
    if (!this.data.admin || scope === this.data.scope) return
    this.setData({ scope, suggestions: [], errorText: '' })
    this.reload(scope)
  },

  async onSubmit() {
    const text = this.data.draft.trim()
    if (this.data.sending || text.length < 2) return
    const typeRow = TYPES.find((t) => t.id === this.data.category) || TYPES[3]
    const payload = '[' + typeRow.label + '] ' + text
    this.setData({ sending: true, canSend: false })
    try {
      await api.submitSuggestion(payload)
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '提交失败', icon: 'none' })
      this.setData({ canSend: text.length >= 2 })
    }
    this.setData({ sending: false })
  }
})
