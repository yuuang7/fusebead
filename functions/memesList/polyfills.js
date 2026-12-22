/** Node 16 云环境无全局 Web Streams，sax@2 / 部分 SDK 会 ReferenceError */
function install() {
  const g = typeof globalThis !== 'undefined' ? globalThis : global
  if (g.WritableStream) return
  try {
    const web = require('stream/web')
    if (web.WritableStream) g.WritableStream = web.WritableStream
    if (web.ReadableStream) g.ReadableStream = web.ReadableStream
    if (web.TransformStream) g.TransformStream = web.TransformStream
  } catch (e) {
    // 若 stream/web 不可用，依赖 package.json overrides 将 sax 钉在 1.x
  }
}

module.exports = { install }