/** 制作记录 / 图库列表只读逻辑（与 memesList 同步：见 scripts/sync-memes-list.js） */
const { mapGalleryItem, createLoadLikedSet, galleryCreatedAtMs } = require('./galleryShared')

const JOB_RETENTION_MAX = 50

/** 只取记录卡片要用的字段。排除大字段时，转化图/手绘图的 beadMeta 仍可能把整批查询撑过 1MB，失败后列表变空。 */
const JOB_LIST_FIELDS = {
  kind: true,
  status: true,
  createdAt: true,
  startedAt: true,
  finishedAt: true,
  caption: true,
  prompt: true,
  errorMessage: true,
  fileID: true,
  resultFileID: true,
  thumbFileID: true,
  galleryId: true,
  fuseBeadMessage: true,
  fuseBeadTaskStatus: true,
  'beadMeta.grid_width': true,
  'beadMeta.grid_height': true,
  'beadMeta.color_count': true,
  'beadMeta.total_beads': true,
  'beadMeta.palette_catalog': true,
  'beadMeta.render_style': true,
  'beadMeta.message': true,
  'beadMeta.blank': true,
  'beadMeta.hand_edited': true
}

const JOB_INDEX_FIELDS = {
  kind: true,
  status: true,
  createdAt: true,
  startedAt: true,
  finishedAt: true,
  owner: true,
  fileID: true,
  resultFileID: true,
  thumbFileID: true,
  diyPatternFileID: true,
  cartoonFileID: true,
  'beadMeta.diyCellsFileID': true
}

function ok(data) {
  return { code: 0, message: 'ok', data }
}

function fail(message, code) {
  return { code: code || 40000, message: message || '请求错误' }
}

function parseCloudTime(v) {
  if (!v) return 0
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'object' && typeof v.getTime === 'function') return v.getTime()
  if (typeof v === 'object' && v.seconds != null) return Number(v.seconds) * 1000
  const t = Date.parse(String(v))
  return Number.isNaN(t) ? 0 : t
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

function sortJobsByTimeDesc(rows) {
  return rows.slice().sort((a, b) => jobCreatedAtMs(b) - jobCreatedAtMs(a))
}

function filterBeadJobs(rows) {
  return (rows || []).filter((row) => (row.kind || 'bead') === 'bead')
}

function resolveResultFileID(doc) {
  if (!doc || !doc.resultFileID) return ''
  return doc.resultFileID
}

function gridFromJobDoc(doc) {
  const meta = (doc && doc.beadMeta) || {}
  let gw = Number(meta.grid_width) || 0
  let gh = Number(meta.grid_height) || 0
  if (!gw || !gh) {
    const text = String((doc && (doc.caption || doc.prompt)) || '')
    const m = text.match(/(\d+)\s*[×x]\s*(\d+)/)
    if (m) {
      gw = Number(m[1]) || 0
      gh = Number(m[2]) || 0
    }
  }
  return {
    grid_width: gw,
    grid_height: gh,
    bead_spec: 'midi_5mm',
    palette_catalog: meta.palette_catalog || '',
    render_style: meta.render_style || ''
  }
}

function mapListJob(doc) {
  const resultFileID = resolveResultFileID(doc)
  const fuse = gridFromJobDoc(doc)
  const meta = doc.beadMeta
  const beadMeta =
    meta && typeof meta === 'object'
      ? {
          grid_width: fuse.grid_width,
          grid_height: fuse.grid_height,
          color_count: Number(meta.color_count) || 0,
          total_beads: Number(meta.total_beads) || 0,
          palette_catalog: meta.palette_catalog || '',
          message: meta.message || '',
          blank: !!meta.blank,
          hand_edited: !!meta.hand_edited
        }
      : fuse.grid_width
        ? { grid_width: fuse.grid_width, grid_height: fuse.grid_height, blank: false }
        : null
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
    fuse_bead_params: fuse,
    bead_meta: beadMeta,
    caption: doc.caption || '',
    status: doc.status,
    error_message: doc.errorMessage || null,
    created_at: doc.createdAt,
    source_download_url: doc.fileID || '',
    fuse_bead_message: doc.fuseBeadMessage || '',
    fuse_bead_task_status: doc.fuseBeadTaskStatus || '',
    gallery_id: doc.galleryId || '',
    result
  }
}

function createListHandlers(ctx) {
  const db = ctx.db
  const _ = ctx._
  const handlerVersion = ctx.handlerVersion || 'memes-list-2'

  async function ensureCollection(name) {
    try {
      await db.createCollection(name)
    } catch (e) {}
  }

  async function fetchUserJobDocs(openid, limit, mode) {
    const listing = mode !== 'index'
    const cap = Math.min(listing ? 100 : 200, Math.max(1, limit || (listing ? JOB_RETENTION_MAX : 120)))
    const jobsCol = db.collection('jobs')
    const fields = listing ? JOB_LIST_FIELDS : JOB_INDEX_FIELDS
    const direction = listing ? 'desc' : 'asc'
    const pull = async (where) => {
      const slim = () => jobsCol.where(where).limit(cap).field(fields)
      try {
        const res = await slim().orderBy('createdAt', direction).get()
        return res.data || []
      } catch (e) {
        console.warn('[list] jobs order', where && Object.keys(where)[0], e && (e.message || e.errMsg))
        const res = await slim().get()
        return res.data || []
      }
    }
    const byId = new Map()
    const errors = []
    const parts = await Promise.all([
      pull({ owner: openid }).catch((e) => {
        errors.push(e)
        return []
      }),
      pull({ _openid: openid }).catch((e) => {
        errors.push(e)
        return []
      })
    ])
    if (!parts[0].length && !parts[1].length && errors.length) throw errors[0]
    parts[0].concat(parts[1]).forEach((row) => {
      if (row && row._id) byId.set(row._id, row)
    })
    return filterBeadJobs(Array.from(byId.values()))
  }

  function isActiveJob(row) {
    return !!(row && (row.status === 'queued' || row.status === 'processing'))
  }

  async function listJobs(event, openid) {
    const page = Math.max(1, Number(event.page) || 1)
    const pageSize = Math.min(20, Math.max(1, Number(event.pageSize) || 12))
    const rows = await fetchUserJobDocs(openid, 100, 'list')
    const sorted = sortJobsByTimeDesc(rows)
    const total = sorted.length
    const slice = sorted.slice((page - 1) * pageSize, page * pageSize)
    const shown = {}
    slice.forEach((row) => {
      if (row && row._id) shown[row._id] = true
    })
    const active =
      page === 1 ? sorted.filter((row) => isActiveJob(row) && row._id && !shown[row._id]) : []
    return ok({
      items: slice.map((doc) => mapListJob(Object.assign({ _id: doc._id }, doc))),
      active: active.map((doc) => mapListJob(Object.assign({ _id: doc._id }, doc))),
      total,
      page,
      page_size: pageSize,
      retention_max: JOB_RETENTION_MAX,
      _service: { handler: handlerVersion, action: 'listJobs' }
    })
  }

  const loadLikedSet = createLoadLikedSet(db, _)

  let galleryOrdered = true

  async function listGallery(event, openid) {
    await Promise.all([ensureCollection('gallery'), ensureCollection('gallery_likes')])
    const page = Math.max(1, Number(event.page) || 1)
    const pageSize = Math.min(20, Math.max(1, Number(event.pageSize) || 12))
    const mine = event.mine === true || event.mine === 'true' || event.mine === 1
    const rawSort = String(event.sort || 'newest')
    const sort = rawSort === 'downloads' || rawSort === 'likes' ? rawSort : 'newest'
    const base = () => {
      let query = db.collection('gallery')
      if (mine) query = query.where({ owner: openid })
      return query
    }
    const orderField = sort === 'downloads' ? 'downloadCount' : sort === 'likes' ? 'likeCount' : 'createdAt'
    const skip = (page - 1) * pageSize

    if (galleryOrdered) {
      try {
        const [pageRes, countRes] = await Promise.all([
          base().orderBy(orderField, 'desc').skip(skip).limit(pageSize).get(),
          base().count()
        ])
        const slice = pageRes.data || []
        const likedSet = await loadLikedSet(
          openid,
          slice.map((doc) => doc._id)
        )
        return ok({
          items: slice.map((doc) => mapGalleryItem(Object.assign({ _id: doc._id }, doc), openid, likedSet)),
          total: (countRes && countRes.total) || slice.length,
          page,
          page_size: pageSize,
          mine,
          sort,
          _service: { handler: handlerVersion, action: 'listGallery' }
        })
      } catch (e) {
        galleryOrdered = false
      }
    }

    let rows = []
    try {
      const res = await base().orderBy('createdAt', 'desc').limit(80).get()
      rows = res.data || []
    } catch (e) {
      try {
        const res = await base().limit(80).get()
        rows = res.data || []
      } catch (err) {
        rows = []
      }
    }

    rows.sort((a, b) => {
      if (sort === 'downloads') {
        const d = Number(b.downloadCount || 0) - Number(a.downloadCount || 0)
        if (d) return d
      }
      if (sort === 'likes') {
        const d = Number(b.likeCount || 0) - Number(a.likeCount || 0)
        if (d) return d
      }
      return galleryCreatedAtMs(b) - galleryCreatedAtMs(a)
    })

    const total = rows.length
    const slice = rows.slice(skip, skip + pageSize)
    const likedSet = await loadLikedSet(
      openid,
      slice.map((doc) => doc._id)
    )
    return ok({
      items: slice.map((doc) => mapGalleryItem(Object.assign({ _id: doc._id }, doc), openid, likedSet)),
      total,
      page,
      page_size: pageSize,
      mine,
      sort,
      _service: { handler: handlerVersion, action: 'listGallery' }
    })
  }

  return {
    ok,
    fail,
    listJobs,
    listGallery,
    fetchUserJobDocs,
    jobCreatedAtMs,
    sortJobsByTimeDesc
  }
}

function normalizeListEvent(raw) {
  const event = raw && typeof raw === 'object' ? Object.assign({}, raw) : {}
  if (!event.action && event.data && typeof event.data === 'object') {
    Object.assign(event, event.data)
  }
  return event
}

module.exports = {
  JOB_RETENTION_MAX,
  createListHandlers,
  normalizeListEvent
}