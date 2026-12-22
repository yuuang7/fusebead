// 逐项消融：node ablate.js [变体名...]
// 每个变体 = 引擎目录（或当前引擎副本 + 文本补丁）+ 额外参数；在通用测试图上统计
//   误拆：相邻格原图 ΔE≤2 却不同色号    误并：相邻格原图 ΔE≥6 却同色号
//   块边：相邻色块原图均色差 ≤5 却不同色号，占全部色块边界的比例
// 同时输出对比图 out/ablate.png（每行一张图：原图 | 各变体）
const fs = require('fs'), path = require('path')
const { PNG } = require('../../functions/memes/node_modules/pngjs')
const SRC = path.join(__dirname, '../../functions/memes/fuseBeadLocal')
const VAR_DIR = path.join(__dirname, 'out', 'variants')

const VARIANTS = {
  原引擎: { dir: path.join(__dirname, 'engine-baseline'), api: { merge_delta_e: 5 } },
  当前: {},
  调色板不去重: { patches: [['quantize.js', 'const paletteSep = Math.max(MIN_PALETTE_SEPARATION, sameDe)', 'const paletteSep = 0']] },
  关灰度保护: { patches: [['paletteMatrix.js', "} else if (cs < 6 && cp > cs + 3) {", "} else if (false) {"]] },
  关明暗保名额: { patches: [['quantize.js', 'reserveExtremeSlots(state, opts.max_colors, 8)', '0']] },
  关线条保底: { opts: { preserve_edge: false } },
  高平滑: { opts: { detail_tolerance: 6 } },
  关闭同色整理: { patches: [['quantize.js', 'const perceptual = !dither && sameDe > 0', 'const perceptual = false']] }
}

const CASES = (process.env.CASES ||
  'p64.jpg,p1027.jpg,p1005.jpg,p338.jpg,p91.jpg,p433.jpg,p237.jpg,p1025.jpg,p1062.jpg,cartoon.png').split(',')

function buildEngine(name) {
  const v = VARIANTS[name]
  if (v.dir) return v.dir
  if (!v.patches || !v.patches.length) return SRC
  const dst = path.join(VAR_DIR, name)
  fs.rmSync(dst, { recursive: true, force: true })
  fs.cpSync(SRC, dst, { recursive: true })
  for (const [file, from, to] of v.patches) {
    const f = path.join(dst, file)
    const s = fs.readFileSync(f, 'utf8')
    if (!s.includes(from)) throw new Error(`补丁未命中：${name} ${file} ${from}`)
    fs.writeFileSync(f, s.replace(from, to))
  }
  return dst
}

function load(dir) {
  return {
    fromApiParams: require(path.join(dir, 'processOptions')).fromApiParams,
    extractSubject: require(path.join(dir, 'segmentation')).extractSubject,
    quantize: require(path.join(dir, 'quantize')),
    loadCatalog: require(path.join(dir, 'paletteCatalog')).loadCatalog,
    color: require(path.join(dir, 'color')),
    decodeImage: require(path.join(dir, 'decode')).decodeImage,
    thumb: require(dir).renderGridThumbnail
  }
}

function sourceLab(img, W, H, rgbToLab) {
  const lab = []
  for (let cy = 0; cy < H; cy++) {
    const y0 = Math.floor((cy * img.height) / H), y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * img.height) / H))
    for (let cx = 0; cx < W; cx++) {
      const x0 = Math.floor((cx * img.width) / W), x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * img.width) / W))
      let r = 0, g = 0, b = 0, n = 0
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const o = (y * img.width + x) * 4
        r += img.data[o]; g += img.data[o + 1]; b += img.data[o + 2]; n++
      }
      lab.push(rgbToLab(r / n, g / n, b / n))
    }
  }
  return lab
}

function regionBorder(labels, src, W, H, T, de) {
  const N = W * H, comp = new Int32Array(N).fill(-1), st = []
  for (let s = 0; s < N; s++) {
    if (comp[s] >= 0 || labels[s] < 0) continue
    const id = st.length, c = { l: labels[s], n: 0, L: 0, a: 0, b: 0 }
    st.push(c); comp[s] = id
    const stack = [s]
    while (stack.length) {
      const p = stack.pop(); c.n++; c.L += src[p].L; c.a += src[p].a; c.b += src[p].b
      const x = p % W, y = (p / W) | 0
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
        const q = ny * W + nx
        if (comp[q] >= 0 || labels[q] !== c.l) continue
        comp[q] = id; stack.push(q)
      }
    }
  }
  const mean = st.map((c) => ({ L: c.L / c.n, a: c.a / c.n, b: c.b / c.n }))
  const cache = new Map()
  let all = 0, bad = 0
  for (let i = 0; i < N; i++) {
    if (comp[i] < 0) continue
    const x = i % W
    for (const j of [x + 1 < W ? i + 1 : -1, i + W < N ? i + W : -1]) {
      if (j < 0 || comp[j] < 0 || comp[j] === comp[i]) continue
      const k = Math.min(comp[i], comp[j]) * st.length + Math.max(comp[i], comp[j])
      let d = cache.get(k)
      if (d == null) { d = de(mean[comp[i]], mean[comp[j]]); cache.set(k, d) }
      all++
      if (d <= T) bad++
    }
  }
  return (100 * bad) / Math.max(1, all)
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(VARIANTS)
const log = console.log
console.log = () => {}
const engines = names.map((n) => ({ name: n, e: load(buildEngine(n)), opts: VARIANTS[n].opts || {}, api: VARIANTS[n].api || {} }))
const ref = engines[0].e
const TILE = Number(process.env.TILE || 220), G = 4
const sheet = new PNG({ width: (names.length + 1) * (TILE + G) + G, height: CASES.length * (TILE + G) + G })
sheet.data.fill(235)
function blit(img, ox, oy) {
  const s = Math.max(img.width, img.height) / TILE
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
    const sx = Math.floor(x * s), sy = Math.floor(y * s)
    if (sx >= img.width || sy >= img.height) continue
    const i = (sy * img.width + sx) * 4, o = ((oy + y) * sheet.width + ox + x) * 4
    for (let c = 0; c < 3; c++) sheet.data[o + c] = img.data[i + c]
  }
}

const sums = names.map(() => ({ split: 0, merge: 0, border: 0, de: 0, n: 0 }))
const rows = []
CASES.forEach((file, r) => {
  const buf = fs.readFileSync(path.join(__dirname, 'img', file))
  const img = ref.decodeImage(buf)
  const long = Math.max(img.width, img.height)
  const W = Math.round((78 * img.width) / long), H = Math.round((78 * img.height) / long)
  const style = /cartoon/.test(file) ? 'cartoon' : 'realistic'
  const src = sourceLab(img, W, H, ref.color.rgbToLab)
  const de = (a, b) => ref.color.deltaE(a, b, 'ciede2000')
  blit(img, G, G + r * (TILE + G))
  const row = { 图: file }
  engines.forEach(({ name, e, opts: extra, api }, ci) => {
    const opts = e.fromApiParams(Object.assign({ render_style: style, grid_width: W, grid_height: H, max_colors: 24, merge_delta_e: 3 }, api))
    if (style === 'realistic') opts.region_flatten = false
    Object.assign(opts, extra)
    const q = e.quantize.quantizeCells(e.quantize.buildCellGrid(e.extractSubject(buf, opts), opts), e.loadCatalog(opts.palette_catalog), opts)
    const pal = q.palette.map((c) => c.lab)
    let sN = 0, sS = 0, dN = 0, dM = 0, err = 0, n = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x
      if (q.labels[i] < 0) continue
      err += de(src[i], pal[q.labels[i]]); n++
      for (const j of [x + 1 < W ? i + 1 : -1, y + 1 < H ? i + W : -1]) {
        if (j < 0 || q.labels[j] < 0) continue
        const d = de(src[i], src[j])
        if (d <= 2) { sN++; if (q.labels[i] !== q.labels[j]) sS++ }
        if (d >= 6) { dN++; if (q.labels[i] === q.labels[j]) dM++ }
      }
    }
    const m = { split: (100 * sS) / Math.max(1, sN), merge: (100 * dM) / Math.max(1, dN), border: regionBorder(q.labels, src, W, H, 5, de), de: err / n }
    for (const k of Object.keys(m)) sums[ci][k] += m[k]
    sums[ci].n++
    row[name] = `${m.split.toFixed(1)}/${m.merge.toFixed(1)}/${m.border.toFixed(1)}/${m.de.toFixed(2)}`
    blit(PNG.sync.read(e.thumb({ cellsW: q.cellsW, cellsH: q.cellsH, labels: q.labels, palette: q.palette }, TILE)), G + (ci + 1) * (TILE + G), G + r * (TILE + G))
  })
  rows.push(row)
})
const avg = { 图: '平均' }
names.forEach((name, ci) => {
  const s = sums[ci]
  avg[name] = `${(s.split / s.n).toFixed(1)}/${(s.merge / s.n).toFixed(1)}/${(s.border / s.n).toFixed(1)}/${(s.de / s.n).toFixed(2)}`
})
rows.push(avg)
for (let i = 3; i < sheet.data.length; i += 4) sheet.data[i] = 255
const f = path.join(__dirname, 'out', process.env.OUT || 'ablate.png')
fs.writeFileSync(f, PNG.sync.write(sheet))
console.log = log
log('每格：误拆% / 误并% / 块边% / 平均ΔE（越低越好）')
console.table(rows)
log(f)
