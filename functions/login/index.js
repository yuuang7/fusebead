const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

let usersCollectionEnsured = false

exports.main = async () => {
  const wxContext = cloud.getWXContext()
  const openid = wxContext.OPENID
  console.log('[login] 真实 openid=', openid)
  if (!openid) {
    return { code: 40100, message: '未获取到登录态' }
  }

  // 每实例只尝试建一次表，避免每次启动的额外 DB 往返
  if (!usersCollectionEnsured) {
    try {
      await db.createCollection('users')
    } catch (e) {}
    usersCollectionEnsured = true
  }

  const users = db.collection('users')
  const found = await users.where({ _openid: openid }).limit(1).get()
  let user = found.data[0]
  if (!user) {
    const added = await users.add({
      data: {
        nickname: '微信用户',
        channel: 'miniprogram',
        points: 0,
        createdAt: db.serverDate()
      }
    })
    user = { _id: added._id, nickname: '微信用户', channel: 'miniprogram' }
  }

  return {
    code: 0,
    data: {
      id: user._id || openid,
      nickname: user.nickname || '微信用户',
      avatar_url: user.avatarUrl || '',
      channel: user.channel || 'miniprogram',
      openid,
      created_at: user.createdAt || new Date()
    }
  }
}

