const cloud = require('wx-server-sdk')
const fuseBeadEngine = require('./fuseBeadEngine')
const jobPolicy = require('./jobPolicy')
const { createListHandlers, normalizeListEvent } = require('./listShared')

let fuseBeadModule = null
function getFuseBead() {
  if (!fuseBeadModule) fuseBeadModule = require('./fuseBead')
  return fuseBeadModule
}

let fuseBeadLocalModule = null
/** 算图管线较重，列表/点赞等轻请求不加载 */
function fuseBeadLocal() {
  if (!fuseBeadLocalModule) fuseBeadLocalModule = require('./fuseBeadLocal')
  return fuseBeadLocalModule
}

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

/** 同一用户仅允许 1 个进行中的生成任务 */
const MAX_ACTIVE_JOBS_PER_USER = 1
/** 部署 memes 后可在 fuseBeadMeta 响应的 _service.handler 中看到此版本 */
const HANDLER_VERSION = 'fuse-bead-227'
/** 每个用户最多保留的生成记录张数，超出后按创建时间从早到晚删除 */
const JOB_RETENTION_MAX = 50
const REQUIRED_TIMEOUT_SEC = 300
const REQUIRED_MEMORY_MB = 512
function beadGridLib() {
  return require('./beadGrid')
}

let services = null
function getServices() {
  if (services) return services
  const { createGalleryApi } = require('./gallery')
  const { createSecCheck, PublishSecurityError } = require('./secCheck')
  const inviteMod = require('./invite')
  const secCheck = createSecCheck({ cloud })
  const inviteApi = inviteMod.createInviteApi({
    db,
    _,
    ok,
    fail,
    ensureCollection,
    secCheck,
    downloadCloudBuffer: (fileID) => downloadCloudBuffer(fileID),
    deleteCloudFiles: (ids) => deleteFilesQuiet(ids)
  })
  const galleryApi = createGalleryApi({ db, _, cloud, ensureCollection, ok, fail, secCheck })
  services = {
    secCheck,
    inviteApi,
    galleryApi,
    PublishSecurityError,
    runWithReview: inviteMod.runWithReview
  }
  return services
}

let listHandlers = null
function getListHandlers() {
  if (!listHandlers) {
    listHandlers = createListHandlers({ db, _, handlerVersion: HANDLER_VERSION + '-list' })
  }
  return listHandlers
}

function ok(data) {
  return { code: 0, message: 'ok', data }
}

function fail(message, code) {
  return { code: code || 40000, message: message || '请求错误' }
}

function openidOf() {
  return cloud.getWXContext().OPENID
}

async function ensureCollection(name) {
  try {
    await db.createCollection(name)
  } catch (e) {
    // already exists
  }
}

let coreCollectionsReady = null

function ensureCoreCollections() {
  if (!coreCollectionsReady) {
    coreCollectionsReady = Promise.all(
      ['uploads', 'jobs', 'gallery', 'gallery_likes', 'user_active_jobs'].map(ensureCollection)
    ).catch((e) => {
      coreCollectionsReady = null
      throw e
    })
  }
  return coreCollectionsReady
}

function resolveResultFileID(doc) {
  if (!doc) return ''
  if (doc.resultFileID) return doc.resultFileID
  const versions = doc.sheetVersions
  if (!versions) return ''
  const list = Array.isArray(versions) ? versions : []
  if (!list.length) return ''
  const idx = Number(doc.sheetVersionIndex) || 0
  const v = list[idx] || list[list.length - 1]
  return (v && v.fileID) || ''
}

function currentSheetVersion(doc) {
  const versions = Array.isArray(doc && doc.sheetVersions) ? doc.sheetVersions : []
  if (!versions.length) return null
  const idx = Math.min(Math.max(0, Number(doc.sheetVersionIndex) || 0), versions.length - 1)
  return versions[idx] || null
}

function mapJob(doc) {
  const sheet = currentSheetVersion(doc)
  const resultFileID = resolveResultFileID(doc)
  const result = resultFileID
    ? {
        id: doc._id,
        caption: doc.caption || '',
        download_url: resultFileID,
        thumb_url: doc.thumbFileID || '',
        mime_type: 'image/png',
        width: doc.width || 0,
        height: doc.height || 0,
        size_bytes: doc.sizeBytes || 0
      }
    : null
  return {
    id: doc._id,
    kind: 'bead',
    upload_id: doc.uploadId,
    fuse_bead_params: doc.fuseBeadParams || null,
    bead_meta: slimBeadMeta(doc.beadMeta),
    prompt: doc.prompt || '',
    caption: doc.caption || '',
    status: doc.status,
    error_message: doc.errorMessage || null,
    created_at: doc.createdAt,
    started_at: doc.startedAt || null,
    finished_at: doc.finishedAt || null,
    /** 用户上传的原图（勿用 sourceResultFileID，完成时曾误写成施工图 fileID） */
    source_download_url: doc.fileID || '',
    timings_ms: doc.timingsMs || null,
    bead_upstream: doc.fuseBeadUpstream || '',
    fuse_bead_message: doc.fuseBeadMessage || '',
    fuse_bead_task_status: doc.fuseBeadTaskStatus || '',
    bead_engine: doc.beadEngine || 'remote',
    needs_bead_sync: needsBeadClientSync(doc),
    gallery_id: doc.galleryId || '',
    can_optimize: !!(sheet && sheet.gridFileID),
    sheet_version_index: Number(doc.sheetVersionIndex) || 0,
    optimize_level: (sheet && sheet.level) || 0,
    result
  }
}

function needsBeadClientSync(doc) {
  if (!doc || doc.resultFileID) return false
  if (doc.beadEngine === 'local') return false
  if (doc.status === 'failed' || doc.status === 'cancelled' || doc.status === 'succeeded') return false
  return getFuseBead().isTaskDone({ status: doc.fuseBeadTaskStatus })
}

/** 轮询/列表响应中裁掉大数组（diy_cells 可达数万项），仅服务端 DIY 合成时直接读库 */
function slimBeadMeta(meta) {
  if (!meta || typeof meta !== 'object') return meta
  const palette = Array.isArray(meta.palette) ? meta.palette.slice(0, 24) : []
  const tips = Array.isArray(meta.tips) ? meta.tips.slice(0, 8) : []
  return {
    job_id: meta.job_id || '',
    grid_width: Number(meta.grid_width) || 0,
    grid_height: Number(meta.grid_height) || 0,
    color_count: Number(meta.color_count) || 0,
    total_beads: Number(meta.total_beads) || 0,
    palette,
    palette_catalog: meta.palette_catalog || '',
    render_style: meta.render_style || '',
    tips,
    message: meta.message || '',
    blank: !!meta.blank,
    hand_edited: !!meta.hand_edited,
    optimize_level: Number(meta.optimize_level) || 0,
    diyCellsFileID: meta.diyCellsFileID || meta.diy_cells_file_id || ''
  }
}

async function markBeadDonePending(jobId, probe, job) {
  const taskId = job.fuseBeadTaskId
  const updated = await db.collection('jobs').where({
    _id: jobId,
    status: _.in(['queued', 'processing'])
  }).update({
    data: {
      status: 'processing',
      fuseBeadTaskStatus: 'done',
      fuseBeadMessage: (probe && (probe.message || probe.error)) || '生成完成，正在同步施工图到云存储…'
    }
  })
  return !!(updated.stats && updated.stats.updated === 1)
}

function normalizeFuseParams(event, defaults) {
  const d = defaults || {}
  const minG = Number(event.min_grid != null ? event.min_grid : d.min_grid != null ? d.min_grid : 16)
  const maxG = Number(event.max_grid != null ? event.max_grid : d.max_grid != null ? d.max_grid : 104)
  const grid = Number(event.grid_width != null ? event.grid_width : d.grid_width != null ? d.grid_width : 78)
  const gw = Math.max(minG, Math.min(maxG, grid || 78))
  const gh = Math.max(
    minG,
    Math.min(maxG, Number(event.grid_height != null ? event.grid_height : event.grid_width != null ? event.grid_width : d.grid_height != null ? d.grid_height : gw))
  )
  const maxColors = Math.max(
    2,
    Math.min(96, Number(event.max_colors != null ? event.max_colors : d.max_colors != null ? d.max_colors : 36))
  )
  const renderStyleRaw = event.render_style != null ? event.render_style : d.render_style
  let render_style = 'auto'
  const rs = String(renderStyleRaw || '').trim().toLowerCase()
  if (rs === 'cartoon' || rs === 'illustration') render_style = 'cartoon'
  else if (rs === 'realistic' || rs === 'photo' || rs === 'real') render_style = 'realistic'
  const merge = Math.max(
    0,
    Math.min(12, Number(event.merge_delta_e != null ? event.merge_delta_e : d.merge_delta_e != null ? d.merge_delta_e : 3))
  )

  return {
    grid_width: gw,
    grid_height: gh,
    max_colors: maxColors,
    bead_spec: String(event.bead_spec || d.bead_spec || 'midi_5mm').trim(),
    palette_catalog: String(event.palette_catalog || d.palette_catalog || 'mard-221').trim(),
    remove_background: !!(event.remove_background != null ? event.remove_background : d.remove_background),
    draw_codes: true,
    merge_delta_e: merge,
    render_style,
    dither: false,
    allowed_codes: Array.isArray(event.allowed_codes)
      ? event.allowed_codes
          .map((c) => String(c || '').trim().toUpperCase())
          .filter(Boolean)
          .slice(0, 400)
      : [],
    sync: false
  }
}

function storageMissingMessage(e) {
  const msg = String((e && (e.message || e.errMsg)) || '')
  return /-503003|storage file not exists|文件不存在/.test(msg)
}

async function downloadCloudBuffer(fileID) {
  const res = await cloud.downloadFile({ fileID })
  return res.fileContent
}

/** 生成只用云函数自己再存的一份，避免客户端那份在铺格前被清理掉 */
async function readSourceImage(fileID) {
  try {
    const buf = await downloadCloudBuffer(fileID)
    if (!buf || !buf.length) throw new Error('empty source')
    return buf
  } catch (e) {
    if (storageMissingMessage(e) || /empty source/.test((e && e.message) || '')) {
      throw new Error('原来的照片已经不在云端，请重新选一张')
    }
    throw e
  }
}

async function uploadPngBuffer(openid, name, buf) {
  if (!buf || !buf.length) return ''
  const uploaded = await cloud.uploadFile({
    cloudPath: 'bead/' + openid + '/' + Date.now() + '_' + name + '.png',
    fileContent: buf
  })
  return uploaded.fileID
}

async function resolveResultPng(result, filename, taskId) {
  const stem = filename.replace(/\.png$/i, '')
  return getFuseBead().downloadResultPng(result, stem, taskId)
}

async function enrichBeadResultFromGrid(taskId, result) {
  const base = Object.assign({}, result)
  if (!taskId) return base
  try {
    const buf = await getFuseBead().downloadFile(taskId, 'grid.json', 60000)
    const obj = JSON.parse(buf.toString('utf8'))
    const fromGrid = beadGridLib().paletteFromGridJson(obj)
    const normalized = beadGridLib().normalizePalette(fromGrid)
    if (normalized.length) {
      base.palette = normalized.map((item) => ({
        index: item.index,
        code: item.code,
        name: item.name,
        hex: item.hex,
        rgb: [item.rgb.r, item.rgb.g, item.rgb.b]
      }))
    }
    if (obj.grid_width) base.grid_width = Number(obj.grid_width) || base.grid_width
    if (obj.grid_height) base.grid_height = Number(obj.grid_height) || base.grid_height
    if (obj.color_count != null) base.color_count = Number(obj.color_count) || base.color_count
    if (obj.total_beads != null) base.total_beads = Number(obj.total_beads) || base.total_beads
    base.job_id = base.job_id || taskId
  } catch (e) {
    console.warn('[memes] enrichBeadResultFromGrid', e && e.message)
  }
  return base
}

async function finishBeadJob(jobId, openid, result, taskId, readyBuf, gridData, allowedStatuses) {
  const statuses = Array.isArray(allowedStatuses) && allowedStatuses.length
    ? allowedStatuses
    : ['queued', 'processing']
  const before = await loadOwnedJob(jobId, openid)
  if (!before || statuses.indexOf(before.status) < 0) return false
  const names = ['sheet.png', 'pattern_labeled.png', 'legend.png']
  let sheetBuf = getFuseBead().sanitizePngBuffer(readyBuf)
  for (let i = 0; !sheetBuf && i < names.length; i++) {
    sheetBuf = await resolveResultPng(result, names[i], taskId)
  }
  if (!sheetBuf || !sheetBuf.length) {
    throw new Error('任务已 done，但无法从下游 *_url 或 /files 下载施工图（可能已超过产物保留时间）')
  }
  const sheetUpload = uploadPngBuffer(openid, 'sheet', sheetBuf)
  const extraUploads = gridData
    ? Promise.all([uploadJsonBuffer(openid, 'grid', gridData), uploadThumb(openid, gridData)])
    : null
  if (extraUploads) extraUploads.catch(() => {})

  const [resultFileID, enriched] = await Promise.all([
    sheetUpload,
    taskId && (!result.palette || !result.palette.length)
      ? enrichBeadResultFromGrid(taskId, result)
      : result
  ])

  const caption =
    result.message ||
    '拼豆 ' +
      (result.grid_width || '?') +
      '×' +
      (result.grid_height || '?') +
      ' · ' +
      (result.color_count || '?') +
      '色 · ' +
      (result.total_beads || '?') +
      '豆'

  const beadMeta = {
    job_id: enriched.job_id || taskId || '',
    grid_width: enriched.grid_width || 0,
    grid_height: enriched.grid_height || 0,
    color_count: enriched.color_count || 0,
    total_beads: enriched.total_beads || 0,
    palette: (enriched.palette || []).slice(0, 40),
    tips: enriched.tips || result.tips || [],
    message: enriched.message || result.message || ''
  }
  const data = {
    status: 'succeeded',
    resultFileID,
    caption,
    beadMeta: _.set(beadMeta),
    finishedAt: db.serverDate()
  }
  if (extraUploads) {
    const [gridFileID, thumbFileID] = await extraUploads
    data.thumbFileID = thumbFileID
    data.sheetVersions = _.set([sheetVersionEntry(0, resultFileID, gridFileID, caption, beadMeta, thumbFileID)])
    data.sheetVersionIndex = 0
  }
  const committed = await db
    .collection('jobs')
    .where({ _id: jobId, owner: openid, status: _.in(statuses) })
    .update({ data })
  if (!committed.stats || committed.stats.updated !== 1) {
    await deleteFilesQuiet(
      [resultFileID, data.gridFileID, data.thumbFileID].filter(Boolean),
      jobId
    )
    return false
  }
  await releaseActiveJobSlot(openid, jobId)
  return true
}

/** 施工图版本：v0 为原始生成，之后每次「优化」追加一版，可逐步回退 */
const MAX_SHEET_VERSIONS = 12

function sheetVersionEntry(level, fileID, gridFileID, caption, beadMeta, thumbFileID) {
  return {
    level,
    fileID,
    gridFileID,
    thumbFileID: thumbFileID || '',
    caption,
    beadMeta,
    createdAt: Date.now()
  }
}

/** 缩略图失败不影响主流程，列表会回退到原图 */
async function uploadThumb(openid, gridData) {
  try {
    return await uploadPngBuffer(openid, 'thumb', fuseBeadLocal().renderGridThumbnail(gridData, 320))
  } catch (e) {
    console.warn('[memes] thumb upload', e && e.message)
    return ''
  }
}

async function uploadJsonBuffer(openid, name, obj) {
  const uploaded = await cloud.uploadFile({
    cloudPath: 'bead/' + openid + '/' + Date.now() + '_' + name + '.json',
    fileContent: Buffer.from(JSON.stringify(obj), 'utf8')
  })
  return uploaded.fileID
}

function ownsJob(job, openid) {
  if (!job || !openid) return false
  if (job._openid && job._openid !== openid) return false
  if (job.owner && job.owner !== openid) return false
  return job._openid === openid || job.owner === openid
}

async function loadOwnedJob(jobId, openid) {
  if (!jobId) return null
  const jobDoc = await db.collection('jobs').doc(jobId).get()
  const job = jobDoc.data
  if (!ownsJob(job, openid)) return null
  return job
}

function versionFileIds(versions) {
  const out = []
  ;(versions || []).forEach((v) => {
    if (v.fileID) out.push(v.fileID)
    if (v.gridFileID) out.push(v.gridFileID)
    if (v.thumbFileID) out.push(v.thumbFileID)
  })
  return out
}

async function galleryHeldFileIds(jobId) {
  const held = {}
  if (!jobId) return held
  try {
    const res = await db.collection('gallery').where({ jobId }).limit(5).get()
    ;(res.data || []).forEach((row) => {
      if (row.fileID) held[row.fileID] = true
      if (row.thumbFileID) held[row.thumbFileID] = true
    })
  } catch (e) {
    const msg = String((e && (e.message || e.errMsg)) || '')
    if (!/not exist|不存在|DATABASE_COLLECTION_NOT_EXIST|-502005/i.test(msg)) {
      console.warn('[memes] gallery hold', msg)
      held.blockAll = true
    }
  }
  return held
}

function withoutGalleryFiles(ids, held) {
  if (held && held.blockAll) return []
  return (ids || []).filter((id) => id && !(held && held[id]))
}

async function deleteFilesQuiet(fileList, jobId) {
  const safe = withoutGalleryFiles(fileList, await galleryHeldFileIds(jobId))
  if (!safe.length) return
  try {
    await cloud.deleteFile({ fileList: safe })
  } catch (e) {
    console.warn('[memes] delete version files', e && e.message)
  }
}

async function applySheetVersion(jobId, versions, index) {
  const v = versions[index]
  if (!v || !v.fileID || !v.gridFileID) throw new Error('保存没有写进记录')
  const updated = await db.collection('jobs').doc(jobId).update({
    data: {
      resultFileID: v.fileID,
      thumbFileID: v.thumbFileID || '',
      caption: v.caption,
      beadMeta: _.set(v.beadMeta),
      sheetVersions: _.set(versions),
      sheetVersionIndex: index
    }
  })
  if (!updated || !updated.stats || updated.stats.updated !== 1) throw new Error('保存没有写进记录')
  const next = await db.collection('jobs').doc(jobId).get()
  return ok(mapJob(Object.assign({ _id: jobId }, next.data || {})))
}

async function optimizeBeadSheet(event, openid) {
  const job = await loadOwnedJob(event.jobId, openid)
  if (!job) return fail('生成记录不存在', 40400)
  const versions = Array.isArray(job.sheetVersions) ? job.sheetVersions.slice() : []
  if (job.status !== 'succeeded' || !versions.length) {
    return fail('这张图纸生成较早，暂不支持优化，请重新生成后再试')
  }
  const index = Math.min(Number(job.sheetVersionIndex) || 0, versions.length - 1)
  const cur = versions[index]
  const gridData = JSON.parse((await downloadCloudBuffer(cur.gridFileID)).toString('utf8'))
  const level = (cur.level || 0) + 1
  const { gridData: nextGrid, stats } = fuseBeadLocal().optimizeGrid(gridData, level)
  if (!stats.changed_cells) return fail('图纸已经足够简洁，没有可继续优化的地方', 40901)

  const rendered = fuseBeadLocal().renderGridSheet(nextGrid)
  const [fileID, gridFileID, thumbFileID] = await Promise.all([
    uploadPngBuffer(openid, 'sheet-opt' + level, rendered.sheetPng),
    uploadJsonBuffer(openid, 'grid-opt' + level, nextGrid),
    uploadThumb(openid, nextGrid)
  ])
  const baseMeta = cur.beadMeta || {}
  const beadMeta = Object.assign({}, baseMeta, {
    color_count: rendered.colorCount,
    total_beads: rendered.total,
    palette: rendered.rows.slice(0, 40).map((r) => ({
      index: r.index,
      code: r.code,
      name: r.name,
      hex: r.hex,
      rgb: r.rgb,
      count: Number(r.count) || 0
    })),
    tips: rendered.tips.concat((baseMeta.tips || []).filter((t) => /^(缺色近似|色卡建议)/.test(String(t)))),
    optimize_level: level,
    optimize_stats: stats
  })
  const caption =
    '拼豆 ' +
    nextGrid.cellsW +
    '×' +
    nextGrid.cellsH +
    ' · ' +
    rendered.colorCount +
    '色 · ' +
    rendered.total +
    '豆 · 已优化 ' +
    level +
    ' 轮'

  const discarded = versions.splice(index + 1)
  versions.push(sheetVersionEntry(level, fileID, gridFileID, caption, beadMeta, thumbFileID))
  const dropped = []
  while (versions.length > MAX_SHEET_VERSIONS) dropped.push(versions.splice(1, 1)[0])
  versions.forEach((version) => {
    if (version) version.beadMeta = slimStoredBeadMeta(version.beadMeta)
  })
  const freshIds = [fileID, gridFileID, thumbFileID].filter(Boolean)
  try {
    const saved = await applySheetVersion(event.jobId, versions, versions.length - 1)
    await deleteFilesQuiet(versionFileIds(discarded.concat(dropped)), event.jobId)
    console.log('[memes] optimizeBeadSheet', event.jobId, JSON.stringify(stats))
    return saved
  } catch (e) {
    await deleteFilesQuiet(freshIds, event.jobId)
    return fail((e && e.message) || '保存没有写进记录')
  }
}

async function adjustMergeDeltaE(event, openid) {
  const jobId = event.jobId
  const job = await loadOwnedJob(jobId, openid)
  if (!job) return fail('生成记录不存在', 40400)
  if (job.status !== 'succeeded' || !job.fileID) return fail('这张图纸缺少原图，无法调整同色阈值')
  const raw = Number(event.merge_delta_e)
  if (!Number.isFinite(raw) || raw < 0 || raw > 12) return fail('请输入 0 到 12 的数字')
  const merge = Math.round(raw * 100) / 100
  const prev = job.fuseBeadParams || {}
  const current = Number(prev.merge_delta_e)
  if (Number.isFinite(current) && Math.abs(current - merge) < 0.01) {
    return ok(mapJob(Object.assign({ _id: jobId }, job)))
  }
  const params = Object.assign({}, prev, { merge_delta_e: merge, merge_source: 'user' })
  const { asImageBuffer } = require('./fuseBeadLocal/decode')
  const buf = asImageBuffer(await downloadCloudBuffer(job.fileID))
  const { sheetPng, meta, gridData } = fuseBeadLocal().processFuseBeadImage(buf, params)
  const oldFiles = versionFileIds(job.sheetVersions)
  if (job.resultFileID && oldFiles.indexOf(job.resultFileID) < 0) oldFiles.push(job.resultFileID)
  if (job.thumbFileID && oldFiles.indexOf(job.thumbFileID) < 0) oldFiles.push(job.thumbFileID)
  const replaced = await finishBeadJob(
    jobId,
    openid,
    meta,
    'local-' + jobId,
    sheetPng,
    gridData,
    ['succeeded']
  )
  if (!replaced) return fail('图纸状态已变化，请刷新后重试', 40900)
  await db.collection('jobs').doc(jobId).update({
    data: {
      fuseBeadParams: params,
      fuseBeadMessage: (meta && meta.message) || ''
    }
  })
  await deleteFilesQuiet(
    oldFiles.filter((id) => id && id !== job.fileID),
    jobId
  )
  const next = await db.collection('jobs').doc(jobId).get()
  console.log('[memes] adjustMergeDeltaE', jobId, merge)
  return ok(mapJob(Object.assign({ _id: jobId }, next.data || {})))
}

function currentGridVersion(job) {
  const versions = Array.isArray(job.sheetVersions) ? job.sheetVersions : []
  if (!versions.length) return null
  const index = Math.min(Math.max(0, Number(job.sheetVersionIndex) || 0), versions.length - 1)
  const cur = versions[index]
  if (!cur || !cur.gridFileID) return null
  return { versions, index, cur }
}

async function readJsonFile(fileID) {
  const buf = await downloadCloudBuffer(fileID)
  return JSON.parse(buf.toString('utf8'))
}

function slimStoredBeadMeta(meta) {
  const src = meta || {}
  const tips = Array.isArray(src.tips) ? src.tips.slice(0, 8).map((tip) => String(tip).slice(0, 200)) : []
  const palette = Array.isArray(src.palette) ? src.palette.slice(0, 40) : []
  return {
    job_id: src.job_id || '',
    grid_width: Number(src.grid_width) || 0,
    grid_height: Number(src.grid_height) || 0,
    color_count: Number(src.color_count) || 0,
    total_beads: Number(src.total_beads) || 0,
    palette,
    palette_catalog: src.palette_catalog || '',
    tips,
    message: String(src.message || '').slice(0, 200),
    blank: !!src.blank,
    hand_edited: !!src.hand_edited,
    optimize_level: Number(src.optimize_level) || 0
  }
}

async function getBeadGrid(event, openid) {
  const job = await loadOwnedJob(event.jobId, openid)
  if (!job) return fail('生成记录不存在', 40400)
  if (job.status !== 'succeeded') return fail('请等图纸生成完成后再改')
  const found = currentGridVersion(job)
  if (!found) return fail('这张图纸生成较早，请重新生成后再改豆子')
  const gridFileID = found.cur.gridFileID
  if (!gridFileID) return fail('这张图纸生成较早，请重新生成后再改豆子')
  const paletteCatalog = (found.cur.beadMeta && found.cur.beadMeta.palette_catalog) || 'mard-221'
  let gridData = null
  let readErr = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const buf = await downloadCloudBuffer(gridFileID)
      gridData = JSON.parse(Buffer.from(buf).toString('utf8'))
      break
    } catch (e) {
      readErr = e
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)))
    }
  }
  if (!gridData) {
    console.warn('[memes] getBeadGrid', readErr && (readErr.message || readErr.errMsg))
    return fail('网格数据已失效，请重新生成这张图纸', 50001)
  }
  const cellsW = Number(gridData.cellsW) || 0
  const cellsH = Number(gridData.cellsH) || 0
  const total = cellsW * cellsH
  if (!total) return fail('格子数量和图纸尺寸对不上，请重新生成后再画')
  const labels = Array.isArray(gridData.labels) ? gridData.labels : []
  let labelsRle = Array.isArray(gridData.labels_rle) ? gridData.labels_rle : null
  if (labels.length === total) labelsRle = encodeLabelsRle(labels)
  else if (!labelsRle || expandLabelsRle(labelsRle, total) == null) {
    return fail('格子数量和图纸尺寸对不上，请重新生成后再画')
  }
  const palette = beadGridLib().paletteForClient(gridData.palette || [])
  const body = {
    palette_catalog: paletteCatalog,
    grid_file_id: gridFileID,
    cells_w: cellsW,
    cells_h: cellsH,
    labels_rle: labelsRle,
    palette
  }
  if (labels.length === total && total > 0 && total <= 16384) body.labels = labels
  return ok(body)
}

function beadCodeMap(preferred) {
  const order = []
  const pref = String(preferred || '').trim().toLowerCase()
  if (BLANK_CATALOGS.indexOf(pref) >= 0) order.push(pref)
  for (let i = 0; i < BLANK_CATALOGS.length; i++) {
    if (order.indexOf(BLANK_CATALOGS[i]) < 0) order.push(BLANK_CATALOGS[i])
  }
  const map = new Map()
  const local = fuseBeadLocal()
  for (let i = 0; i < order.length; i++) {
    const colors = local.loadCatalog(order[i]).colors
    for (let c = 0; c < colors.length; c++) {
      const key = String(colors[c].code || '').toUpperCase()
      if (key && !map.has(key)) map.set(key, colors[c])
    }
  }
  return map
}

function expandLabelsRle(encoded, total) {
  if (!Array.isArray(encoded) || !total) return null
  const labels = new Array(total)
  let cursor = 0
  for (let i = 0; i < encoded.length; i += 2) {
    const value = Number(encoded[i])
    const count = Number(encoded[i + 1]) || 0
    if (!Number.isInteger(value) || count < 0) return null
    for (let n = 0; n < count; n++) {
      if (cursor >= total) return null
      labels[cursor++] = value
    }
  }
  if (cursor !== total) return null
  return labels
}

function encodeLabelsRle(labels) {
  const rows = labels || []
  const out = []
  for (let i = 0; i < rows.length;) {
    const value = Number(rows[i])
    let count = 1
    const end = Math.min(rows.length, i + 65535)
    while (i + count < end && Number(rows[i + count]) === value) count++
    out.push(value, count)
    i += count
  }
  return out
}

async function readChangesPack(fileID) {
  let last = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const buf = await downloadCloudBuffer(fileID)
      const text = typeof buf === 'string' ? buf : Buffer.from(buf).toString('utf8')
      if (!text) throw new Error('empty changes')
      return JSON.parse(text)
    } catch (e) {
      last = e
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)))
    }
  }
  console.warn('[memes] read changes', last && (last.message || last.errMsg))
  return null
}

async function editBeadCells(event, openid) {
  const job = await loadOwnedJob(event.jobId, openid)
  if (!job) return fail('生成记录不存在', 40400)
  if (job.status !== 'succeeded') return fail('请等图纸生成完成后再改')
  const found = currentGridVersion(job)
  if (!found) return fail('这张图纸生成较早，请重新生成后再改豆子')
  let changes = Array.isArray(event.changes) ? event.changes : []
  let added = Array.isArray(event.added) ? event.added : []
  let labelsRle = Array.isArray(event.labels_rle) ? event.labels_rle : null
  if (event.changes_file_id) {
    const packed = await readChangesPack(event.changes_file_id)
    if (!packed) return fail('改动读取失败，请再保存一次')
    changes = Array.isArray(packed) ? packed : (packed && packed.changes) || []
    if (packed && Array.isArray(packed.added)) added = packed.added
    if (packed && Array.isArray(packed.labels_rle)) labelsRle = packed.labels_rle
  }
  if (!labelsRle && !changes.length) return fail('没有改动')
  const gridData = JSON.parse((await downloadCloudBuffer(found.cur.gridFileID)).toString('utf8'))
  const cellsW = Number(gridData.cellsW) || 0
  const cellsH = Number(gridData.cellsH) || 0
  const total = cellsW * cellsH
  const labels = Array.isArray(gridData.labels) ? gridData.labels.slice() : []
  const palette = Array.isArray(gridData.palette) ? gridData.palette.slice() : []
  if (!total || labels.length !== total) return fail('格子数量和图纸尺寸对不上，请重新生成后再画')
  if (changes.length > total) return fail('改动过多')
  if (added.length > 1000) return fail('一次加的颜色太多')
  const requestedCatalog = String(event.palette_catalog || '').trim().toLowerCase()
  const sheetCatalog = (found.cur.beadMeta && found.cur.beadMeta.palette_catalog) || 'mard-221'
  const baseCount = palette.length
  let slot = []
  if (added.length) {
    const byCode = beadCodeMap(BLANK_CATALOGS.indexOf(requestedCatalog) >= 0 ? requestedCatalog : sheetCatalog)
    const have = new Map()
    for (let i = 0; i < palette.length; i++) {
      const code = String((palette[i] && palette[i].code) || '').trim().toUpperCase()
      if (code && !have.has(code)) have.set(code, i)
    }
    slot = new Array(added.length)
    for (let n = 0; n < added.length; n++) {
      const code = String(added[n] || '').trim().toUpperCase()
      if (!code) return fail('色号无效')
      if (have.has(code)) {
        slot[n] = have.get(code)
        continue
      }
      const bead = byCode.get(code)
      if (!bead) return fail('色号不在当前色卡：' + code)
      slot[n] = palette.length
      palette.push({ code: bead.code, name: bead.name, group: bead.group || '', rgb: bead.rgb })
      have.set(code, slot[n])
    }
  }
  const palLen = palette.length
  const mapLabel = (value) => {
    const to = Number(value)
    if (!Number.isInteger(to) || to < -1) return null
    if (to >= baseCount) {
      if (!added.length) return null
      const mapped = slot[to - baseCount]
      return mapped == null ? null : mapped
    }
    if (to >= palLen) return null
    return to
  }
  if (labelsRle) {
    const full = expandLabelsRle(labelsRle, total)
    if (!full) return fail('格子数量和图纸尺寸对不上，请重新生成后再画')
    for (let i = 0; i < full.length; i++) {
      let v = Number(full[i])
      if (!Number.isInteger(v) || v < -1) return fail('颜色无效')
      if (v >= baseCount && added.length) {
        const mapped = mapLabel(v)
        if (mapped == null) return fail('颜色无效')
        v = mapped
      } else if (v >= palLen) {
        return fail('颜色无效')
      }
      labels[i] = v
    }
  } else {
    for (let n = 0; n < changes.length; n++) {
      const ch = changes[n] || {}
      const i = Number(ch.i)
      const mapped = mapLabel(ch.to)
      if (!Number.isInteger(i) || i < 0 || i >= total) return fail('格子位置无效')
      if (mapped == null) return fail('颜色无效')
      labels[i] = mapped
    }
  }
  const nextGrid = Object.assign({}, gridData, { labels, palette })
  const baseMeta = found.cur.beadMeta || {}
  const keepTips = (baseMeta.tips || []).filter((t) => /^(缺色近似|色卡建议)/.test(String(t)))
  const rendered = fuseBeadLocal().renderGridSheet(nextGrid, null, keepTips)
  const [fileID, gridFileID, thumbFileID] = await Promise.all([
    uploadPngBuffer(openid, 'sheet-edit', rendered.sheetPng),
    uploadJsonBuffer(openid, 'grid-edit', nextGrid),
    uploadThumb(openid, nextGrid)
  ])
  const beadMeta = slimStoredBeadMeta(Object.assign({}, baseMeta, {
    palette_catalog: BLANK_CATALOGS.indexOf(requestedCatalog) >= 0 ? requestedCatalog : sheetCatalog,
    color_count: rendered.colorCount,
    total_beads: rendered.total,
    palette: rendered.rows.slice(0, 40).map((r) => ({
      index: r.index,
      code: r.code,
      name: r.name,
      hex: r.hex,
      rgb: r.rgb,
      count: Number(r.count) || 0
    })),
    tips: rendered.tips,
    hand_edited: true
  }))
  const caption =
    '拼豆 ' +
    cellsW +
    '×' +
    cellsH +
    ' · ' +
    rendered.colorCount +
    '色 · ' +
    rendered.total +
    '豆 · 已手动调整'
  const versions = found.versions.slice()
  const discarded = versions.splice(found.index + 1)
  versions.push(sheetVersionEntry(found.cur.level || 0, fileID, gridFileID, caption, beadMeta, thumbFileID))
  const dropped = []
  while (versions.length > MAX_SHEET_VERSIONS) dropped.push(versions.splice(1, 1)[0])
  versions.forEach((version) => {
    if (version) version.beadMeta = slimStoredBeadMeta(version.beadMeta)
  })
  const freshIds = [fileID, gridFileID, thumbFileID].filter(Boolean)
  try {
    const saved = await applySheetVersion(event.jobId, versions, versions.length - 1)
    await deleteFilesQuiet(versionFileIds(discarded.concat(dropped)), event.jobId)
    if (event.changes_file_id) await deleteFilesQuiet([event.changes_file_id], event.jobId)
    console.log('[memes] editBeadCells', event.jobId, changes.length)
    return saved
  } catch (e) {
    await deleteFilesQuiet(freshIds, event.jobId)
    return fail((e && e.message) || '保存没有写进记录')
  }
}

async function revertBeadSheet(event, openid) {
  const job = await loadOwnedJob(event.jobId, openid)
  if (!job) return fail('生成记录不存在', 40400)
  const versions = Array.isArray(job.sheetVersions) ? job.sheetVersions : []
  const index = Number(job.sheetVersionIndex) || 0
  if (!versions.length || index <= 0) return fail('已经是原始图纸，无法继续回退', 40902)
  return applySheetVersion(event.jobId, versions, index - 1)
}

async function tryTaskFilePng(taskId) {
  try {
    const buf = getFuseBead().sanitizePngBuffer(await getFuseBead().downloadFile(taskId, 'sheet.png', 120000))
    if (buf) {
      console.log('[memes] files/' + taskId + '/sheet.png bytes=', buf.length)
      return buf
    }
    console.warn('[memes] files sheet.png incomplete or empty')
  } catch (e) {
    console.warn('[memes] files miss sheet.png', e && e.message)
  }
  return null
}

function beadResultMeta(job, taskId, probe) {
  const partial = (probe && probe.partial) || ''
  const p = (job && job.fuseBeadParams) || {}
  const fromTask = probe && probe.task && getFuseBead().extractConvertResult(probe.task)
  if (fromTask) return fromTask
  return {
    job_id: (probe && probe.job_id) || taskId,
    grid_width: getFuseBead().peekJsonInt(partial, 'grid_width') || p.grid_width || 0,
    grid_height: getFuseBead().peekJsonInt(partial, 'grid_height') || p.grid_height || 0,
    color_count: getFuseBead().peekJsonInt(partial, 'color_count'),
    total_beads: getFuseBead().peekJsonInt(partial, 'total_beads'),
    message: (probe && probe.message) || getFuseBead().peekJsonString(partial, 'message') || '',
    palette: [],
    tips: []
  }
}

async function resolveBeadConvertResult(taskId, job, probe) {
  const fromProbe = probe && probe.task && getFuseBead().extractConvertResult(probe.task)
  if (fromProbe && Array.isArray(fromProbe.palette) && fromProbe.palette.length) {
    return fromProbe
  }
  try {
    const buf = await getFuseBead().downloadFile(taskId, 'grid.json', 60000)
    const obj = JSON.parse(buf.toString('utf8'))
    const fromGrid = beadGridLib().paletteFromGridJson(obj)
    if (fromGrid.length) {
      return Object.assign(beadResultMeta(job, taskId, probe), {
        job_id: taskId,
        grid_width: Number(obj.grid_width) || 0,
        grid_height: Number(obj.grid_height) || 0,
        palette: fromGrid.slice(0, 40)
      })
    }
  } catch (e) {
    console.warn('[memes] resolveBeadConvertResult grid.json', e && e.message)
  }
  try {
    const task = await getFuseBead().fetchTask(taskId)
    const full = getFuseBead().extractConvertResult(task)
    if (full && (full.palette || []).length) return full
    if (full) return full
  } catch (e) {
    console.warn('[memes] resolveBeadConvertResult fetchTask', e && e.message)
  }
  return beadResultMeta(job, taskId, probe)
}

async function loadBeadConvertResult(taskId, job, probe) {
  let full = probe && probe.task && getFuseBead().extractConvertResult(probe.task)
  if (full && full.sheet_url) return full
  try {
    const task = await getFuseBead().fetchTask(taskId)
    full = getFuseBead().extractConvertResult(task) || full
  } catch (e) {
    console.warn('[memes] loadBeadConvertResult fetchTask', e && e.message)
  }
  if (full && (full.sheet_url || full.job_id)) return full
  return beadResultMeta(job, taskId, probe)
}

async function pullBeadSheet(taskId, job, probe) {
  const rich = await loadBeadConvertResult(taskId, job, probe)
  const fileJobId = getFuseBead().resultFileJobId(rich, taskId)
  const names = ['sheet', 'pattern_labeled', 'pattern', 'bead_preview', 'legend']
  for (let i = 0; i < names.length; i++) {
    const buf = await getFuseBead().downloadResultPng(rich, names[i], fileJobId || taskId)
    if (buf) return { buf, result: rich }
  }
  const ids = [fileJobId, taskId, probe && probe.job_id].filter(Boolean)
  for (let j = 0; j < ids.length; j++) {
    const buf = await tryTaskFilePng(ids[j])
    if (buf) return { buf, result: rich }
  }
  return null
}

function beadJobStartedAtMs(job) {
  const v = job.fuseBeadConvertStartedAt || job.startedAt || job.createdAt
  if (!v) return 0
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'object' && typeof v.getTime === 'function') return v.getTime()
  const t = new Date(v).getTime()
  return Number.isNaN(t) ? 0 : t
}

async function syncBeadSheetToCloud(jobId, job, openid, taskId, probe) {
  if (job.resultFileID) return
  if (!(await markBeadDonePending(jobId, probe, job))) return
  const pulled = await pullBeadSheet(taskId, job, probe)
  const sheetBuf = pulled && pulled.buf
  if (!sheetBuf || !sheetBuf.length) {
    throw new Error('施工图下载失败，请尽快重试（下游产物约 300 秒后清理）')
  }
  const result = (pulled && pulled.result) || beadResultMeta(job, taskId, probe)
  console.log('[memes] syncBeadSheetToCloud bytes=', sheetBuf.length, 'task=', taskId)
  await finishBeadJob(jobId, openid, result, taskId, sheetBuf)
}

async function pollFuseBeadTask(jobId, job, openid) {
  if (!job.fuseBeadTaskId) return
  const taskId = job.fuseBeadTaskId
  if (job.resultFileID) return

  const ttls = await getFuseBead().readTtls()
  const taskTtlMs = (ttls.task_ttl_sec || 300) * 1000
  const startedMs = beadJobStartedAtMs(job)
  if (startedMs && Date.now() - startedMs > taskTtlMs) {
    throw new Error('拼豆任务超时（超过 ' + (ttls.task_ttl_sec || 300) + ' 秒）')
  }

  if (getFuseBead().isTaskDone({ status: job.fuseBeadTaskStatus }) && !job.resultFileID) {
    await syncBeadSheetToCloud(jobId, job, openid, taskId, { status: 'done', job_id: taskId })
    return
  }

  const probe = await getFuseBead().probeTask(taskId)
  const status = probe.status
  console.log('[memes] probe /tasks/' + taskId, 'status=', status)
  if (getFuseBead().isTaskCancelled(probe)) {
    throw new Error(probe.error || probe.message || '拼豆任务已取消')
  }
  if (getFuseBead().isTaskFailed(probe)) {
    throw new Error(probe.error || probe.message || '拼豆生成失败')
  }
  if (!getFuseBead().isTaskDone(probe)) {
    await db.collection('jobs').doc(jobId).update({
      data: {
        fuseBeadTaskStatus: status || '',
        fuseBeadMessage: probe.message || probe.error || job.fuseBeadMessage || ''
      }
    })
    return
  }
  await syncBeadSheetToCloud(jobId, job, openid, taskId, probe)
}

async function fetchBeadSheet(event, openid) {
  if (!event.jobId) return fail('缺少任务 id')
  const jobDoc = await db.collection('jobs').doc(event.jobId).get()
  const job = jobDoc.data
  if (!ownsJob(job, openid)) return fail('生成记录不存在', 40400)
  if (job.resultFileID) {
    return ok(mapJob(Object.assign({ _id: event.jobId }, job)))
  }
  const taskId = job.fuseBeadTaskId
  if (!taskId) return fail('任务未提交下游')
  if (!getFuseBead().isTaskDone({ status: job.fuseBeadTaskStatus })) {
    return fail('下游尚未完成', 40900)
  }
  try {
    await syncBeadSheetToCloud(event.jobId, job, openid, taskId, { status: 'done', job_id: taskId })
  } catch (e) {
    return fail((e && e.message) || '施工图同步失败', 40900)
  }
  const next = await db.collection('jobs').doc(event.jobId).get()
  return ok(mapJob(Object.assign({ _id: event.jobId }, next.data || {})))
}

/** 保存相册用：按有效区域（四边各留 1 排无色格）重绘施工图 */
async function resolveEffectiveSheetBuffer(job, fileID) {
  const { cropGridToEffective } = require('./gridBounds')
  const found = currentGridVersion(job)
  if (!found || !found.cur.gridFileID) {
    return Buffer.from(await downloadCloudBuffer(fileID))
  }
  try {
    const gridData = await readJsonFile(found.cur.gridFileID)
    const meta = found.cur.beadMeta || job.beadMeta || {}
    const keepTips = (meta.tips || []).filter((t) => /^(缺色近似|色卡建议)/.test(String(t)))
    const { grid, changed } = cropGridToEffective(gridData, 1)
    if (!changed) return Buffer.from(await downloadCloudBuffer(fileID))
    const rendered = fuseBeadLocal().renderGridSheet(grid, null, keepTips)
    return Buffer.from(rendered.sheetPng)
  } catch (e) {
    console.warn('[memes] effective export', e && e.message)
    return Buffer.from(await downloadCloudBuffer(fileID))
  }
}

/** 真机 downloadFile 常失败，改由云函数读文件后分片回传 */
async function exportSheetChunk(event, openid) {
  const job = await loadOwnedJob(event.jobId, openid)
  if (!job) return fail('生成记录不存在', 40400)
  const fileID = resolveResultFileID(job)
  if (!fileID) return fail('施工图还没生成好')
  const wantEffective =
    event.effective === true || event.effective === 1 || String(event.effective || '').toLowerCase() === 'true'
  let buf
  if (wantEffective) {
    buf = await resolveEffectiveSheetBuffer(job, fileID)
  } else {
    buf = Buffer.from(await downloadCloudBuffer(fileID))
  }
  const total = buf.length
  if (!total) return fail('施工图是空的')
  const offset = Math.max(0, Math.floor(Number(event.offset) || 0))
  if (offset >= total) return ok({ total, offset, length: 0, base64: '', done: true })
  const length = Math.min(360000, total - offset)
  const slice = buf.slice(offset, offset + length)
  return ok({
    total,
    offset,
    length: slice.length,
    base64: slice.toString('base64'),
    done: offset + slice.length >= total
  })
}

async function fetchBeadDiyGrid(event, openid) {
  if (!event.jobId) return fail('缺少任务 id')
  const jobDoc = await db.collection('jobs').doc(event.jobId).get()
  const job = jobDoc.data
  if (!ownsJob(job, openid)) return fail('生成记录不存在', 40400)
  const meta = job.beadMeta || {}
  const p = job.fuseBeadParams || {}
  let palette = (meta.palette || []).slice(0, 40)
  let gridWidth = meta.grid_width || p.grid_width || 0
  let gridHeight = meta.grid_height || p.grid_height || 0
  let cells = null
  let gridJsonObj = null
  const taskId = meta.job_id || job.fuseBeadTaskId

  if (taskId) {
    try {
      const buf = await getFuseBead().downloadFile(taskId, 'grid.json', 90000)
      const obj = JSON.parse(buf.toString('utf8'))
      gridJsonObj = obj
      const fromGrid = beadGridLib().paletteFromGridJson(obj)
      if (fromGrid.length) palette = fromGrid.slice(0, 40)
      if (!gridWidth && obj.grid_width) gridWidth = Number(obj.grid_width) || gridWidth
      if (!gridHeight && obj.grid_height) gridHeight = Number(obj.grid_height) || gridHeight
      const normalized = beadGridLib().normalizePalette(palette)
      if (normalized.length) {
        palette = normalized.map((item) => ({
          index: item.index,
          code: item.code,
          name: item.name,
          hex: item.hex,
          rgb: [item.rgb.r, item.rgb.g, item.rgb.b]
        }))
        const matrix = beadGridLib().matrixFromGridJson(obj, normalized)
        if (matrix && matrix.cells) cells = matrix.cells
      }
    } catch (e) {
      console.warn('[memes] fetchBeadDiyGrid grid.json', e && e.message)
    }
  }

  if (taskId && !palette.length) {
    try {
      const full = await resolveBeadConvertResult(taskId, job, { job_id: taskId })
      if (full && full.palette && full.palette.length) palette = full.palette.slice(0, 40)
      if (!gridWidth) gridWidth = full.grid_width || p.grid_width || 0
      if (!gridHeight) gridHeight = full.grid_height || gridWidth || 0
    } catch (e) {
      console.warn('[memes] fetchBeadDiyGrid task palette', e && e.message)
    }
  }

  if (cells && cells.length) {
    gridHeight = cells.length
    gridWidth = cells[0] ? cells[0].length : gridWidth
  }

  let patternFileID = ''
  let patternCellPx = 0
  let patternBuf = null
  if (taskId) {
    try {
      const task = await getFuseBead().fetchTask(taskId)
      const full = getFuseBead().extractConvertResult(task)
      if (full && full.pattern_url) {
        patternBuf = getFuseBead().sanitizePngBuffer(await getFuseBead().downloadByUrl(full.pattern_url))
      }
    } catch (e) {
      console.warn('[memes] fetchBeadDiyGrid pattern_url', e && e.message)
    }
  }
  if (taskId && (!patternBuf || !patternBuf.length)) {
    try {
      patternBuf = getFuseBead().sanitizePngBuffer(await getFuseBead().downloadFile(taskId, 'pattern.png', 90000))
    } catch (e) {
      console.warn('[memes] fetchBeadDiyGrid pattern.png', e && e.message)
    }
  }
  if (patternBuf && patternBuf.length) {
    if (gridWidth > 0) {
      const dim = getFuseBead().peekPngDimensions(patternBuf)
      if (dim && dim.width) patternCellPx = Math.max(1, Math.round(dim.width / gridWidth))
    }
    try {
      patternFileID = await uploadPngBuffer(openid, 'diy-pattern', patternBuf)
    } catch (e) {
      console.warn('[memes] fetchBeadDiyGrid pattern upload', e && e.message)
    }
  }

  if (palette.length && (!meta.palette || !meta.palette.length || !meta.grid_width)) {
    const nextMeta = Object.assign({}, meta, {
      job_id: meta.job_id || taskId || '',
      grid_width: gridWidth || meta.grid_width || 0,
      grid_height: gridHeight || meta.grid_height || 0,
      palette: palette.slice(0, 40)
    })
    try {
      await db.collection('jobs').doc(event.jobId).update({
        data: { beadMeta: _.set(nextMeta) }
      })
    } catch (e) {
      console.warn('[memes] fetchBeadDiyGrid patch beadMeta', e && e.message)
    }
  }

  let savedCells = null
  if (meta.diyCellsFileID) {
    try {
      savedCells = JSON.parse((await downloadCloudBuffer(meta.diyCellsFileID)).toString('utf8'))
    } catch (e) {
      console.warn('[memes] fetchBeadDiyGrid diy cells', e && e.message)
    }
  } else if (Array.isArray(meta.diy_cells)) {
    savedCells = meta.diy_cells
  }

  let cellsFileID = ''
  let diyCellsFileID = ''
  if (cells) {
    cellsFileID = await uploadJsonBuffer(openid, 'diy-grid', cells)
    cells = null
  }
  if (savedCells) {
    diyCellsFileID = await uploadJsonBuffer(openid, 'diy-saved', savedCells)
    savedCells = null
  }

  return ok({
    grid_width: gridWidth,
    grid_height: gridHeight,
    palette: palette.slice(0, 40),
    cells,
    cells_file_id: cellsFileID,
    diy_cells: savedCells,
    diy_cells_file_id: diyCellsFileID,
    pattern_file_id: patternFileID,
    pattern_cell_px: patternCellPx
  })
}

async function syncBeadResult(event, openid) {
  return fetchBeadSheet(event, openid)
}

async function resolveFuseBeadParams(job) {
  if (job.fuseBeadParams && job.fuseBeadParams.grid_width) return job.fuseBeadParams
  let defaults = {}
  try {
    const meta = await getFuseBead().fetchMeta()
    defaults = meta.defaults || {}
  } catch (e) {}
  return normalizeFuseParams(job.fuseBeadParams || {}, defaults)
}

/** config.json timeout=600；锁必须覆盖完整实例寿命，避免慢图在旧实例仍运行时被重算。 */
const LOCAL_BEAD_LOCK_MS = jobPolicy.localLockMs(600)
/** 下游提交超时为 60 秒；留出清理余量后才允许回收，避免原请求仍在执行时重复提交。 */
const REMOTE_SUBMIT_LEASE_MS = 90 * 1000

function localBeadLockFresh(job) {
  if (!job || job.fuseBeadTaskId !== 'local-beading') return false
  const t = jobCreatedAtMs({
    createdAt: job.fuseBeadConvertStartedAt,
    startedAt: job.startedAt
  })
  return !!(t && Date.now() - t < LOCAL_BEAD_LOCK_MS)
}

/** 抢占铺格权，避免 getJob / processJob 同时算同一张图 */
async function claimLocalBeadJob(jobId, job, openid, fuseBeadParams) {
  if (job.resultFileID) return false
  if (!jobPolicy.canFinish(job.status || 'queued')) return false
  if (localBeadLockFresh(job)) return false
  const patch = {
    status: 'processing',
    startedAt: job.startedAt || db.serverDate(),
    fuseBeadConvertStartedAt: db.serverDate(),
    fuseBeadParams,
    fuseBeadUpstream: 'local-js',
    fuseBeadTaskId: 'local-beading',
    fuseBeadTaskStatus: 'beading',
    fuseBeadMessage: '正在铺拼豆格…',
    beadEngine: 'local'
  }
  try {
    const claimed = await db
      .collection('jobs')
      .where({
        _id: jobId,
        owner: openid,
        status: _.in(['queued', 'processing']),
        fuseBeadTaskId: _.neq('local-beading')
      })
      .update({ data: patch })
    if (claimed.stats && claimed.stats.updated > 0) return true
  } catch (e) {}
  if (job.fuseBeadTaskId === 'local-beading' && !localBeadLockFresh(job)) {
    const current = await loadOwnedJob(jobId, job.owner || job._openid)
    if (
      current &&
      jobPolicy.canFinish(current.status) &&
      !current.resultFileID &&
      current.fuseBeadTaskId === 'local-beading' &&
      !localBeadLockFresh(current)
    ) {
      const reclaimed = await db.collection('jobs').where({
        _id: jobId,
        owner: openid,
        status: _.in(['queued', 'processing']),
        fuseBeadTaskId: 'local-beading'
      }).update({ data: patch })
      return !!(reclaimed.stats && reclaimed.stats.updated === 1)
    }
  }
  return false
}

/** bead_engine=local：照片直接铺拼豆格 */
async function runLocalBeadJob(jobId, job, openid, imageBuffer) {
  if (job.resultFileID) return
  if (!jobPolicy.canFinish(job.status || 'queued')) return
  if (localBeadLockFresh(job)) return
  const secCheck = getServices().secCheck
  const fuseBeadParams = Object.assign({}, await resolveFuseBeadParams(job))
  const t0 = Date.now()
  const { asImageBuffer } = require('./fuseBeadLocal/decode')
  const raw = imageBuffer && imageBuffer.length ? imageBuffer : await readSourceImage(job.fileID)
  const buf = asImageBuffer(raw)
  const tFetch = Date.now() - t0
  let secMs = 0
  const secPromise = (async () => {
    const started = Date.now()
    let timer
    const check = secCheck.checkImageBuffer(openid, buf).catch((e) => e)
    try {
      const winner = await Promise.race([
        check,
        new Promise((resolve) => {
          timer = setTimeout(resolve, 4000)
        })
      ])
      if (winner && winner.code === secCheck.SEC_REJECT_CODE) throw winner
      if (winner instanceof Error) console.warn('[memes] sec image', winner.message || winner.errMsg)
    } finally {
      if (timer) clearTimeout(timer)
      secMs = Date.now() - started
    }
  })()
  // 配置页不设同色阈值。第一次生成按原图相邻色差算出 ΔE；结果页改过的值带 merge_source=user，不再覆盖。
  if (fuseBeadParams.merge_source !== 'user') {
    fuseBeadParams.merge_delta_e = fuseBeadLocal().suggestMergeFromBuffer(buf)
    fuseBeadParams.merge_source = 'auto'
  }
  const claimed = await claimLocalBeadJob(jobId, job, openid, fuseBeadParams)
  if (!claimed) return
  const tDownload = Date.now() - t0
  console.log(
    '[memes]',
    HANDLER_VERSION,
    'bead from photo bytes=',
    buf.length,
    'grid',
    fuseBeadParams.grid_width,
    fuseBeadParams.grid_height,
    'style',
    fuseBeadParams.render_style || 'realistic',
    'merge',
    fuseBeadParams.merge_delta_e
  )
  const { sheetPng, meta, gridData } = fuseBeadLocal().processFuseBeadImage(buf, fuseBeadParams)
  const tCompute = Date.now() - t0 - tDownload
  await secPromise
  await finishBeadJob(jobId, openid, meta, 'local-' + jobId, sheetPng, gridData)
  const timings = {
    fetch: tFetch,
    sec: secMs,
    prepare: tDownload - tFetch,
    compute: tCompute,
    save: Date.now() - t0 - tDownload - tCompute,
    total: Date.now() - t0,
    cold: coldStart
  }
  coldStart = false
  console.log('[memes] local bead timings_ms', JSON.stringify(Object.assign({ stages: meta.timings_ms || {} }, timings)))
  await db.collection('jobs').doc(jobId).update({ data: { timingsMs: timings } }).catch(() => {})
}

let coldStart = true

async function startBeadJob(jobId, job, openid) {
  const row0 = job || {}
  if (row0.resultFileID) return
  const engine = fuseBeadEngine.resolveBeadEngine()
  if (engine === 'local' || row0.beadEngine === 'local') {
    await runLocalBeadJob(jobId, row0, openid)
    return
  }
  if (row0.fuseBeadTaskId) return
  const claimed = await db.collection('jobs').where({
    _id: jobId,
    owner: openid,
    status: _.in(['queued', 'processing']),
    fuseBeadTaskId: ''
  }).update({
    data: {
      status: 'processing',
      startedAt: row0.startedAt || db.serverDate(),
      fuseBeadConvertStartedAt: db.serverDate(),
      fuseBeadTaskId: 'remote-submitting',
      fuseBeadTaskStatus: 'submitting',
      fuseBeadMessage: '正在提交铺格任务…'
    }
  })
  if (!claimed.stats || claimed.stats.updated !== 1) return
  const fuseBeadParams = await resolveFuseBeadParams(row0)
  const imageUrl = await tempUrl(row0.fileID)
  const styleExtra = fuseBeadLocal().remoteStyleOverrides
    ? fuseBeadLocal().remoteStyleOverrides(fuseBeadParams.render_style)
    : {}
  const params = Object.assign(
    {
      image_url: imageUrl,
      grid_width: fuseBeadParams.grid_width,
      grid_height: fuseBeadParams.grid_height,
      max_colors: fuseBeadParams.max_colors,
      palette_catalog: fuseBeadParams.palette_catalog,
      bead_spec: fuseBeadParams.bead_spec,
      merge_delta_e: fuseBeadParams.merge_delta_e,
      remove_background: !!fuseBeadParams.remove_background,
      draw_codes: true,
      sync: false
    },
    styleExtra
  )
  const upstream = getFuseBead().publicInfo()
  console.log('[memes] POST convert QUEUE', upstream.origin + '/api/v1/instruments/fuse-bead/convert/json')
  const resp = await getFuseBead().convertJson(params, 60000)
  if (resp && resp.task_id) {
    const started = await db.collection('jobs').where({
      _id: jobId,
      owner: openid,
      status: _.in(['queued', 'processing']),
      fuseBeadTaskId: 'remote-submitting'
    }).update({
      data: {
        status: 'processing',
        startedAt: db.serverDate(),
        fuseBeadConvertStartedAt: db.serverDate(),
        fuseBeadParams,
        fuseBeadUpstream: upstream.origin,
        fuseBeadTaskId: resp.task_id,
        fuseBeadTaskStatus: resp.status || 'queued',
        fuseBeadMessage: resp.message || '已入队，等待 Worker 出图'
      }
    })
    if (!started.stats || started.stats.updated !== 1) {
      console.warn('[memes] remote task finished after local cancellation', jobId, resp.task_id)
    }
    return
  }
  const syncResult = getFuseBead().extractConvertResult(resp) || (resp && resp.sheet_url ? resp : null)
  if (syncResult && (syncResult.sheet_url || syncResult.job_id)) {
    const tid = resp.task_id || syncResult.job_id || ''
    await finishBeadJob(jobId, openid, syncResult, tid, null)
    return
  }
  throw new Error((resp && resp.message) || '拼豆接口未返回 task_id')
}

function withService(meta) {
  const upstream = getFuseBead().publicInfo()
  return Object.assign({}, meta || {}, {
    _service: Object.assign(
      {
        handler: HANDLER_VERSION,
        upstream_origin: upstream.origin,
        upstream_meta: upstream.origin + upstream.meta_path,
        upstream_convert: upstream.origin + upstream.convert_path
      },
      fuseBeadEngine.enginePublicInfo()
    )
  })
}

async function fuseBeadMeta() {
  let meta = null
  if (fuseBeadEngine.resolveBeadEngine() === 'local') {
    meta = fuseBeadLocal().getLocalMetaDefaults()
  } else {
    try {
      meta = await getFuseBead().fetchMeta()
    } catch (e) {
      console.warn('[memes] fuseBeadMeta remote failed, use local defaults', e && e.message)
      meta = fuseBeadLocal().getLocalMetaDefaults()
    }
  }
  if (meta && !meta.render_styles && fuseBeadLocal().renderStyleOptions) {
    meta.render_styles = fuseBeadLocal().renderStyleOptions()
  }
  if (meta && meta.defaults && !meta.defaults.render_style) {
    meta.defaults.render_style = 'auto'
  }
  const localGridMeta = fuseBeadLocal().getLocalMetaDefaults()
  if (meta && localGridMeta) {
    meta.min_grid = localGridMeta.min_grid
    meta.max_grid = localGridMeta.max_grid
    meta.grid_sizes = localGridMeta.grid_sizes
    meta.defaults = Object.assign({}, meta.defaults || {}, {
      grid_width: localGridMeta.defaults.grid_width,
      grid_height: localGridMeta.defaults.grid_height,
      render_style: localGridMeta.defaults.render_style
    })
  }
  return ok(withService(meta))
}

async function fuseBeadHealth() {
  if (fuseBeadEngine.resolveBeadEngine() === 'local') {
    return ok(
      Object.assign(
        { handler: HANDLER_VERSION, meta_ok: true, hint: '本地引擎，无需下游' },
        fuseBeadEngine.enginePublicInfo()
      )
    )
  }
  const upstream = getFuseBead().publicInfo()
  let metaOk = false
  let metaError = ''
  let hasToken = false
  try {
    getFuseBead().loadConfig()
    hasToken = true
  } catch (e) {
    metaError = (e && e.message) || '未配置 Token'
  }
  if (hasToken) {
    try {
      await getFuseBead().fetchMeta()
      metaOk = true
    } catch (e) {
      metaError = (e && e.message) || 'meta 失败'
    }
  }
  return ok(
    Object.assign(
      {
        handler: HANDLER_VERSION,
        cloud_env: process.env.TCB_ENV || process.env.SCF_NAMESPACE || '',
        required_timeout_sec: REQUIRED_TIMEOUT_SEC,
        required_memory_mb: REQUIRED_MEMORY_MB,
        upstream,
        has_token: hasToken,
        meta_ok: metaOk,
        meta_error: metaError,
        hint: metaOk
          ? '云函数已请求下游 GET /meta'
          : '云函数未成功访问下游，请检查 secrets / 环境变量并重新部署 memes',
        config_warning:
          '若云函数日志为 Duration:3000ms、Memory:256MB，说明超时未生效：请在云开发控制台将 memes 设为超时 ' +
          REQUIRED_TIMEOUT_SEC +
          ' 秒、内存 ' +
          REQUIRED_MEMORY_MB +
          'MB（仅上传代码不会改超时）'
      },
      fuseBeadEngine.enginePublicInfo()
    )
  )
}

async function tempUrl(fileID) {
  const res = await cloud.getTempFileURL({ fileList: [fileID] })
  const item = (res.fileList && res.fileList[0]) || {}
  if (item.status !== 0 || !item.tempFileURL) {
    throw new Error(item.errMsg || '无法获取原图临时链接，请检查云存储读权限')
  }
  return item.tempFileURL
}

const CHUNK_MAX_CHARS = 120000
const CHUNK_MAX_COUNT = 160
const RELAY_MAX_BYTES = 10 * 1024 * 1024

function imageKind(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png'
  return ''
}

/** 整张照片一次调用写入存储。手机直连云存储不通时走这条，避免分段多次冷启动。 */
async function uploadPhoto(event, openid) {
  const data = typeof event.data === 'string' ? event.data : ''
  if (!data || data.length > 200000) return fail('照片数据过大')
  const buf = Buffer.from(data, 'base64')
  const kind = imageKind(buf)
  if (!kind || !buf.length || buf.length > RELAY_MAX_BYTES) return fail('照片格式无效，请换一张')
  const uploaded = await cloud.uploadFile({
    cloudPath: 'uploads/' + openid + '/' + Date.now() + '-p.' + kind,
    fileContent: buf
  })
  return ok({ fileID: uploaded.fileID, originalName: 'photo.' + kind })
}

/** 小图可先直传，只带 fileID。大图仍把压好的内容放进这一次调用。 */
async function generateFromPhoto(event, openid) {
  const given = String(event.fileID || '')
  const inline = given.indexOf('cloud://') === 0
  const data = inline ? '' : (typeof event.data === 'string' ? event.data : '')
  if (!inline && (!data || data.length > 200000)) return fail('照片数据过大，请换一张')

  const fuseBeadParams = normalizeFuseParams(event, {})
  const secCheck = getServices().secCheck
  const t0 = Date.now()

  async function loadPhotoBuffer() {
    if (inline) {
      const raw = await readSourceImage(given)
      const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
      const kind = imageKind(buf) || 'jpg'
      if (!buf.length || buf.length > 2 * 1024 * 1024) throw new Error('照片格式无效，请换一张')
      return { buf, kind, sourceID: given, createdSource: false }
    }
    const buf = Buffer.from(data, 'base64')
    const kind = imageKind(buf)
    if (!kind || buf.length < 32 || buf.length > 160 * 1024) throw new Error('照片格式无效，请换一张')
    return { buf, kind, sourceID: '', createdSource: false }
  }

  let photoPack
  let activeCount
  let ownedJobCount
  try {
    const [pack, slots] = await Promise.all([
      loadPhotoBuffer(),
      Promise.all([ensureCoreCollections(), countActiveJobs(openid), countOwnedJobs(openid)])
    ])
    photoPack = pack
    activeCount = slots[1]
    ownedJobCount = slots[2]
  } catch (e) {
    return fail((e && e.message) || '照片读取失败')
  }

  if (activeCount >= MAX_ACTIVE_JOBS_PER_USER) {
    return fail('当前有任务正在生成，请等待完成后再提交', 40900)
  }

  const buf = photoPack.buf
  const kind = photoPack.kind
  let sourceID = photoPack.sourceID
  let createdSource = photoPack.createdSource

  let secMs = 0
  const SEC_CAP_MS = 2800
  const secPromise = (async () => {
    const started = Date.now()
    let timer
    const check = secCheck.checkImageBuffer(openid, buf).catch((e) => e)
    try {
      const winner = await Promise.race([
        check,
        new Promise((resolve) => {
          timer = setTimeout(resolve, SEC_CAP_MS)
        })
      ])
      if (winner && winner.code === secCheck.SEC_REJECT_CODE) throw winner
      if (winner instanceof Error) console.warn('[memes] sec image', winner.message || winner.errMsg)
    } finally {
      if (timer) clearTimeout(timer)
      secMs = Date.now() - started
    }
  })()

  const sourcePromise = inline
    ? Promise.resolve(given)
    : cloud.uploadFile({
      cloudPath: 'uploads/' + openid + '/' + Date.now() + '-p.' + kind,
      fileContent: buf
    }).then((uploaded) => {
      sourceID = uploaded.fileID
      createdSource = true
      return sourceID
    })

  try {
    if (event.merge_source === 'user') fuseBeadParams.merge_source = 'user'
    else {
      fuseBeadParams.merge_delta_e = fuseBeadLocal().suggestMergeFromBuffer(buf)
      fuseBeadParams.merge_source = 'auto'
    }
    const tCompute = Date.now()
    const { sheetPng, meta, gridData } = fuseBeadLocal().processFuseBeadImage(buf, fuseBeadParams)
    const computeMs = Date.now() - tCompute
    await secPromise
    const fileID = await sourcePromise
    const tSave = Date.now()
    const uploadId = (
      await db.collection('uploads').add({
        data: {
          _openid: openid,
          owner: openid,
          fileID,
          originalName: 'photo.' + kind,
          createdAt: db.serverDate()
        }
      })
    )._id
    const jobId = (
      await db.collection('jobs').add({
        data: {
          _openid: openid,
          owner: openid,
          kind: 'bead',
          uploadId,
          fileID,
          fuseBeadParams,
          caption: '',
          prompt: 'bead/' + fuseBeadParams.grid_width + 'x' + fuseBeadParams.grid_height,
          status: 'queued',
          resultFileID: '',
          sourceResultFileID: '',
          fuseBeadTaskId: '',
          fuseBeadMessage: '',
          beadEngine: 'local',
          beadMeta: {},
          errorMessage: '',
          createdAt: db.serverDate(),
          startedAt: db.serverDate()
        }
      })
    )._id
    if (!(await claimActiveJobSlot(openid, jobId))) {
      await db.collection('jobs').doc(jobId).remove().catch(() => {})
      return fail('当前有任务正在生成，请等待完成后再提交', 40900)
    }
    const finished = await finishBeadJob(jobId, openid, meta, '', sheetPng, gridData)
    if (!finished) {
      await releaseActiveJobSlot(openid, jobId).catch(() => {})
      await db.collection('jobs').doc(jobId).update({
        data: { status: 'failed', errorMessage: '生成结果没有写上', finishedAt: db.serverDate() }
      }).catch(() => {})
      return fail('生成结果没有写上')
    }
    const timings = {
      fetch: 0,
      sec: secMs,
      prepare: 0,
      compute: computeMs,
      save: Date.now() - tSave,
      total: Date.now() - t0,
      cold: coldStart
    }
    coldStart = false
    if (ownedJobCount >= JOB_RETENTION_MAX) {
      getListHandlers().fetchUserJobDocs(openid, 1000, 'index')
        .then((rows) => purgeOverflowJobs(rows, openid, [jobId], JOB_RETENTION_MAX, [fileID]))
        .catch((e) => console.warn('[memes] generateFromPhoto purge', e && e.message))
    }
    await db.collection('jobs').doc(jobId).update({ data: { timingsMs: timings } }).catch(() => {})
    const jobDoc = await db.collection('jobs').doc(jobId).get()
    console.log('[memes] generateFromPhoto', JSON.stringify(timings))
    return ok(mapJob(Object.assign({ _id: jobId }, jobDoc.data || {}, { timingsMs: timings })))
  } catch (e) {
    if (createdSource) {
      const id = sourceID || await sourcePromise.catch(() => '')
      if (id) await deleteFilesQuiet([id]).catch(() => {})
    }
    throw e
  }
}

/** 手机直传云存储卡住时，照片分段经云函数写入存储。分段可并行，finish 时再拼。 */
async function uploadChunk(event, openid) {
  const key = String(event.upload_key || '').replace(/[^0-9a-z]/gi, '').slice(0, 40)
  const total = Number(event.total)
  if (!key || !Number.isInteger(total) || total < 1 || total > CHUNK_MAX_COUNT) return fail('分段数量无效')
  await ensureCollection('upload_chunks')
  const chunks = db.collection('upload_chunks')

  if (event.finish !== true) {
    const index = Number(event.index)
    const data = typeof event.data === 'string' ? event.data : ''
    if (!Number.isInteger(index) || index < 0 || index >= total) return fail('分段序号无效')
    if (!data || data.length > CHUNK_MAX_CHARS) return fail('分段大小无效')
    await chunks.doc(openid + '_' + key + '_' + index).set({
      data: { _openid: openid, key, index, total, data, createdAt: db.serverDate() }
    })
    return ok({ received: index })
  }

  chunks
    .where({ _openid: openid, createdAt: _.lt(new Date(Date.now() - 3600 * 1000)) })
    .remove()
    .catch(() => {})
  const rows = []
  for (let skip = 0; skip < total; skip += 100) {
    const page = await chunks.where({ _openid: openid, key }).orderBy('index', 'asc').skip(skip).limit(100).get()
    rows.push(...(page.data || []))
  }
  const parts = new Array(total)
  rows.forEach((row) => {
    if (row && Number.isInteger(row.index) && row.index < total) parts[row.index] = row.data
  })
  const cleanup = () => chunks.where({ _openid: openid, key }).remove().catch(() => {})
  if (parts.some((part) => typeof part !== 'string')) {
    await cleanup()
    return fail('照片分段没有收齐，请重新生成')
  }
  const buf = Buffer.from(parts.join(''), 'base64')
  const kind = imageKind(buf)
  if (!kind || buf.length > RELAY_MAX_BYTES) {
    await cleanup()
    return fail('照片格式无效，请换一张')
  }
  const uploaded = await cloud.uploadFile({
    cloudPath: 'uploads/' + openid + '/' + Date.now() + '-' + key + '.' + kind,
    fileContent: buf
  })
  await cleanup()
  return ok({ fileID: uploaded.fileID, originalName: 'photo.' + kind })
}

async function createUpload(event, openid) {
  if (!event.fileID) return fail('请先上传照片')
  await getServices().secCheck.checkImageFileID(event.fileID, downloadCloudBuffer)
  await ensureCoreCollections()
  const added = await db.collection('uploads').add({
    data: {
      _openid: openid,
      owner: openid,
      fileID: event.fileID,
      originalName: event.originalName || 'photo.jpg',
      createdAt: db.serverDate()
    }
  })
  return ok({
    id: added._id,
    original_name: event.originalName || 'photo.jpg',
    preview_url: event.fileID,
    status: 'ready'
  })
}

async function countOwnedJobs(openid) {
  try {
    const counted = await db.collection('jobs').where({ owner: openid }).count()
    return (counted && counted.total) || 0
  } catch (e) {
    return 0
  }
}

async function countActiveJobs(openid) {
  const status = _.in(['queued', 'processing'])
  const cap = MAX_ACTIVE_JOBS_PER_USER + 2
  const pull = async (field) => {
    const where = { status }
    where[field] = openid
    const owned = await db.collection('jobs').where(where).limit(cap).get()
    return owned.data || []
  }
  try {
    return (await pull('owner')).length
  } catch (e) {
    try {
      return (await pull('_openid')).length
    } catch (err) {
      return 0
    }
  }
}

async function claimActiveJobSlot(openid, jobId) {
  const now = Date.now()
  const expiresAt = now + LOCAL_BEAD_LOCK_MS
  try {
    let claimed = false
    await db.runTransaction(async (transaction) => {
      const ref = transaction.collection('user_active_jobs').doc(openid)
      let row = null
      try {
        const doc = await ref.get()
        row = doc.data || null
      } catch (e) {}
      if (row && row.jobId && row.jobId !== jobId && Number(row.expiresAt) > now) {
        let lockedJob = null
        try {
          const doc = await transaction.collection('jobs').doc(row.jobId).get()
          lockedJob = doc.data || null
        } catch (e) {}
        if (!lockedJob || jobPolicy.canFinish(lockedJob.status)) return
      }
      await ref.set({ data: { owner: openid, jobId, expiresAt } })
      claimed = true
    })
    return claimed
  } catch (e) {
    console.warn('[memes] claim active slot', e && e.message)
    return false
  }
}

async function releaseActiveJobSlot(openid, jobId) {
  if (!openid || !jobId) return
  try {
    await db.runTransaction(async (transaction) => {
      const ref = transaction.collection('user_active_jobs').doc(openid)
      let row = null
      try {
        const doc = await ref.get()
        row = doc.data || null
      } catch (e) {}
      if (!row || row.jobId !== jobId) return
      await ref.remove()
    })
  } catch (e) {
    console.warn('[memes] release active slot', e && e.message)
  }
}

const BLANK_EDGES = [29, 52, 78, 104]
const BLANK_CATALOGS = ['mard-221', 'mard-291', 'artkal-m221', 'artkal-c197', 'coco-291']

function blankEdgeFit(imgW, imgH, edge) {
  const clampEdge = (n) => Math.max(16, Math.min(104, Math.round(n)))
  if (imgW >= imgH) return { grid_width: edge, grid_height: clampEdge((edge * imgH) / imgW) }
  return { grid_width: clampEdge((edge * imgW) / imgH), grid_height: edge }
}

function blankGridAllowed(width, height) {
  for (let i = 0; i < BLANK_EDGES.length; i++) {
    const edge = BLANK_EDGES[i]
    if (width === edge && height === edge) return true
    const portrait = blankEdgeFit(3, 4, edge)
    if (width === portrait.grid_width && height === portrait.grid_height) return true
    const landscape = blankEdgeFit(4, 3, edge)
    if (width === landscape.grid_width && height === landscape.grid_height) return true
  }
  return false
}

/** 空白画布：格子全空，用户在手动调整里从色卡上色 */
async function createBlankSheet(event, openid) {
  const width = Number(event.grid_width)
  const height = Number(event.grid_height) || width
  if (!blankGridAllowed(width, height)) return fail('请选择 29、52、78 或 104，以及正方形、竖图或横图')
  let catalogId = String(event.palette_catalog || 'mard-221').trim().toLowerCase()
  if (BLANK_CATALOGS.indexOf(catalogId) < 0) catalogId = 'mard-221'
  await ensureCoreCollections()
  const ownedJobCount = await countOwnedJobs(openid)
  const labels = new Array(width * height).fill(-1)
  const gridData = {
    cellsW: width,
    cellsH: height,
    labels,
    palette: [],
    render: {
      cellPx: 14,
      beadSpec: 'midi_5mm',
      drawBoardLines: true,
      drawCodes: true,
      drawAxes: true,
      boldEvery: 10,
      spareRatio: 0.08
    }
  }
  const rendered = fuseBeadLocal().renderGridSheet(gridData, null, [])
  const caption = '空白画布 ' + width + '×' + height
  const beadMeta = {
    grid_width: width,
    grid_height: height,
    color_count: 0,
    total_beads: 0,
    palette: [],
    palette_catalog: catalogId,
    tips: [],
    message: caption,
    blank: true
  }
  const [fileID, gridFileID, thumbFileID] = await Promise.all([
    uploadPngBuffer(openid, 'sheet-blank', rendered.sheetPng),
    uploadJsonBuffer(openid, 'grid-blank', gridData),
    uploadThumb(openid, gridData)
  ])
  const version = sheetVersionEntry(0, fileID, gridFileID, caption, beadMeta, thumbFileID)
  const jobId = (
    await db.collection('jobs').add({
      data: {
        _openid: openid,
        owner: openid,
        kind: 'bead',
        uploadId: '',
        fileID: '',
        fuseBeadParams: {
          grid_width: width,
          grid_height: height,
          palette_catalog: catalogId,
          render_style: 'realistic',
          max_colors: 24,
          bead_spec: 'midi_5mm'
        },
        caption,
        prompt: 'blank/' + width + 'x' + height,
        status: 'succeeded',
        resultFileID: fileID,
        thumbFileID: thumbFileID || '',
        sourceResultFileID: '',
        fuseBeadTaskId: '',
        fuseBeadMessage: '',
        beadEngine: 'local',
        beadMeta,
        sheetVersions: [version],
        sheetVersionIndex: 0,
        errorMessage: '',
        createdAt: db.serverDate(),
        startedAt: db.serverDate(),
        finishedAt: db.serverDate()
      }
    })
  )._id
  if (ownedJobCount >= JOB_RETENTION_MAX) {
    try {
      const rows = await getListHandlers().fetchUserJobDocs(openid, 1000, 'index')
      await purgeOverflowJobs(rows, openid, [jobId], JOB_RETENTION_MAX)
    } catch (e) {
      console.warn('[memes] createBlankSheet purge', e && e.message)
    }
  }
  const jobDoc = await db.collection('jobs').doc(jobId).get()
  return ok(mapJob(Object.assign({ _id: jobId }, jobDoc.data || {})))
}

/** Pixnote Pixels 的 CC0 图案：按色卡就近取色，生成一张可继续画的图纸 */
async function importPixnote(event, openid) {
  let catalogId = String(event.palette_catalog || 'mard-221').trim().toLowerCase()
  if (BLANK_CATALOGS.indexOf(catalogId) < 0) catalogId = 'mard-221'
  let grid
  try {
    const pixnote = require('./pixnoteImport')
    const colors = fuseBeadLocal().loadCatalog(catalogId).colors
    grid = await pixnote.loadShapeGrid(event.category, event.id, colors)
  } catch (e) {
    return fail((e && e.message) || '素材暂时打不开')
  }
  await ensureCoreCollections()
  const ownedJobCount = await countOwnedJobs(openid)
  const gridData = {
    cellsW: grid.cellsW,
    cellsH: grid.cellsH,
    labels: grid.labels,
    palette: grid.palette,
    render: {
      cellPx: 14,
      beadSpec: 'midi_5mm',
      drawBoardLines: true,
      drawCodes: true,
      drawAxes: true,
      boldEvery: 10,
      spareRatio: 0.08
    }
  }
  const rendered = fuseBeadLocal().renderGridSheet(gridData, null, [])
  const caption = grid.name + ' ' + grid.cellsW + '×' + grid.cellsH
  const beadMeta = {
    grid_width: grid.cellsW,
    grid_height: grid.cellsH,
    color_count: rendered.colorCount,
    total_beads: rendered.total,
    palette: rendered.rows.slice(0, 40).map((r) => ({
      index: r.index,
      code: r.code,
      name: r.name,
      hex: r.hex,
      rgb: r.rgb,
      count: Number(r.count) || 0
    })),
    palette_catalog: catalogId,
    tips: rendered.tips,
    message: caption,
    blank: true,
    pixnote: {
      id: String(event.id || ''),
      category: String(event.category || ''),
      license: 'CC0-1.0'
    }
  }
  const [fileID, gridFileID, thumbFileID] = await Promise.all([
    uploadPngBuffer(openid, 'sheet-pixnote', rendered.sheetPng),
    uploadJsonBuffer(openid, 'grid-pixnote', gridData),
    uploadThumb(openid, gridData)
  ])
  const version = sheetVersionEntry(0, fileID, gridFileID, caption, beadMeta, thumbFileID)
  const jobId = (
    await db.collection('jobs').add({
      data: {
        _openid: openid,
        owner: openid,
        kind: 'bead',
        uploadId: '',
        fileID: '',
        fuseBeadParams: {
          grid_width: grid.cellsW,
          grid_height: grid.cellsH,
          palette_catalog: catalogId,
          render_style: 'realistic',
          max_colors: Math.max(24, grid.palette.length),
          bead_spec: 'midi_5mm'
        },
        caption,
        prompt: 'pixnote/' + event.category + '/' + event.id,
        status: 'succeeded',
        resultFileID: fileID,
        thumbFileID: thumbFileID || '',
        sourceResultFileID: '',
        fuseBeadTaskId: '',
        fuseBeadMessage: '',
        beadEngine: 'local',
        beadMeta,
        sheetVersions: [version],
        sheetVersionIndex: 0,
        errorMessage: '',
        createdAt: db.serverDate(),
        startedAt: db.serverDate(),
        finishedAt: db.serverDate()
      }
    })
  )._id
  if (ownedJobCount >= JOB_RETENTION_MAX) {
    try {
      const rows = await getListHandlers().fetchUserJobDocs(openid, 1000, 'index')
      await purgeOverflowJobs(rows, openid, [jobId], JOB_RETENTION_MAX)
    } catch (e) {
      console.warn('[memes] importPixnote purge', e && e.message)
    }
  }
  const jobDoc = await db.collection('jobs').doc(jobId).get()
  return ok(mapJob(Object.assign({ _id: jobId }, jobDoc.data || {})))
}

function pixnoteCacheId(catalogId, category, id, variant) {
  const base = catalogId + '__' + category + '__' + id + '__tight'
  return variant ? base + '__' + variant : base
}

function pixnoteSheetView(row) {
  return {
    file_id: row.fileID,
    name: row.name || '',
    cells_w: row.cellsW || 0,
    cells_h: row.cellsH || 0,
    color_count: row.colorCount || 0,
    total: row.total || 0,
    palette_catalog: row.paletteCatalog || 'mard-221'
  }
}

/** 素材图纸：渲染一次后缓存，图库直接下载，不占用用户的生成记录 */
async function renderPixnote(event) {
  let catalogId = String(event.palette_catalog || 'mard-221').trim().toLowerCase()
  if (BLANK_CATALOGS.indexOf(catalogId) < 0) catalogId = 'mard-221'
  let grid
  try {
    const colors = fuseBeadLocal().loadCatalog(catalogId).colors
    const pack = String(event.category || '').trim().toLowerCase()
    if (pack === 'dcss' || pack === 'kenney' || pack === 'dawn' || pack === 'hyp' || pack === 'fill') {
      grid = require('./openSheetImport').loadPngGrid(event.id, colors)
    } else {
      const variant = String(event.variant || '').trim().toLowerCase()
      grid = await require('./pixnoteImport').loadShapeGrid(event.category, event.id, colors, variant)
    }
  } catch (e) {
    return fail((e && e.message) || '素材暂时打不开')
  }
  const category = String(event.category || '').trim().toLowerCase()
  const id = String(event.id || '').trim().toLowerCase()
  const variant = String(event.variant || '').trim().toLowerCase()
  const docId = pixnoteCacheId(catalogId, category, id, variant)
  await ensureCollection('pixnote_sheets')
  try {
    const cached = await db.collection('pixnote_sheets').doc(docId).get()
    if (cached.data && cached.data.fileID) return ok(pixnoteSheetView(cached.data))
  } catch (e) {}
  const gridData = {
    cellsW: grid.cellsW,
    cellsH: grid.cellsH,
    labels: grid.labels,
    palette: grid.palette,
    render: {
      cellPx: 14,
      beadSpec: 'midi_5mm',
      drawBoardLines: true,
      drawCodes: true,
      drawAxes: true,
      boldEvery: 10,
      spareRatio: 0.08
    }
  }
  const rendered = fuseBeadLocal().renderGridSheet(gridData, null, [])
  const uploaded = await cloud.uploadFile({
    cloudPath: jobPolicy.pixnoteCloudPath(catalogId, category, id, variant),
    fileContent: rendered.sheetPng
  })
  const row = {
    fileID: uploaded.fileID,
    name: grid.name,
    cellsW: grid.cellsW,
    cellsH: grid.cellsH,
    colorCount: rendered.colorCount,
    total: rendered.total,
    paletteCatalog: catalogId
  }
  try {
    await db.collection('pixnote_sheets').doc(docId).set({ data: row })
  } catch (e) {
    console.warn('[memes] pixnote cache', e && e.message)
  }
  return ok(pixnoteSheetView(row))
}

async function openSheetPreview(event) {
  const name = String(event.name || '')
  if (!/^sheet-\d+\.png$/.test(name)) return fail('素材暂时打不开')
  const fs = require('fs')
  const path = require('path')
  const docId = name.replace(/\.png$/, '')
  await ensureCollection('open_sheet_previews')
  try {
    const cached = await db.collection('open_sheet_previews').doc(docId).get()
    if (cached.data && cached.data.fileID) return ok({ file_id: cached.data.fileID, name })
  } catch (e) {}
  const file = path.join(__dirname, 'sheetPreviews', name)
  if (!fs.existsSync(file)) return fail('素材暂时打不开')
  const uploaded = await cloud.uploadFile({
    cloudPath: 'open-sheets/preview/' + name,
    fileContent: fs.readFileSync(file)
  })
  try {
    await db.collection('open_sheet_previews').doc(docId).set({
      data: { fileID: uploaded.fileID, name }
    })
  } catch (e) {
    console.warn('[memes] sheet preview cache', e && e.message)
  }
  return ok({ file_id: uploaded.fileID, name })
}

/** 传 upload_id 复用已登记的原图；只传 fileID 时在同一次调用里完成审核与登记 */
async function createJob(event, openid) {
  const secCheck = getServices().secCheck
  let uploadId = event.upload_id || event.uploadId
  const directFileID = !uploadId && event.fileID
  if (!uploadId && !directFileID) return fail('请先上传照片')

  const [, activeCount, uploadDoc, ownedJobCount] = await Promise.all([
    ensureCoreCollections(),
    countActiveJobs(openid),
    uploadId ? db.collection('uploads').doc(uploadId).get() : null,
    countOwnedJobs(openid),
    secCheck.checkTexts(openid, [event.caption, event.prompt], secCheck.SCENE_SOCIAL)
  ])
  if (activeCount >= MAX_ACTIVE_JOBS_PER_USER) {
    return fail('当前有任务正在生成，请等待完成后再提交', 40900)
  }

  let upload = uploadDoc && uploadDoc.data
  if (directFileID) upload = { fileID: directFileID, owner: openid, _openid: openid }
  if (!jobPolicy.ownsUpload(upload, openid)) return fail('请先上传照片', 40400)
  if (directFileID) {
    uploadId = (
      await db.collection('uploads').add({
        data: {
          _openid: openid,
          owner: openid,
          fileID: directFileID,
          originalName: event.originalName || 'photo.jpg',
          createdAt: db.serverDate()
        }
      })
    )._id
  } else {
    try {
      await tempUrl(upload.fileID)
    } catch (e) {
      return fail('原来的照片已经不在云端，请重新选一张')
    }
  }

  const fuseBeadParams = normalizeFuseParams(event, {})
  const engine = fuseBeadEngine.resolveBeadEngine()
  const jobId = (
    await db.collection('jobs').add({
      data: {
        _openid: openid,
        owner: openid,
        kind: 'bead',
        uploadId,
        fileID: upload.fileID,
        fuseBeadParams,
        caption: '',
        prompt: 'bead/' + fuseBeadParams.grid_width + 'x' + fuseBeadParams.grid_height,
        status: 'queued',
        resultFileID: '',
        sourceResultFileID: '',
        fuseBeadTaskId: '',
        fuseBeadMessage: engine === 'local' ? '正在铺拼豆格…' : '',
        beadEngine: engine,
        beadMeta: {},
        errorMessage: '',
        createdAt: db.serverDate(),
        startedAt: null
      }
    })
  )._id
  if (!(await claimActiveJobSlot(openid, jobId))) {
    await db.collection('jobs').doc(jobId).remove()
    return fail('当前有任务正在生成，请等待完成后再提交', 40900)
  }

  if (ownedJobCount >= JOB_RETENTION_MAX) {
    try {
      const rows = await getListHandlers().fetchUserJobDocs(openid, 1000, 'index')
      await purgeOverflowJobs(rows, openid, [jobId], JOB_RETENTION_MAX, [upload.fileID])
    } catch (e) {
      console.warn('[memes] createJob purge', e && e.message)
    }
  }

  const jobDoc = await db.collection('jobs').doc(jobId).get()
  return ok(mapJob(Object.assign({ _id: jobId }, jobDoc.data || {})))
}

async function advanceBeadJob(jobId, job, openid) {
  if (job.resultFileID) return
  if (
    job.beadEngine === 'local' ||
    job.fuseBeadTaskId === 'local-cartoon-ready' ||
    job.fuseBeadTaskId === 'local-beading'
  ) {
    await runLocalBeadJob(jobId, job, openid)
    return
  }
  if (job.zhipuTaskId && !job.fuseBeadTaskId) {
    const failed = await db.collection('jobs').where({
      _id: jobId,
      owner: openid,
      status: _.in(['queued', 'processing'])
    }).update({
      data: {
        status: 'failed',
        errorMessage: '这是旧版表情包任务，请重新生成拼豆图',
        finishedAt: db.serverDate()
      }
    })
    if (failed.stats && failed.stats.updated === 1) await releaseActiveJobSlot(openid, jobId)
    return
  }
  if (job.fuseBeadTaskId === 'remote-submitting') {
    const submittedAt = beadJobStartedAtMs(job)
    if (submittedAt && Date.now() - submittedAt < REMOTE_SUBMIT_LEASE_MS) return
    const reset = await db.collection('jobs').where({
      _id: jobId,
      owner: openid,
      status: _.in(['queued', 'processing']),
      fuseBeadTaskId: 'remote-submitting'
    }).update({
      data: {
        fuseBeadTaskId: '',
        fuseBeadTaskStatus: 'queued',
        fuseBeadMessage: '提交超时，正在安全重试…'
      }
    })
    if (reset.stats && reset.stats.updated === 1) {
      const current = await loadOwnedJob(jobId, openid)
      if (current) await startBeadJob(jobId, current, openid)
    }
    return
  }
  if (job.fuseBeadTaskId) {
    await pollFuseBeadTask(jobId, job, openid)
    return
  }
  if (job.resultFileID) return
  if (job.status === 'queued' || job.status === 'processing') {
    await startBeadJob(jobId, job, openid)
  }
}

async function runBeadConvert(event, openid) {
  if (!event.jobId) return fail('缺少任务 id')
  const jobDoc = await db.collection('jobs').doc(event.jobId).get()
  const job = jobDoc.data
  if (!ownsJob(job, openid)) return fail('生成记录不存在', 40400)
  if (job.status === 'succeeded') return ok(mapJob(Object.assign({ _id: event.jobId }, job)))
  if (job.status === 'failed' || job.status === 'cancelled') {
    return ok(mapJob(Object.assign({ _id: event.jobId }, job)))
  }
  const freshFileID = String(event.fileID || '')
  if (freshFileID.indexOf('cloud://') === 0) {
    job.fileID = freshFileID
    try {
      await db.collection('jobs').doc(event.jobId).update({ data: { fileID: freshFileID } })
    } catch (e) {
      console.warn('[memes] refresh job source', e && e.message)
    }
  }
  try {
    await advanceBeadJob(event.jobId, job, openid)
  } catch (e) {
    console.error('[memes] runBeadConvert failed', e)
    const message = storageMissingMessage(e)
      ? '原来的照片已经不在云端，请重新选一张'
      : ((e && e.message) || '拼豆生成失败')
    const failed = await db.collection('jobs').where({
      _id: event.jobId,
      owner: openid,
      status: _.in(['queued', 'processing'])
    }).update({
      data: {
        status: 'failed',
        errorMessage: message,
        finishedAt: db.serverDate()
      }
    })
    if (failed.stats && failed.stats.updated === 1) {
      await releaseActiveJobSlot(openid, event.jobId)
    }
  }
  const next = await db.collection('jobs').doc(event.jobId).get()
  return ok(mapJob(Object.assign({ _id: event.jobId }, next.data || {})))
}

async function applyDiyBeadSheet(event, openid) {
  if (event.cells_file_id && (!event.cells || !event.cells.length)) {
    try {
      event.cells = await readJsonFile(event.cells_file_id)
    } catch (e) {
      return fail('改色网格读取失败')
    }
  }
  if (!event.jobId || !event.cells || !event.cells.length) return fail('缺少改色网格')
  const jobDoc = await db.collection('jobs').doc(event.jobId).get()
  const job = jobDoc.data
  if (!ownsJob(job, openid)) return fail('生成记录不存在', 40400)
  if (!job.resultFileID) return fail('请先生成并同步施工图')
  const meta = job.beadMeta || {}
  const taskId = meta.job_id || job.fuseBeadTaskId
  if (!taskId) return fail('缺少下游任务 id，无法合成施工图')

  const palette = beadGridLib().normalizePalette(meta.palette || [])
  if (!palette.length) return fail('缺少色板，请重新同步生成结果')

  const cols = event.cells[0] ? event.cells[0].length : 0
  if (!cols) return fail('改色网格无效')

  let sheetBuf = null
  try {
    sheetBuf = await downloadCloudBuffer(job.resultFileID)
  } catch (e) {
    console.warn('[memes] applyDiyBeadSheet cloud sheet', e && e.message)
  }
  if (!sheetBuf || !sheetBuf.length) {
    try {
      sheetBuf = getFuseBead().sanitizePngBuffer(await getFuseBead().downloadFile(taskId, 'sheet.png', 120000))
    } catch (e) {
      console.warn('[memes] applyDiyBeadSheet remote sheet', e && e.message)
    }
  }
  if (!sheetBuf || !sheetBuf.length) return fail('无法读取施工图')

  let patternBuf = null
  try {
    patternBuf = getFuseBead().sanitizePngBuffer(await getFuseBead().downloadFile(taskId, 'pattern.png', 120000))
  } catch (e) {
    console.warn('[memes] applyDiyBeadSheet pattern', e && e.message)
  }
  if (!patternBuf || !patternBuf.length) return fail('无法读取拼豆像素图，无法更新施工图')

  let gridJson = null
  try {
    const gbuf = await getFuseBead().downloadFile(taskId, 'grid.json', 60000)
    gridJson = JSON.parse(gbuf.toString('utf8'))
  } catch (e) {
    console.warn('[memes] applyDiyBeadSheet grid.json', e && e.message)
  }

  console.log('[memes] applyDiyBeadSheet composite', taskId, 'cells', event.cells.length, 'x', cols)
  const built = require('./diySheet').buildDiySheet(sheetBuf, patternBuf, gridJson, event.cells, palette)
  await getServices().secCheck.checkImageBuffer(openid, built.buf)
  const prevSheet = job.resultFileID
  const [newFileID, diyCellsFileID] = await Promise.all([
    uploadPngBuffer(openid, 'sheet-diy', built.buf),
    uploadJsonBuffer(openid, 'diy-cells', event.cells)
  ])

  const nextMeta = Object.assign({}, meta, {
    diy_edited: true,
    diy_edited_at: Date.now(),
    diyCellsFileID,
    palette: palette.map((item) => ({
      index: item.index,
      code: item.code,
      name: item.name,
      hex: item.hex,
      rgb: [item.rgb.r, item.rgb.g, item.rgb.b]
    }))
  })
  delete nextMeta.diy_cells

  const patch = {
    status: 'succeeded',
    resultFileID: newFileID,
    width: built.width,
    height: built.height,
    beadMeta: _.set(nextMeta),
    finishedAt: db.serverDate()
  }
  if (!job.sourceResultFileID && prevSheet && prevSheet !== newFileID) {
    patch.sourceResultFileID = prevSheet
  }

  const completed = await db.collection('jobs').where({
    _id: event.jobId,
    owner: openid,
    status: job.status
  }).update({ data: patch })
  if (!completed.stats || completed.stats.updated !== 1) {
    await deleteFilesQuiet([newFileID, diyCellsFileID], event.jobId)
    return fail('任务状态已变化，请刷新后重试', 40900)
  }
  if (meta.diyCellsFileID && meta.diyCellsFileID !== diyCellsFileID) {
    await deleteFilesQuiet([meta.diyCellsFileID], event.jobId)
  }
  if (event.cells_file_id) await deleteFilesQuiet([event.cells_file_id], event.jobId)
  const next = await db.collection('jobs').doc(event.jobId).get()
  return ok(mapJob(Object.assign({ _id: event.jobId }, next.data || {})))
}

async function completeJob(event, openid) {
  const secCheck = getServices().secCheck
  if (!event.jobId) return fail('缺少任务 id')
  const keepMain = !!event.keep_main_result
  if (!keepMain && !event.fileID) return fail('缺少结果文件')
  const jobDoc = await db.collection('jobs').doc(event.jobId).get()
  const job = jobDoc.data
  if (!ownsJob(job, openid)) return fail('生成记录不存在', 40400)
  if (job.status === 'cancelled') return ok(mapJob(Object.assign({ _id: event.jobId }, job)))
  await secCheck.checkTexts(openid, [event.caption], secCheck.SCENE_SOCIAL)
  if (event.fileID) {
    await secCheck.checkImageFileID(event.fileID, downloadCloudBuffer)
  }
  const patch = {
    status: 'succeeded',
    finishedAt: db.serverDate()
  }
  if (keepMain) {
    if (!job.resultFileID) return fail('无原施工图可保留，请先完成拼豆同步')
    if (event.fileID) patch.diyPatternFileID = event.fileID
  } else {
    patch.resultFileID = event.fileID
    patch.width = event.width || 0
    patch.height = event.height || 0
  }
  if (event.caption) patch.caption = event.caption
  if (event.bead_meta && typeof event.bead_meta === 'object') {
    patch.beadMeta = _.set(event.bead_meta)
  }
  const completed = await db.collection('jobs').where({
    _id: event.jobId,
    owner: openid,
    status: job.status
  }).update({ data: patch })
  if (!completed.stats || completed.stats.updated !== 1) {
    return fail('任务状态已变化，请刷新后重试', 40900)
  }
  await releaseActiveJobSlot(openid, event.jobId)
  const next = await db.collection('jobs').doc(event.jobId).get()
  return ok(mapJob(Object.assign({ _id: event.jobId }, next.data || {})))
}

async function failJob(event, openid) {
  if (!event.jobId) return fail('缺少任务 id')
  const jobDoc = await db.collection('jobs').doc(event.jobId).get()
  const job = jobDoc.data
  if (!ownsJob(job, openid)) return fail('生成记录不存在', 40400)
  if (job.status === 'cancelled' || job.status === 'succeeded') {
    return ok(mapJob(Object.assign({ _id: event.jobId }, job)))
  }
  await db.collection('jobs').doc(event.jobId).update({
    data: {
      status: 'failed',
      errorMessage: event.message || '生成失败',
      finishedAt: db.serverDate()
    }
  })
  await releaseActiveJobSlot(openid, event.jobId)
  const next = await db.collection('jobs').doc(event.jobId).get()
  return ok(mapJob(Object.assign({ _id: event.jobId }, next.data || {})))
}

async function getJob(event, openid) {
  if (!event.jobId) return fail('缺少任务 id')
  const jobDoc = await db.collection('jobs').doc(event.jobId).get()
  const job = jobDoc.data
  if (!ownsJob(job, openid)) return fail('生成记录不存在', 40400)
  return ok(mapJob(Object.assign({ _id: event.jobId }, job)))
}

function parseCloudTime(v) {
  if (v == null || v === '') return 0
  if (typeof v === 'number') return v > 1e12 ? v : v * 1000
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'string') {
    const t = Date.parse(v)
    return Number.isNaN(t) ? 0 : t
  }
  if (typeof v === 'object') {
    if (v.$date != null) {
      const d = v.$date
      if (typeof d === 'number') return d > 1e12 ? d : d * 1000
      const t = Date.parse(String(d))
      return Number.isNaN(t) ? 0 : t
    }
    if (typeof v.getTime === 'function') return v.getTime()
    if (v.seconds != null) return Number(v.seconds) * 1000
    if (v._seconds != null) return Number(v._seconds) * 1000
  }
  return 0
}

function jobCreatedAtMs(doc) {
  if (!doc) return 0
  const keys = ['createdAt', 'finishedAt', 'startedAt', 'fuseBeadConvertStartedAt']
  for (let i = 0; i < keys.length; i++) {
    const t = parseCloudTime(doc[keys[i]])
    if (t) return t
  }
  return 0
}

async function hydrateJob(row) {
  if (!row || !row._id) return row
  if (row.sheetVersions) return row
  const meta = row.beadMeta
  if (meta && (meta.grid_width || Array.isArray(meta.palette) || Array.isArray(meta.labels))) return row
  const doc = await db.collection('jobs').doc(row._id).get()
  return Object.assign({ _id: row._id }, doc.data || {})
}

function collectJobFileIds(job, out) {
  if (job.resultFileID) out.push(job.resultFileID)
  if (job.sourceResultFileID && job.sourceResultFileID !== job.resultFileID) {
    out.push(job.sourceResultFileID)
  }
  if (job.diyPatternFileID) out.push(job.diyPatternFileID)
  if (job.cartoonFileID) out.push(job.cartoonFileID)
  if (job.beadMeta && job.beadMeta.diyCellsFileID) out.push(job.beadMeta.diyCellsFileID)
  versionFileIds(job.sheetVersions).forEach((id) => {
    if (out.indexOf(id) < 0) out.push(id)
  })
}

async function fileReferencedElsewhere(fileID, exceptJobIds) {
  if (!fileID) return false
  const except = {}
  ;(exceptJobIds || []).forEach((id) => {
    if (id) except[id] = true
  })
  const checks = await Promise.all([
    db.collection('jobs').where({ fileID }).limit(5).get().catch(() => null),
    db.collection('jobs').where({ resultFileID: fileID }).limit(5).get().catch(() => null),
    db.collection('gallery').where({ fileID }).limit(5).get().catch(() => null),
    db.collection('gallery').where({ thumbFileID: fileID }).limit(5).get().catch(() => null)
  ])
  if (checks.some((item) => !item)) return true
  for (let i = 0; i < checks.length; i++) {
    const rows = checks[i].data || []
    for (let n = 0; n < rows.length; n++) {
      const row = rows[n] || {}
      if (i < 2 && except[row._id]) continue
      if (i >= 2 && except[row.jobId]) continue
      return true
    }
  }
  return false
}

async function removableJobFiles(job, exceptJobIds) {
  const out = []
  collectJobFileIds(job, out)
  if (job.fileID && out.indexOf(job.fileID) < 0) {
    const used = await fileReferencedElsewhere(job.fileID, exceptJobIds)
    if (!used) out.push(job.fileID)
  }
  return out
}

async function deleteCloudFiles(fileIds, held) {
  const ids = []
  const seen = {}
  withoutGalleryFiles(fileIds, held).forEach((id) => {
    if (seen[id]) return
    seen[id] = true
    ids.push(id)
  })
  const BATCH = 50
  for (let i = 0; i < ids.length; i += BATCH) {
    try {
      await cloud.deleteFile({ fileList: ids.slice(i, i + BATCH) })
    } catch (e) {
      console.warn('[memes] deleteCloudFiles', e && e.message)
    }
  }
}

async function deleteJobFiles(job, jobId) {
  const toDelete = await removableJobFiles(job, [jobId || job._id])
  await deleteCloudFiles(toDelete, await galleryHeldFileIds(jobId || job._id))
}

function isActiveJob(row) {
  return !!(row && (row.status === 'queued' || row.status === 'processing'))
}

/** 超出张数上限时删最早的记录。进行中的任务和 protectIds 不删。返回仍保留的任务。 */
function rememberJobFiles(row, set) {
  if (!row) return
  const ids = []
  collectJobFileIds(row, ids)
  if (row.fileID) ids.push(row.fileID)
  ids.forEach((id) => {
    if (id) set[id] = true
  })
}

async function purgeOverflowJobs(rows, openid, protectIds, maxKeep, protectFileIds) {
  const limit = maxKeep || JOB_RETENTION_MAX
  const protect = {}
  ;(protectIds || []).forEach((id) => {
    if (id) protect[id] = true
  })
  const keepFiles = {}
  ;(protectFileIds || []).forEach((id) => {
    if (id) keepFiles[id] = true
  })
  const kept = []
  const candidates = []
  for (let i = 0; i < (rows || []).length; i++) {
    const row = rows[i]
    if (!row || !row._id) continue
    if (protect[row._id] || isActiveJob(row)) kept.push(row)
    else candidates.push(row)
  }
  candidates.sort((a, b) => jobCreatedAtMs(a) - jobCreatedAtMs(b))
  const overflow = kept.length + candidates.length - limit
  const dropCount = overflow > 0 ? Math.min(overflow, candidates.length) : 0
  const dropped = candidates.slice(0, dropCount)
  kept.concat(candidates.slice(dropCount)).forEach((row) => rememberJobFiles(row, keepFiles))
  if (dropped.length) {
    const fileIds = []
    const held = {}
    const droppedIds = dropped.map((row) => row._id)
    for (let i = 0; i < dropped.length; i++) {
      const full = await hydrateJob(dropped[i])
      const ids = await removableJobFiles(full, droppedIds)
      ids.forEach((id) => {
        if (keepFiles[id] || fileIds.indexOf(id) >= 0) return
        fileIds.push(id)
      })
      const one = await galleryHeldFileIds(dropped[i]._id)
      Object.assign(held, one)
    }
    await deleteCloudFiles(fileIds, held)
    for (let i = 0; i < dropped.length; i++) {
      try {
        await db.collection('jobs').doc(dropped[i]._id).remove()
      } catch (e) {
        console.warn('[memes] purge job remove', dropped[i]._id, e && e.message)
      }
    }
    console.log('[memes] purged overflow jobs', openid, dropped.length, 'max=' + limit)
  }
  return kept.concat(candidates.slice(dropCount))
}

async function deleteJob(event, openid) {
  if (!event.jobId) return fail('缺少任务 id')
  const jobDoc = await db.collection('jobs').doc(event.jobId).get()
  const job = jobDoc.data
  if (!ownsJob(job, openid)) return fail('生成记录不存在', 40400)
  await deleteJobFiles(job, event.jobId)
  await releaseActiveJobSlot(openid, event.jobId)
  await db.collection('jobs').doc(event.jobId).remove()
  return ok({ id: event.jobId })
}

async function cancelJob(event, openid) {
  if (!event.jobId) return fail('缺少任务 id')
  const jobDoc = await db.collection('jobs').doc(event.jobId).get()
  const job = jobDoc.data
  if (!ownsJob(job, openid)) return fail('生成记录不存在', 40400)
  if (job.status !== 'queued' && job.status !== 'processing') {
    return fail('当前状态不能取消', 40900)
  }
  await db.collection('jobs').doc(event.jobId).update({
    data: { status: 'cancelled', finishedAt: db.serverDate() }
  })
  await releaseActiveJobSlot(openid, event.jobId)
  return ok(mapJob(Object.assign({ _id: event.jobId }, job, { status: 'cancelled' })))
}

async function secCheckMsg(event, openid) {
  const secCheck = getServices().secCheck
  const content = String(event.content != null ? event.content : event.text || '').trim()
  const scene = Number(event.scene) || secCheck.SCENE_PROFILE
  if (content) await secCheck.checkText(openid, content, scene)
  return ok({ pass: true })
}

async function main(event) {
  event = normalizeListEvent(event)
  return getServices().runWithReview(event.reviewEnv === true, () => dispatchMemes(event))
}

module.exports = { main }

async function dispatchMemes(event) {
  const openid = openidOf()
  if (!openid) return fail('未获取到登录态', 40100)
  const action = event.action
  const { secCheck, inviteApi, galleryApi, PublishSecurityError } = getServices()
  console.log('[memes] 真实 openid=', openid, HANDLER_VERSION, 'action=', action || '(empty)')
  try {
    if (action === 'generateFromPhoto') return await generateFromPhoto(event, openid)
    if (action === 'uploadPhoto') return await uploadPhoto(event, openid)
    if (action === 'uploadChunk') return await uploadChunk(event, openid)
    if (action === 'createUpload') return await createUpload(event, openid)
    if (action === 'createJob') return await createJob(event, openid)
    if (action === 'createBlankSheet') return await createBlankSheet(event, openid)
    if (action === 'importPixnote') return await importPixnote(event, openid)
    if (action === 'renderPixnote') return await renderPixnote(event, openid)
    if (action === 'openSheetPreview') return await openSheetPreview(event)
    if (action === 'completeJob') return await completeJob(event, openid)
    if (action === 'failJob') return await failJob(event, openid)
    if (action === 'processJob' || action === 'runBeadConvert') return await runBeadConvert(event, openid)
    if (action === 'getJob') return await getJob(event, openid)
    if (action === 'fetchBeadSheet') return await fetchBeadSheet(event, openid)
    if (action === 'exportSheetChunk') return await exportSheetChunk(event, openid)
    if (action === 'fetchBeadDiyGrid') return await fetchBeadDiyGrid(event, openid)
    if (action === 'applyDiyBeadSheet') return await applyDiyBeadSheet(event, openid)
    if (action === 'syncBeadResult') return await syncBeadResult(event, openid)
    if (action === 'optimizeBeadSheet') return await optimizeBeadSheet(event, openid)
    if (action === 'adjustMergeDeltaE') return await adjustMergeDeltaE(event, openid)
    if (action === 'getBeadGrid') return await getBeadGrid(event, openid)
    if (action === 'editBeadCells') return await editBeadCells(event, openid)
    if (action === 'revertBeadSheet') return await revertBeadSheet(event, openid)
    if (action === 'cancelJob') return await cancelJob(event, openid)
    if (action === 'deleteJob') return await deleteJob(event, openid)
    if (action === 'shareToGallery') return await galleryApi.shareToGallery(event, openid)
    if (action === 'getGalleryItem') return await galleryApi.getGalleryItem(event, openid)
    if (action === 'incrementGalleryDownload') return await galleryApi.incrementGalleryDownload(event, openid)
    if (action === 'toggleGalleryLike') return await galleryApi.toggleGalleryLike(event, openid)
    if (action === 'removeGallery') return await galleryApi.removeGallery(event, openid)
    if (action === 'fuseBeadMeta') return await fuseBeadMeta()
    if (action === 'fuseBeadHealth') return await fuseBeadHealth()
    if (action === 'secCheckMsg' || action === 'msgSecCheck') return await secCheckMsg(event, openid)
    if (action === 'getInvite') return await inviteApi.getInvite(openid)
    if (action === 'redeemInvite') return await inviteApi.redeemInvite(event, openid)
    if (action === 'regenerateInvite') return await inviteApi.regenerateInvite(openid)
    if (action === 'grantSavePoint') return await inviteApi.grantSavePoint(openid)
    if (action === 'checkIn') return await inviteApi.checkIn(openid)
    if (action === 'spendSavePoint') return await inviteApi.spendSavePoint(openid)
    if (action === 'confirmSavePoint') return await inviteApi.confirmSavePoint(openid)
    if (action === 'refundSavePoint') return await inviteApi.refundSavePoint(openid)
    if (action === 'migrateLegacyCredits') return await inviteApi.migrateLegacyCredits(event, openid)
    if (action === 'redeemMall') return await inviteApi.redeemMall(event, openid)
    if (action === 'recordMallRedeem') return await inviteApi.recordMallRedeem(event, openid)
    if (action === 'listMallGoods') return await inviteApi.listMallGoods(openid)
    if (action === 'saveMallGood') return await inviteApi.saveMallGood(event, openid)
    if (action === 'removeMallGood') return await inviteApi.removeMallGood(event, openid)
    if (action === 'getAnnouncement') return await inviteApi.getAnnouncement()
    if (action === 'listAnnouncements') return await inviteApi.listAnnouncements(openid)
    if (action === 'saveAnnouncement') return await inviteApi.saveAnnouncement(event, openid)
    if (action === 'removeAnnouncement') return await inviteApi.removeAnnouncement(event, openid)
    if (action === 'submitSuggestion') return await inviteApi.submitSuggestion(event, openid)
    if (action === 'listSuggestions') return await inviteApi.listSuggestions(event, openid)
    return fail(
      '未知操作: ' + (action || '(空)') + '（handler ' + HANDLER_VERSION + '，请部署最新 memes）'
    )
  } catch (e) {
    if (e instanceof PublishSecurityError || (e && e.code === secCheck.SEC_REJECT_CODE)) {
      return fail(secCheck.SEC_REJECT_MSG, secCheck.SEC_REJECT_CODE)
    }
    return fail((e && e.message) || '云函数执行失败', 50000)
  }
}
