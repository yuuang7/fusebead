const { mapGalleryItem } = require('./galleryShared')

function sanitizeNickname(raw) {
  const s = String(raw || '')
    .replace(/[\r\n\t]/g, ' ')
    .trim()
    .slice(0, 16)
  return s || '拼豆玩家'
}

function createGalleryApi(ctx) {
  const { db, _, cloud, ensureCollection, ok, fail, secCheck } = ctx

  let galleryEnsured = false
  async function readTxDoc(transaction, collectionName, id) {
    try {
      const res = await transaction.collection(collectionName).doc(id).get()
      return (res && res.data) || null
    } catch (e) {
      return null
    }
  }

  async function ensureGallery() {
    // 每实例只建一次表，避免每次查询前的两次 DB 往返
    if (galleryEnsured) return
    await Promise.all([
      ensureCollection('gallery'),
      ensureCollection('gallery_likes'),
      ensureCollection('gallery_claims')
    ])
    galleryEnsured = true
  }

  function callerOwns(job, openid) {
    if (!job || !openid) return false
    if (job._openid && job._openid !== openid) return false
    if (job.owner && job.owner !== openid) return false
    return job._openid === openid || job.owner === openid
  }

  async function fetchJob(jobId) {
    const jobDoc = await db.collection('jobs').doc(jobId).get()
    return jobDoc.data
  }

  async function findByJob(jobId, openid) {
    try {
      const res = await db
        .collection('gallery')
        .where({ jobId, owner: openid })
        .limit(1)
        .get()
      return (res.data && res.data[0]) || null
    } catch (e) {
      return null
    }
  }

  async function shareToGallery(event, openid) {
    await ensureGallery()
    const jobId = event.jobId || event.job_id
    if (!jobId) return fail('缺少任务 id')
    const job = await fetchJob(jobId)
    if (!callerOwns(job, openid)) {
      return fail('生成记录不存在', 40400)
    }
    if (job.status !== 'succeeded' || !job.resultFileID) {
      return fail('请先完成拼豆图再分享')
    }

    const existed = await findByJob(jobId, openid)
    if (existed) {
      if (!job.galleryId) {
        try {
          await db.collection('jobs').doc(jobId).update({ data: { galleryId: existed._id } })
        } catch (e) {}
      }
      return ok(mapGalleryItem(Object.assign({ _id: existed._id }, existed), openid))
    }

    const rawName = String(event.nickname || '').trim()
    const nickname = sanitizeNickname(rawName)
    if (!rawName || nickname === '拼豆玩家' || nickname === '微信用户') {
      return fail('请先登录并授权微信昵称后再分享', 40101)
    }
    const texts = [nickname]
    if (job.caption) texts.push(job.caption)
    await secCheck.checkTexts(openid, texts, secCheck.SCENE_SOCIAL)
    const fileID = job.resultFileID
    const thumbFileID = job.thumbFileID || ''
    if (!fileID) return fail('图库图片保存失败')

    const meta = job.beadMeta || {}
    const params = job.fuseBeadParams || {}
    const draft = {
      owner: openid,
      jobId,
      fileID,
      thumbFileID: thumbFileID || '',
      caption: job.caption || '',
      nickname,
      gridWidth: Number(meta.grid_width || params.grid_width || 0),
      gridHeight: Number(meta.grid_height || params.grid_height || 0),
      colorCount: Number(meta.color_count || params.max_colors || 0),
      downloadCount: 0,
      likeCount: 0,
      createdAt: db.serverDate()
    }
    const transaction = await db.startTransaction()
    let galleryId = ''
    try {
      const claim = await readTxDoc(transaction, 'gallery_claims', jobId)
      if (claim && claim.galleryId) {
        galleryId = claim.galleryId
        await transaction.rollback()
      } else {
        const added = await transaction.collection('gallery').add({ data: draft })
        galleryId = added._id
        await transaction.collection('gallery_claims').doc(jobId).set({
          data: { owner: openid, galleryId, createdAt: db.serverDate() }
        })
        await transaction.collection('jobs').doc(jobId).update({ data: { galleryId } })
        await transaction.commit()
      }
    } catch (e) {
      try { await transaction.rollback() } catch (err) {}
      const again = await findByJob(jobId, openid)
      if (again) return ok(mapGalleryItem(Object.assign({ _id: again._id }, again), openid))
      return fail((e && e.message) || '分享失败')
    }
    if (!galleryId) return fail('分享失败')
    const saved = await db.collection('gallery').doc(galleryId).get().catch(() => null)
    if (saved && saved.data) {
      return ok(mapGalleryItem(Object.assign({ _id: galleryId }, saved.data), openid))
    }
    return ok(mapGalleryItem(Object.assign({ _id: galleryId }, draft, { createdAt: new Date() }), openid))
  }

  async function likedSetFor(openid, galleryId) {
    const set = {}
    if (!openid || !galleryId) return set
    try {
      const res = await db.collection('gallery_likes').where({ owner: openid, galleryId }).limit(1).get()
      if (res.data && res.data.length) set[galleryId] = true
    } catch (e) {}
    return set
  }

  async function getGalleryItem(event, openid) {
    await ensureGallery()
    const id = event.galleryId || event.id
    if (!id) return fail('缺少图库 id')
    const [doc, likedSet] = await Promise.all([
      db.collection('gallery').doc(id).get(),
      likedSetFor(openid, id)
    ])
    if (!doc.data) return fail('图库作品不存在', 40400)
    return ok(mapGalleryItem(Object.assign({ _id: id }, doc.data), openid, likedSet))
  }

  async function toggleGalleryLike(event, openid) {
    await ensureGallery()
    const id = event.galleryId || event.id
    if (!id) return fail('缺少图库 id')
    // 作品读取与点赞状态查询并行
    const [doc, found] = await Promise.all([
      db.collection('gallery').doc(id).get(),
      db.collection('gallery_likes').where({ owner: openid, galleryId: id }).limit(1).get()
    ])
    if (!doc.data) return fail('图库作品不存在', 40400)
    const stableId = openid + '_' + id
    const legacy = found.data && found.data[0]
    let liked = false
    const transaction = await db.startTransaction()
    try {
      const current = await readTxDoc(transaction, 'gallery', id)
      if (!current) {
        await transaction.rollback()
        return fail('图库作品不存在', 40400)
      }
      const stable = await readTxDoc(transaction, 'gallery_likes', stableId)
      const hasLike = !!(stable || legacy)
      const count = Math.max(0, Number(current.likeCount || 0) + (hasLike ? -1 : 1))
      if (stable) await transaction.collection('gallery_likes').doc(stableId).remove()
      if (legacy && legacy._id !== stableId) {
        await transaction.collection('gallery_likes').doc(legacy._id).remove()
      }
      if (!hasLike) {
        await transaction.collection('gallery_likes').doc(stableId).set({
          data: { owner: openid, galleryId: id, createdAt: db.serverDate() }
        })
      }
      await transaction.collection('gallery').doc(id).update({ data: { likeCount: count } })
      await transaction.commit()
      liked = !hasLike
      doc.data.likeCount = count
    } catch (e) {
      try { await transaction.rollback() } catch (err) {}
      return fail((e && e.message) || '点赞失败')
    }
    const data = Object.assign({}, doc.data)
    const likedSet = {}
    likedSet[id] = liked
    return ok(mapGalleryItem(Object.assign({ _id: id }, data), openid, likedSet))
  }

  async function incrementGalleryDownload(event, openid) {
    await ensureGallery()
    const id = event.galleryId || event.id
    if (!id) return fail('缺少图库 id')
    const [doc, likedSet] = await Promise.all([
      db.collection('gallery').doc(id).get(),
      likedSetFor(openid, id)
    ])
    const row = doc.data
    if (!row) return fail('图库作品不存在', 40400)
    await db.collection('gallery').doc(id).update({
      data: { downloadCount: _.inc(1) }
    })
    // 本地 +1，省掉更新后的回读
    const next = Object.assign({}, row, { downloadCount: Number(row.downloadCount || 0) + 1 })
    return ok(mapGalleryItem(Object.assign({ _id: id }, next), openid, likedSet))
  }

  async function removeGallery(event, openid) {
    await ensureGallery()
    const id = event.galleryId || event.id
    if (!id) return fail('缺少图库 id')
    const doc = await db.collection('gallery').doc(id).get()
    const row = doc.data
    if (!row || row.owner !== openid) return fail('图库作品不存在', 40400)
    const stillUsed = {}
    if (row.jobId) {
      try {
        const jobDoc = await db.collection('jobs').doc(row.jobId).get()
        const job = jobDoc.data || {}
        ;['fileID', 'resultFileID', 'sourceResultFileID', 'thumbFileID', 'diyPatternFileID', 'cartoonFileID'].forEach(
          (key) => {
            if (job[key]) stillUsed[job[key]] = true
          }
        )
        ;(job.sheetVersions || []).forEach((v) => {
          if (v && v.fileID) stillUsed[v.fileID] = true
          if (v && v.thumbFileID) stillUsed[v.thumbFileID] = true
          if (v && v.gridFileID) stillUsed[v.gridFileID] = true
        })
      } catch (e) {}
    }
    const fileList = [row.fileID, row.thumbFileID].filter((id) => id && !stillUsed[id])
    if (fileList.length) {
      try {
        await cloud.deleteFile({ fileList })
      } catch (e) {}
    }
    try {
      const likes = await db.collection('gallery_likes').where({ galleryId: id }).limit(100).get()
      const rows = likes.data || []
      await Promise.all(
        rows.map((r) => db.collection('gallery_likes').doc(r._id).remove().catch(() => {}))
      )
    } catch (e) {}
    await db.collection('gallery').doc(id).remove()
    if (row.jobId) {
      try {
        const jobDoc = await db.collection('jobs').doc(row.jobId).get()
        if (jobDoc.data && jobDoc.data.galleryId === id) {
          await db.collection('jobs').doc(row.jobId).update({ data: { galleryId: '' } })
        }
      } catch (e) {}
    }
    return ok({ id })
  }

  return {
    shareToGallery,
    getGalleryItem,
    incrementGalleryDownload,
    toggleGalleryLike,
    removeGallery
  }
}

module.exports = {
  createGalleryApi
}
