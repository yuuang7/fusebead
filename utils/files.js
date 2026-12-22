const env = require('../config/env')
const privacy = require('./privacy')
const sheetMirror = require('./sheetMirror')

const cache = {}
const inflight = {}
const waiting = []
let running = 0

function withSlot(task) {
  return new Promise((resolve, reject) => {
    waiting.push(() => {
      running++
      task().then(resolve, reject).finally(() => {
        running--
        if (waiting.length) waiting.shift()()
      })
    })
    if (running < (env.downloadConcurrency || 4)) waiting.shift()()
  })
}

function isValidDownloadRef(id) {
  const s = String(id || '').trim()
  if (!s || s === 'undefined' || s === 'null') return false
  if (s.indexOf('cloud://') === 0) return s.length > 16
  if (s.indexOf('http://') === 0 || s.indexOf('https://') === 0) return true
  return s.indexOf('cloud://') !== 0
}

async function downloadRetry(fileID, attempts) {
  const max = Math.max(1, Number(attempts) || 3)
  let last = null
  for (let i = 0; i < max; i++) {
    try {
      return await download(fileID)
    } catch (e) {
      last = e
      if (i < max - 1) await new Promise((r) => setTimeout(r, 350 * (i + 1)))
    }
  }
  throw last || new Error('下载失败')
}

function download(fileID) {
  if (!isValidDownloadRef(fileID)) return Promise.reject(new Error('施工图地址无效，请返回记录页再打开一次'))
  if (cache[fileID]) return Promise.resolve(cache[fileID])
  if (inflight[fileID]) return inflight[fileID]
  inflight[fileID] = withSlot(() => new Promise((resolve, reject) => {
    const s = String(fileID)
    if (s.indexOf('cloud://') !== 0 && s.indexOf('http://') !== 0 && s.indexOf('https://') !== 0) {
      resolve(fileID)
      return
    }
    if (String(fileID).indexOf('cloud://') === 0) {
      fetchCloudImageLocal(fileID).then(resolve, reject)
      return
    }
    if (String(fileID).indexOf('http://') === 0 || String(fileID).indexOf('https://') === 0) {
      imageInfoLocalPath(fileID)
        .catch(() =>
          new Promise((res, rej) => {
            wx.downloadFile({
              url: fileID,
              success: (r) => {
                if (r.statusCode >= 400 || !r.tempFilePath) rej(new Error('图片下载失败'))
                else res(r.tempFilePath)
              },
              fail: (err) => rej(err)
            })
          })
        )
        .then(resolve, reject)
      return
    }
  })).then((path) => {
    cache[fileID] = path
    return path
  }).finally(() => {
    delete inflight[fileID]
  })
  return inflight[fileID]
}

/**
 * 把云文件 ID 换成 https 临时链接。
 * 分享封面 imageUrl 不接受 cloud:// 协议，必须用 https（或本地临时文件路径）。
 */
function tempUrl(fileID) {
  if (!fileID) return Promise.resolve('')
  if (String(fileID).indexOf('cloud://') !== 0) return Promise.resolve(fileID)
  return new Promise((resolve) => {
    wx.cloud.getTempFileURL({
      fileList: [fileID],
      config: { env: env.cloudEnv },
      success: (r) => {
        const item = r.fileList && r.fileList[0]
        if (item && item.status === 0 && item.tempFileURL) resolve(item.tempFileURL)
        else resolve('')
      },
      fail: () => resolve('')
    })
  })
}

function tempUrlStrict(fileID) {
  if (!isValidDownloadRef(fileID)) return Promise.reject(new Error('施工图地址无效'))
  if (String(fileID).indexOf('cloud://') !== 0) return Promise.resolve(fileID)
  return new Promise((resolve, reject) => {
    wx.cloud.getTempFileURL({
      fileList: [fileID],
      config: { env: env.cloudEnv },
      success: (r) => {
        const item = r.fileList && r.fileList[0]
        const hint = tempUrlItemMessage(item)
        if (item && item.status === 0 && item.tempFileURL) resolve(item.tempFileURL)
        else reject(new Error(hint || '无法获取施工图链接'))
      },
      fail: (err) => reject(new Error((err && err.errMsg) || '无法获取施工图链接'))
    })
  })
}

function downloadViaHttps(fileID) {
  return tempUrlStrict(fileID).then(
    (url) =>
      new Promise((resolve, reject) => {
        wx.downloadFile({
          url,
          success: (res) => {
            if (res.statusCode >= 400 || !res.tempFilePath) reject(new Error('图片下载失败（HTTP ' + (res.statusCode || '') + '）'))
            else resolve(res.tempFilePath)
          },
          fail: (err) => reject(new Error((err && err.errMsg) || '图片下载失败'))
        })
      })
  )
}

function cloudDownloadDirect(fileID) {
  return new Promise((resolve, reject) => {
    wx.cloud.downloadFile({
      fileID,
      config: { env: env.cloudEnv },
      success: (res) => {
        if (res && res.tempFilePath) resolve(res.tempFilePath)
        else reject(new Error('云下载未返回文件'))
      },
      fail: (err) => reject(err)
    })
  })
}

/** 页面上的 cloud:// / https 已解码时，走本地缓存路径，避免真机二次 download 触发 cronet 错误 */
function imageInfoLocalPath(src) {
  const id = String(src || '').trim()
  if (!isValidDownloadRef(id)) return Promise.reject(new Error('图纸地址无效'))
  return new Promise((resolve, reject) => {
    wx.getImageInfo({
      src: id,
      success: (res) => {
        const path = (res && (res.path || res.tempFilePath)) || ''
        if (path && path.indexOf('cloud://') !== 0 && path.indexOf('http') !== 0) resolve(path)
        else reject(new Error('无法读取图纸缓存'))
      },
      fail: (err) => reject(err)
    })
  })
}

async function fetchCloudImageLocal(fileID) {
  const id = String(fileID || '').trim()
  let last = null
  const steps = [() => imageInfoLocalPath(id), () => cloudDownloadDirect(id), () => downloadViaHttps(id)]
  for (let i = 0; i < steps.length; i++) {
    try {
      return await steps[i]()
    } catch (e) {
      last = e
    }
  }
  throw last || new Error('图纸下载失败')
}

function readJson(filePath) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      encoding: 'utf8',
      success: (res) => {
        try {
          resolve(JSON.parse(res.data))
        } catch (e) {
          reject(new Error('文件内容无效'))
        }
      },
      fail: (err) => reject(new Error((err && err.errMsg) || '文件读取失败'))
    })
  })
}

function uploadJson(obj) {
  return new Promise((resolve, reject) => {
    const fs = wx.getFileSystemManager()
    const path = wx.env.USER_DATA_PATH + '/xfer-' + Date.now() + '.json'
    fs.writeFile({
      filePath: path,
      data: JSON.stringify(obj),
      encoding: 'utf8',
      success: () => {
        wx.cloud.uploadFile({
          cloudPath: 'bead-xfer/' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.json',
          filePath: path,
          success: (res) => resolve(res.fileID),
          fail: (err) => reject(new Error((err && err.errMsg) || '上传失败')),
          complete: () => {
            try { fs.unlinkSync(path) } catch (e) {}
          }
        })
      },
      fail: (err) => reject(new Error((err && err.errMsg) || '写入失败'))
    })
  })
}

function uploadPng(filePath) {
  return new Promise((resolve, reject) => {
    wx.cloud.uploadFile({
      cloudPath: 'results/' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.png',
      filePath,
      success: (res) => resolve(res.fileID),
      fail: (err) => reject(new Error((err && err.errMsg) || '结果上传失败'))
    })
  })
}

function tempUrlItemMessage(item) {
  if (!item) return '云存储未返回文件信息'
  if (item.status === 0 && item.tempFileURL) return ''
  const code = item.status
  if (code === -503003 || code === -501007) {
    return '云文件不存在或 fileID 错误'
  }
  return (
    (item.errMsg || '无法获取下载链接') +
    '。请在云开发→存储→该文件→权限设为「所有用户可读」'
  )
}

function writeTempBase64Png(base64) {
  return new Promise((resolve, reject) => {
    if (!base64) {
      reject(new Error('图案数据为空'))
      return
    }
    const fs = wx.getFileSystemManager()
    const path = wx.env.USER_DATA_PATH + '/diy-pattern-' + Date.now() + '.png'
    fs.writeFile({
      filePath: path,
      data: base64,
      encoding: 'base64',
      success: () => resolve(path),
      fail: () => reject(new Error('图案缓存失败'))
    })
  })
}

const SHEET_MARK = '拼豆图纸吖'

/** 左右对调格子图案，色号、坐标和底部用色清单保持正向。先于水印。 */
function mirrorLocalImage(filePath) {
  return new Promise((resolve, reject) => {
    wx.getImageInfo({
      src: filePath,
      success: (info) => {
        const width = info.width
        const height = info.height
        if (!width || !height) {
          reject(new Error('图纸尺寸无效'))
          return
        }
        let canvas
        try {
          canvas = wx.createOffscreenCanvas({ type: '2d', width, height })
        } catch (e) {
          reject(new Error('这张图太大，镜像保存失败'))
          return
        }
        const ctx = canvas.getContext('2d')
        const img = canvas.createImage()
        img.onload = () => {
          ctx.imageSmoothingEnabled = false
          ctx.drawImage(img, 0, 0, width, height)
          let image
          try {
            image = ctx.getImageData(0, 0, width, height)
          } catch (e) {
            reject(new Error('这张图太大，镜像保存失败'))
            return
          }
          if (!sheetMirror.mirrorGridPixels(image.data, width, height)) {
            reject(new Error('这张图纸认不出格子，没法只镜像图案'))
            return
          }
          ctx.putImageData(image, 0, 0)
          wx.canvasToTempFilePath({
            canvas,
            width,
            height,
            destWidth: width,
            destHeight: height,
            fileType: 'png',
            success: (res) => {
              if (res && res.tempFilePath) resolve(res.tempFilePath)
              else reject(new Error('镜像保存失败'))
            },
            fail: (err) => reject(new Error((err && err.errMsg) || '镜像保存失败'))
          })
        }
        img.onerror = () => reject(new Error('图纸读取失败'))
        img.src = info.path || filePath
      },
      fail: () => reject(new Error('图纸读取失败'))
    })
  })
}

function stampSheetWatermark(filePath) {
  return new Promise((resolve, reject) => {
    wx.getImageInfo({
      src: filePath,
      success: (info) => {
        const width = info.width
        const height = info.height
        if (!width || !height) {
          reject(new Error('图纸尺寸无效'))
          return
        }
        const fontSize = Math.max(22, Math.min(40, Math.round(width * 0.026)))
        const padX = Math.max(16, Math.round(fontSize * 0.7))
        const padY = Math.round(fontSize * 0.55)
        const bandH = fontSize + padY * 2
        const outW = width
        const outH = height + bandH
        let canvas
        try {
          canvas = wx.createOffscreenCanvas({ type: '2d', width: outW, height: outH })
        } catch (e) {
          reject(new Error('无法绘制水印'))
          return
        }
        const ctx = canvas.getContext('2d')
        const img = canvas.createImage()
        img.onload = () => {
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, outW, outH)
          ctx.drawImage(img, 0, bandH, width, height)
          ctx.font = fontSize + 'px sans-serif'
          ctx.textBaseline = 'top'
          ctx.fillStyle = '#2c3338'
          ctx.fillText(SHEET_MARK, padX, padY)
          wx.canvasToTempFilePath({
            canvas,
            destWidth: outW,
            destHeight: outH,
            fileType: 'png',
            success: (res) => {
              if (res && res.tempFilePath) resolve(res.tempFilePath)
              else reject(new Error('水印导出失败'))
            },
            fail: () => reject(new Error('水印导出失败'))
          })
        }
        img.onerror = () => reject(new Error('读取图纸失败'))
        img.src = info.path || filePath
      },
      fail: () => reject(new Error('读取图纸失败'))
    })
  })
}

function errorText(err, fallback) {
  let msg = String((err && (err.message || err.errMsg)) || '').trim()
  if (/cloud\.downloadFile:fail/i.test(msg)) {
    msg = '施工图下载失败，请检查网络后在记录里重新打开该图纸再保存'
  } else if (/cronet|errcode:\s*-108|downloadFile:fail/i.test(msg)) {
    msg = '网络下载失败，请切换 Wi-Fi 或稍后在「记录」里重新打开再保存'
  }
  return msg || fallback || '操作失败'
}

function requireAlbumPrivacy() {
  return privacy.ensure().then((ok) => {
    if (!ok) throw new Error('未同意隐私保护指引')
  })
}

function authorizeAlbumWrite(stampedPath) {
  const path = String(stampedPath || '').trim()
  if (!path) return Promise.reject(new Error('图片路径无效，请稍后再试'))
  return new Promise((resolve, reject) => {
    const runSave = (filePath) =>
      new Promise((res, rej) => {
        wx.saveImageToPhotosAlbum({
          filePath,
          success: res,
          fail: (err) => {
            if (privacy.isPrivacyDeny(err)) privacy.ensure()
            else if (privacy.isScopeDeny(err)) {
              privacy.openSettingModal('需要相册权限', '保存图纸需要允许写入相册。')
            }
            rej(err)
          }
        })
      })
    const requestAuth = (filePath) => {
      wx.authorize({
        scope: 'scope.writePhotosAlbum',
        success: () => runSave(filePath).then(resolve, reject),
        fail: () => {
          privacy.openSettingModal('需要相册权限', '保存图纸需要允许写入相册。')
          reject(new Error('需要相册写入权限'))
        }
      })
    }
    wx.getSetting({
      success: (res) => {
        const auth = res && res.authSetting
        if (auth && auth['scope.writePhotosAlbum']) runSave(path).then(resolve, reject)
        else requestAuth(path)
      },
      fail: () => requestAuth(path)
    })
  })
}

function saveToAlbum(filePath, options) {
  const mirror = !!(options && options.mirror)
  let chain = Promise.resolve(filePath)
  if (mirror) chain = chain.then(mirrorLocalImage)
  return requireAlbumPrivacy()
    .then(() => chain)
    .then((local) =>
      stampSheetWatermark(local).catch((e) => {
        console.warn('[files] watermark skipped', e && (e.message || e.errMsg))
        return local
      })
    )
    .then((stamped) => authorizeAlbumWrite(stamped))
}

function resolveSheetPath(localPath, remote, previewSrc) {
  const local = String(localPath || '').trim()
  if (isValidDownloadRef(local) && local.indexOf('cloud://') !== 0 && local.indexOf('http') !== 0 && local.indexOf('https') !== 0) {
    return Promise.resolve(local)
  }
  const primary = String(remote || local || '').trim()
  const alt = String(previewSrc || '').trim()
  const tryFetch = (id) => downloadRetry(id, 3)
  if (!isValidDownloadRef(primary)) {
    if (isValidDownloadRef(alt)) return tryFetch(alt)
    return Promise.reject(new Error('施工图还在加载，请稍后再保存'))
  }
  return tryFetch(primary).catch((e) => {
    if (!isValidDownloadRef(alt) || alt === primary) throw e
    return tryFetch(alt)
  })
}

/** 结果页打开前预热施工图临时链接，缩短首屏等待 */
function warmCloudUrl(url) {
  const src = String(url || '').trim()
  if (!src) return Promise.resolve()
  if (src.indexOf('cloud://') === 0) {
    return imageInfoLocalPath(src)
      .then((path) => {
        cache[src] = path
      })
      .catch(() => download(src).catch(() => {}))
  }
  return new Promise((resolve) => {
    wx.downloadFile({
      url: src,
      success: () => resolve(),
      fail: () => resolve()
    })
  })
}

module.exports = {
  download,
  downloadRetry,
  tempUrl,
  readJson,
  uploadJson,
  uploadPng,
  writeTempBase64Png,
  mirrorLocalImage,
  saveToAlbum,
  resolveSheetPath,
  isValidDownloadRef,
  imageInfoLocalPath,
  errorText,
  warmCloudUrl
}
