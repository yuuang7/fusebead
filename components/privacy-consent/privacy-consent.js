Component({
  options: { addGlobalClass: true },
  properties: {
    title: { type: String, value: '隐私保护指引' },
    detail: {
      type: String,
      value: '使用相册、保存图纸或看广告前，需要先在这里同意。'
    },
    hideAgreed: { type: Boolean, value: false }
  },
  data: {
    agreed: false,
    highlight: false,
    contract: '用户隐私保护指引'
  },
  lifetimes: {
    attached() {
      const app = getApp()
      app.privacyView = this
      this.refresh()
    },
    detached() {
      const app = getApp()
      if (app.privacyView === this) app.privacyView = null
    }
  },
  pageLifetimes: {
    show() {
      const app = getApp()
      app.privacyView = this
      this._readingContract = false
      this.refresh()
    }
  },
  methods: {
    refresh() {
      if (!wx.getPrivacySetting) return
      wx.getPrivacySetting({
        success: (res) => {
          const name = (res && res.privacyContractName) || this.data.contract
          const agreed = !(res && res.needAuthorization)
          this.setData({
            contract: name,
            agreed: agreed,
            highlight: agreed ? false : this.data.highlight
          })
        }
      })
    },
    reveal(contract) {
      const name = typeof contract === 'string' && contract ? contract : this.data.contract
      this.setData({ agreed: false, highlight: true, contract: name })
    },
    open(contract) {
      this.reveal(contract)
    },
    onOpenContract() {
      this._readingContract = true
      if (wx.openPrivacyContract) wx.openPrivacyContract()
    },
    onAgree() {
      const app = getApp()
      const resolve = app.globalData.privacyResolve
      if (typeof resolve === 'function') {
        resolve({ buttonId: 'privacy-agree', event: 'agree' })
        app.globalData.privacyResolve = null
      }
      this.setData({ agreed: true, highlight: false })
      wx.showToast({ title: '已同意隐私保护指引', icon: 'none' })
    }
  }
})
