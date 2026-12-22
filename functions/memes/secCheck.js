let decodeMod
let jpegMod

function decodeImage(buf) {
  if (!decodeMod) decodeMod = require('./fuseBeadLocal/decode')
  return decodeMod.decodeImage(buf)
}

function asImageBuffer(raw) {
  if (!decodeMod) decodeMod = require('./fuseBeadLocal/decode')
  return decodeMod.asImageBuffer(raw)
}

function jpegLib() {
  if (jpegMod === undefined) {
    try {
      jpegMod = require('jpeg-js')
    } catch (e) {
      jpegMod = null
    }
  }
  return jpegMod
}

/** 与前端 cloud.js 约定：code !== 0 时展示 message */
const SEC_REJECT_CODE = 40301
const SEC_REJECT_MSG = '所发布内容含违规信息'

/** 1 资料 2 评论 3 论坛 4 社交日志 */
const SCENE_PROFILE = 1
const SCENE_COMMENT = 2
const SCENE_SOCIAL = 4

const IMG_SEC_MAX_BYTES = 1024 * 1024
const TEXT_MAX_LEN = 2500

class PublishSecurityError extends Error {
  constructor() {
    super(SEC_REJECT_MSG)
    this.code = SEC_REJECT_CODE
  }
}

function skipSecCheck() {
  return process.env.SKIP_SEC_CHECK === '1' || process.env.SKIP_SEC_CHECK === 'true'
}

function errCodeOf(resOrErr) {
  if (!resOrErr) return undefined
  if (resOrErr.errCode != null) return resOrErr.errCode
  if (resOrErr.errcode != null) return resOrErr.errcode
  return undefined
}

function isRiskyApiCode(code) {
  return code === 87014 || code === 87015 || code === 40001
}

function assertMsgPass(res) {
  const code = errCodeOf(res)
  if (code != null && code !== 0) {
    if (isRiskyApiCode(code)) throw new PublishSecurityError()
    const msg = (res && (res.errMsg || res.errmsg)) || '内容安全检测失败'
    throw new Error(msg)
  }
  const result = (res && res.result) || res || {}
  const suggest = String(result.suggest || '').toLowerCase()
  if (suggest === 'risky' || suggest === 'review') throw new PublishSecurityError()
  if (suggest === 'pass') return
  const label = Number(result.label)
  if (label && label !== 100) throw new PublishSecurityError()
}

function downscaleRgba(rgba, srcW, srcH, maxSide) {
  const side = Math.max(srcW, srcH)
  if (side <= maxSide) {
    return { data: rgba, width: srcW, height: srcH }
  }
  const scale = maxSide / side
  const dstW = Math.max(1, Math.round(srcW * scale))
  const dstH = Math.max(1, Math.round(srcH * scale))
  const dst = Buffer.alloc(dstW * dstH * 4)
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y / dstH) * srcH))
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x / dstW) * srcW))
      const si = (sy * srcW + sx) * 4
      const di = (y * dstW + x) * 4
      dst[di] = rgba[si]
      dst[di + 1] = rgba[si + 1]
      dst[di + 2] = rgba[si + 2]
      dst[di + 3] = rgba[si + 3]
    }
  }
  return { data: dst, width: dstW, height: dstH }
}

function bufferForImgSecCheck(rawBuf) {
  const buf = asImageBuffer(rawBuf)
  if (!buf.length) throw new Error('图片数据为空')
  if (buf.length <= IMG_SEC_MAX_BYTES) {
    const isPng = buf[0] === 0x89 && buf[1] === 0x50
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8
    if (isPng || isJpeg) {
      return { contentType: isPng ? 'image/png' : 'image/jpeg', value: buf }
    }
  }
  const jpeg = jpegLib()
  if (!jpeg) {
    return buf.length <= IMG_SEC_MAX_BYTES
      ? { contentType: 'application/octet-stream', value: buf.slice(0, IMG_SEC_MAX_BYTES) }
      : null
  }
  const img = decodeImage(buf)
  let sample = downscaleRgba(img.data, img.width, img.height, 640)
  for (let q = 85; q >= 35; q -= 10) {
    for (const maxSide of [640, 480, 360, 240]) {
      sample = downscaleRgba(img.data, img.width, img.height, maxSide)
      const encoded = jpeg.encode(
        { data: sample.data, width: sample.width, height: sample.height },
        q
      )
      if (encoded.data.length && encoded.data.length <= IMG_SEC_MAX_BYTES) {
        return { contentType: 'image/jpeg', value: Buffer.from(encoded.data) }
      }
    }
  }
  return null
}

function createSecCheck({ cloud }) {
  async function checkText(openid, content, scene) {
    if (skipSecCheck()) return
    const text = String(content || '').trim()
    if (!text) return
    const body = text.slice(0, TEXT_MAX_LEN)
    const res = await cloud.openapi.security.msgSecCheck({
      openid,
      version: 2,
      scene: scene || SCENE_SOCIAL,
      content: body
    })
    assertMsgPass(res)
  }

  async function checkTexts(openid, parts, scene) {
    if (skipSecCheck()) return
    const list = []
    ;(parts || []).forEach((p) => {
      const s = String(p || '').trim()
      if (s) list.push(s)
    })
    for (let i = 0; i < list.length; i++) {
      await checkText(openid, list[i], scene)
    }
  }

  async function checkImageBuffer(openid, buffer) {
    if (skipSecCheck()) return
    const media = bufferForImgSecCheck(buffer)
    if (!media || !media.value || !media.value.length) {
      console.warn('[secCheck] image too large to sample for imgSecCheck')
      return
    }
    try {
      await cloud.openapi.security.imgSecCheck({ media })
    } catch (e) {
      const code = errCodeOf(e)
      if (isRiskyApiCode(code)) throw new PublishSecurityError()
      console.warn('[secCheck] imgSecCheck', code, e && (e.errMsg || e.message))
      throw e
    }
  }

  async function checkImageFileID(fileID, downloadCloudBuffer) {
    if (!fileID) return null
    const buf = await downloadCloudBuffer(fileID)
    if (!skipSecCheck()) await checkImageBuffer(null, buf)
    return buf
  }

  return {
    SEC_REJECT_CODE,
    SEC_REJECT_MSG,
    SCENE_PROFILE,
    SCENE_COMMENT,
    SCENE_SOCIAL,
    PublishSecurityError,
    checkText,
    checkTexts,
    checkImageBuffer,
    checkImageFileID
  }
}

module.exports = {
  SEC_REJECT_CODE,
  SEC_REJECT_MSG,
  SCENE_PROFILE,
  SCENE_COMMENT,
  SCENE_SOCIAL,
  PublishSecurityError,
  createSecCheck
}
