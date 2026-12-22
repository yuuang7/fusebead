// 列出结果调色板中色差低于阈值的颜色对：node scripts/bench/palette-gap.js [图片...]
const fs = require('fs')
const path = require('path')
const L = require('../../functions/memes/fuseBeadLocal')
const { deltaE, rgbToLab } = require('../../functions/memes/fuseBeadLocal/color')
const imgs = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(path.join(__dirname, 'img')).map((f) => path.join(__dirname, 'img', f))
const log = console.log
console.log = () => {}
for (const f of imgs) {
  for (const style of ['realistic', 'cartoon']) {
    const out = L.processFuseBeadImage(fs.readFileSync(f), { render_style: style, grid_width: 78, grid_height: 78, max_colors: 24, merge_delta_e: 3 })
    const pal = out.meta.palette
    const counts = {}
    for (const l of out.gridData.labels) if (l >= 0) counts[l] = (counts[l] || 0) + 1
    const pairs = []
    for (let i = 0; i < pal.length; i++)
      for (let j = i + 1; j < pal.length; j++) {
        const d = deltaE(rgbToLab(...pal[i].rgb), rgbToLab(...pal[j].rgb), 'ciede2000')
        if (d < 3) pairs.push(`${pal[i].code}(${counts[pal[i].index] || 0})~${pal[j].code}(${counts[pal[j].index] || 0}) ΔE${d.toFixed(2)}`)
      }
    log(path.basename(f), style, pal.length + '色', pairs.join('  ') || '无近似色对')
  }
}
