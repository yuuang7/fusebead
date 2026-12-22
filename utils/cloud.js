const env = require('../config/env')
const { isReviewEnv } = require('./reviewAccess')

const CLOUD_FN_NOT_FOUND = 'CLOUD_FN_NOT_FOUND'

function makeCloudError(message, meta) {
  const e = new Error(message)
  if (meta) Object.assign(e, meta)
  return e
}

/** 云开发 -505005 / FUNCTIONS_NOT_FOUND（含 cloud.js 包装后的错误） */
function isCloudFunctionNotFound(msgOrErr) {
  if (msgOrErr && msgOrErr.cloudKind === CLOUD_FN_NOT_FOUND) return true
  const msg =
    typeof msgOrErr === 'string'
      ? msgOrErr
      : (msgOrErr && msgOrErr.message) || (msgOrErr && msgOrErr.errMsg) || ''
  return /505005|FUNCTIONS_NOT_FOUND|FUNCTION_NOT_FOUND|FunctionName parameter could not be found|云函数.*未找到|云函数未部署/i.test(
    msg
  )
}

function call(name, data) {
  return new Promise((resolve, reject) => {
    wx.cloud.callFunction({
      name,
      config: { env: env.cloudEnv },
      data: data || {},
      success: (res) => {
        const result = (res && res.result) || {}
        if (result.code && result.code !== 0) {
          reject(new Error(result.message || '云函数调用失败'))
          return
        }
        resolve(result.data !== undefined ? result.data : result)
      },
      fail: (err) => {
        const msg = (err && err.errMsg) || ''
        if (isCloudFunctionNotFound(msg)) {
          reject(
            makeCloudError(
              '云函数「' +
                name +
                '」在环境 ' +
                env.cloudEnv +
                ' 中不存在，请在开发者工具中对该文件夹「上传并部署：云端安装依赖」',
              { cloudKind: CLOUD_FN_NOT_FOUND, cloudFunctionName: name }
            )
          )
          return
        }
        if (/-404012|polling exceed max timeout/i.test(msg)) {
          reject(new Error('生成超时，请再试一次'))
          return
        }
        reject(new Error(msg || '云函数调用失败'))
      }
    })
  })
}

function memes(action, payload) {
  const data = Object.assign({ action }, payload || {})
  if (isReviewEnv()) data.reviewEnv = true
  return call('memes', data)
}

module.exports = {
  call,
  memes,
  envId: env.cloudEnv,
  isCloudFunctionNotFound,
  CLOUD_FN_NOT_FOUND
}