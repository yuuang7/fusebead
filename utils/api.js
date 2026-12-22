const cloud = require('./cloud')
const { callList } = require('./listCloud')
const cache = require('./cache')
const imagePrep = require('./imagePrep')
const files = require('./files')
const gridLabels = require('./gridLabels')

/** 登录态短期内不变 */
const ME_TTL_MS = 120000
/** 邀请 / 积分数据：写操作后会主动失效，兜底 TTL 只防重复拉取 */
const INVITE_TTL_MS = 20000
/** 公告极少变动 */
const ANNOUNCEMENT_TTL_MS = 300000

/** 削弱905积分、邀请码、会员等数据的写操作后调用，保证下次读取拿到最新值 */
function touchInvite() {
  cache.drop('invite')
}

function touchAnnouncement() {
  cache.drop('announcement')
}

function getMe() {
  return cache.memo('me', ME_TTL_MS, () => cloud.call('login'))
}

/** 重新登录后必须丢弃缓存的用户，否则拿到旧数据 */
function dropUser() {
  cache.drop('me')
}

function fuseBeadMeta() {
  return cloud.memes('fuseBeadMeta')
}

function fuseBeadHealth() {
  return cloud.memes('fuseBeadHealth')
}

/**
 * 压图后尽量 wx.cloud.uploadFile 直传（更快）。
 * 直传失败时再走 uploadPhoto 中转（兼容临时路径等极端情况）。
 */
async function storePhoto(filePath) {
  const local = await imagePrep.shrinkForCloud(filePath)
  try {
    const size = await imagePrep.fileSize(local)
    if (size && size > imagePrep.UPLOAD_MAX_BYTES) throw new Error('照片压完仍然太大，请换一张')
    const isPng = /\.png$/i.test(local)
    const originalName = isPng ? 'photo.png' : 'photo.jpg'
    const cloudPath =
      'uploads/' + Date.now() + '-' + Math.random().toString(16).slice(2) + '-p.' + (isPng ? 'png' : 'jpg')
    try {
      const fileID = await imagePrep.uploadLocal(cloudPath, local, null, { stallMs: 15000 })
      if (!fileID) throw new Error('上传没有返回文件')
      return { fileID, originalName, via: 'direct' }
    } catch (directErr) {
      const msg = (directErr && directErr.message) || ''
      if (!/path invalid|临时地址|上传失败|卡住了/.test(msg)) throw directErr
      const data = await imagePrep.readBase64(local)
      if (!data || data.length > 200000) throw new Error('照片压完仍然太大，请换一张')
      const uploaded = await cloud.memes('uploadPhoto', { data })
      if (!uploaded || !uploaded.fileID) throw new Error('照片没有存上，请重新上传 memes 云函数')
      return { fileID: uploaded.fileID, originalName: uploaded.originalName || originalName, via: 'relay' }
    }
  } finally {
    if (local !== filePath) imagePrep.discardStaged(local)
  }
}

async function uploadSourceFile(filePath) {
  return storePhoto(filePath)
}

async function createUpload(filePath) {
  const file = await storePhoto(filePath)
  return cloud.memes('createUpload', file)
}

function createGeneration(payload) {
  return cloud.memes('createJob', payload)
}

function renderPixnote(category, id, paletteCatalog, variant) {
  return cloud.memes('renderPixnote', {
    category,
    id,
    palette_catalog: paletteCatalog || 'mard-221',
    variant: variant || ''
  })
}

function createBlankSheet(width, height, paletteCatalog) {
  return cloud.memes('createBlankSheet', {
    grid_width: width,
    grid_height: height == null ? width : height,
    palette_catalog: paletteCatalog || 'mard-221'
  })
}

/**
 * 照片写入云存储后，在同一次云函数里完成铺格并返回 succeeded 任务。
 * 避免 createJob + processJob 两次冷启动与结果页 3.5s 起跳的轮询空等。
 */
async function generateFromPhoto(filePath, payload, timings) {
  const t0 = Date.now()
  const file = await storePhoto(filePath)
  if (timings) timings.prepare_ms = Date.now() - t0
  const t1 = Date.now()
  const job = await cloud.memes(
    'generateFromPhoto',
    Object.assign({}, payload || {}, { fileID: file.fileID, originalName: file.originalName })
  )
  if (timings) {
    timings.upload_via = 'photo'
    timings.submit_ms = Date.now() - t1
    timings.single_pass = true
  }
  return job
}

async function createGenerationFromFile(filePath, payload, onUploaded, onProgress, timings) {
  const job = await generateFromPhoto(filePath, payload, timings)
  if (typeof onUploaded === 'function') onUploaded()
  if (typeof onProgress === 'function') onProgress(100)
  return job
}

function processJob(jobId, fileID) {
  const data = { jobId }
  if (fileID) data.fileID = fileID
  return cloud.memes('runBeadConvert', data)
}

function completeGeneration(jobId, payload) {
  return cloud.memes('completeJob', Object.assign({ jobId: jobId }, payload || {}))
}

function listGenerations(page, pageSize) {
  return callList('listJobs', { page: page || 1, pageSize: pageSize || 20 })
}

function getGeneration(jobId) {
  return cloud.memes('getJob', { jobId })
}

function fetchBeadSheet(jobId) {
  return cloud.memes('fetchBeadSheet', { jobId })
}

function concatArrayBuffers(parts) {
  let size = 0
  for (let i = 0; i < parts.length; i++) size += parts[i].byteLength
  const out = new Uint8Array(size)
  let offset = 0
  for (let i = 0; i < parts.length; i++) {
    out.set(new Uint8Array(parts[i]), offset)
    offset += parts[i].byteLength
  }
  return out.buffer
}

function writeArrayBuffer(filePath, data) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().writeFile({
      filePath,
      data,
      success: () => resolve(filePath),
      fail: (err) => reject(new Error((err && err.errMsg) || '写入图纸失败'))
    })
  })
}

/** 不经过手机 downloadFile，由云函数把施工图分片带回 */
async function pullSheetViaCloud(jobId) {
  if (!jobId) throw new Error('缺少图纸')
  const parts = []
  let offset = 0
  for (let i = 0; i < 40; i++) {
    const chunk = await cloud.memes('exportSheetChunk', { jobId, offset, effective: true })
    const b64 = chunk && chunk.base64
    if (b64) parts.push(wx.base64ToArrayBuffer(b64))
    const step = Number(chunk && chunk.length) || 0
    offset += step
    if (!chunk || chunk.done || !step) break
  }
  if (!parts.length) throw new Error('施工图读取失败，请重新部署云函数 memes 后再保存')
  const path = wx.env.USER_DATA_PATH + '/sheet-save-' + Date.now() + '.png'
  return writeArrayBuffer(path, concatArrayBuffers(parts))
}

function channel(rgb, key, index) {
  if (Array.isArray(rgb)) return rgb[index]
  return rgb && rgb[key]
}

function hexOf(rgb) {
  const n = (v) => {
    const x = Math.max(0, Math.min(255, Math.round(Number(v) || 0)))
    return (x < 16 ? '0' : '') + x.toString(16)
  }
  return '#' + n(channel(rgb, 'r', 0)) + n(channel(rgb, 'g', 1)) + n(channel(rgb, 'b', 2))
}

async function fetchBeadDiyGrid(jobId) {
  const grid = await cloud.memes('fetchBeadDiyGrid', { jobId })
  if (grid && grid.cells_file_id) {
    grid.cells = await files.readJson(await files.download(grid.cells_file_id))
  }
  if (grid && grid.diy_cells_file_id) {
    grid.diy_cells = await files.readJson(await files.download(grid.diy_cells_file_id))
  }
  return grid
}

async function applyDiyBeadSheet(jobId, payload) {
  const body = Object.assign({ jobId }, payload || {})
  if (body.cells) {
    body.cells_file_id = await files.uploadJson(body.cells)
    delete body.cells
  }
  return cloud.memes('applyDiyBeadSheet', body)
}

function labelCount(meta) {
  if (Array.isArray(meta && meta.labels) && meta.labels.length) return meta.labels.length
  const encoded = (meta && meta.labels_rle) || []
  let count = 0
  for (let i = 0; i < encoded.length; i += 2) count += Number(encoded[i + 1]) || 0
  return count
}

function mapGridPalette(items) {
  return (items || []).map((item) => ({
    code: (item && item.code) || '',
    name: (item && item.name) || '',
    hex: (item && item.hex) || hexOf(item && item.rgb) || '#cccccc',
    rgb: item && item.rgb
  }))
}

function gridReady(meta) {
  const width = Number(meta && meta.cells_w) || 0
  const height = Number(meta && meta.cells_h) || 0
  if (!width || !height || labelCount(meta) !== width * height) return null
  const labels = gridLabels.decodeLabels(meta)
  if (labels.length !== width * height) return null
  return Object.assign({}, meta, {
    cells_w: width,
    cells_h: height,
    labels,
    palette: mapGridPalette(meta && meta.palette)
  })
}

function paletteCoversLabels(palette, labels) {
  const pal = palette || []
  const rows = labels || []
  let max = -1
  for (let i = 0; i < rows.length; i++) {
    const v = Number(rows[i])
    if (Number.isInteger(v) && v > max) max = v
  }
  if (max < 0) return true
  if (max >= pal.length) return false
  const slot = pal[max]
  return !!(slot && slot.hex)
}

async function getBeadGrid(jobId) {
  const meta = await cloud.memes('getBeadGrid', { jobId })
  let inline = gridReady(meta)
  const needFile =
    meta &&
    meta.grid_file_id &&
    (!inline || !paletteCoversLabels(inline.palette, inline.labels))
  if (inline && !needFile) return inline
  if (!meta || !meta.grid_file_id) {
    if (inline) return inline
    throw new Error('格子数量和图纸尺寸对不上，请重新生成后再画')
  }
  let grid = null
  try {
    grid = await files.readJson(await files.downloadRetry(meta.grid_file_id, 3))
  } catch (e) {
    if (inline) return inline
    const detail = String((e && e.message) || '').trim()
    const hint =
      /不存在|not found|STORAGE_FILE|501007|503003/i.test(detail)
        ? '云存储里已没有这份网格，请重新生成这张图纸'
        : '网络不稳定，请稍后再打开改色页'
    throw new Error(detail ? hint + '（' + detail + '）' : hint)
  }
  const ready = gridReady({
    cells_w: Number(grid.cellsW) || Number(meta.cells_w) || 0,
    cells_h: Number(grid.cellsH) || Number(meta.cells_h) || 0,
    labels: Array.isArray(grid.labels) ? grid.labels : [],
    palette: mapGridPalette(grid.palette),
    palette_catalog: meta.palette_catalog || 'mard-221'
  })
  if (!ready) {
    if (inline) return inline
    throw new Error('格子数量和图纸尺寸对不上，请重新生成后再画')
  }
  return ready
}

async function editBeadCells(jobId, changes, added, paletteCatalog, labels) {
  const addedList = added || []
  const packed = Array.isArray(labels) && labels.length
    ? { labels_rle: gridLabels.encodeLabels(labels), added: addedList }
    : { changes: changes || [], added: addedList }
  const body = {
    jobId,
    palette_catalog: paletteCatalog || ''
  }
  const json = JSON.stringify(packed)
  if (json.length <= 48000) {
    if (packed.labels_rle) body.labels_rle = packed.labels_rle
    else body.changes = packed.changes
    body.added = addedList
  } else {
    body.changes_file_id = await files.uploadJson(packed)
  }
  return cloud.memes('editBeadCells', body)
}

function syncBeadResult(jobId) {
  return cloud.memes('syncBeadResult', { jobId })
}

function cancelGeneration(jobId) {
  return cloud.memes('cancelJob', { jobId })
}

function deleteGeneration(jobId) {
  return cloud.memes('deleteJob', { jobId })
}

function markGalleryDirty(res) {
  const app = getApp()
  if (app && app.globalData) app.globalData.galleryDirty = true
  return res
}

function shareToGallery(jobId, nickname) {
  return cloud.memes('shareToGallery', { jobId, nickname: nickname || '' }).then(markGalleryDirty)
}

function listGallery(page, pageSize, opts) {
  const o = opts || {}
  return callList('listGallery', {
    page: page || 1,
    pageSize: pageSize || 12,
    mine: !!o.mine,
    sort: o.sort || 'newest'
  })
}

function getGalleryItem(galleryId) {
  return cloud.memes('getGalleryItem', { galleryId })
}

function incrementGalleryDownload(galleryId) {
  return cloud.memes('incrementGalleryDownload', { galleryId })
}

function toggleGalleryLike(galleryId) {
  return cloud.memes('toggleGalleryLike', { galleryId }).then(markGalleryDirty)
}

function removeGallery(galleryId) {
  return cloud.memes('removeGallery', { galleryId }).then(markGalleryDirty)
}

function optimizeBeadSheet(jobId) {
  return cloud.memes('optimizeBeadSheet', { jobId })
}

function adjustMergeDeltaE(jobId, mergeDeltaE) {
  return cloud.memes('adjustMergeDeltaE', { jobId, merge_delta_e: mergeDeltaE })
}

function revertBeadSheet(jobId) {
  return cloud.memes('revertBeadSheet', { jobId })
}

function getInvite() {
  return cache.memo('invite', INVITE_TTL_MS, () => cloud.memes('getInvite'))
}

function redeemInvite(code) {
  return cloud.memes('redeemInvite', { code: code || '' }).then((res) => {
    touchInvite()
    return res
  })
}

function regenerateInvite() {
  return cloud.memes('regenerateInvite').then((res) => {
    touchInvite()
    return res
  })
}

function grantSavePoint() {
  return cloud.memes('grantSavePoint').then((res) => {
    touchInvite()
    return res
  })
}

function checkIn() {
  return cloud.memes('checkIn').then((res) => {
    touchInvite()
    return res
  })
}

function spendSavePoint() {
  return cloud.memes('spendSavePoint').then((res) => {
    touchInvite()
    return res
  })
}

function confirmSavePoint() {
  return cloud.memes('confirmSavePoint').then((res) => {
    touchInvite()
    return res
  })
}

function refundSavePoint() {
  return cloud.memes('refundSavePoint').then((res) => {
    touchInvite()
    return res
  })
}

function migrateLegacyCredits(count) {
  return cloud.memes('migrateLegacyCredits', { count: count || 0 }).then((res) => {
    touchInvite()
    return res
  })
}

function redeemMall(goodsId) {
  return cloud.memes('redeemMall', { goodsId: goodsId || '' }).then((res) => {
    touchInvite()
    return res
  })
}

function recordMallRedeem(goodsId) {
  return cloud.memes('recordMallRedeem', { goodsId: goodsId || '' }).then((res) => {
    touchInvite()
    return res
  })
}

function listMallGoods() {
  return cloud.memes('listMallGoods')
}

function saveMallGood(goods) {
  return cloud.memes('saveMallGood', { goods: goods || {} }).then((res) => {
    touchInvite()
    return res
  })
}

function removeMallGood(id) {
  return cloud.memes('removeMallGood', { id: id || '' }).then((res) => {
    touchInvite()
    return res
  })
}

function getAnnouncement() {
  return cache.memo('announcement', ANNOUNCEMENT_TTL_MS, () => cloud.memes('getAnnouncement'))
}

function listAnnouncements() {
  return cloud.memes('listAnnouncements')
}

function saveAnnouncement(notice) {
  return cloud.memes('saveAnnouncement', { notice: notice || {} }).then((res) => {
    touchAnnouncement()
    return res
  })
}

function removeAnnouncement(id) {
  return cloud.memes('removeAnnouncement', { id: id || '' }).then((res) => {
    touchAnnouncement()
    return res
  })
}

function submitSuggestion(content) {
  return cloud.memes('submitSuggestion', { content: content || '' })
}

function listSuggestions(scope) {
  return cloud.memes('listSuggestions', { scope: scope === 'all' ? 'all' : 'mine' })
}

function secCheckMsg(content, scene) {
  const payload = { content: content || '' }
  if (scene != null) payload.scene = scene
  return cloud.memes('secCheckMsg', payload)
}

module.exports = {
  getMe,
  dropUser,
  fuseBeadMeta,
  fuseBeadHealth,
  createUpload,
  uploadSourceFile,
  createGeneration,
  renderPixnote,
  createBlankSheet,
  createGenerationFromFile,
  processJob,
  completeGeneration,
  listGenerations,
  getGeneration,
  fetchBeadSheet,
  pullSheetViaCloud,
  fetchBeadDiyGrid,
  applyDiyBeadSheet,
  getBeadGrid,
  editBeadCells,
  syncBeadResult,
  cancelGeneration,
  deleteGeneration,
  shareToGallery,
  listGallery,
  getGalleryItem,
  incrementGalleryDownload,
  toggleGalleryLike,
  removeGallery,
  optimizeBeadSheet,
  adjustMergeDeltaE,
  revertBeadSheet,
  secCheckMsg,
  getInvite,
  redeemInvite,
  regenerateInvite,
  grantSavePoint,
  checkIn,
  spendSavePoint,
  confirmSavePoint,
  refundSavePoint,
  migrateLegacyCredits,
  redeemMall,
  recordMallRedeem,
  listMallGoods,
  saveMallGood,
  removeMallGood,
  getAnnouncement,
  listAnnouncements,
  saveAnnouncement,
  removeAnnouncement,
  submitSuggestion,
  listSuggestions
}
