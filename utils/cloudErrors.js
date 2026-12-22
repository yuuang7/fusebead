const cloud = require('./cloud')

/** 云函数 / 列表类错误的用户可读文案 */
function friendlyCloudError(e, fallback) {
  const msg = (e && e.message) || ''
  if (cloud.isCloudFunctionNotFound(e)) {
    const fn = (e && e.cloudFunctionName) || 'memes'
    return (
      '云函数「' +
      fn +
      '」未在当前环境找到。请在微信开发者工具 cloudfunctionRoot 下对 memes、memesList 分别上传并部署，环境需为 ' +
      cloud.envId
    )
  }
  if (/504002|145 code exit|execute fail|unexpected/i.test(msg)) {
    if (/WritableStream is not defined/i.test(msg)) {
      return '列表云函数 Node 运行环境过旧：请对 memes、memesList 勾选「上传并部署：云端安装依赖」，并确认运行时为 Nodejs18。'
    }
    return '列表云函数执行失败，请重新部署 memes 与 memesList（云端安装依赖）后重编译。详情：' + msg.slice(0, 100)
  }
  return msg || fallback || '加载失败'
}

function isListRuntimeFail(e) {
  const msg = (e && e.message) || ''
  return /504002|145 code exit|execute fail|unexpected/i.test(msg)
}

module.exports = { friendlyCloudError, isListRuntimeFail }