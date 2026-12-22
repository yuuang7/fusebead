/**
 * 列表专用云函数：仅 wx-server-sdk + listShared，勿与 memes 算图包混布。
 */
require('./polyfills').install()
const cloud = require('wx-server-sdk')
const { createListHandlers, normalizeListEvent } = require('./listShared')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command
const list = createListHandlers({ db, _, handlerVersion: 'memes-list-3' })

exports.main = async (event) => {
  event = normalizeListEvent(event)
  const openid = cloud.getWXContext().OPENID
  if (!openid) return list.fail('未获取到登录态', 40100)
  const action = event.action
  console.log('[memesList] memes-list-3 action=', action || '(empty)')
  try {
    if (action === 'listJobs') return await list.listJobs(event, openid)
    if (action === 'listGallery') return await list.listGallery(event, openid)
    return list.fail('未知操作: ' + (action || '(空)'), 40000)
  } catch (e) {
    console.error('[memesList]', action, e && e.message)
    return list.fail((e && e.message) || '列表读取失败', 50000)
  }
}