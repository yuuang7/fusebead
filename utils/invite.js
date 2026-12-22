const api = require('./api')
const membership = require('./membership')
const storage = require('./storage')

const PENDING_KEY = 'memes_invite_pending'

function normalize(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

function rememberCode(raw) {
  const code = normalize(raw)
  if (!code) return ''
  wx.setStorageSync(PENDING_KEY, code)
  return code
}

function pendingCode() {
  return normalize(wx.getStorageSync(PENDING_KEY) || '')
}

function clearPending() {
  wx.removeStorageSync(PENDING_KEY)
}

function unavailable(err) {
  return /未知操作|未部署/.test((err && err.message) || '')
}

async function load() {
  try {
    let status = await api.getInvite()
    membership.remember(status)
    const legacy = storage.getSaveCredits()
    if (legacy > 0 && status && !status.unavailable) {
      try {
        status = await api.migrateLegacyCredits(legacy)
        storage.setSaveCredits(0)
        membership.remember(status)
      } catch (e) {}
    }
    return status || { activated: false }
  } catch (e) {
    if (unavailable(e)) return { activated: true, unavailable: true }
    throw e
  }
}

module.exports = {
  normalize,
  rememberCode,
  pendingCode,
  clearPending,
  load
}
