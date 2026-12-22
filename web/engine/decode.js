const { PNG } = require('pngjs')
let jpeg
try {
  jpeg = require('jpeg-js')
} catch (e) {
  jpeg = null
}

function decodePng(buffer) {
  const png = PNG.sync.read(buffer)
  return {
    width: png.width,
    height: png.height,
    data: png.data
  }
}

function readJpegOrientation(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return 1
  let i = 2
  while (i + 4 < buf.length) {
    if (buf[i] !== 0xff) break
    const marker = buf[i + 1]
    if (marker === 0xe1) {
      const len = buf.readUInt16BE(i + 2)
      const start = i + 4
      if (start + 6 < buf.length && buf.toString('ascii', start, start + 6) === 'Exif\0\0') {
        const tiff = start + 6
        const le = buf[tiff] === 0x49 && buf[tiff + 1] === 0x49
        const read16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o))
        const read32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o))
        const ifd0 = tiff + read32(tiff + 4)
        const n = read16(ifd0)
        for (let e = 0; e < n; e++) {
          const ent = ifd0 + 2 + e * 12
          if (read16(ent) === 0x0112) return read16(ent + 8) || 1
        }
      }
      i += 2 + len
      continue
    }
    if (marker === 0xda) break
    const len = buf.readUInt16BE(i + 2)
    i += 2 + len
  }
  return 1
}

function applyOrientation(rgba, w, h, orientation) {
  const o = orientation || 1
  if (o === 1) return { data: rgba, width: w, height: h }
  const out = Buffer.alloc(w * h * 4)
  let nw = w
  let nh = h
  if (o >= 5 && o <= 8) {
    nw = h
    nh = w
  }
  const dst = Buffer.alloc(nw * nh * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = (y * w + x) * 4
      let dx = x
      let dy = y
      if (o === 2) dx = w - 1 - x
      else if (o === 3) {
        dx = w - 1 - x
        dy = h - 1 - y
      } else if (o === 4) dy = h - 1 - y
      else if (o === 5) {
        dx = y
        dy = w - 1 - x
      } else if (o === 6) {
        dx = h - 1 - y
        dy = x
      } else if (o === 7) {
        dx = h - 1 - y
        dy = w - 1 - x
      } else if (o === 8) {
        dx = y
        dy = x
      }
      const di = (dy * nw + dx) * 4
      dst[di] = rgba[si]
      dst[di + 1] = rgba[si + 1]
      dst[di + 2] = rgba[si + 2]
      dst[di + 3] = rgba[si + 3]
    }
  }
  return { data: dst, width: nw, height: nh }
}

function decodeJpeg(buffer) {
  if (!jpeg) throw new Error('jpeg-js 未安装，无法解码 JPG')
  const orientation = readJpegOrientation(buffer)
  // jpeg-js 默认 formatAsRGBA:true，data 已是 4 通道；按 3 通道步进会把图拆成灰白糊
  const img = jpeg.decode(buffer, { useTArray: true, formatAsRGBA: true })
  const { width, height, data } = img
  const need = width * height * 4
  let rgba
  if (data.length >= need && data.length % 4 === 0) {
    rgba = Buffer.from(data.buffer, data.byteOffset, need)
  } else if (data.length >= width * height * 3) {
    rgba = Buffer.alloc(need)
    for (let i = 0, j = 0; i < width * height; i++, j += 3) {
      const o = i * 4
      rgba[o] = data[j]
      rgba[o + 1] = data[j + 1]
      rgba[o + 2] = data[j + 2]
      rgba[o + 3] = 255
    }
  } else {
    throw new Error('JPEG 解码尺寸异常')
  }
  const oriented = applyOrientation(rgba, width, height, orientation)
  return { width: oriented.width, height: oriented.height, data: oriented.data }
}

function asImageBuffer(buf) {
  if (!buf) throw new Error('图片数据为空')
  if (Buffer.isBuffer(buf)) return buf
  if (buf instanceof Uint8Array) return Buffer.from(buf)
  if (buf instanceof ArrayBuffer) return Buffer.from(buf)
  if (typeof buf === 'string') return Buffer.from(buf, 'base64')
  if (buf.data && (Buffer.isBuffer(buf.data) || buf.data instanceof Uint8Array)) {
    return Buffer.from(buf.data)
  }
  return Buffer.from(buf)
}

const PIPELINE_MAX_EDGE = 1280

function fitPipeline(img) {
  const width = img.width
  const height = img.height
  const edge = Math.max(width, height)
  if (!width || !height || edge <= PIPELINE_MAX_EDGE) return img
  const scale = PIPELINE_MAX_EDGE / edge
  const tw = Math.max(1, Math.round(width * scale))
  const th = Math.max(1, Math.round(height * scale))
  const src = img.data
  const dst = Buffer.allocUnsafe(tw * th * 4)
  for (let y = 0; y < th; y++) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / th))
    const row = sy * width
    for (let x = 0; x < tw; x++) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / tw))
      const si = (row + sx) * 4
      const di = (y * tw + x) * 4
      dst[di] = src[si]
      dst[di + 1] = src[si + 1]
      dst[di + 2] = src[si + 2]
      dst[di + 3] = src[si + 3]
    }
  }
  return { width: tw, height: th, data: dst }
}

function decodeImage(buffer) {
  const buf = asImageBuffer(buffer)
  if (!buf.length) throw new Error('图片数据为空')
  let img
  if (buf[0] === 0x89 && buf[1] === 0x50) img = decodePng(buf)
  else if (buf[0] === 0xff && buf[1] === 0xd8) img = decodeJpeg(buf)
  else throw new Error('仅支持 PNG / JPEG')
  return fitPipeline(img)
}

module.exports = {
  decodeImage,
  asImageBuffer
}
