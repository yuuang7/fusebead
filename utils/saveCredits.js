const api = require('./api')
const membership = require('./membership')
const privacy = require('./privacy')
const rewardedAd = require('./rewarded-ad')

const PENDING_CONFIRM_KEY = 'save_credit_pending_confirm'
const GRANT_COOLDOWN_MS = 8000
let lastAdGrantAt = 0

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function confirmWithRetry() {
  let last
  for (let i = 0; i < 3; i++) {
    try {
      const status = remember(await api.confirmSavePoint())
      wx.removeStorageSync(PENDING_CONFIRM_KEY)
      return status
    } catch (e) {
      last = e
      if (i < 2) await sleep(500 * (i + 1))
    }
  }
  throw last || new Error('保存次数确认失败')
}

function pointsOf(status) {
  return Math.max(0, Math.floor(Number(status && status.points) || 0))
}

function remember(status) {
  if (status) membership.remember(status)
  return status
}

/** 看完激励广告后积分 +1 */
async function watchForCredit() {
  const allowed = await privacy.ensure()
  if (!allowed) throw new Error('需先同意隐私保护指引后再看广告')
  if (rewardedAd.isAdBusy && rewardedAd.isAdBusy()) {
    throw new Error('广告正在准备，请稍候')
  }
  const since = Date.now() - lastAdGrantAt
  if (lastAdGrantAt > 0 && since < GRANT_COOLDOWN_MS) {
    const wait = Math.ceil((GRANT_COOLDOWN_MS - since) / 1000)
    throw new Error('请 ' + wait + ' 秒后再看广告领积分')
  }
  await rewardedAd.watchRewardedAd()
  try {
    const status = remember(await api.grantSavePoint())
    lastAdGrantAt = Date.now()
    return status
  } catch (e) {
    const msg = (e && e.message) || ''
    if (/稍后再试/i.test(msg)) lastAdGrantAt = Date.now()
    throw e
  }
}

/** 先扣 1 积分并挂起。会员不扣。相册保存失败要退回。 */
async function commitSave() {
  return remember(await api.spendSavePoint())
}

/** 相册保存成功后确认，不再退回这次积分。 */
async function confirmSave() {
  wx.setStorageSync(PENDING_CONFIRM_KEY, true)
  return confirmWithRetry()
}

/** 相册保存失败时退回刚扣的 1 积分。 */
async function refundSave() {
  const status = remember(await api.refundSavePoint())
  wx.removeStorageSync(PENDING_CONFIRM_KEY)
  return status
}

function preloadRewardedAd() {
  rewardedAd.preloadRewardedAd()
  if (wx.getStorageSync(PENDING_CONFIRM_KEY)) {
    confirmWithRetry().catch(() => {})
  }
}

module.exports = {
  pointsOf,
  watchForCredit,
  commitSave,
  confirmSave,
  refundSave,
  preloadRewardedAd
}
