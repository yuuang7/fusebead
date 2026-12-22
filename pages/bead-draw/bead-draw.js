const api = require('../../utils/api')
const jobs = require('../../utils/jobs')
const files = require('../../utils/files')
const beadForm = require('../../utils/beadForm')
const beadPalettes = require('../../utils/fuseBeadPalettes')
const gridLabels = require('../../utils/gridLabels')
const privacy = require('../../utils/privacy')

const EMPTY = '#f4f4f5'
const VIEW_BG = '#e7eef2'

function clamp(n, a, b) {
  return Math.max(a, Math.min(b, n))
}

function hexRgb(hex) {
  const s = String(hex || '').replace('#', '')
  if (s.length !== 6) return [244, 244, 245]
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)]
}

function hexInk(hex) {
  const rgb = hexRgb(hex)
  return rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 > 170 ? '#243038' : '#ffffff'
}

function mirrorPlan(labels, w, h, dir, axisAt, source) {
  const vertical = dir === 'x'
  const limit = vertical ? w : h
  const ops = []
  let sourceCount = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const coord = vertical ? x : y
      if (source === 'low' ? coord >= axisAt : coord <= axisAt) continue
      const mirrored = Math.round(axisAt * 2 - coord)
      if (mirrored < 0 || mirrored >= limit || mirrored === coord) continue
      const si = y * w + x
      const di = vertical ? y * w + mirrored : mirrored * w + x
      if (labels[si] >= 0) sourceCount++
      if (labels[di] === labels[si]) continue
      ops.push({ i: di, from: labels[di], to: labels[si] })
    }
  }
  if (!sourceCount) return { ops: [], kind: 'empty' }
  if (!ops.length) return { ops: [], kind: 'same' }
  return { ops: ops, kind: 'filled' }
}

function shiftPlan(labels, w, h, dx, dy) {
  let any = false
  const next = new Array(labels.length).fill(-1)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const from = labels[y * w + x]
      if (from >= 0) any = true
      const nx = x + dx
      const ny = y + dy
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
      next[ny * w + nx] = from
    }
  }
  if (!any) return { ops: [], kind: 'empty' }
  const ops = []
  for (let i = 0; i < labels.length; i++) {
    if (next[i] !== labels[i]) ops.push({ i: i, from: labels[i], to: next[i] })
  }
  return { ops: ops, kind: ops.length ? 'moved' : 'edge' }
}

function mirrorIndex(i, w, h, dir, axisAt) {
  if (i < 0) return -1
  const x = i % w
  const y = (i - x) / w
  if (dir === 'x') {
    const mx = Math.round(axisAt * 2 - x)
    if (mx < 0 || mx >= w || mx === x) return -1
    return y * w + mx
  }
  const my = Math.round(axisAt * 2 - y)
  if (my < 0 || my >= h || my === y) return -1
  return my * w + x
}

function floodOps(labels, w, h, start, to) {
  const from = labels[start]
  if (from === to) return []
  const seen = new Uint8Array(labels.length)
  const stack = [start]
  const ops = []
  seen[start] = 1
  while (stack.length) {
    const i = stack.pop()
    ops.push({ i: i, from: from, to: to })
    const x = i % w
    const y = (i - x) / w
    if (x > 0 && !seen[i - 1] && labels[i - 1] === from) {
      seen[i - 1] = 1
      stack.push(i - 1)
    }
    if (x + 1 < w && !seen[i + 1] && labels[i + 1] === from) {
      seen[i + 1] = 1
      stack.push(i + 1)
    }
    if (y > 0 && !seen[i - w] && labels[i - w] === from) {
      seen[i - w] = 1
      stack.push(i - w)
    }
    if (y + 1 < h && !seen[i + w] && labels[i + w] === from) {
      seen[i + w] = 1
      stack.push(i + w)
    }
  }
  return ops
}

const HOLD_STILL = 576
const DRAW_START = 576
const codeFontCache = Object.create(null)

function dominantRgb(data, sw, sh, x0, y0, x1, y1) {
  const left = clamp(Math.floor(x0), 0, sw)
  const top = clamp(Math.floor(y0), 0, sh)
  const right = clamp(Math.ceil(x1), 0, sw)
  const bottom = clamp(Math.ceil(y1), 0, sh)
  if (right <= left || bottom <= top) return null
  const levels = 6
  const bins = levels * levels * levels
  const step = 256 / levels
  const count = new Uint32Array(bins)
  const sumR = new Uint32Array(bins)
  const sumG = new Uint32Array(bins)
  const sumB = new Uint32Array(bins)
  let n = 0
  let alpha = 0
  for (let y = top; y < bottom; y++) {
    let o = (y * sw + left) * 4
    for (let x = left; x < right; x++) {
      const a = data[o + 3]
      n++
      alpha += a
      if (a >= 16) {
        const r = data[o]
        const g = data[o + 1]
        const b = data[o + 2]
        const key =
          Math.min(levels - 1, (r / step) | 0) * levels * levels +
          Math.min(levels - 1, (g / step) | 0) * levels +
          Math.min(levels - 1, (b / step) | 0)
        count[key]++
        sumR[key] += r
        sumG[key] += g
        sumB[key] += b
      }
      o += 4
    }
  }
  if (!n) return null
  if (alpha / n < 16) return [255, 255, 255]
  let best = 0
  let bestN = 0
  for (let k = 0; k < bins; k++) {
    if (count[k] > bestN) {
      bestN = count[k]
      best = k
    }
  }
  if (!bestN) return [255, 255, 255]
  return [
    Math.round(sumR[best] / bestN),
    Math.round(sumG[best] / bestN),
    Math.round(sumB[best] / bestN)
  ]
}

function fitCodeFont(ctx, code, size) {
  const key = size + ':' + code
  const cached = codeFontCache[key]
  if (cached != null) {
    if (cached > 0) ctx.font = cached + 'px sans-serif'
    return cached
  }
  const maxW = size - Math.max(4, Math.round(size * 0.18))
  if (maxW < 8) {
    codeFontCache[key] = 0
    return 0
  }
  let font = Math.min(Math.floor(size * 0.42), Math.floor(size - 4))
  if (font < 6) {
    codeFontCache[key] = 0
    return 0
  }
  ctx.font = font + 'px sans-serif'
  const measured = ctx.measureText ? ctx.measureText(code).width : 0
  const width = measured > 0 ? measured : font * (code.length * 0.72 + 0.25)
  if (width > maxW) font = Math.floor(font * maxW / width)
  if (font < 6) font = 0
  if (font > 0) ctx.font = font + 'px sans-serif'
  codeFontCache[key] = font
  return font
}

function catalogLabel(catalogId) {
  const id = String(catalogId || 'mard-221')
  const row = beadPalettes.PALETTE_CATALOGS.find((item) => item.id === id)
  if (!row) return 'MARD 221'
  if (id === 'mard-291') return 'MARD 291'
  if (id === 'artkal-m221') return 'Artkal M'
  if (id === 'artkal-c197') return 'Artkal C'
  if (id === 'coco-291') return 'COCO'
  return 'MARD 221'
}

function compactPalette(palette, baseLen, labels, groups, brush) {
  if (!palette || palette.length <= baseLen) {
    return { palette: palette || [], labels: labels, groups: groups, brush: brush, changed: false }
  }
  const keep = new Set()
  const note = (index) => {
    if (index >= baseLen && index < palette.length) keep.add(index)
  }
  for (let i = 0; i < labels.length; i++) note(labels[i])
  for (let g = 0; g < groups.length; g++) {
    const ops = groups[g] || []
    for (let n = 0; n < ops.length; n++) {
      note(ops[n].from)
      note(ops[n].to)
    }
  }
  note(brush)
  if (keep.size === palette.length - baseLen) {
    return { palette: palette, labels: labels, groups: groups, brush: brush, changed: false }
  }
  const remap = new Map()
  const used = []
  const mapIndex = (index) => {
    if (typeof index !== 'number' || index < baseLen) return index
    if (remap.has(index)) return remap.get(index)
    const item = palette[index]
    if (!item || !item.code) return -1
    const next = baseLen + used.length
    remap.set(index, next)
    used.push(item)
    return next
  }
  const nextLabels = labels.slice()
  for (let i = 0; i < nextLabels.length; i++) nextLabels[i] = mapIndex(nextLabels[i])
  const nextGroups = []
  for (let g = 0; g < groups.length; g++) {
    const ops = groups[g] || []
    const nextOps = new Array(ops.length)
    for (let n = 0; n < ops.length; n++) {
      nextOps[n] = { i: ops[n].i, from: mapIndex(ops[n].from), to: mapIndex(ops[n].to) }
    }
    nextGroups.push(nextOps)
  }
  return {
    palette: palette.slice(0, baseLen).concat(used),
    labels: nextLabels,
    groups: nextGroups,
    brush: mapIndex(brush),
    changed: true
  }
}

function catalogGroups(catalogId) {
  const swatches = beadForm.ownedFromCatalog(catalogId).ownedSwatches
  const map = {}
  const order = []
  for (let i = 0; i < swatches.length; i++) {
    const item = swatches[i]
    const letter = String(item.code || '').replace(/\d+.*/, '') || item.code
    if (!map[letter]) {
      map[letter] = []
      order.push(letter)
    }
    map[letter].push(item)
  }
  return order.map((letter) => ({ letter, colors: map[letter] }))
}

Page({
  data: {
    loading: true,
    saving: false,
    colors: [],
    groups: [],
    tool: 'paint',
    brush: -1,
    brushCode: '',
    erasing: false,
    brushHex: EMPTY,
    brushText: '先选一个颜色',
    hint: '先选颜色再涂。没选颜色时，拖动可以移动画面。',
    rulesOpen: false,
    catalogLabel: 'MARD 221',
    canUndo: false,
    canRedo: false,
    moreOpen: false,
    hasRef: false,
    refOn: false,
    refText: '垫照片',
    axisMode: '',
    axisAt: 0,
    axisPurpose: '',
    symOn: false,
    symDir: 'x',
    symAt: 0,
    catalogOpen: false,
    previewW: 72,
    previewH: 72,
    canvasW: 320,
    canvasH: 320,
    navTitle: '照图画',
    sourceThumb: '',
    gridMeta: ''
  },

  onLoad(query) {
    this.jobId = (query && query.id) || ''
    this._adjustMode = !!(query && (query.adjust === '1' || query.adjust === 'true'))
    this._textMode = !!(query && query.mode === 'text')
    this._startReplace = !!(query && (query.replace === '1' || query.replace === 'true'))
    if (!this.jobId) {
      wx.showToast({ title: '参数缺失', icon: 'none' })
      this.scheduleLeave(600)
      return
    }
    this._labels = null
    this._base = null
    this._palette = []
    this._rgb = []
    this._undo = []
    this._redo = []
    this._dirty = false
    this.loadGrid()
  },

  scheduleLeave(delay) {
    this.clearLeaveTimer()
    this._leaveTimer = setTimeout(() => {
      this._leaveTimer = null
      if (!this._left) wx.navigateBack()
    }, delay)
  },

  clearLeaveTimer() {
    if (!this._leaveTimer) return
    clearTimeout(this._leaveTimer)
    this._leaveTimer = null
  },

  noop() {},

  async loadGrid() {
    try {
      const grid = await api.getBeadGrid(this.jobId)
      const w = Number(grid.cells_w) || 0
      const h = Number(grid.cells_h) || 0
      const labels = gridLabels.decodeLabels(grid)
      if (!w || !h || labels.length !== w * h) throw new Error('格子数量和图纸尺寸对不上，请重新生成后再画')
      this._w = w
      this._h = h
      this._labels = labels
      this._base = labels.slice()
      this._baseLen = (grid.palette || []).length
      this._palette = (grid.palette || []).map((item) => {
        let hex = (item && item.hex) || ''
        if (!hex && item && item.rgb) {
          const r = item.rgb
          const n = (v) => {
            const x = Math.max(0, Math.min(255, Math.round(Number(v) || 0)))
            return (x < 16 ? '0' : '') + x.toString(16)
          }
          hex =
            '#' +
            n(Array.isArray(r) ? r[0] : r.r) +
            n(Array.isArray(r) ? r[1] : r.g) +
            n(Array.isArray(r) ? r[2] : r.b)
        }
        return {
          code: item.code || '',
          name: item.name || '',
          hex: hex || '#cccccc'
        }
      })
      this._rgb = this._palette.map((item) => hexRgb(item.hex))
      const fit = 64 / Math.max(w, h, 1)
      const previewW = Math.max(1, Math.round(w * fit))
      const previewH = Math.max(1, Math.round(h * fit))
      this._previewW = previewW
      this._previewH = previewH
      this._previewDirty = true
      this._catalogId = grid.palette_catalog || 'mard-221'
      const win = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
      this._dpr = Math.min(2, win.pixelRatio || 2)
      await new Promise((resolve) => {
        this.setData(
          {
            groups: [],
            catalogOpen: false,
            catalogLabel: catalogLabel(this._catalogId),
            colors: this.colorList(),
            previewW,
            previewH,
            loading: false,
            navTitle: this._adjustMode ? '手动调整' : (this._textMode ? '文字图纸' : '照图画'),
            refText: '垫照片',
            gridMeta: w + ' × ' + h + ' 格子 · 5 mm'
          },
          resolve
        )
      })
      await this.mountCanvas()
      await this.layout()
      await this.mountPreview()
      if (this._adjustMode) await this.loadJobSourceRef()
      this.redraw()
      this.maybeShowRules()
      if (this._startReplace && this._adjustMode) this.onReplaceAll()
    } catch (e) {
      wx.showToast({ title: (e && e.message) || '暂时打不开画布', icon: 'none' })
      this.scheduleLeave(800)
    }
  },

  colorList() {
    return this._palette.map((item, index) => ({
      index,
      code: item.code,
      hex: item.hex
    }))
  },

  queryNode(selector) {
    return new Promise((resolve) => {
      wx.createSelectorQuery()
        .in(this)
        .select(selector)
        .fields({ node: true, size: true })
        .exec((res) => resolve(res && res[0]))
    })
  },

  async loadJobSourceRef() {
    if (!this._canvas) return
    let job = jobs.get(this.jobId)
    if (!job) {
      try {
        job = await jobs.fetchAndTrack(this.jobId)
      } catch (e) {
        return
      }
    }
    const url = job && job.source_download_url
    if (!url) return
    const remote = String(url).indexOf('cloud://') === 0 || String(url).indexOf('http') === 0
    let path = remote ? '' : url
    let thumb = remote ? url : path
    try {
      if (remote) path = await files.download(url)
      thumb = path
      const img = this._canvas.createImage()
      await new Promise((resolve, reject) => {
        img.onload = resolve
        img.onerror = reject
        img.src = path
      })
      this._ref = img
      this.resetRefPlace()
      this.prepareRefPixels(img)
      this.setData({ hasRef: true, refOn: true, refText: '原图开', sourceThumb: thumb })
      this.redraw()
    } catch (e) {
      if (thumb) this.setData({ sourceThumb: thumb })
    }
  },

  async mountCanvas() {
    for (let i = 0; i < 4; i++) {
      const el = await this.queryNode('#drawCanvas')
      if (el && el.node) {
        this._canvas = el.node
        this._ctx = el.node.getContext('2d')
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 60 * (i + 1)))
    }
    throw new Error('画布初始化失败')
  },

  mountPreview() {
    return new Promise((resolve) => {
      wx.createSelectorQuery()
        .in(this)
        .select('#drawPreview')
        .fields({ node: true, size: true })
        .exec((res) => {
          const el = res && res[0]
          if (el && el.node) {
            this._preview = el.node
            this._previewCtx = el.node.getContext('2d')
            const dpr = this._dpr || 2
            el.node.width = Math.max(1, Math.round(this._previewW * dpr))
            el.node.height = Math.max(1, Math.round(this._previewH * dpr))
            this._previewCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
          }
          resolve()
        })
    })
  },

  layout(options) {
    const keep = !!(options && options.keep)
    return new Promise((resolve) => {
      wx.createSelectorQuery()
        .in(this)
        .select('#drawViewport')
        .boundingClientRect()
        .exec((res) => {
          const rect = res && res[0]
          if (!rect || !rect.width || !rect.height) {
            if (!this._layoutRetried) {
              this._layoutRetried = true
              wx.nextTick(() => this.layout(options).then(resolve))
              return
            }
            resolve()
            return
          }
          this._layoutRetried = false
          this._viewW = rect.width
          this._viewH = rect.height
          this._rect = rect
          const place = () => {
            this.applyCanvasBuffer()
            const pad = 8
            const fit = Math.min((rect.width - pad * 2) / this._w, (rect.height - pad * 2) / this._h)
            this._minScale = Math.max(2, fit * 0.85)
            this._maxScale = Math.max(this._minScale + 4, 40)
            if (keep && this._scale) {
              this._scale = clamp(this._scale, this._minScale, this._maxScale)
              const pan = this.clampPan(this._panX || 0, this._panY || 0, this._scale)
              this._panX = pan.x
              this._panY = pan.y
            } else {
              this._scale = clamp(fit, this._minScale, this._maxScale)
              const pan = this.clampPan((rect.width - this._w * this._scale) / 2, (rect.height - this._h * this._scale) / 2, this._scale)
              this._panX = pan.x
              this._panY = pan.y
            }
            this.syncCanvasBox().then(resolve)
          }
          if (this.data.canvasW === rect.width && this.data.canvasH === rect.height) place()
          else this.setData({ canvasW: rect.width, canvasH: rect.height }, place)
        })
    })
  },

  applyCanvasBuffer() {
    const canvas = this._canvas
    const ctx = this._ctx
    const viewW = this._viewW || 0
    const viewH = this._viewH || 0
    if (!canvas || !ctx || !viewW || !viewH) return
    const dpr = this._dpr || 2
    const bw = Math.max(1, Math.round(viewW * dpr))
    const bh = Math.max(1, Math.round(viewH * dpr))
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw
      canvas.height = bh
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  },

  syncCanvasBox() {
    return this.queryNode('#drawCanvas').then((el) => {
      if (!el || !el.width || !el.height || !this._viewW || !this._viewH) return
      const sx = el.width / this._viewW
      const sy = el.height / this._viewH
      if (sx > 1.25 || sy > 1.25 || sx < 0.5 || sy < 0.5) return
      this._rect = {
        left: this._rect && this._rect.left != null ? this._rect.left : 0,
        top: this._rect && this._rect.top != null ? this._rect.top : 0,
        width: el.width,
        height: el.height
      }
    })
  },

  clampPan(x, y, scale) {
    const viewW = this._viewW || (this._rect && this._rect.width) || 320
    const viewH = this._viewH || (this._rect && this._rect.height) || 320
    const cw = this._w * scale
    const ch = this._h * scale
    const edge = 8
    let panX = x
    let panY = y
    if (cw <= viewW - edge * 2) panX = (viewW - cw) / 2
    else panX = clamp(x, viewW - cw - edge, edge)
    if (ch <= viewH - edge * 2) panY = (viewH - ch) / 2
    else panY = clamp(y, viewH - ch - edge, edge)
    return { x: panX, y: panY }
  },

  redraw() {
    const ctx = this._ctx
    const labels = this._labels
    if (!ctx || !labels) return
    const w = this._w
    const h = this._h
    const size = this._scale || 8
    const ox = this._panX || 0
    const oy = this._panY || 0
    const viewW = this._viewW || (this._rect && this._rect.width) || 320
    const viewH = this._viewH || (this._rect && this._rect.height) || 320
    ctx.fillStyle = VIEW_BG
    ctx.fillRect(0, 0, viewW, viewH)
    const showRef = !!(this._ref && this.data.refOn && this._ref.width && this._ref.height)
    const frame = showRef ? this.refFrame() : null
    if (frame) {
      const boxW = w * size
      const boxH = h * size
      ctx.save()
      ctx.beginPath()
      ctx.rect(ox, oy, boxW, boxH)
      ctx.clip()
      ctx.drawImage(
        this._ref,
        ox + frame.ix * size,
        oy + frame.iy * size,
        frame.dw * size,
        frame.dh * size
      )
      ctx.restore()
    }
    const x0 = Math.max(0, Math.floor(-ox / size))
    const y0 = Math.max(0, Math.floor(-oy / size))
    const x1 = Math.min(w, Math.ceil((viewW - ox) / size))
    const y1 = Math.min(h, Math.ceil((viewH - oy) / size))
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const idx = labels[y * w + x]
        const item = idx >= 0 ? this._palette[idx] : null
        if (item && item.hex) ctx.fillStyle = item.hex
        else if (showRef) continue
        else ctx.fillStyle = EMPTY
        ctx.fillRect(ox + x * size, oy + y * size, size + 0.8, size + 0.8)
      }
    }
    const visibleCells = Math.max(0, x1 - x0) * Math.max(0, y1 - y0)
    if (size >= 14 && visibleCells <= 900) {
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const item = labels[y * w + x] >= 0 ? this._palette[labels[y * w + x]] : null
          if (!item || !item.code) continue
          const code = String(item.code)
          const font = fitCodeFont(ctx, code, size)
          if (!font) continue
          ctx.fillStyle = hexInk(item.hex)
          ctx.fillText(code, ox + x * size + size / 2, oy + y * size + size / 2)
        }
      }
    }
    if (size >= 6) {
      ctx.strokeStyle = 'rgba(44, 51, 56, 0.22)'
      ctx.lineWidth = 1
      ctx.beginPath()
      for (let x = x0; x <= x1; x++) {
        const px = Math.round(ox + x * size) + 0.5
        ctx.moveTo(px, oy + y0 * size)
        ctx.lineTo(px, oy + y1 * size)
      }
      for (let y = y0; y <= y1; y++) {
        const py = Math.round(oy + y * size) + 0.5
        ctx.moveTo(ox + x0 * size, py)
        ctx.lineTo(ox + x1 * size, py)
      }
      ctx.stroke()
    }
    const guide = this.data.axisMode || (this.data.symOn ? this.data.symDir : '')
    if (guide === 'x' || guide === 'y') {
      const at = Number(this.data.axisMode ? this.data.axisAt : this.data.symAt) || 0
      ctx.strokeStyle = '#e34234'
      ctx.lineWidth = 2
      ctx.beginPath()
      if (guide === 'x') {
        const px = Math.round(ox + (at + 0.5) * size) + 0.5
        ctx.moveTo(px, oy)
        ctx.lineTo(px, oy + h * size)
      } else {
        const py = Math.round(oy + (at + 0.5) * size) + 0.5
        ctx.moveTo(ox, py)
        ctx.lineTo(ox + w * size, py)
      }
      ctx.stroke()
    }
    if (this._aimOn && this._aimCell >= 0) {
      const col = this._aimCell % w
      const row = (this._aimCell - col) / w
      ctx.strokeStyle = '#0b6bcb'
      ctx.lineWidth = Math.max(2, Math.round(size * 0.12))
      const inset = ctx.lineWidth / 2
      ctx.strokeRect(
        ox + col * size + inset,
        oy + row * size + inset,
        Math.max(1, size - ctx.lineWidth),
        Math.max(1, size - ctx.lineWidth)
      )
    }
    if (
      this._mode !== 'pan' &&
      this._mode !== 'pinch' &&
      !this._stroke &&
      this._mode !== 'recognize' &&
      this._mode !== 'draw'
    ) this.redrawPreview()
  },

  scheduleRedraw() {
    if (this._redrawQueued) return
    this._redrawQueued = true
    const run = () => {
      this._redrawQueued = false
      this.redraw()
    }
    const canvas = this._canvas
    if (canvas && canvas.requestAnimationFrame) canvas.requestAnimationFrame(run)
    else run()
  },

  redrawPreview() {
    const ctx = this._previewCtx
    const canvas = this._preview
    const labels = this._labels
    if (!ctx || !canvas || !labels) return
    const w = this._w
    const h = this._h
    const pw = this._previewW || 72
    const ph = this._previewH || 72
    if (this._previewDirty) {
      const dpr = this._dpr || 2
      let img = null
      try {
        img = ctx.createImageData(Math.round(pw * dpr), Math.round(ph * dpr))
      } catch (e) {
        img = null
      }
      if (img) {
        const data = img.data
        const bw = img.width
        const bh = img.height
        for (let py = 0; py < bh; py++) {
          const gy = Math.min(h - 1, Math.floor((py / bh) * h))
          for (let px = 0; px < bw; px++) {
            const gx = Math.min(w - 1, Math.floor((px / bw) * w))
            const idx = labels[gy * w + gx]
            const rgb = idx >= 0 && this._rgb[idx] ? this._rgb[idx] : [244, 244, 245]
            const o = (py * bw + px) * 4
            data[o] = rgb[0]
            data[o + 1] = rgb[1]
            data[o + 2] = rgb[2]
            data[o + 3] = 255
          }
        }
        this._previewPixels = img
        this._previewDirty = false
      }
    }
    if (this._previewPixels) ctx.putImageData(this._previewPixels, 0, 0)
  },

  point(t) {
    if (!t) return null
    if (t.clientX != null && t.clientY != null) return { x: t.clientX, y: t.clientY }
    if (t.pageX != null && t.pageY != null) return { x: t.pageX, y: t.pageY }
    const rect = this._rect || { left: 0, top: 0 }
    return { x: rect.left + (t.x || 0), y: rect.top + (t.y || 0) }
  },

  canvasLocal(x, y) {
    const rect = this._rect || { left: 0, top: 0, width: this._viewW || 1, height: this._viewH || 1 }
    const viewW = this._viewW || rect.width || 1
    const viewH = this._viewH || rect.height || 1
    const sx = (rect.width || viewW) / viewW
    const sy = (rect.height || viewH) / viewH
    return {
      x: (x - (rect.left || 0)) / (sx || 1),
      y: (y - (rect.top || 0)) / (sy || 1)
    }
  },

  cellAt(x, y) {
    if (!this._rect || !this._labels) return -1
    const local = this.canvasLocal(x, y)
    const size = this._scale || 1
    const col = Math.floor((local.x - (this._panX || 0)) / size)
    const row = Math.floor((local.y - (this._panY || 0)) / size)
    if (col < 0 || row < 0 || col >= this._w || row >= this._h) return -1
    return row * this._w + col
  },

  brushValue() {
    if (this.data.tool === 'erase') return -1
    if (this.data.tool !== 'paint') return null
    return this.data.brush >= 0 ? this.data.brush : null
  },

  hintFor(tool, brush) {
    if (tool === 'pick') return '点一格取色。空格有底图时，按这一格里最多的颜色对色号。'
    if (tool === 'ref') return '拖动底图，双指或右下角按钮改大小。'
    if (tool === 'view') return '拖动查看，不会涂色。双指或右下角按钮缩放。'
    if (tool === 'move') return '方向键每次挪一格。单指只移动画面。'
    if (tool === 'erase') return '点一下擦一格，拖动连续擦。'
    if (tool === 'bucket') return '点一块连在一起的同色区域，换成当前颜色。'
    if (brush < 0) return '先选颜色。没选颜色时，拖动可以移动画面。'
    return '点一下涂一格，拖动连续涂。双指缩放。'
  },

  maybeShowRules() {
    try {
      if (wx.getStorageSync('draw-rules-seen')) return
    } catch (e) {}
    this.setData({ rulesOpen: true })
  },

  onShowRules() {
    this.setData({ rulesOpen: true })
  },

  onCloseRules() {
    try {
      wx.setStorageSync('draw-rules-seen', 1)
    } catch (e) {}
    this.setData({ rulesOpen: false })
  },

  cancelStroke() {
    const stroke = this._stroke
    this._stroke = null
    if (!stroke || !stroke.length) return
    for (let i = stroke.length - 1; i >= 0; i--) this._labels[stroke[i].i] = stroke[i].from
    this._previewDirty = true
    this.redraw()
  },

  applyOps(ops) {
    if (!ops || !ops.length) return
    for (let i = 0; i < ops.length; i++) this._labels[ops[i].i] = ops[i].to
    this._undo.push(ops)
    if (this._undo.length > 30) this._undo.shift()
    this._redo = []
    this._dirty = this.pack().changes.length > 0
    this._previewDirty = true
    this.redraw()
    this.setData({ canUndo: true, canRedo: false })
  },

  paintIndex(cell, to) {
    if (cell < 0 || !this._labels) return false
    const from = this._labels[cell]
    if (from === to) return false
    if (!this._stroke) this._stroke = []
    let found = false
    for (let i = 0; i < this._stroke.length; i++) {
      if (this._stroke[i].i !== cell) continue
      this._stroke[i].to = to
      found = true
      break
    }
    if (!found) this._stroke.push({ i: cell, from: from, to: to })
    this._labels[cell] = to
    this._dirty = true
    this._previewDirty = true
    return true
  },

  mirrorOf(cell) {
    if (!this.data.symOn || cell < 0) return -1
    return mirrorIndex(cell, this._w, this._h, this.data.symDir, Number(this.data.symAt))
  },

  paintAt(x, y) {
    const to = this.brushValue()
    if (to == null) {
      wx.showToast({ title: '先选一个颜色', icon: 'none' })
      return
    }
    const cell = this.cellAt(x, y)
    const painted = this.paintIndex(cell, to)
    const mirrored = this.paintIndex(this.mirrorOf(cell), to)
    if (painted || mirrored) this.scheduleRedraw()
  },

  clearHold() {
    if (!this._holdTimer) return
    clearTimeout(this._holdTimer)
    this._holdTimer = null
  },

  clearTapTimer() {
    if (!this._tapTimer) return
    clearTimeout(this._tapTimer)
    this._tapTimer = null
  },

  dropAim() {
    this._aimOn = false
    this._aimCell = -1
  },

  armHold(pt) {
    this.clearHold()
    this.dropAim()
    this._holdFired = false
    this._holdCell = -1
    if (!pt) return
    this._aimOn = true
    this._aimCell = this.cellAt(pt.x, pt.y)
    this._holdPt = { x: pt.x, y: pt.y }
    this._holdTimer = setTimeout(() => {
      this._holdTimer = null
      this._holdFired = true
      this._mode = 'eyedrop'
      this.cancelStroke()
      this.sampleCell(this._holdPt.x, this._holdPt.y)
    }, 450)
    this.scheduleRedraw()
  },

  commitStroke() {
    if (this._stroke && this._stroke.length) {
      const ops = this._stroke.filter((op) => op.from !== op.to)
      if (ops.length) {
        this._undo.push(ops)
        if (this._undo.length > 30) this._undo.shift()
        this._redo = []
        this.setData({ canUndo: true, canRedo: false })
      }
    }
    this._stroke = null
  },

  undoLastSingle() {
    const ops = this._undo && this._undo[this._undo.length - 1]
    if (!ops || ops.length !== 1) return false
    this._undo.pop()
    this._labels[ops[0].i] = ops[0].from
    this._dirty = this.pack().changes.length > 0
    this._previewDirty = true
    this.setData({ canUndo: this._undo.length > 0 })
    this.scheduleRedraw()
    return true
  },

  onTouchStart(e) {
    if (this.data.loading || this.data.saving || this._leaving) return
    const touches = e.touches || []
    if (touches.length >= 2) {
      this.clearHold()
      this.dropAim()
      this.cancelStroke()
      this.beginPinch(touches)
      return
    }
    const pt = this.point(touches[0])
    if (!pt) return
    const tool = this.data.tool
    if (this._awaitReplace) {
      this._mode = 'replace'
      this._touch = { x: pt.x, y: pt.y }
      return
    }
    if (tool === 'bucket') {
      this._mode = 'bucket'
      this._touch = { x: pt.x, y: pt.y }
      return
    }
    if (tool === 'ref' && this._ref && this.data.refOn) {
      this._mode = 'ref'
      this._touch = {
        x: pt.x,
        y: pt.y,
        refX: this._refUserX || 0,
        refY: this._refUserY || 0
      }
      return
    }
    if (this.data.axisMode || tool === 'view' || tool === 'move') {
      this._mode = 'pan'
      this._touch = { x: pt.x, y: pt.y, panX: this._panX || 0, panY: this._panY || 0 }
      return
    }
    if (tool === 'pick') {
      this._mode = 'pick'
      this._touch = { x: pt.x, y: pt.y, panX: this._panX || 0, panY: this._panY || 0 }
      this.armHold(pt)
      return
    }
    if (this.brushValue() == null) {
      this._mode = 'need-color'
      this._touch = { x: pt.x, y: pt.y, panX: this._panX || 0, panY: this._panY || 0 }
      this.armHold(pt)
      return
    }
    this._mode = 'pending'
    this._touch = { x: pt.x, y: pt.y }
    this._stroke = []
    this.armHold(pt)
  },

  beginPinch(touches) {
    const a = this.point(touches[0])
    const b = this.point(touches[1])
    if (!a || !b) return
    const mid = this.canvasLocal((a.x + b.x) / 2, (a.y + b.y) / 2)
    const scale = this._scale || 8
    const dx = a.x - b.x
    const dy = a.y - b.y
    this._mode = 'pinch'
    this._stroke = null
    if (this.data.tool === 'ref' && this._ref && this.data.refOn) {
      const frame = this.refFrame()
      const grid = this._scale || 8
      const cx = (mid.x - (this._panX || 0)) / grid
      const cy = (mid.y - (this._panY || 0)) / grid
      this._pinch = {
        kind: 'ref',
        dist: Math.sqrt(dx * dx + dy * dy) || 1,
        scale: this._refUserScale || 1,
        baseW: frame ? frame.baseW : 1,
        baseH: frame ? frame.baseH : 1,
        fx: frame && frame.dw ? (cx - frame.ix) / frame.dw : 0.5,
        fy: frame && frame.dh ? (cy - frame.iy) / frame.dh : 0.5
      }
      return
    }
    this._pinch = {
      dist: Math.sqrt(dx * dx + dy * dy) || 1,
      scale,
      contentX: (mid.x - (this._panX || 0)) / scale,
      contentY: (mid.y - (this._panY || 0)) / scale
    }
  },

  onTouchMove(e) {
    const touches = e.touches || []
    if (touches.length >= 2) {
      this.clearHold()
      this.dropAim()
      if (this._mode !== 'pinch') {
        this.cancelStroke()
        this.beginPinch(touches)
      }
      if (!this._pinch) return
      const a = this.point(touches[0])
      const b = this.point(touches[1])
      const dist = Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y)) || 1
      if (this._pinch.kind === 'ref') {
        const scale = clamp(this._pinch.scale * (dist / this._pinch.dist), 0.25, 6)
        const mid = this.canvasLocal((a.x + b.x) / 2, (a.y + b.y) / 2)
        const grid = this._scale || 8
        const cx = (mid.x - (this._panX || 0)) / grid
        const cy = (mid.y - (this._panY || 0)) / grid
        const dw = this._pinch.baseW * scale
        const dh = this._pinch.baseH * scale
        this.applyRefFrame(cx - this._pinch.fx * dw, cy - this._pinch.fy * dh, scale)
        this.scheduleRedraw()
        return
      }
      const scale = clamp(this._pinch.scale * (dist / this._pinch.dist), this._minScale || 2, this._maxScale || 40)
      const mid = this.canvasLocal((a.x + b.x) / 2, (a.y + b.y) / 2)
      const pan = this.clampPan(mid.x - this._pinch.contentX * scale, mid.y - this._pinch.contentY * scale, scale)
      this._scale = scale
      this._panX = pan.x
      this._panY = pan.y
      this.scheduleRedraw()
      return
    }
    if (touches.length !== 1) return
    const pt = this.point(touches[0])
    if (!pt || !this._touch) return
    this._holdPt = { x: pt.x, y: pt.y }
    const movedX = pt.x - this._touch.x
    const movedY = pt.y - this._touch.y
    const moved = movedX * movedX + movedY * movedY
    let aimChanged = false
    if (this._aimOn) {
      const cell = this.cellAt(pt.x, pt.y)
      if (cell !== this._aimCell) {
        this._aimCell = cell
        aimChanged = true
      }
    }
    if (this._mode === 'eyedrop' || this._mode === 'recognize') return
    if (moved >= HOLD_STILL) {
      const aiming = this._aimOn
      this.clearHold()
      this.dropAim()
      if (aiming && this._mode === 'pending') this.scheduleRedraw()
    }
    if (this._mode === 'need-color') {
      if (moved >= HOLD_STILL) {
        this.clearHold()
        this.dropAim()
        this._mode = 'pan'
      } else {
        if (aimChanged && this._aimOn) this.scheduleRedraw()
        return
      }
    }
    if (this._mode === 'pick') {
      if (moved < 36) {
        if (aimChanged) this.scheduleRedraw()
        return
      }
      this.clearHold()
      this.dropAim()
      this._mode = 'pan'
    }
    if (this._mode === 'ref') {
      const grid = this._scale || 8
      this._refUserX = this._touch.refX + (pt.x - this._touch.x) / grid
      this._refUserY = this._touch.refY + (pt.y - this._touch.y) / grid
      this.scheduleRedraw()
      return
    }
    if (this._mode === 'pan') {
      const pan = this.clampPan(
        this._touch.panX + pt.x - this._touch.x,
        this._touch.panY + pt.y - this._touch.y,
        this._scale
      )
      this._panX = pan.x
      this._panY = pan.y
      this.scheduleRedraw()
      return
    }
    if (this._mode === 'pending') {
      if (moved < DRAW_START) {
        if (aimChanged && this._aimOn) this.scheduleRedraw()
        return
      }
      this._lastTap = null
      this._mode = 'draw'
      this.paintAt(this._touch.x, this._touch.y)
    }
    if (this._mode === 'draw') this.paintAt(pt.x, pt.y)
  },

  onTouchEnd(e) {
    if (e.touches && e.touches.length) return
    this.clearHold()
    this.dropAim()
    const held = this._holdFired || this._mode === 'eyedrop' || this._mode === 'recognize'
    this._holdFired = false
    const pt = this._touch
    const mode = this._mode
    this._mode = ''
    this._pinch = null
    this._touch = null
    if (held) {
      this._stroke = null
      this.dropAim()
      this.scheduleRedraw()
      return
    }
    if (pt && mode === 'replace') this.replaceAt(pt.x, pt.y)
    else if (pt && mode === 'bucket') this.floodAt(pt.x, pt.y)
    else if (pt && mode === 'pick') this.sampleCell(pt.x, pt.y)
    else if (pt && mode === 'need-color') wx.showToast({ title: '先选一个颜色', icon: 'none' })
    else if (pt && mode === 'pending') this.finishTap(pt)
    if (mode === 'draw') this.commitStroke()
    this.scheduleRedraw()
  },

  finishTap(pt) {
    const now = Date.now()
    const prev = this._lastTap
    if (prev && now - prev.t < 320) {
      const dx = pt.x - prev.x
      const dy = pt.y - prev.y
      if (dx * dx + dy * dy < 576) {
        this._lastTap = null
        this.pickAndPaint(prev.x, prev.y, prev)
        return
      }
    }
    const before = (this._undo && this._undo.length) || 0
    this.paintAt(pt.x, pt.y)
    this.commitStroke()
    this._lastTap = { t: now, x: pt.x, y: pt.y, before: before }
  },

  pickAndPaint(x, y, marker) {
    if (marker && this._undo && this._undo.length > marker.before) {
      const ops = this._undo.pop()
      if (ops) {
        for (let i = ops.length - 1; i >= 0; i--) this._labels[ops[i].i] = ops[i].from
      }
      this.setData({ canUndo: this._undo.length > 0 })
    }
    const cell = this.cellAt(x, y)
    let index = cell >= 0 && this._labels ? this._labels[cell] : -1
    if (index < 0) index = this.colorFromPhoto(x, y)
    if (index == null || index < 0) {
      this.scheduleRedraw()
      return
    }
    const code = (this._palette[index] && this._palette[index].code) || '这个颜色'
    if (wx.vibrateShort) wx.vibrateShort({ type: 'light' })
    this.syncBrush(index, false, () => {
      this._stroke = []
      this.paintAt(x, y)
      this.commitStroke()
      this.scheduleRedraw()
      wx.showToast({ title: '已选中 ' + code + ' 并涂上', icon: 'none' })
    })
  },

  colorFromPhoto(x, y) {
    if (!(this._ref && this.data.refOn)) {
      wx.showToast({ title: '这一格是空的', icon: 'none' })
      return -1
    }
    if (!this._refPixels) {
      wx.showToast({ title: '暂时读不到照片颜色', icon: 'none' })
      return -1
    }
    const rgb = this.photoRgbAt(x, y)
    if (!rgb) {
      wx.showToast({ title: '这里没有底图', icon: 'none' })
      return -1
    }
    const swatch = this.nearestSwatch(rgb)
    if (!swatch) return -1
    return this.ensureColor(swatch.code, swatch.hex)
  },

  syncBrush(index, erasing, done) {
    const finish = typeof done === 'function' ? done : null
    if (erasing) {
      this.setData({
        tool: 'erase',
        brush: -1,
        brushCode: '',
        erasing: true,
        brushHex: EMPTY,
        brushText: '橡皮',
        hint: this.hintFor('erase', -1),
        moreOpen: false
      }, finish)
      return
    }
    const item = this._palette[index] || {}
    this.setData({
      tool: 'paint',
      brush: index,
      brushCode: item.code || '',
      erasing: false,
      brushHex: item.hex || EMPTY,
      brushText: '正在涂 ' + (item.code || '颜色'),
      hint: this.hintFor('paint', index),
      moreOpen: false
    }, finish)
  },

  ensureColor(code, hex) {
    const key = String(code || '').trim().toUpperCase()
    if (!key) return -1
    for (let i = 0; i < this._palette.length; i++) {
      if (String(this._palette[i].code || '').toUpperCase() === key) return i
    }
    const clean = String(hex || '').replace('#', '')
    const item = { code: key, hex: '#' + (clean || 'cccccc') }
    this._palette.push(item)
    this._rgb.push(hexRgb(item.hex))
    return this._palette.length - 1
  },

  refFrame() {
    const img = this._ref
    const w = this._w
    const h = this._h
    if (!img || !img.width || !img.height || !w || !h) return null
    const fit = Math.min(w / img.width, h / img.height)
    const baseW = img.width * fit
    const baseH = img.height * fit
    const scale = this._refUserScale > 0 ? this._refUserScale : 1
    const dw = baseW * scale
    const dh = baseH * scale
    return {
      baseW: baseW,
      baseH: baseH,
      dw: dw,
      dh: dh,
      ix: (w - baseW) / 2 + (this._refUserX || 0) + (baseW - dw) / 2,
      iy: (h - baseH) / 2 + (this._refUserY || 0) + (baseH - dh) / 2
    }
  },

  applyRefFrame(ix, iy, scale) {
    const img = this._ref
    const w = this._w
    const h = this._h
    if (!img || !img.width || !img.height || !w || !h) return
    const fit = Math.min(w / img.width, h / img.height)
    const baseW = img.width * fit
    const baseH = img.height * fit
    const next = clamp(scale, 0.25, 6)
    const dw = baseW * next
    const dh = baseH * next
    this._refUserScale = next
    this._refUserX = ix - (w - baseW) / 2 - (baseW - dw) / 2
    this._refUserY = iy - (h - baseH) / 2 - (baseH - dh) / 2
  },

  resetRefPlace() {
    this._refUserX = 0
    this._refUserY = 0
    this._refUserScale = 1
  },

  photoRgbForCell(col, row) {
    const pixels = this._refPixels
    const img = this._ref
    const w = this._w
    const h = this._h
    if (!pixels || !img || !img.width || !img.height || !w || !h) return null
    if (col < 0 || row < 0 || col >= w || row >= h) return null
    const frame = this.refFrame()
    if (!frame || !(frame.dw > 0) || !(frame.dh > 0)) return null
    const ix = frame.ix
    const iy = frame.iy
    const dw = frame.dw
    const dh = frame.dh
    const imgRight = ix + dw
    const imgBottom = iy + dh
    let left = Math.max(col, ix)
    let top = Math.max(row, iy)
    let right = Math.min(col + 1, imgRight)
    let bottom = Math.min(row + 1, imgBottom)
    if (right <= left || bottom <= top) {
      const cx = clamp(col + 0.5, ix, imgRight)
      const cy = clamp(row + 0.5, iy, imgBottom)
      left = cx
      top = cy
      right = cx
      bottom = cy
    }
    const sw = this._refSampleW
    const sh = this._refSampleH
    const rgb = dominantRgb(
      pixels.data,
      sw,
      sh,
      ((left - ix) / dw) * sw,
      ((top - iy) / dh) * sh,
      ((Math.max(right, left) - ix) / dw) * sw,
      ((Math.max(bottom, top) - iy) / dh) * sh
    )
    if (rgb) return rgb
    const px = clamp(Math.floor(((clamp(col + 0.5, ix, imgRight) - ix) / dw) * sw), 0, sw - 1)
    const py = clamp(Math.floor(((clamp(row + 0.5, iy, imgBottom) - iy) / dh) * sh), 0, sh - 1)
    const o = (py * sw + px) * 4
    const data = pixels.data
    if (data[o + 3] < 16) return [255, 255, 255]
    return [data[o], data[o + 1], data[o + 2]]
  },

  photoRgbAt(x, y) {
    const cell = this.cellAt(x, y)
    if (cell < 0) return null
    const col = cell % this._w
    return this.photoRgbForCell(col, (cell - col) / this._w)
  },

  nearestSwatch(rgb) {
    const groups = catalogGroups(this._catalogId || 'mard-221')
    let best = null
    let bestD = Infinity
    for (let g = 0; g < groups.length; g++) {
      const colors = groups[g].colors || []
      for (let i = 0; i < colors.length; i++) {
        const c = hexRgb(colors[i].hex)
        const dr = c[0] - rgb[0]
        const dg = c[1] - rgb[1]
        const db = c[2] - rgb[2]
        const d = dr * dr * 2 + dg * dg * 4 + db * db * 3
        if (d < bestD) {
          bestD = d
          best = colors[i]
        }
      }
    }
    return best
  },

  recognizeAt(x, y) {
    if (!this._ref || !this.data.refOn) {
      wx.showToast({ title: '这一格是空的', icon: 'none' })
      return
    }
    if (!this._refPixels) {
      wx.showToast({ title: '暂时读不到照片颜色', icon: 'none' })
      return
    }
    const rgb = this.photoRgbAt(x, y)
    if (!rgb) {
      wx.showToast({ title: '这里没有底图', icon: 'none' })
      return
    }
    const swatch = this.nearestSwatch(rgb)
    if (!swatch) return
    const index = this.ensureColor(swatch.code, swatch.hex)
    if (index < 0) return
    if (wx.vibrateShort) wx.vibrateShort({ type: 'light' })
    this.syncBrush(index, false)
    wx.showToast({ title: '识别为 ' + swatch.code, icon: 'none' })
  },

  prepareRefPixels(img) {
    this._refPixels = null
    this._refSampleW = 0
    this._refSampleH = 0
    if (!img || !img.width || !img.height || typeof wx.createOffscreenCanvas !== 'function') return
    const edge = Math.max(img.width, img.height)
    const cells = Math.max(this._w || 1, this._h || 1)
    const want = Math.min(edge, Math.min(1024, Math.max(512, cells * 8)))
    const tries = [want]
    if (want > 512) tries.push(Math.min(512, edge))
    if (want > 256) tries.push(Math.min(256, edge))
    for (let i = 0; i < tries.length; i++) {
      const scale = Math.min(1, tries[i] / edge)
      const cw = Math.max(1, Math.round(img.width * scale))
      const ch = Math.max(1, Math.round(img.height * scale))
      try {
        const canvas = wx.createOffscreenCanvas({ type: '2d', width: cw, height: ch })
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0, cw, ch)
        this._refPixels = ctx.getImageData(0, 0, cw, ch)
        this._refSampleW = cw
        this._refSampleH = ch
        return
      } catch (e) {
        this._refPixels = null
      }
    }
  },

  sampleCell(x, y) {
    const cell = this.cellAt(x, y)
    if (cell < 0 || !this._labels) return
    const index = this._labels[cell]
    if (index < 0) {
      if (this._ref && this.data.refOn) {
        this.recognizeAt(x, y)
        return
      }
      wx.showToast({ title: '这一格是空的', icon: 'none' })
      return
    }
    if (wx.vibrateShort) wx.vibrateShort({ type: 'light' })
    this.syncBrush(index, false)
  },

  onPickUsed(e) {
    const index = Number(e.currentTarget.dataset.index)
    if (!Number.isInteger(index) || index < 0) return
    this.syncBrush(index, false)
  },

  onSwitchCatalog() {
    if (this.data.loading || this.data.saving) return
    const options = beadPalettes.PALETTE_CATALOGS
    wx.showActionSheet({
      itemList: options.map((item) => item.label),
      success: (res) => {
        const item = options[res.tapIndex]
        if (!item || item.id === this._catalogId) return
        this._catalogId = item.id
        const patch = { catalogLabel: catalogLabel(item.id) }
        if (this.data.catalogOpen) patch.groups = catalogGroups(item.id)
        this.setData(patch)
        wx.showToast({ title: '已换成' + item.label, icon: 'none' })
      }
    })
  },

  onToggleCatalog() {
    if (this.data.loading || this.data.saving) return
    const open = !this.data.catalogOpen
    this.setData({
      catalogOpen: open,
      groups: open ? catalogGroups(this._catalogId || 'mard-221') : [],
      moreOpen: false
    }, () => {
      this.layout({ keep: true }).then(() => this.redraw())
    })
  },

  onToggleMore() {
    if (this.data.loading || this.data.saving) return
    this.setData({ moreOpen: !this.data.moreOpen })
  },

  onZoom(e) {
    if (this.data.loading || this.data.saving || !this._w) return
    const dir = Number(e.currentTarget.dataset.dir)
    const current = this._scale || 8
    const next = clamp(current * (dir > 0 ? 1.25 : 0.8), this._minScale || 2, this._maxScale || 40)
    if (next === current) return
    const viewW = this._viewW || 320
    const viewH = this._viewH || 320
    const cx = viewW / 2
    const cy = viewH / 2
    const contentX = (cx - (this._panX || 0)) / current
    const contentY = (cy - (this._panY || 0)) / current
    const pan = this.clampPan(cx - contentX * next, cy - contentY * next, next)
    this._scale = next
    this._panX = pan.x
    this._panY = pan.y
    this.redraw()
  },

  onPickCatalog(e) {
    const index = this.ensureColor(e.currentTarget.dataset.code, e.currentTarget.dataset.hex)
    if (index < 0) return
    this.syncBrush(index, false)
  },

  onPickColor(e) {
    const index = Number(e.currentTarget.dataset.index)
    if (!Number.isInteger(index) || index < 0) return
    this.syncBrush(index, false)
  },

  onTool(e) {
    if (this.data.saving || this._leaving) return
    const tool = e.currentTarget.dataset.tool
    if (tool === 'erase') {
      this.syncBrush(-1, true)
      return
    }
    if (tool === 'pick') {
      this.setData({
        tool: 'pick',
        erasing: false,
        brushText: '取色',
        hint: this.hintFor('pick', this.data.brush),
        moreOpen: false
      })
      return
    }
    if (tool === 'bucket') {
      if (this.data.brush < 0) {
        wx.showToast({ title: '先选一个颜色', icon: 'none' })
        return
      }
      this.setData({
        tool: 'bucket',
        erasing: false,
        brushText: '油漆桶 ' + (this.data.brushCode || '颜色'),
        hint: this.hintFor('bucket', this.data.brush),
        moreOpen: false
      })
      return
    }
    if (tool === 'paint') {
      if (this.data.brush >= 0) {
        this.syncBrush(this.data.brush, false)
        return
      }
      this.setData({
        tool: 'paint',
        erasing: false,
        brushText: '先选一个颜色',
        hint: this.hintFor('paint', -1),
        moreOpen: false
      })
      return
    }
    if (tool !== 'view' && tool !== 'move') return
    this.setData({
      tool,
      erasing: false,
      brushText: tool === 'view' ? '查看画布' : '整体移动',
      hint: this.hintFor(tool, this.data.brush),
      moreOpen: false
    })
  },

  onShift(e) {
    if (this.data.loading || this.data.saving) return
    const dx = Number(e.currentTarget.dataset.dx)
    const dy = Number(e.currentTarget.dataset.dy)
    if (!dx && !dy) return
    const plan = shiftPlan(this._labels, this._w, this._h, dx, dy)
    if (plan.kind === 'empty') {
      wx.showToast({ title: '还没有格子可移动', icon: 'none' })
      return
    }
    if (!plan.ops.length) {
      wx.showToast({ title: '已经到边上了', icon: 'none' })
      return
    }
    this.applyOps(plan.ops)
  },

  onMirror(e) {
    if (this.data.loading || this.data.saving) return
    const dir = e.currentTarget.dataset.axis === 'y' ? 'y' : 'x'
    const span = dir === 'x' ? this._w : this._h
    this.setData({
      axisMode: dir,
      axisPurpose: 'copy',
      axisAt: (span - 1) / 2,
      brushText: '确定对称轴',
      hint: '红线是对称轴。先移动它，再选择用哪一侧补过去。',
      moreOpen: false
    }, () => this.redraw())
  },

  onNudgeAxis(e) {
    if (!this.data.axisMode) return
    const step = Number(e.currentTarget.dataset.step)
    const span = this.data.axisMode === 'x' ? this._w : this._h
    const next = Math.round((Number(this.data.axisAt) + step) * 2) / 2
    if (next < 0 || next > span - 1) {
      wx.showToast({ title: '轴已经到边上了', icon: 'none' })
      return
    }
    this.setData({ axisAt: next }, () => this.redraw())
  },

  onApplyMirror(e) {
    if (this.data.loading || this.data.saving || !this.data.axisMode) return
    const source = e.currentTarget.dataset.source === 'high' ? 'high' : 'low'
    const dir = this.data.axisMode
    const plan = mirrorPlan(this._labels, this._w, this._h, dir, Number(this.data.axisAt), source)
    if (plan.kind === 'empty') {
      wx.showToast({ title: '这一侧还没有格子', icon: 'none' })
      return
    }
    if (!plan.ops.length) {
      wx.showToast({ title: '另一侧已经一样', icon: 'none' })
      return
    }
    this.applyOps(plan.ops)
    this.closeAxis()
    wx.showToast({ title: dir === 'x' ? '已按左右补全' : '已按上下补全', icon: 'none' })
  },

  onCancelAxis() {
    this.closeAxis()
  },

  closeAxis() {
    if (!this.data.axisMode && this.data.brushText !== '确定对称轴') return
    const tool = this.data.tool
    let brushText = '先选一个颜色'
    if (tool === 'erase') brushText = '橡皮'
    else if (tool === 'pick') brushText = '取色'
    else if (tool === 'view') brushText = '查看画布'
    else if (tool === 'move') brushText = '整体移动'
    else if (tool === 'bucket') brushText = '油漆桶 ' + (this.data.brushCode || '颜色')
    else if (this.data.brush >= 0) brushText = '正在涂 ' + (this.data.brushCode || '颜色')
    this.setData({
      axisMode: '',
      axisPurpose: '',
      brushText,
      hint: this.hintFor(tool, tool === 'paint' ? this.data.brush : -1)
    }, () => this.redraw())
  },

  onFillRest() {
    if (this.data.loading || this.data.saving) return
    if (this.data.axisMode) return
    const to = this.data.erasing ? -1 : this.data.brush
    if (to < 0) {
      wx.showToast({ title: '先选一个颜色', icon: 'none' })
      return
    }
    const labels = this._labels
    if (!labels) return
    let empty = 0
    for (let i = 0; i < labels.length; i++) if (labels[i] < 0) empty++
    if (!empty) {
      wx.showToast({ title: '没有空格了', icon: 'none' })
      return
    }
    const code = (this._palette[to] && this._palette[to].code) || '当前色'
    this.setData({ moreOpen: false })
    wx.showModal({
      title: '剩下上色',
      content: '用 ' + code + ' 填满 ' + empty + ' 个空格？',
      confirmText: '填上',
      confirmColor: '#2FA394',
      success: (res) => {
        if (!res.confirm || !this._labels) return
        const ops = []
        for (let i = 0; i < this._labels.length; i++) {
          if (this._labels[i] >= 0) continue
          ops.push({ i: i, from: -1, to: to })
        }
        if (!ops.length) return
        this.applyOps(ops)
        wx.showToast({ title: '已用' + code + '补上', icon: 'none' })
      }
    })
  },

  chosenColor() {
    if (this.data.erasing || this.data.tool === 'erase') return -1
    return this.data.brush >= 0 ? this.data.brush : null
  },

  withMirrors(ops) {
    if (!this.data.symOn || !ops || !ops.length) return ops || []
    const seen = Object.create(null)
    const out = []
    for (let n = 0; n < ops.length; n++) {
      const op = ops[n]
      if (seen[op.i]) continue
      seen[op.i] = 1
      out.push(op)
      const mirror = this.mirrorOf(op.i)
      if (mirror < 0 || seen[mirror] || this._labels[mirror] === op.to) continue
      seen[mirror] = 1
      out.push({ i: mirror, from: this._labels[mirror], to: op.to })
    }
    return out
  },

  floodAt(x, y) {
    const to = this.chosenColor()
    if (to == null) {
      wx.showToast({ title: '先选一个颜色', icon: 'none' })
      return
    }
    const cell = this.cellAt(x, y)
    if (cell < 0 || !this._labels) return
    if (this._labels[cell] === to) {
      wx.showToast({ title: '已经是这个颜色', icon: 'none' })
      return
    }
    const ops = this.withMirrors(floodOps(this._labels, this._w, this._h, cell, to))
    if (!ops.length) return
    this.applyOps(ops)
  },

  onReplaceAll() {
    if (this.data.loading || this.data.saving) return
    if (this.chosenColor() == null) {
      wx.showToast({ title: '先选一个颜色', icon: 'none' })
      return
    }
    this._awaitReplace = true
    this.setData({
      moreOpen: false,
      hint: '点一颗要换掉的豆子，画面上同色都会换成当前颜色。'
    })
  },

  replaceAt(x, y) {
    this._awaitReplace = false
    const to = this.chosenColor()
    const cell = this.cellAt(x, y)
    if (to == null || cell < 0 || !this._labels) return
    const from = this._labels[cell]
    if (from < 0) {
      wx.showToast({ title: '先点一颗有颜色的豆子', icon: 'none' })
      return
    }
    if (from === to) {
      wx.showToast({ title: '再选一个不同的颜色', icon: 'none' })
      return
    }
    const labels = this._labels
    let count = 0
    for (let i = 0; i < labels.length; i++) if (labels[i] === from) count++
    const fromCode = (this._palette[from] && this._palette[from].code) || '当前色'
    const toCode = to < 0 ? '空' : ((this._palette[to] && this._palette[to].code) || '新颜色')
    wx.showModal({
      title: '同色都换',
      content: '把 ' + count + ' 颗 ' + fromCode + ' 都换成 ' + toCode + '？',
      confirmText: '替换',
      success: (res) => {
        if (!res.confirm) return
        const ops = []
        for (let i = 0; i < labels.length; i++) {
          if (labels[i] !== from) continue
          ops.push({ i: i, from: from, to: to })
        }
        this.applyOps(ops)
        wx.showToast({ title: '已换成 ' + toCode, icon: 'none' })
      }
    })
  },

  onToggleSym() {
    if (this.data.loading || this.data.saving) return
    if (this.data.symOn) {
      this.setData({
        symOn: false,
        hint: this.hintFor(this.data.tool, this.data.brush)
      }, () => this.redraw())
      wx.showToast({ title: '对称已关闭', icon: 'none' })
      return
    }
    this.setData({
      axisMode: 'x',
      axisPurpose: 'live',
      axisAt: (this._w - 1) / 2,
      brushText: '确定对称轴',
      hint: '红线是对称轴。确定后，一边下笔另一边一起出现。',
      moreOpen: false
    }, () => this.redraw())
  },

  onFlipSymAxis() {
    if (this.data.axisPurpose !== 'live' || !this.data.axisMode) return
    const dir = this.data.axisMode === 'x' ? 'y' : 'x'
    const span = dir === 'x' ? this._w : this._h
    this.setData({ axisMode: dir, axisAt: (span - 1) / 2 }, () => this.redraw())
  },

  onLiveSym() {
    if (!this.data.axisMode) return
    const tool = this.data.tool
    let brushText = '先选一个颜色'
    if (tool === 'erase') brushText = '橡皮'
    else if (tool === 'bucket') brushText = '油漆桶 ' + (this.data.brushCode || '颜色')
    else if (this.data.brush >= 0) brushText = '正在涂 ' + (this.data.brushCode || '颜色')
    this.setData({
      symOn: true,
      symDir: this.data.axisMode,
      symAt: Number(this.data.axisAt) || 0,
      axisMode: '',
      axisPurpose: '',
      brushText: brushText,
      hint: '一边下笔，另一边会一起出现。再点对称开可以关掉。'
    }, () => this.redraw())
    wx.showToast({ title: '对称已打开', icon: 'none' })
  },

  onRef() {
    if (this.data.loading || this.data.saving) return
    this.setData({ moreOpen: false })
    if (!this._ref) {
      this.pickRef()
      return
    }
    wx.showActionSheet({
      itemList: [this.data.refOn ? '隐藏底图' : '显示底图', '换一张图', '去掉底图'],
      success: (res) => {
        if (res.tapIndex === 0) this.setRefOn(!this.data.refOn)
        else if (res.tapIndex === 1) this.pickRef()
        else if (res.tapIndex === 2) this.clearRef()
      }
    })
  },

  setRefOn(on) {
    const patch = { refOn: on, refText: on ? '底图开' : '底图关' }
    if (!on && this.data.tool === 'ref') {
      patch.tool = 'paint'
      patch.hint = this.hintFor('paint', this.data.brush)
    }
    this.setData(patch, () => this.redraw())
  },

  onAdjustRef() {
    if (this.data.loading || this.data.saving) return
    if (!this._ref) {
      this.pickRef()
      return
    }
    if (!this.data.refOn) this.setRefOn(true)
    if (this.data.tool === 'ref') {
      const tool = this.data.brush >= 0 ? 'paint' : 'view'
      this.setData({
        tool: tool,
        hint: this.hintFor(tool, this.data.brush),
        moreOpen: false
      })
      return
    }
    this.setData({
      tool: 'ref',
      erasing: false,
      brushText: '调整底图',
      hint: this.hintFor('ref', this.data.brush),
      moreOpen: false
    })
  },

  onRefNudge(e) {
    if (!this._ref || !this.data.refOn) return
    const dx = Number(e.currentTarget.dataset.dx) || 0
    const dy = Number(e.currentTarget.dataset.dy) || 0
    this._refUserX = (this._refUserX || 0) + dx
    this._refUserY = (this._refUserY || 0) + dy
    this.redraw()
  },

  onRefScale(e) {
    const frame = this.refFrame()
    if (!frame) return
    const factor = Number(e.currentTarget.dataset.step) || 1
    const scale = clamp((this._refUserScale || 1) * factor, 0.25, 6)
    const cx = frame.ix + frame.dw / 2
    const cy = frame.iy + frame.dh / 2
    const dw = frame.baseW * scale
    const dh = frame.baseH * scale
    this.applyRefFrame(cx - dw / 2, cy - dh / 2, scale)
    this.redraw()
  },

  onRefReset() {
    this.resetRefPlace()
    this.redraw()
  },

  clearRef() {
    this._ref = null
    this._refPixels = null
    this.resetRefPlace()
    const patch = { hasRef: false, refOn: false, refText: this._textMode ? '底图' : '照图画' }
    if (this.data.tool === 'ref') {
      patch.tool = 'paint'
      patch.hint = this.hintFor('paint', this.data.brush)
    }
    this.setData(patch, () => this.redraw())
  },

  async pickRef() {
    if (!this._canvas || typeof wx.chooseMedia !== 'function') {
      wx.showToast({ title: '当前微信版本不支持选图', icon: 'none' })
      return
    }
    const allowed = await privacy.ensure()
    if (!allowed || this._left) return
    this.openRefAlbum()
  },

  openRefAlbum() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0]
        if (!file || !file.tempFilePath || !this._canvas) return
        const img = this._canvas.createImage()
        img.onload = () => {
          this._ref = img
          this.resetRefPlace()
          this.prepareRefPixels(img)
          this.setData({ hasRef: true, refOn: true, refText: '底图开' }, () => this.redraw())
          wx.showToast({ title: '底图已垫在格子下', icon: 'none' })
        }
        img.onerror = () => wx.showToast({ title: '这张图打不开', icon: 'none' })
        img.src = file.tempFilePath
      },
      fail: (err) => {
        const msg = (err && err.errMsg) || ''
        if (/cancel/i.test(msg)) return
        if (privacy.isPrivacyDeny(err)) {
          privacy.ensure()
          return
        }
        if (privacy.isScopeDeny(err)) {
          privacy.openSettingModal('需要相册或相机权限', '选图需要允许访问相册或相机。')
          return
        }
        wx.showToast({ title: '无法打开相册', icon: 'none' })
      }
    })
  },

  onClearAll() {
    if (this.data.loading || this.data.saving || !this._labels) return
    this.setData({ moreOpen: false })
    wx.showModal({
      title: '清空格子',
      content: '确定擦掉整张图上的所有豆子？',
      confirmColor: '#2FA394',
      success: (res) => {
        if (!res.confirm || !this._labels) return
        const ops = []
        for (let i = 0; i < this._labels.length; i++) {
          if (this._labels[i] >= 0) ops.push({ i: i, from: this._labels[i], to: -1 })
        }
        if (!ops.length) {
          wx.showToast({ title: '已经是空的', icon: 'none' })
          return
        }
        this.applyOps(ops)
        wx.showToast({ title: '已清空', icon: 'success' })
      }
    })
  },

  onUndo() {
    if (this.data.saving || !this.data.canUndo) return
    const ops = this._undo && this._undo.pop()
    if (!ops || !ops.length) {
      wx.showToast({ title: '没有可撤回的', icon: 'none' })
      return
    }
    for (let i = ops.length - 1; i >= 0; i--) this._labels[ops[i].i] = ops[i].from
    this._redo = this._redo || []
    this._redo.push(ops)
    if (this._redo.length > 30) this._redo.shift()
    this._dirty = this.pack().changes.length > 0
    this._previewDirty = true
    this.redraw()
    this.setData({ canUndo: this._undo.length > 0, canRedo: true, moreOpen: false })
  },

  onRedo() {
    if (this.data.saving) return
    const ops = this._redo && this._redo.pop()
    if (!ops || !ops.length || !this._labels) {
      wx.showToast({ title: '没有可重做的', icon: 'none' })
      return
    }
    for (let i = 0; i < ops.length; i++) this._labels[ops[i].i] = ops[i].to
    this._undo.push(ops)
    if (this._undo.length > 30) this._undo.shift()
    this._dirty = this.pack().changes.length > 0
    this._previewDirty = true
    this.redraw()
    this.setData({ canUndo: true, canRedo: this._redo.length > 0, moreOpen: false })
  },

  retainUsedColors() {
    const groups = (this._undo || []).slice()
    const strokeAt = groups.length
    if (this._stroke && this._stroke.length) groups.push(this._stroke)
    const packed = compactPalette(this._palette || [], this._baseLen || 0, this._labels || [], groups, this.data.brush)
    if (!packed.changed) return
    this._palette = packed.palette
    this._rgb = packed.palette.map((item) => hexRgb(item && item.hex))
    this._labels = packed.labels
    this._undo = packed.groups.slice(0, strokeAt)
    if (this._stroke && this._stroke.length) this._stroke = packed.groups[strokeAt]
    if (packed.brush === this.data.brush) return
    const item = this._palette[packed.brush] || {}
    const patch = {
      brush: packed.brush,
      brushCode: item.code || '',
      brushHex: item.hex || EMPTY
    }
    this.setData(patch)
  },

  pack() {
    const baseLen = this._baseLen || 0
    const labels = this._labels || []
    const base = this._base || []
    const palette = this._palette || []
    const added = []
    for (let i = baseLen; i < palette.length; i++) added.push((palette[i] && palette[i].code) || '')
    const changes = []
    for (let i = 0; i < labels.length; i++) {
      const to = labels[i]
      if (to !== base[i]) changes.push({ i, to })
    }
    return { changes, added }
  },

  persistSheet(options) {
    const silent = !!(options && options.silent)
    if (this._savePromise) {
      if (silent) return this._savePromise
      return this._savePromise.then((saved) => {
        if (saved && !this._dirty) return true
        return this.persistSheet(options)
      }, () => this.persistSheet(options))
    }
    if (!this._labels || this.data.loading) return Promise.resolve(false)
    this.retainUsedColors()
    const snapshot = this._labels.slice()
    const paletteLen = this._palette.length
    const packed = this.pack()
    if (!packed.changes.length) {
      this._dirty = false
      return Promise.resolve(false)
    }
    if (!silent && !this._left) this.setData({ saving: true })
    this._savePromise = api.editBeadCells(this.jobId, packed.changes, packed.added, this._catalogId, snapshot).then((updated) => {
      if (updated && updated.id) jobs.replace(updated)
      this._base = snapshot
      this._baseLen = paletteLen
      let dirty = false
      const labels = this._labels || []
      if (labels.length !== snapshot.length) dirty = true
      else {
        for (let i = 0; i < labels.length; i++) {
          if (labels[i] !== snapshot[i]) {
            dirty = true
            break
          }
        }
      }
      this._dirty = dirty
      return true
    }).catch((e) => {
      if (!silent && !this._left) wx.showToast({ title: (e && e.message) || '保存失败', icon: 'none' })
      throw e
    }).finally(() => {
      this._savePromise = null
      if (!silent && !this._left) this.setData({ saving: false })
    })
    return this._savePromise
  },

  async leaveAndSave(kind) {
    if (this._leaving || this._left || this.data.loading) return
    this._leaving = true
    try {
      await this.persistSheet()
      if (this._dirty) await this.persistSheet()
    } catch (e) {
      this._leaving = false
      return
    }
    this._left = true
    if (kind === 'result') wx.redirectTo({ url: '/pages/result/result?id=' + this.jobId })
    else wx.navigateBack()
  },

  onHide() {
    if (this._left || this.data.loading) return
    this.persistSheet({ silent: true }).catch(() => {})
  },

  onUnload() {
    this.clearHold()
    this.clearTapTimer()
    this.clearLeaveTimer()
    if (this._dirty && !this._savePromise) this.persistSheet({ silent: true })
    this._left = true
  },

  onDone() {
    this.leaveAndSave('result')
  },

  onBack() {
    this.leaveAndSave('back')
  }
})
