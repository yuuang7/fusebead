const STATUS_TEXT = {
  queued: '正在入队',
  processing: '正在生成',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消'
}

function statusText(status) {
  return STATUS_TEXT[status] || status || '未知'
}

function progressText(job) {
  if (!job) return '未知'
  if (job.status === 'succeeded') return '已完成'
  if (job.status === 'failed') return '失败'
  if (job.status === 'cancelled') return '已取消'
  const task = String(job.fuse_bead_task_status || '').toLowerCase()
  if (task === 'queued' || job.status === 'queued') return '正在入队'
  if (task === 'processing' || job.status === 'processing') {
    return '正在生成'
  }
  return statusText(job.status)
}

function statusClass(status) {
  if (status === 'succeeded') return 'ok'
  if (status === 'failed') return 'danger'
  if (status === 'cancelled') return 'muted'
  return 'busy'
}

function parseTimeMs(value) {
  if (!value && value !== 0) return 0
  if (typeof value === 'number') return value > 1e12 ? value : value * 1000
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'object') {
    if (typeof value.getTime === 'function') return value.getTime()
    if (value.$date) return Number(value.$date) || 0
    if (value.seconds != null) return Number(value.seconds) * 1000
  }
  const t = new Date(value).getTime()
  return Number.isNaN(t) ? 0 : t
}

function pad2(n) {
  return n < 10 ? '0' + n : String(n)
}

/** 图库分享时间：今天显示「今天 14:32」，今年显示「10-17 14:32」，跨年带年份 */
function shareTime(value) {
  const ms = parseTimeMs(value)
  if (!ms) return ''
  const d = new Date(ms)
  const now = new Date()
  const hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes())
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  if (sameDay) return '今天 ' + hm
  const md = pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
  if (d.getFullYear() === now.getFullYear()) return md + ' ' + hm
  return d.getFullYear() + '-' + md + ' ' + hm
}

module.exports = {
  STATUS_TEXT,
  statusText,
  progressText,
  statusClass,
  parseTimeMs,
  shareTime
}
