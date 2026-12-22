/** 铺豆网格最大 104，长边 1280 已经够用。 */
const UPLOAD_MAX_EDGE = 1280
/** 一次云函数调用的照片上限。再大 base64 会超过云函数入参。 */
const UPLOAD_MAX_BYTES = 140 * 1024

function getImageInfo(src) {
  return new Promise((resolve, reject) => {
    wx.getImageInfo({
      src,
      success: resolve,
      fail: (err) => reject(new Error((err && err.errMsg) || '读取图片信息失败'))
    })
  })
}

function fileSize(src) {
  return new Promise((resolve) => {
    wx.getFileSystemManager().getFileInfo({
      filePath: src,
      success: (res) => resolve((res && res.size) || 0),
      fail: () => resolve(0)
    })
  })
}

/** 安卓真机上 http://tmp、http://usr 给 wx.uploadFile 会报 file path invalid。 */
function isHttpPath(path) {
  return /^https?:\/\//i.test(String(path || ''))
}

function fits(meta) {
  if (!meta || !meta.edge) return false
  if (meta.edge > UPLOAD_MAX_EDGE + 8) return false
  if (meta.size && meta.size > UPLOAD_MAX_BYTES) return false
  return true
}

function userFile(ext) {
  const root = String(wx.env.USER_DATA_PATH || '').replace(/\/+$/, '')
  return root + '/up-' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.' + ext
}

function sweepStaged() {
  try {
    const fs = wx.getFileSystemManager()
    const names = fs.readdirSync(wx.env.USER_DATA_PATH) || []
    names.forEach((name) => {
      if (/^up-/.test(name)) {
        try { fs.unlinkSync(String(wx.env.USER_DATA_PATH).replace(/\/+$/, '') + '/' + name) } catch (e) {}
      }
    })
  } catch (e) {}
}

function discardStaged(path) {
  const text = String(path || '')
  if (!text) return
  const fs = wx.getFileSystemManager()
  if (text.indexOf('/up-') >= 0) {
    try { fs.unlinkSync(text) } catch (e) {}
    return
  }
  if (text.indexOf('store') >= 0) {
    try { fs.removeSavedFile({ filePath: text }) } catch (e) {}
  }
}

function saveToStore(tempFilePath) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().saveFile({
      tempFilePath,
      success: (res) => resolve((res && res.savedFilePath) || ''),
      fail: (err) => reject(new Error((err && err.errMsg) || '照片转存失败'))
    })
  })
}

function writeUserFile(src) {
  const fs = wx.getFileSystemManager()
  const dest = userFile('jpg')
  return new Promise((resolve, reject) => {
    fs.readFile({
      filePath: src,
      encoding: 'base64',
      success: (res) => {
        if (!res || !res.data) {
          reject(new Error('照片读取失败'))
          return
        }
        fs.writeFile({
          filePath: dest,
          data: res.data,
          encoding: 'base64',
          success: () => resolve(dest),
          fail: (err) => reject(new Error((err && err.errMsg) || '照片缓存失败'))
        })
      },
      fail: (err) => reject(new Error((err && err.errMsg) || '照片读取失败'))
    })
  })
}

/**
 * 只用运行时认过的本地路径。
 * getImageInfo().path 会把 http://tmp 换成 wxfile://tmp_，uploadFile 才接受。
 */
async function usablePath(src) {
  const info = await getImageInfo(src)
  const reported = (info && info.path) || ''
  if (reported && !isHttpPath(reported)) {
    return { path: reported, width: info.width || 0, height: info.height || 0 }
  }
  const fromStore = await saveToStore(reported || src).catch(() => '')
  if (fromStore && !isHttpPath(fromStore)) {
    return { path: fromStore, width: info.width || 0, height: info.height || 0 }
  }
  const written = await writeUserFile(reported || src)
  const again = await getImageInfo(written).catch(() => null)
  const reopened = (again && again.path) || ''
  if (reopened && !isHttpPath(reopened)) {
    return {
      path: reopened,
      width: (again && again.width) || info.width || 0,
      height: (again && again.height) || info.height || 0
    }
  }
  const storedAgain = await saveToStore(written).catch(() => '')
  if (storedAgain && !isHttpPath(storedAgain)) {
    return { path: storedAgain, width: info.width || 0, height: info.height || 0 }
  }
  throw new Error('手机没有给出可上传的照片路径')
}

function compress(src, extra) {
  const options = Object.assign({ src }, extra || {})
  if (options.quality == null && !options.compressedWidth && !options.compressedHeight) options.quality = 60
  return new Promise((resolve) => {
    options.success = (res) => resolve((res && res.tempFilePath) || '')
    options.fail = () => resolve('')
    wx.compressImage(options)
  })
}

function dimensionOf(width, height, edge) {
  const limit = edge || UPLOAD_MAX_EDGE
  if (!width || width >= height) return { compressedWidth: limit }
  return { compressedHeight: limit }
}

function canvasJpeg(src, width, height, edge, quality) {
  const scale = edge / Math.max(width, height)
  const tw = Math.max(1, Math.round(width * scale))
  const th = Math.max(1, Math.round(height * scale))
  let canvas
  try {
    canvas = wx.createOffscreenCanvas({ type: '2d', width: tw, height: th })
  } catch (e) {
    return Promise.resolve('')
  }
  const ctx = canvas.getContext('2d')
  const img = canvas.createImage()
  return new Promise((resolve) => {
    img.onload = () => {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, tw, th)
      ctx.drawImage(img, 0, 0, tw, th)
      wx.canvasToTempFilePath({
        canvas,
        destWidth: tw,
        destHeight: th,
        fileType: 'jpg',
        quality: quality == null ? 0.7 : quality,
        success: (res) => resolve((res && res.tempFilePath) || ''),
        fail: () => resolve('')
      })
    }
    img.onerror = () => resolve('')
    img.src = src
  })
}

async function adopt(path) {
  if (!path) return null
  try {
    const usable = await usablePath(path)
    const size = await fileSize(usable.path)
    const edge = Math.max(usable.width, usable.height)
    if (!fits({ edge, size })) {
      discardStaged(usable.path)
      return null
    }
    return usable.path
  } catch (e) {
    return null
  }
}

async function smallEnough(path) {
  if (!path) return false
  const size = await fileSize(path)
  if (!size || size > UPLOAD_MAX_BYTES) return false
  const info = await getImageInfo(path).catch(() => null)
  if (!info) return true
  return Math.max(info.width || 0, info.height || 0) <= UPLOAD_MAX_EDGE + 8
}

/** 任意 10MB 以内的照片压成一张能放进一次云函数调用的 JPEG。 */
async function shrinkForCloud(src) {
  const info = await getImageInfo(src)
  const width = info.width || 0
  const height = info.height || 0
  const edge = Math.max(width, height)
  const path = info.path || src
  const size = await fileSize(path)
  if (edge && edge <= UPLOAD_MAX_EDGE && size > 0 && size <= UPLOAD_MAX_BYTES) return path
  const steps = [
    [50, 1280],
    [35, 960],
    [25, 720],
    [20, 480]
  ]
  for (let i = 0; i < steps.length; i++) {
    const dim = dimensionOf(width, height, steps[i][1])
    const out = await compress(path, Object.assign({ quality: steps[i][0] }, dim))
    if (await smallEnough(out)) return out
  }
  const painted = width && height ? await canvasJpeg(src, width, height, 480, 0.5) : ''
  if (await smallEnough(painted)) return painted
  const smaller = width && height ? await canvasJpeg(src, width, height, 360, 0.4) : ''
  if (await smallEnough(smaller)) return smaller
  throw new Error('照片压缩失败，请换一张再试')
}

async function prepareForUpload(src) {
  sweepStaged()
  const info = await getImageInfo(src)
  const edge = Math.max(info.width || 0, info.height || 0)
  const reported = info.path || src
  const size = await fileSize(reported)
  if (edge && edge <= UPLOAD_MAX_EDGE && (!size || size <= UPLOAD_MAX_BYTES)) {
    const ready = await usablePath(src)
    return ready.path
  }
  const base = !isHttpPath(reported) ? reported : src
  const attempts = [
    [45, 1280],
    [30, 960],
    [20, 720]
  ]
  for (let i = 0; i < attempts.length; i++) {
    const quality = attempts[i][0]
    const edgeLimit = attempts[i][1]
    const dim = dimensionOf(info.width, info.height, edgeLimit)
    const path =
      (await compress(base, Object.assign({ quality }, dim))) ||
      (await compress(base, dim)) ||
      (await compress(base, { quality }))
    const ready = await adopt(path)
    if (ready) return ready
  }
  const painted = info.width && info.height ? await canvasJpeg(src, info.width, info.height, 720) : ''
  const ready = await adopt(painted)
  if (ready) return ready
  throw new Error('照片压缩失败，请换一张再试')
}

/** 进度停住这么久就放弃这一次，换一次重传，不干等系统 60 秒超时。 */
const STALL_MS = 12000
const UPLOAD_TRIES = 3

function uploadOnce(cloudPath, filePath, onProgress, stallMs, control) {
  const stall = stallMs || STALL_MS
  return new Promise((resolve, reject) => {
    if (!filePath || isHttpPath(filePath)) {
      reject(new Error('照片路径仍是临时地址，上传被系统拒绝'))
      return
    }
    let settled = false
    let stallTimer = null
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(stallTimer)
      fn(value)
    }
    let task = null
    const armStall = () => {
      clearTimeout(stallTimer)
      stallTimer = setTimeout(() => {
        try { task && task.abort && task.abort() } catch (e) {}
        finish(reject, new Error('上传卡住了'))
      }, stall)
    }
    task = wx.cloud.uploadFile({
      cloudPath,
      filePath,
      success: (up) => {
        if (up && up.fileID) finish(resolve, up.fileID)
        else finish(reject, new Error('上传没有返回文件'))
      },
      fail: (err) => finish(reject, new Error((err && err.errMsg) || '上传失败'))
    })
    armStall()
    if (control) {
      control.abort = () => {
        try { task && task.abort && task.abort() } catch (e) {}
        finish(reject, new Error('已改用中转上传'))
      }
    }
    if (task && typeof task.onProgressUpdate === 'function') {
      task.onProgressUpdate((res) => {
        armStall()
        if (typeof onProgress === 'function') onProgress((res && res.progress) || 0)
      })
    }
  })
}

/** options.keep 为真时成败都不删本地文件，由调用方在中转结束后清理。 */
async function uploadLocal(cloudPath, filePath, onProgress, options) {
  const opts = options || {}
  const tries = opts.tries || UPLOAD_TRIES
  const size = await fileSize(filePath)
  let last = null
  for (let i = 0; i < tries; i++) {
    try {
      const fileID = await uploadOnce(cloudPath, filePath, onProgress, opts.stallMs, opts.control)
      if (!opts.keep) setTimeout(() => discardStaged(filePath), 800)
      return fileID
    } catch (e) {
      last = e
      if (/path invalid|临时地址|已改用中转/.test((e && e.message) || '')) break
    }
  }
  if (!opts.keep) discardStaged(filePath)
  const kb = size ? Math.round(size / 1024) + 'KB' : '大小未知'
  throw new Error('照片上传失败（' + kb + '）：' + ((last && last.message) || '网络异常') + '。请换个网络或稍后再试')
}

function readBase64(filePath) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      encoding: 'base64',
      success: (res) => {
        if (res && res.data) resolve(res.data)
        else reject(new Error('照片读取失败'))
      },
      fail: (err) => reject(new Error((err && err.errMsg) || '照片读取失败'))
    })
  })
}

module.exports = {
  UPLOAD_MAX_EDGE,
  UPLOAD_MAX_BYTES,
  getImageInfo,
  fileSize,
  prepareForUpload,
  shrinkForCloud,
  uploadLocal,
  readBase64,
  discardStaged
}
