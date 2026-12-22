/** 记录 / 图库卡片共用的标题与格子文案 */
function parseGridFromText(text) {
  const m = String(text || '').match(/(\d+)\s*[×x]\s*(\d+)/)
  if (!m) return ''
  return m[1] + ' × ' + m[2]
}

function jobGridLine(job, caption) {
  const meta = (job && job.bead_meta) || {}
  const gw = Number(meta.grid_width) || 0
  const gh = Number(meta.grid_height) || 0
  if (gw && gh) return gw + ' × ' + gh
  return parseGridFromText(caption)
}

function gallerySizeText(gw, gh, fallback) {
  const w = Number(gw) || 0
  const h = Number(gh) || 0
  if (w && h) return w + '×' + h
  return fallback || '拼豆图'
}

function cardTitle(caption, sizeText) {
  const c = String(caption || '').trim()
  if (c && c.indexOf('拼豆 ') !== 0 && c.length <= 24) return c
  const fromCaption = parseGridFromText(c)
  if (fromCaption) return fromCaption + ' 拼豆图'
  return sizeText || '拼豆图'
}

module.exports = { cardTitle, jobGridLine, parseGridFromText, gallerySizeText }