/** 制作记录 / 图库列表的云调用（memesList 优先，失败回落 memes） */
const cloud = require('./cloud')
const { isListRuntimeFail } = require('./cloudErrors')

async function callList(action, payload) {
  const body = payload || {}
  const data = Object.assign({ action }, body)
  const providers = [() => cloud.call('memesList', data), () => cloud.memes(action, body)]
  let last
  for (let i = 0; i < providers.length; i++) {
    try {
      return await providers[i]()
    } catch (e) {
      last = e
      if (i >= providers.length - 1) break
      if (!cloud.isCloudFunctionNotFound(e) && !isListRuntimeFail(e)) throw e
    }
  }
  throw last || new Error('列表加载失败')
}

module.exports = { callList }