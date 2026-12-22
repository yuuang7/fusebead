import { Buffer } from 'buffer'
import { installCatalogResolver } from './catalogs.js'
import processor from '../engine/processor.js'

const { processFuseBeadImage, getLocalMetaDefaults } = processor

function showBootError(err) {
  const root = document.getElementById('app')
  if (!root) return
  root.innerHTML =
    '<div class="wrap"><h1>加载失败</h1><p class="status err">' +
    String((err && err.message) || err) +
    '</p><p>请尝试 Chrome / Edge 最新版，或稍后再刷新。</p></div>'
}

function boot() {
  globalThis.Buffer = Buffer
  installCatalogResolver()

  const meta = getLocalMetaDefaults()
  const $ = (sel) => document.querySelector(sel)

  const app = document.getElementById('app')
  if (!app) return

  app.innerHTML = `
  <div class="wrap">
    <header>
      <h1>拼豆图纸吖</h1>
      <p>图片 → 拼豆施工图：逐格色号、辅助线、用量统计。<strong>仅在当前浏览器本地处理</strong>，不上传图片。</p>
      <span class="badge">Local-first · 无需登录</span>
    </header>
    <section class="panel">
      <div class="grid2">
        <label>选择图片（PNG / JPEG）
          <input type="file" id="file" accept="image/png,image/jpeg,image/jpg,image/webp" />
        </label>
        <label>色卡
          <select id="catalog"></select>
        </label>
        <label>网格宽（格）
          <input type="number" id="gw" min="16" max="128" value="52" />
        </label>
        <label>网格高（格）
          <input type="number" id="gh" min="16" max="128" value="52" />
        </label>
      </div>
      <div class="actions">
        <button type="button" class="primary" id="run">生成施工图</button>
        <a class="secondary" id="dl" style="display:none;text-decoration:none;padding:10px 18px;border-radius:10px;" download="bead-sheet.png">下载 PNG</a>
      </div>
      <p class="status" id="status">选择图片后点击生成。</p>
      <div class="palette" id="palette"></div>
      <div class="preview" id="preview" hidden></div>
    </section>
    <footer>
      <p>开源网页版 · 算图在本地完成。源码见 GitHub 仓库 <code>yuuang7/w-memes</code>。</p>
    </footer>
  </div>
`

  const catalogEl = $('#catalog')
  for (const c of meta.palette_catalogs || []) {
    const opt = document.createElement('option')
    opt.value = c.id
    opt.textContent = c.label
    catalogEl.appendChild(opt)
  }

  let lastBlobUrl = ''

  $('#run').addEventListener('click', async () => {
    const file = $('#file').files?.[0]
    const status = $('#status')
    const btn = $('#run')
    const preview = $('#preview')
    const paletteBox = $('#palette')
    const dl = $('#dl')

    if (!file) {
      status.textContent = '请先选择一张图片。'
      status.classList.add('err')
      return
    }

    status.classList.remove('err')
    status.textContent = '正在算图…（大图可能需要十几秒）'
    btn.disabled = true
    paletteBox.textContent = ''
    preview.hidden = true
    preview.innerHTML = ''
    dl.style.display = 'none'

    try {
      const buf = Buffer.from(await file.arrayBuffer())
      const gw = Math.max(16, Math.min(128, parseInt($('#gw').value, 10) || 52))
      const gh = Math.max(16, Math.min(128, parseInt($('#gh').value, 10) || 52))

      const { sheetPng, meta: out } = processFuseBeadImage(buf, {
        grid_width: gw,
        grid_height: gh,
        palette_catalog: catalogEl.value,
        bead_spec: 'midi_5mm',
        remove_background: true,
        render_style: 'cartoon',
        merge_delta_e: 12
      })

      const url = URL.createObjectURL(new Blob([sheetPng], { type: 'image/png' }))
      if (lastBlobUrl) URL.revokeObjectURL(lastBlobUrl)
      lastBlobUrl = url

      preview.innerHTML = `<img src="${url}" alt="拼豆施工图" />`
      preview.hidden = false
      dl.href = url
      dl.style.display = 'inline-block'

      status.textContent = out.message || '生成完成。'
      paletteBox.textContent =
        `约 ${out.total_beads} 颗豆 · ${out.color_count} 色。` +
        (out.palette?.length ? ` 主色：` + out.palette.slice(0, 10).map((p) => p.code).join('、') : '')
    } catch (e) {
      console.error(e)
      status.textContent = (e && e.message) || String(e)
      status.classList.add('err')
    } finally {
      btn.disabled = false
    }
  })
}

try {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      try {
        boot()
      } catch (e) {
        showBootError(e)
      }
    })
  } else {
    boot()
  }
} catch (e) {
  showBootError(e)
}