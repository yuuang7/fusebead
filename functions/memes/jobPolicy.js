const ACTIVE_STATUS = { queued: true, processing: true }

function canFinish(status) {
  return !!ACTIVE_STATUS[status]
}

function ownsUpload(upload, openid) {
  if (!upload || !openid) return false
  const owner = upload.owner || upload._openid || ''
  return owner === openid
}

function cleanSlug(value, fallback) {
  const text = String(value || '').trim().toLowerCase()
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(text) ? text : fallback
}

function pixnoteCloudPath(catalog, category, id, variant) {
  return [
    'pixnote',
    cleanSlug(catalog, 'mard-221'),
    cleanSlug(category, 'misc'),
    cleanSlug(id, 'shape'),
    cleanSlug(variant, 'default') + '-tight.png'
  ].join('/')
}

function localLockMs(timeoutSec) {
  const seconds = Math.max(1, Number(timeoutSec) || 300)
  return (seconds + 30) * 1000
}

module.exports = {
  canFinish,
  ownsUpload,
  pixnoteCloudPath,
  localLockMs
}
