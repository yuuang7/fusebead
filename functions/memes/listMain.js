/** 列表请求专用：不加载 memesCore / 算图栈 */
require('./polyfills').install()
const cloud = require('wx-server-sdk')
const { createListHandlers, normalizeListEvent } = require('./listShared')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

let listApi = null
function api() {
  if (!listApi) {
    listApi = createListHandlers({ db, _, handlerVersion: 'memes-light-list-1' })
  }
  return listApi
}

async function handle(rawEvent) {
  const event = normalizeListEvent(rawEvent)
  const action = event.action
  const openid = cloud.getWXContext().OPENID
  const h = api()
  if (!openid) return h.fail('未获取到登录态', 40100)
  try {
    if (action === 'listJobs') return await h.listJobs(event, openid)
    if (action === 'listGallery') return await h.listGallery(event, openid)
    return h.fail('未知列表操作: ' + (action || '(空)'), 40000)
  } catch (e) {
    console.error('[memes/listMain]', action, e && e.message)
    return h.fail((e && e.message) || '列表读取失败', 50000)
  }
}

module.exports = { handle }