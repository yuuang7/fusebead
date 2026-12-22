/**
 * 云函数入口：列表只加载 listMain，其余走 memesCore（算图 / 任务 / 邀请等）。
 */
require('./polyfills').install()
const { normalizeListEvent } = require('./listShared')

exports.main = async (event) => {
  event = normalizeListEvent(event)
  const action = event.action
  if (action === 'listJobs' || action === 'listGallery') {
    return require('./listMain').handle(event)
  }
  return require('./memesCore').main(event)
}