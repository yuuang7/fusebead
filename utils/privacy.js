function currentView() {
  const app = getApp()
  if (app.privacyView && typeof app.privacyView.open === 'function') return app.privacyView
  const pages = getCurrentPages()
  for (let i = pages.length - 1; i >= 0; i--) {
    const page = pages[i]
    const view = page && page.selectComponent && page.selectComponent('#privacy-consent')
    if (view && typeof view.open === 'function') {
      app.privacyView = view
      return view
    }
  }
  return null
}

function ensure() {
  return new Promise((resolve) => {
    if (!wx.getPrivacySetting) {
      resolve(true)
      return
    }
    wx.getPrivacySetting({
      success: (res) => {
        if (!(res && res.needAuthorization)) {
          resolve(true)
          return
        }
        const view = currentView()
        if (view && typeof view.reveal === 'function') view.reveal(res.privacyContractName)
        wx.showToast({ title: '请先点页面上的「同意」', icon: 'none' })
        resolve(false)
      },
      fail: () => resolve(true)
    })
  })
}

module.exports = { ensure, currentView, openSettingModal, isPrivacyDeny, isScopeDeny }

function openSettingModal(title, content) {
  wx.showModal({
    title: title || '需要授权',
    content: content || '请在设置里打开对应权限后再试。',
    confirmText: '去设置',
    success: (r) => {
      if (r.confirm && wx.openSetting) wx.openSetting()
    }
  })
}

function isPrivacyDeny(err) {
  const msg = String((err && (err.errMsg || err.message)) || '')
  return /privacy/i.test(msg)
}

function isScopeDeny(err) {
  const msg = String((err && (err.errMsg || err.message)) || '')
  return /auth deny|authorize:fail|permission denied|system permission/i.test(msg)
}
