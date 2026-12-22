const env = require('../config/env')
const api = require('./api')
const storage = require('./storage')

const beadSyncing = {}
const beadSyncBackoff = {}

const ACTIVE = { queued: true, processing: true }
const listeners = []
const jobs = {}
const timers = {}
const watching = {}
const watchStartedAt = {}
const processing = {}
const syncing = {}
const watchDebounce = {}
const watchers = {}
let savedMetaJson = ''
let retainedTotal = 0

const FALLBACK_MS = () => env.jobWatchFallbackMs || 30000

function listAll() {
  return Object.keys(jobs)
    .map((id) => jobs[id])
    .sort((a, b) => jobTimeMs(b) - jobTimeMs(a) || String(b.id).localeCompare(String(a.id)))
}

function timeValueMs(value) {
  if (value == null || value === '') return 0
  if (typeof value === 'number') return value > 1e12 ? value : value > 1e9 ? value * 1000 : 0
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'string') {
    const text = value.trim()
    const asNumber = Number(text)
    if (text && String(asNumber) === text) return timeValueMs(asNumber)
    const parsed = Date.parse(text)
    return Number.isNaN(parsed) ? 0 : parsed
  }
  if (typeof value === 'object') {
    if (value.$date != null) return timeValueMs(value.$date)
    if (typeof value.getTime === 'function') return value.getTime()
    if (value.seconds != null) return Number(value.seconds) * 1000
    if (value._seconds != null) return Number(value._seconds) * 1000
  }
  return 0
}

function jobTimeMs(job) {
  if (!job) return 0
  const keys = ['created_at', 'createdAt', 'started_at', 'startedAt', 'finished_at', 'finishedAt']
  for (let i = 0; i < keys.length; i++) {
    const t = timeValueMs(job[keys[i]])
    if (t) return t
  }
  return 0
}

const jobSignatures = {}

function jobSignature(job) {
  const result = job && job.result
  return [
    job && job.status,
    job && job.fuse_bead_message,
    job && job.fuse_bead_task_status,
    job && job.error_message,
    job && job.gallery_id,
    result && result.download_url,
    result && result.thumb_url
  ].join('\n')
}

function emit() {
  const list = listAll()
  const changed = {}
  const seen = {}
  list.forEach((job) => {
    const sig = jobSignature(job)
    seen[job.id] = true
    if (jobSignatures[job.id] !== sig) {
      changed[job.id] = true
      jobSignatures[job.id] = sig
    }
  })
  Object.keys(jobSignatures).forEach((id) => {
    if (seen[id]) return
    changed[id] = true
    delete jobSignatures[id]
  })
  listeners.slice().forEach((fn) => {
    try {
      fn(list, jobs, changed)
    } catch (e) {
      console.warn('job listener error', e)
    }
  })
}

function persistMeta() {
  const meta = {}
  Object.keys(jobs).forEach((id) => {
    const job = jobs[id]
    if (job && job._local) meta[id] = job._local
  })
  const json = JSON.stringify(meta)
  if (json === savedMetaJson) return
  savedMetaJson = json
  storage.saveJobMeta(meta)
}

function attachLocal(job, extra) {
  const saved = storage.getJobMeta() || {}
  job._local = Object.assign({}, saved[job.id] || {}, extra || {})
  return job
}

function isActive(job) {
  return !!(job && ACTIVE[job.status])
}

function getActiveJobs() {
  return listAll().filter(isActive)
}

function getActiveCount() {
  return getActiveJobs().length
}

function noteRetainedTotal(total) {
  const n = Number(total)
  if (Number.isFinite(n) && n >= 0) retainedTotal = n
}

function retainedCount() {
  return Math.max(retainedTotal, listAll().length)
}

function canSubmit() {
  return getActiveCount() === 0
}

function get(jobId) {
  return jobs[jobId] || null
}

function subscribe(fn) {
  listeners.push(fn)
  fn(listAll(), jobs)
  return () => {
    const idx = listeners.indexOf(fn)
    if (idx > -1) listeners.splice(idx, 1)
  }
}

function jobDb() {
  if (!wx.cloud || typeof wx.cloud.database !== 'function') return null
  try {
    return wx.cloud.database()
  } catch (e) {
    return null
  }
}

function closeWatch(jobId) {
  const w = watchers[jobId]
  if (w && typeof w.close === 'function') {
    try {
      w.close()
    } catch (e) {}
  }
  delete watchers[jobId]
}

function stop(jobId) {
  closeWatch(jobId)
  if (timers[jobId]) {
    clearTimeout(timers[jobId])
    delete timers[jobId]
  }
  if (watchDebounce[jobId]) {
    clearTimeout(watchDebounce[jobId])
    delete watchDebounce[jobId]
  }
  delete watching[jobId]
  delete watchStartedAt[jobId]
  delete processing[jobId]
  delete syncing[jobId]
}

/** 云端已在铺格时不再重复触发 processJob，由 watch 等终态 */
function shouldKickProcess(job) {
  return !!(job && isActive(job) && job.status === 'queued')
}

function watchExpired(jobId) {
  const maxMs = env.jobWaitMaxMs || 360000
  return Date.now() - (watchStartedAt[jobId] || Date.now()) > maxMs
}

async function markTimeout(jobId) {
  const stale = jobs[jobId]
  if (!stale || !isActive(stale)) {
    stop(jobId)
    return
  }
  try {
    const cancelled = await api.cancelGeneration(jobId)
    stop(jobId)
    put(attachLocal(cancelled, stale._local))
  } catch (e) {
    stale.fuse_bead_message = '等待超时，已停止监听任务'
    stop(jobId)
    put(stale)
  }
}

function put(job) {
  jobs[job.id] = job
  persistMeta()
  emit()
  return job
}

/** 用服务端返回的最新任务替换本地记录（保留本地附加信息） */
function replace(job) {
  if (!job || !job.id) return job
  return put(attachLocal(job, jobs[job.id] && jobs[job.id]._local))
}

function isCloudTimeoutError(msg) {
  return /timed out after 3 second|504003|FUNCTIONS_TIME_LIMIT|timeout/i.test(msg || '')
}

async function syncBeadFromClient(job) {
  if (!job || !job.id || !job.needs_bead_sync) return job
  if (beadSyncing[job.id]) return job
  const now = Date.now()
  if (beadSyncBackoff[job.id] && now < beadSyncBackoff[job.id]) return job

  beadSyncing[job.id] = true
  try {
    const updated = await api.fetchBeadSheet(job.id)
    if (updated && updated.status === 'succeeded' && updated.result && updated.result.download_url) {
      return attachLocal(updated)
    }
    throw new Error('施工图同步未完成')
  } catch (e) {
    const msg = (e && e.message) || ''
    if (isCloudTimeoutError(msg)) {
      beadSyncBackoff[job.id] = Date.now() + 20000
      console.warn('fetchBeadSheet 云函数超时，20s 后重试；请在控制台将 memes 超时设为 300 秒', job.id)
    }
    throw e
  } finally {
    delete beadSyncing[job.id]
  }
}

/** 任务结束时停监听并提示；返回是否已结束 */
function settle(job) {
  if (isActive(job)) return false
  if (!watching[job.id] && !processing[job.id] && !timers[job.id]) return true
  stop(job.id)
  if (job.status === 'failed') {
    wx.showToast({ title: job.error_message || '生成失败', icon: 'none' })
  }
  return true
}

async function syncJobFromCloud(jobId) {
  if (syncing[jobId]) return jobs[jobId] || null
  if (!watching[jobId]) return jobs[jobId] || null
  syncing[jobId] = true
  try {
    const local = jobs[jobId]
    let job = attachLocal(await api.getGeneration(jobId), local && local._local)
    if (job.needs_bead_sync) {
      job = await syncBeadFromClient(job)
    }
    if (!watching[jobId]) return job
    jobs[jobId] = job
    persistMeta()
    emit()
    if (settle(job)) return job
    if (shouldKickProcess(job)) kickProcess(job)
    return job
  } finally {
    delete syncing[jobId]
  }
}

function queueSyncFromWatch(jobId) {
  if (!watching[jobId]) return
  if (watchDebounce[jobId]) clearTimeout(watchDebounce[jobId])
  watchDebounce[jobId] = setTimeout(() => {
    delete watchDebounce[jobId]
    syncJobFromCloud(jobId).catch((e) => {
      const msg = (e && e.message) || ''
      if (isCloudTimeoutError(msg)) {
        console.warn('watch 触发后 getJob 超时', jobId)
      }
    })
  }, 280)
}

function scheduleFallback(jobId) {
  if (timers[jobId]) return
  const cached = jobs[jobId]
  if (cached && !isActive(cached)) {
    stop(jobId)
    return
  }
  timers[jobId] = setTimeout(async () => {
    delete timers[jobId]
    if (!watching[jobId]) return
    const local = jobs[jobId]
    if (local && !isActive(local)) {
      stop(jobId)
      return
    }
    if (watchExpired(jobId)) {
      await markTimeout(jobId)
      return
    }
    try {
      await syncJobFromCloud(jobId)
    } catch (e) {}
    if (watching[jobId]) scheduleFallback(jobId)
  }, FALLBACK_MS())
}

/** 云库文档变更推送 + 低频兜底拉取，替代定时 getJob 轮询 */
function watchJob(jobId) {
  const cached = jobs[jobId]
  if (cached && !isActive(cached)) {
    stop(jobId)
    return
  }
  if (watchers[jobId] || watching[jobId]) return

  watching[jobId] = true
  if (!watchStartedAt[jobId]) watchStartedAt[jobId] = Date.now()

  syncJobFromCloud(jobId).catch(() => {})

  const db = jobDb()
  if (db) {
    try {
      watchers[jobId] = db
        .collection('jobs')
        .doc(jobId)
        .watch({
          onChange() {
            queueSyncFromWatch(jobId)
          },
          onError(err) {
            console.warn('jobs watch error', jobId, err && (err.errMsg || err.message || err))
            closeWatch(jobId)
            if (watching[jobId]) scheduleFallback(jobId)
          }
        })
    } catch (e) {
      console.warn('jobs watch 启动失败，改用兜底拉取', jobId, e && e.message)
    }
  } else {
    console.warn('云数据库不可用，任务使用兜底拉取', jobId)
  }

  scheduleFallback(jobId)
}

/** 触发云端算图；算完后由 watch / 返回值更新状态 */
function kickProcess(job) {
  if (!shouldKickProcess(job)) return
  if (processing[job.id]) return
  const jobId = job.id
  processing[jobId] = true
  api
    .processJob(jobId)
    .then((updated) => {
      delete processing[jobId]
      if (!updated || !updated.id || !jobs[updated.id]) return
      jobs[updated.id] = attachLocal(updated, jobs[updated.id]._local)
      persistMeta()
      emit()
      if (settle(updated)) return
      if (watching[jobId] && isActive(updated)) {
        syncJobFromCloud(jobId).catch(() => {})
      }
    })
    .catch((e) => {
      delete processing[jobId]
      console.warn('runBeadConvert failed, watch 将继续等待', jobId, e && e.message)
      if (watching[jobId]) scheduleFallback(jobId)
    })
}

function track(job, extra) {
  if (!job || !job.id) return job
  const next = attachLocal(job, extra)
  jobs[job.id] = next
  persistMeta()
  emit()
  if (isActive(next)) {
    if (shouldKickProcess(next)) kickProcess(next)
    watchJob(next.id)
  } else {
    stop(next.id)
  }
  return next
}

async function fetchAndTrack(jobId, extra) {
  const job = attachLocal(await api.getGeneration(jobId), extra)
  jobs[job.id] = job
  persistMeta()
  emit()
  if (isActive(job)) {
    if (shouldKickProcess(job)) kickProcess(job)
    watchJob(job.id)
  } else {
    stop(job.id)
  }
  return job
}

function pruneLocalJobMeta(meta, cloudIds) {
  const next = Object.assign({}, meta || {})
  Object.keys(next).forEach((id) => {
    if (cloudIds[id]) return
    const job = jobs[id]
    if (job && isActive(job)) return
    delete next[id]
  })
  return next
}

async function restore() {
  let meta = storage.getJobMeta() || {}
  const list = await api.listGenerations(1, Math.min(12, env.jobRetentionMax || 50))
  const items = []
  const seen = {}
  ;((list && list.items) || []).concat((list && list.active) || []).forEach((job) => {
    if (!job || !job.id || seen[job.id]) return
    seen[job.id] = true
    items.push(job)
  })
  noteRetainedTotal(list && list.total)
  const cloudIds = {}
  items.forEach((job) => {
    cloudIds[job.id] = true
    const prev = jobs[job.id]
    attachLocal(job, prev && prev._local)
    if (prev && job.can_optimize == null && prev.can_optimize != null) job.can_optimize = prev.can_optimize
    const prevParams = prev && prev.fuse_bead_params
    const nextParams = job.fuse_bead_params
    if (prevParams && prevParams.merge_delta_e != null && (!nextParams || nextParams.merge_delta_e == null)) {
      job.fuse_bead_params = Object.assign({}, prevParams, nextParams || {})
    }
    jobs[job.id] = job
    if (isActive(job)) {
      if (shouldKickProcess(job)) kickProcess(job)
      watchJob(job.id)
    } else {
      stop(job.id)
    }
  })
  meta = pruneLocalJobMeta(meta, cloudIds)
  storage.saveJobMeta(meta)
  savedMetaJson = ''
  emit()
}

async function cancel(jobId) {
  stop(jobId)
  const job = await api.cancelGeneration(jobId)
  return put(attachLocal(job))
}

async function remove(jobId) {
  stop(jobId)
  delete jobs[jobId]
  if (retainedTotal > 0) retainedTotal -= 1
  delete beadSyncBackoff[jobId]
  const meta = storage.getJobMeta() || {}
  delete meta[jobId]
  storage.saveJobMeta(meta)
  savedMetaJson = ''
  emit()
  return api.deleteGeneration(jobId)
}

/** 从后台回前台时可调一次，拉齐可能错过的 watch 事件 */
function refreshActiveFromCloud() {
  getActiveJobs().forEach((job) => {
    syncJobFromCloud(job.id).catch(() => {})
  })
}

module.exports = {
  ACTIVE,
  isActive,
  get,
  listAll,
  getActiveJobs,
  getActiveCount,
  retainedCount,
  noteRetainedTotal,
  canSubmit,
  subscribe,
  track,
  replace,
  fetchAndTrack,
  restore,
  refreshActiveFromCloud,
  cancel,
  remove,
  stop,
  jobTimeMs
}