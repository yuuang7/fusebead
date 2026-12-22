const files = require('./files')

const TITLE = '拼豆图纸吖 · 把照片变成施工图'
const PATH = '/pages/index/index'
/** 默认分享封面（5:4，14KB）。整张施工图往往过大，微信会丢掉封面 */
const COVER = '/assets/cover.png'
const COVER_W = 500
const COVER_H = 400

const ready = {}
const pending = {}

function imageInfo(src) {
  return new Promise((resolve, reject) => {
    wx.getImageInfo({
      src,
      success: resolve,
      fail: (err) => reject(new Error((err && err.errMsg) || '读取封面失败'))
    })
  })
}

function drawCover(path, width, height) {
  return new Promise((resolve) => {
    let canvas
    try {
      canvas = wx.createOffscreenCanvas({ type: '2d', width: COVER_W, height: COVER_H })
    } catch (e) {
      resolve('')
      return
    }
    const ctx = canvas.getContext('2d')
    const img = canvas.createImage()
    img.onload = () => {
      const w = width || img.width || COVER_W
      const h = height || img.height || COVER_H
      const scale = Math.min(COVER_W / w, COVER_H / h)
      const dw = Math.max(1, Math.round(w * scale))
      const dh = Math.max(1, Math.round(h * scale))
      ctx.fillStyle = '#f4f7f9'
      ctx.fillRect(0, 0, COVER_W, COVER_H)
      ctx.drawImage(img, Math.round((COVER_W - dw) / 2), Math.round((COVER_H - dh) / 2), dw, dh)
      wx.canvasToTempFilePath({
        canvas,
        destWidth: COVER_W,
        destHeight: COVER_H,
        fileType: 'jpg',
        quality: 0.85,
        success: (res) => resolve((res && res.tempFilePath) || ''),
        fail: () => resolve('')
      })
    }
    img.onerror = () => resolve('')
    img.src = path
  })
}

/** 把施工图收成 500×400 的 jpg，分享卡片才能稳定带上封面 */
function prepareCover(src) {
  if (!src || src === COVER) return Promise.resolve(COVER)
  if (ready[src]) return Promise.resolve(ready[src])
  if (pending[src]) return pending[src]
  pending[src] = (async () => {
    let local = src
    if (String(src).indexOf('cloud://') === 0 || String(src).indexOf('http') === 0) {
      local = await files.download(src)
    }
    const info = await imageInfo(local)
    const path = await drawCover(info.path || local, info.width, info.height)
    ready[src] = path || COVER
    return ready[src]
  })().catch(() => COVER).finally(() => {
    delete pending[src]
  })
  return pending[src]
}

function onShareAppMessage() {
  return {
    title: TITLE,
    path: PATH,
    imageUrl: COVER
  }
}

function onShareTimeline() {
  return {
    title: TITLE,
    imageUrl: COVER
  }
}

module.exports = {
  TITLE,
  PATH,
  COVER,
  prepareCover,
  onShareAppMessage,
  onShareTimeline
}
