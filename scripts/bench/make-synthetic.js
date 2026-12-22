// 生成合成测试图 img/synthetic.png：色块斜交界、各种粗细的细线、平滑渐变、低反差暖灰
// node scripts/bench/make-synthetic.js
const fs = require('fs')
const path = require('path')
const { PNG } = require('../../functions/memes/node_modules/pngjs')

const S = 800
const png = new PNG({ width: S, height: S })

function put(x, y, c) {
  const o = (y * S + x) * 4
  png.data[o] = c[0]
  png.data[o + 1] = c[1]
  png.data[o + 2] = c[2]
  png.data[o + 3] = 255
}

function mix(a, b, t) {
  return [0, 1, 2].map((i) => Math.round(a[i] * (1 - t) + b[i] * t))
}

for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    let c
    if (y < 400 && x < 400) {
      // 左上：红、蓝、黄、绿四块，斜线交界
      if (x + y < 300) c = [214, 40, 48]
      else if (x - y > 60) c = [36, 86, 196]
      else if (y - x > 60) c = [238, 196, 40]
      else c = [40, 150, 80]
    } else if (y < 400) {
      // 右上：白底细线 1/2/3/5 px，横、竖、斜
      c = [246, 244, 240]
      const lx = x - 400
      if ([40, 41].includes(lx) || (lx >= 90 && lx < 93) || (lx >= 140 && lx < 145)) c = [30, 30, 34]
      if (lx === 10) c = [200, 30, 40]
      if (Math.abs(lx - (y - 0)) <= 1 && lx > 180) c = [40, 70, 190]
      if (y === 300 || y === 301) c = [30, 30, 34]
      if (y >= 340 && y < 342 && lx > 200) c = [200, 30, 40]
    } else if (x < 400) {
      // 左下：三条横向平滑渐变（肤色、天空、紫到橙）
      const t = x / 399
      const band = Math.floor((y - 400) / 134)
      if (band === 0) c = mix([250, 222, 200], [150, 92, 70], t)
      else if (band === 1) c = mix([210, 232, 250], [30, 70, 150], t)
      else c = mix([120, 60, 160], [240, 150, 50], t)
    } else {
      // 右下：低反差暗暖色（像那只猫），中间夹一块暗灰
      const t = (x - 400) / 399
      c = mix([96, 74, 56], [128, 106, 86], t)
      const dy = y - 600
      const dx = x - 600
      if (dx * dx + dy * dy < 90 * 90) c = [74, 72, 74]
      if (dx * dx + dy * dy < 30 * 30) c = [150, 90, 86]
    }
    put(x, y, c)
  }
}

const out = path.join(__dirname, 'img', 'synthetic.png')
fs.writeFileSync(out, PNG.sync.write(png))
console.log(out)
