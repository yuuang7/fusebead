const { deltaE } = require('./color')
const { loadCatalog, CATALOG_FILES } = require('./paletteCatalog')

/** 抽样格数：够估平均色差，耗时控制在一百多毫秒 */
const SAMPLE = 600
/** 最近一颗豆的色差超过它，算这格在色卡里没有接近的豆 */
const GAP_DE = 6
const MIN_GAP_SHARE = 0.2

function nearestDe(lab, colors) {
  let best = Infinity
  for (const c of colors) {
    const d = deltaE(lab, c.lab, 'ciede2000')
    if (d < best) best = d
  }
  return best
}

function colorWord(lab) {
  const C = Math.hypot(lab.a, lab.b)
  if (C < 6) return lab.L < 40 ? '深灰' : lab.L < 70 ? '中灰' : '浅灰'
  let h = (Math.atan2(lab.b, lab.a) * 180) / Math.PI
  if (h < 0) h += 360
  let hue = h < 40 || h >= 340 ? '红' : h < 75 ? '棕' : h < 110 ? '黄' : h < 170 ? '绿' : h < 250 ? '蓝' : '紫'
  if (hue === '黄' && lab.L < 50) hue = '棕'
  const tone = lab.L < 40 ? '暗' : lab.L > 75 ? '浅' : ''
  return tone + hue
}

function describeGaps(gaps) {
  const count = new Map()
  for (const lab of gaps) {
    const w = colorWord(lab)
    count.set(w, (count.get(w) || 0) + 1)
  }
  return Array.from(count.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map((e) => e[0])
    .join('、')
}

/** 只在同尺寸的豆之间建议：Artkal C 是 2.6mm 迷你豆，Artkal M 是 5mm，MARD/COCO 两种尺寸都有 */
const SIZE_ONLY = { 'artkal-c197': 'mini_2_6mm', 'artkal-m221': 'midi_5mm' }

/**
 * 当前色卡对这张图覆盖差、换一套色卡明显更准时，给一句换色卡的建议，否则返回空串。
 * 只比「每格取色卡里最近一颗豆」的平均色差，和选色、平滑无关，反映的是色卡本身的缺档。
 */
function catalogAdvice(cellLab, catalogId, beadSpec) {
  if (!cellLab || cellLab.length < 50) return ''
  const step = Math.max(1, Math.floor(cellLab.length / SAMPLE))
  const sample = []
  for (let i = 0; i < cellLab.length; i += step) sample.push(cellLab[i])
  const current = loadCatalog(catalogId)
  const gaps = []
  let cur = 0
  for (const lab of sample) {
    const d = nearestDe(lab, current.colors)
    cur += d
    if (d > GAP_DE) gaps.push(lab)
  }
  cur /= sample.length
  const gapShare = gaps.length / sample.length
  if (gapShare < MIN_GAP_SHARE) return ''
  let best = null
  for (const id of Object.keys(CATALOG_FILES)) {
    if (id === current.catalog_id) continue
    if (SIZE_ONLY[id] && SIZE_ONLY[id] !== beadSpec) continue
    const alt = loadCatalog(id)
    let sum = 0
    for (const lab of sample) sum += nearestDe(lab, alt.colors)
    const de = sum / sample.length
    if (!best || de < best.de) best = { title: alt.title, de }
  }
  if (!best || best.de > cur - 1 || best.de > cur * 0.85) return ''
  return (
    '色卡建议：这张图约 ' +
    Math.round(gapShare * 100) +
    '% 的颜色在 ' +
    catalogName(current.title) +
    '里没有接近的豆（多为' +
    describeGaps(gaps) +
    '）。换用 ' +
    catalogName(best.title) +
    '，色差预计降低约 ' +
    Math.round((1 - best.de / cur) * 100) +
    '%，可在「配置图纸」里切换色卡后重新生成'
  )
}

/** 「MARD 221 色」读作「MARD 221 色卡」，其余标题本身已是完整名称 */
function catalogName(title) {
  return String(title).replace(/色$/, '色卡')
}

module.exports = { catalogAdvice }
