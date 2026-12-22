/** 微信审核默认打开开发版，有时也会切到体验版。正式版不走这里。 */
function envVersion() {
  try {
    if (typeof wx === 'undefined' || !wx.getAccountInfoSync) return ''
    const info = wx.getAccountInfoSync()
    return (info && info.miniProgram && info.miniProgram.envVersion) || ''
  } catch (e) {
    return ''
  }
}

function isReviewEnv() {
  const env = envVersion()
  return env === 'develop' || env === 'trial'
}

module.exports = {
  envVersion,
  isReviewEnv
}
