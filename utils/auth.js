const storage = require('./storage')
const api = require('./api')

async function ensureLogin() {
  const user = await api.getMe()
  storage.saveUser(user)
  const app = getApp()
  if (app && app.globalData) app.globalData.user = user
  return user
}

function relogin() {
  storage.clearAuth()
  api.dropUser()
  return ensureLogin()
}

module.exports = {
  ensureLogin,
  relogin
}
