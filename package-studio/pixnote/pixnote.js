const api = require('../../utils/api')
const files = require('../../utils/files')
const privacy = require('../../utils/privacy')
const saveCredits = require('../../utils/saveCredits')
const membership = require('../../utils/membership')
const invite = require('../../utils/invite')
const catalog = require('../../utils/pixnoteCatalog')
const preview = require('../../utils/pixnotePreview')

const VARIANT_LABELS = {
  blue: '蓝', green: '绿', purple: '紫', pink: '粉', red: '红', yellow: '黄',
  gray: '灰', orange: '橙', brown: '棕', gold: '金', frost: '霜', shadow: '影',
  forest: '森林', white: '白', ember: '余烬', royal: '皇家', violet: '紫罗兰',
  autumn: '秋', spring: '春', mint: '薄荷', wood: '木', stone: '石', sea: '海',
  silver: '银', choco: '巧克力', summer: '夏', cream: '奶油', winter: '冬',
  matcha: '抹茶', strawberry: '草莓', berry: '莓', 'dark-green': '深绿',
  rose: '玫瑰', sky: '天蓝', vanilla: '香草', black: '黑', night: '夜',
  emerald: '祖母绿', iron: '铁', ruby: '红宝石', sapphire: '蓝宝石',
  lavender: '薰衣草', lemon: '柠檬', moss: '苔', flame: '火', dark: '暗',
  amber: '琥珀', navy: '藏青', snow: '雪', lime: '青柠', coral: '珊瑚',
  amethyst: '紫水晶', apple: '苹果', azure: '蔚蓝', blossom: '花开',
  'blue-ribbon': '蓝丝带', 'blue-roof': '蓝屋顶', bone: '骨白', classic: '经典',
  cocoa: '可可', copper: '铜', crimson: '绯红', dawn: '晨曦', deep: '深色',
  dry: '干燥', festive: '节庆', field: '田野', fried: '煎香', ghost: '幽灵',
  ginger: '姜黄', glow: '微光', 'gold-roof': '金屋顶', 'green-roof': '绿屋顶',
  harvest: '丰收', higoi: '红鲤', hinoki: '桧木', honey: '蜂蜜', ice: '冰',
  indian: '印度风', kinako: '黄豆粉', lacquer: '漆色', leaf: '叶绿',
  magic: '魔法', magoi: '黑鲤', maroon: '栗红', midnight: '午夜',
  milk: '牛奶', natural: '自然', oak: '橡木', onyx: '缟玛瑙', pale: '浅色',
  pastel: '粉彩', pinks: '粉色系', plain: '素色', pumpkin: '南瓜',
  'red-roof': '红屋顶', roasted: '烘烤', rye: '黑麦', sakura: '樱花',
  sand: '沙色', scarlet: '猩红', seafood: '海鲜', slate: '板岩',
  'slate-roof': '灰屋顶', sun: '太阳', sunny: '晴日', 'sweet-potato': '红薯',
  thatch: '茅草', toast: '吐司', topaz: '黄玉', town: '小镇', vivid: '鲜艳',
  wheat: '小麦', yomogi: '艾草'
}

function variantRows(ids) {
  return (ids || []).map((id) => ({ id: id, label: VARIANT_LABELS[id] || id }))
}

Page({
  data: {
    name: '',
    metaLine: '',
    sizeText: '',
    colorText: '',
    showPreview: true,
    imagePath: '',
    errorMessage: '',
    variants: [],
    variant: '',
    loading: true,
    note: 'CC0 素材，色号按 MARD 221。下载到相册就能照着拼。',
    saveCredits: 0,
    grantingCredit: false,
    member: false,
    reviewAccess: false
  },

  onLoad(query) {
    this._id = (query && query.id) || ''
    this._category = (query && query.category) || ''
    if (!this._id || !this._category) {
      wx.showToast({ title: '参数缺失', icon: 'none' })
      setTimeout(() => wx.navigateBack(), 600)
      return
    }
    const shape = catalog.SHAPES.find((item) => item.id === this._id && item.category === this._category) ||
      catalog.SHAPES.find((item) => item.id === this._id)
    this._baseName = (shape && shape.name) || this._id
    this._variant = ''
    const genreRow = (catalog.GENRES || []).find((g) => g.id === (shape && shape.genre))
    const genreLabel = (genreRow && genreRow.label) || ''
    const cells = shape ? Math.max(shape.w, shape.h) : 0
    const metaParts = [genreLabel, 'CC0 素材']
    if (cells) metaParts.push('适合 ' + cells + ' 格左右')
    this.setData({
      showPreview: true,
      name: this._baseName,
      metaLine: metaParts.filter(Boolean).join(' · '),
      sizeText: shape ? shape.w + '×' + shape.h : '',
      variants: variantRows(shape && shape.variants),
      variant: ''
    })
    saveCredits.preloadRewardedAd()
    this.refreshPoints()
    wx.nextTick(() => this.paintPreview())
    this.load()
  },

  paintPreview() {
    wx.createSelectorQuery()
      .in(this)
      .select('#pixPreview')
      .fields({ node: true, size: true })
      .exec((res) => {
        const el = res && res[0]
        if (!el || !el.node) return
        preview.drawCell(el.node, this._id, el.width || 280)
      })
  },

  async load() {
    const variant = this._variant
    const requestId = (this._loadRequestId || 0) + 1
    this._loadRequestId = requestId
    this._fileID = ''
    this.setData({ loading: true, imagePath: '', errorMessage: '' })
    try {
      const sheet = await api.renderPixnote(this._category, this._id, 'mard-221', variant)
      if (requestId !== this._loadRequestId || variant !== this._variant) return
      this._fileID = sheet.file_id || ''
      const colorName = variant ? (VARIANT_LABELS[variant] || variant) : ''
      this.setData({
        name: colorName ? this._baseName + ' · ' + colorName : this._baseName,
        sizeText: (sheet.cells_w || 0) + '×' + (sheet.cells_h || 0),
        colorText: (sheet.color_count || 0) + ' 色 · ' + (sheet.total || 0) + ' 颗',
        imagePath: this._fileID,
        loading: false
      })
    } catch (e) {
      if (requestId !== this._loadRequestId || variant !== this._variant) return
      const message = (e && e.message) || '图纸暂时出不来'
      this.setData({ loading: false, imagePath: '', errorMessage: message })
    }
  },

  onVariant(e) {
    const id = e.currentTarget.dataset.id || ''
    if (id === this._variant) return
    this._variant = id
    this.setData({ variant: id })
    this.load()
  },

  onRetry() {
    if (!this.data.loading) this.load()
  },

  onUnload() {
    this._loadRequestId = (this._loadRequestId || 0) + 1
  },

  syncSaveCredits(status) {
    this.setData({
      saveCredits: saveCredits.pointsOf(status),
      member: !!(status && status.member),
      reviewAccess: !!(status && status.reviewAccess)
    })
  },

  refreshPoints() {
    invite.load().then((status) => {
      if (status && status.unavailable) {
        this.setData({ member: membership.active() })
        return
      }
      this.syncSaveCredits(status)
    }).catch(() => {})
  },

  async onGrantSaveCredit() {
    if (this._granting) return
    this._granting = true
    this.setData({ grantingCredit: true })
    try {
      const status = await saveCredits.watchForCredit()
      this.syncSaveCredits(status)
      wx.showToast({ title: '已增加，还可保存 ' + saveCredits.pointsOf(status) + ' 次', icon: 'none' })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '需看完广告才能增加次数', icon: 'none' })
    }
    this._granting = false
    this.setData({ grantingCredit: false })
  },

  onSave() {
    this.saveSheet(false)
  },

  onSaveMirror() {
    this.saveSheet(true)
  },

  async saveSheet(mirror) {
    if (this._saving || !this._fileID) return
    this._saving = true
    const allowed = await privacy.ensure()
    if (!allowed) {
      this._saving = false
      return
    }
    let hold = null
    let saved = false
    try {
      hold = await saveCredits.commitSave()
      this.syncSaveCredits(hold)
      const filePath = await files.resolveSheetPath('', this._fileID)
      await files.saveToAlbum(filePath, { mirror })
      saved = true
      if (hold && hold.saveSpent) {
        try {
          hold = await saveCredits.confirmSave()
          this.syncSaveCredits(hold)
        } catch (err) {}
      }
      const left = saveCredits.pointsOf(hold)
      const done = mirror ? '镜像已保存到相册' : '已保存到相册'
      wx.showToast({
        title:
          hold && hold.member
            ? done
            : left > 0
              ? (mirror ? '镜像已保存，还剩 ' + left + ' 积分' : '已保存，还剩 ' + left + ' 积分')
              : done,
        icon: 'success'
      })
    } catch (e) {
      if (!saved && hold && hold.saveSpent) {
        try {
          this.syncSaveCredits(await saveCredits.refundSave())
        } catch (err) {}
      }
      const msg = (e && (e.errMsg || e.message)) || ''
      if (!(privacy.isPrivacyDeny(e) || privacy.isScopeDeny(e) || /未同意隐私|需要相册写入权限/.test(msg))) {
        wx.showToast({ title: files.errorText(e, '保存失败，积分已退回'), icon: 'none', duration: 2800 })
      }
    }
    this._saving = false
  }
})
