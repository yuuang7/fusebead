const $ = (sel) => document.querySelector(sel)
const PYODIDE_INDEX = 'https://cdn.jsdelivr.net/pyodide/v0.27.7/full/'

let pyodide = null
let lastSize = null
let engineReady = false

function setStatus(text, isErr) {
  const status = $('#status')
  status.textContent = text
  status.classList.toggle('err', !!isErr)
}

function fillCatalogs(list) {
  const catalogEl = $('#catalog')
  catalogEl.innerHTML = ''
  for (const c of list || []) {
    const opt = document.createElement('option')
    opt.value = c.id
    opt.textContent = c.label || c.id
    catalogEl.appendChild(opt)
  }
  if (!catalogEl.options.length) {
    const opt = document.createElement('option')
    opt.value = 'mard-221'
    opt.textContent = 'MARD 221'
    catalogEl.appendChild(opt)
  }
}

async function writeRemoteFile(url, dest) {
  const res = await fetch(url)
  if (!res.ok) throw new Error('无法加载 ' + url)
  const buf = new Uint8Array(await res.arrayBuffer())
  const slash = dest.lastIndexOf('/')
  if (slash > 0) pyodide.FS.mkdirTree(dest.slice(0, slash))
  pyodide.FS.writeFile(dest, buf)
}

async function loadEngine() {
  setStatus('正在加载 Python 引擎…')
  pyodide = await loadPyodide({ indexURL: PYODIDE_INDEX })
  setStatus('正在加载 NumPy 和 Pillow…')
  await pyodide.loadPackage(['numpy', 'pillow'])
  setStatus('正在装入拼豆算图代码…')
  const filesRes = await fetch('./engine/files.json')
  if (!filesRes.ok) throw new Error('找不到 Python 引擎文件')
  const files = await filesRes.json()
  pyodide.FS.mkdirTree('/project')
  for (const rel of files) {
    await writeRemoteFile('./engine/' + rel, '/project/' + rel)
  }
  await writeRemoteFile('./boot.py', '/project/boot.py')
  pyodide.runPython(`
import sys
if '/project' not in sys.path:
    sys.path.insert(0, '/project')
import boot
`)
  const meta = JSON.parse(pyodide.runPython('boot.meta_json()'))
  fillCatalogs(meta.catalogs || [])
  engineReady = true
  $('#run').disabled = false
  setStatus('选择图片后点击生成。')
}

function currentParams() {
  return {
    long_side: parseInt($('#longSide').value, 10) || 52,
    max_colors: parseInt($('#colors').value, 10) || 24,
    palette_catalog: $('#catalog').value || 'mard-221',
    merge_delta_e: parseFloat($('#merge').value) || 5,
    remove_background: $('#removeBg').checked
  }
}

function showResult(data) {
  const preview = $('#preview')
  const dl = $('#dl')
  preview.innerHTML = `<img src="${data.sheet}" alt="拼豆施工图" />`
  preview.hidden = false
  dl.href = data.sheet
  dl.hidden = false
  setStatus(data.message || '生成完成。')
}

$('#run').addEventListener('click', async () => {
  const file = $('#file').files && $('#file').files[0]
  const btn = $('#run')
  if (!engineReady) {
    setStatus('Python 引擎还在加载，请稍后。', true)
    return
  }
  if (!file) {
    setStatus('请先选择一张图片。', true)
    return
  }
  setStatus('正在计算请稍后')
  btn.disabled = true
  $('#preview').hidden = true
  $('#preview').innerHTML = ''
  $('#dl').hidden = true
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    pyodide.FS.writeFile('/tmp/input.bin', bytes)
    const p = currentParams()
    pyodide.globals.set('long_side', p.long_side)
    pyodide.globals.set('max_colors', p.max_colors)
    pyodide.globals.set('palette_catalog', p.palette_catalog)
    pyodide.globals.set('merge_delta_e', p.merge_delta_e)
    pyodide.globals.set('remove_background', p.remove_background)
    const raw = pyodide.runPython(`
from pathlib import Path
boot.convert_json(
    Path('/tmp/input.bin').read_bytes(),
    long_side=long_side,
    max_colors=max_colors,
    palette_catalog=palette_catalog,
    merge_delta_e=merge_delta_e,
    remove_background=remove_background,
)
`)
    const data = JSON.parse(raw)
    if (!data.ok) throw new Error(data.error || '生成失败')
    showResult(data)
    if (data.meta) {
      $('#fitSize').value = data.meta.grid_width + ' × ' + data.meta.grid_height + ' 格'
    }
  } catch (e) {
    setStatus((e && e.message) || String(e), true)
  } finally {
    btn.disabled = false
  }
})

function previewFit(width, height) {
  lastSize = { width, height }
  const longSide = Math.max(16, Math.min(128, parseInt($('#longSide').value, 10) || 52))
  let gw
  let gh
  if (width >= height) {
    gw = longSide
    gh = Math.max(1, Math.round(longSide * height / width))
  } else {
    gh = longSide
    gw = Math.max(1, Math.round(longSide * width / height))
  }
  const short = Math.min(gw, gh)
  if (short < 16) {
    const scale = 16 / short
    gw = Math.round(gw * scale)
    gh = Math.round(gh * scale)
  }
  gw = Math.max(16, Math.min(128, gw))
  gh = Math.max(16, Math.min(128, gh))
  $('#fitSize').value = gw + ' × ' + gh + ' 格'
}

function refreshFit() {
  if (!lastSize) {
    $('#fitSize').value = '选图后按比例计算'
    return
  }
  previewFit(lastSize.width, lastSize.height)
}

function loadImageSize(src, revoke) {
  const img = new Image()
  img.onload = () => {
    previewFit(img.naturalWidth, img.naturalHeight)
    if (revoke) URL.revokeObjectURL(src)
  }
  img.src = src
}

$('#file').addEventListener('change', () => {
  const file = $('#file').files && $('#file').files[0]
  const nameEl = $('#fileName')
  if (!file) {
    lastSize = null
    $('#fitSize').value = '选图后按比例计算'
    if (nameEl) nameEl.textContent = '选择一张图片'
    return
  }
  if (nameEl) nameEl.textContent = file.name
  loadImageSize(URL.createObjectURL(file), true)
})

$('#longSide').addEventListener('input', refreshFit)
$('#longSide').addEventListener('change', refreshFit)

loadEngine().catch((e) => {
  setStatus('Python 引擎加载失败：' + ((e && e.message) || String(e)), true)
})
