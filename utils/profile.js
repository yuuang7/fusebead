const storage = require('./storage')
const privacy = require('./privacy')

const PLACEHOLDERS = { 微信用户: 1, 拼豆玩家: 1 }

function isPlaceholderName(name) {
  const s = String(name || '').trim()
  return !s || !!PLACEHOLDERS[s]
}

function currentNickname() {
  const profile = storage.getProfile() || {}
  const user = storage.getUser() || {}
  const name = String(profile.nickname || user.nickname || '').trim()
  return isPlaceholderName(name) ? '' : name
}

function persistNickname(nickname, extra) {
  const name = String(nickname || '').trim()
  const profile = Object.assign({}, storage.getProfile() || {}, extra || {}, { nickname: name })
  storage.saveProfile(profile)
  return isPlaceholderName(name) ? '' : name
}

function persistFromUserInfo(info) {
  return persistNickname((info && info.nickName) || '', { avatarUrl: (info && info.avatarUrl) || '' })
}

/** 必须在用户点击回调里调用，才能拉起微信授权 */
function requestWeChatProfile() {
  return privacy.ensure().then((ok) => {
    if (!ok) return Promise.reject(new Error('未同意隐私保护指引'))
    return new Promise((resolve, reject) => {
      if (!wx.getUserProfile) {
        reject(new Error('NEED_NICKNAME_PAGE'))
        return
      }
      wx.getUserProfile({
        desc: '分享到图库需要展示你的微信昵称',
        success: (res) => resolve(persistFromUserInfo(res.userInfo)),
        fail: (err) => {
          if (privacy.isScopeDeny(err)) {
            privacy.openSettingModal('需要微信资料权限', '分享需要允许使用你的微信头像和昵称。')
          }
          reject(new Error('需要授权微信昵称才能分享'))
        }
      })
    })
  })
}

module.exports = {
  isPlaceholderName,
  currentNickname,
  persistNickname,
  persistFromUserInfo,
  requestWeChatProfile
}
