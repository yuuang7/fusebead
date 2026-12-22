/** 图库列表与写操作共用的文档映射、点赞集、时间解析 */

function galleryCreatedAtMs(doc) {
  const v = doc && doc.createdAt
  if (!v) return 0
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'object' && typeof v.getTime === 'function') return v.getTime()
  if (typeof v === 'object' && v.seconds != null) return Number(v.seconds) * 1000
  const t = Date.parse(String(v))
  return Number.isNaN(t) ? 0 : t
}

function mapGalleryItem(doc, openid, likedSet) {
  const id = doc._id
  return {
    id,
    job_id: doc.jobId || '',
    caption: doc.caption || '',
    download_url: doc.fileID || '',
    thumb_url: doc.thumbFileID || '',
    download_count: Number(doc.downloadCount || 0),
    grid_width: Number(doc.gridWidth || 0),
    grid_height: Number(doc.gridHeight || 0),
    color_count: Number(doc.colorCount || 0),
    nickname: doc.nickname || '拼豆玩家',
    created_at: galleryCreatedAtMs(doc) || 0,
    mine: !!(openid && doc.owner === openid),
    like_count: Math.max(0, Number(doc.likeCount || 0)),
    liked: !!(likedSet && likedSet[id])
  }
}

function createLoadLikedSet(db, _) {
  return async function loadLikedSet(openid, galleryIds) {
    const set = {}
    if (!openid) return set
    const ids = []
    const seen = {}
    ;(galleryIds || []).forEach((id) => {
      if (!id || seen[id]) return
      seen[id] = true
      ids.push(id)
    })
    if (!ids.length) return set
    const CHUNK = 10
    try {
      for (let i = 0; i < ids.length; i += CHUNK) {
        const chunk = ids.slice(i, i + CHUNK)
        const res = await db
          .collection('gallery_likes')
          .where({ owner: openid, galleryId: _.in(chunk) })
          .limit(chunk.length)
          .get()
        ;(res.data || []).forEach((row) => {
          if (row.galleryId) set[row.galleryId] = true
        })
      }
    } catch (e) {
      try {
        const res = await db.collection('gallery_likes').where({ owner: openid }).limit(100).get()
        ;(res.data || []).forEach((row) => {
          if (row.galleryId && seen[row.galleryId]) set[row.galleryId] = true
        })
      } catch (err) {}
    }
    return set
  }
}

module.exports = {
  galleryCreatedAtMs,
  mapGalleryItem,
  createLoadLikedSet
}