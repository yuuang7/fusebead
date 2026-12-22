const env = require('../config/env')

let videoAd = null
let phase = 'idle'
let loadPromise = null
let pending = null
let showing = false
let lastError = null
let playTimer = null
let loadToken = 0
let preloadTimer = null
let loadFailStreak = 0

const LOAD_TIMEOUT_MS = 32000
const SHOW_TIMEOUT_MS = 25000
const PRELOAD_AFTER_CLOSE_MS = 1200
const PRELOAD_AFTER_ERROR_MS = 3000
const MAX_WATCH_ATTEMPTS = 4

function errMsg(err) {
  return String((err && (err.errMsg || err.message)) || '')
}

function envVersion() {
  try {
    const info = wx.getAccountInfoSync()
    return (info && info.miniProgram && info.miniProgram.envVersion) || ''
  } catch (e) {
    return ''
  }
}

function isDevtools() {
  try {
    return wx.getSystemInfoSync().platform === 'devtools'
  } catch (e) {
    return false
  }
}

function isTrialOrDevelop() {
  const v = envVersion()
  return v === 'develop' || v === 'trial'
}

function errorCode(err) {
  if (!err) return 0
  const direct = err.errCode != null ? err.errCode : err.err_code
  if (direct != null && direct !== '') {
    const n = Number(direct)
    if (Number.isFinite(n)) return n
  }
  const m = errMsg(err).match(/(?:errCode|errcode|code)[:=\s]*(-?\d+)/i)
  return m ? Number(m[1]) : 0
}

function messageOf(err) {
  const code = errorCode(err)
  const msg = errMsg(err)
  if (code === 1004) {
    if (isDevtools()) return '开发者工具里通常没有广告，请用真机扫码预览'
    if (isTrialOrDevelop()) return '体验版/开发版常常无广告，请发布正式版或真机预览后再试'
    return '暂时没有广告填充，请换时段或稍后再试'
  }
  if (code === 1002 || code === 1005 || code === 1006 || code === 1007 || code === 1008) {
    if (isDevtools()) return '开发者工具里广告位不可用，请用真机预览'
  if (isTrialOrDevelop()) return '当前不是正式版，广告位可能未生效，请用正式版'
    return '广告位暂不可用，请确认公众平台流量主已开通且广告位 ID 正确'
  }
  if (code === 1003) return '广告配置异常，请检查广告位是否绑定到本小程序'
  if (code === 1001) return '广告接口调用过于频繁，请稍后再试'
  if (/cancel/i.test(msg)) return '需看完广告才能获得保存次数'
  if (/频繁|too often/i.test(msg)) return '操作太频繁，请稍后再试'
  if (/timeout|超时/i.test(msg)) return '广告加载超时，请检查网络后重试'
  if (isDevtools() && /load|fail/i.test(msg)) return '开发者工具常无法加载广告，请用真机预览'
  if (code) return '广告加载失败（' + code + '），请稍后再试'
  return msg || '广告加载失败，请稍后再试'
}

function canRetry(err) {
  const code = errorCode(err)
  return code !== 1002 && code !== 1004 && code !== 1005 && code !== 1006 && code !== 1007 && code !== 1008
}

function shouldRecreate(err) {
  const code = errorCode(err)
  if (!canRetry(err)) return false
  return code === 1003 || code === 1001 || code === -1 || /internal|无效|实例|no ad/i.test(errMsg(err))
}

function finish(error) {
  const current = pending
  pending = null
  showing = false
  if (playTimer) {
    clearTimeout(playTimer)
    playTimer = null
  }
  if (!current) return
  if (error) current.reject(error)
  else current.resolve()
}

function schedulePreload(delayMs) {
  if (preloadTimer) clearTimeout(preloadTimer)
  preloadTimer = setTimeout(() => {
    preloadTimer = null
    preloadRewardedAd()
  }, Math.max(0, delayMs || 0))
}

function resetAdInstance() {
  const ad = videoAd
  videoAd = null
  phase = 'idle'
  loadPromise = null
  loadToken += 1
  loadFailStreak = 0
  if (!ad || typeof ad.destroy !== 'function') return
  try {
    ad.destroy()
  } catch (e) {}
}

function createVideoAd() {
  const adUnitId = String(env.rewardedVideoAdUnitId || '').trim()
  if (!adUnitId || typeof wx === 'undefined' || !wx.createRewardedVideoAd) return null
  try {
    return wx.createRewardedVideoAd({ adUnitId })
  } catch (e) {
    return null
  }
}

function bind(ad) {
  ad.onLoad(() => {
    if (ad !== videoAd || showing) return
    phase = 'ready'
    lastError = null
    loadFailStreak = 0
  })
  ad.onError((err) => {
    if (ad !== videoAd) return
    loadToken += 1
    phase = 'idle'
    loadPromise = null
    lastError = err || null
    loadFailStreak += 1
    if (showing) {
      finish(new Error(messageOf(err)))
      return
    }
    if (loadFailStreak >= 2 && shouldRecreate(err)) resetAdInstance()
    if (canRetry(err)) schedulePreload(PRELOAD_AFTER_ERROR_MS)
  })
  ad.onClose((res) => {
    if (ad !== videoAd) return
    const ended = !res || res.isEnded === true
    finish(ended ? null : new Error('需看完广告才能获得保存次数'))
    phase = 'idle'
    loadPromise = null
    loadToken += 1
    schedulePreload(PRELOAD_AFTER_CLOSE_MS)
  })
}

function getAd(forceNew) {
  if (forceNew) resetAdInstance()
  if (videoAd) return videoAd
  const ad = createVideoAd()
  if (!ad) return null
  videoAd = ad
  phase = 'idle'
  bind(ad)
  return videoAd
}

function waitUntilReady(ad, token, timeoutMs) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + (timeoutMs || LOAD_TIMEOUT_MS)
    const tick = () => {
      if (token !== loadToken || ad !== videoAd) {
        reject(new Error('广告已取消'))
        return
      }
      if (phase === 'ready') {
        resolve()
        return
      }
      if (Date.now() >= deadline) {
        reject(new Error(messageOf(lastError || { errCode: 0, errMsg: 'timeout' })))
        return
      }
      setTimeout(tick, 180)
    }
    tick()
  })
}

function startLoad(forceNew) {
  const ad = getAd(!!forceNew)
  if (!ad) return Promise.reject(new Error('当前微信版本不支持激励广告'))
  if (phase === 'ready') return Promise.resolve(ad)
  if (loadPromise) return loadPromise.then(() => ad)
  const token = ++loadToken
  phase = 'loading'
  loadPromise = ad
    .load()
    .catch((err) => {
      lastError = err || null
      loadFailStreak += 1
    })
    .then(() => waitUntilReady(ad, token, LOAD_TIMEOUT_MS))
    .then(() => {
      if (ad !== videoAd || token !== loadToken) return ad
      phase = 'ready'
      lastError = null
      loadFailStreak = 0
      return ad
    })
    .catch((err) => {
      if (ad !== videoAd || token !== loadToken) throw err
      phase = 'idle'
      lastError = err || lastError
      loadFailStreak += 1
      if (loadFailStreak >= 2 && shouldRecreate(lastError)) resetAdInstance()
      throw err || lastError || new Error('广告加载失败，请稍后再试')
    })
    .finally(() => {
      if (token === loadToken) loadPromise = null
    })
  return loadPromise
}

function preloadRewardedAd() {
  if (showing || pending) return
  if (phase === 'ready' || loadPromise) return
  startLoad(false).catch(() => {})
}

function showAd() {
  const tryShow = () =>
    new Promise((resolve, reject) => {
      const ad = videoAd
      if (!ad) {
        reject(new Error('广告还没准备好'))
        return
      }
      const timer = setTimeout(() => reject(new Error('广告展示超时，请稍后再试')), SHOW_TIMEOUT_MS)
      ad.show()
        .then(() => {
          clearTimeout(timer)
          showing = true
          if (playTimer) clearTimeout(playTimer)
          playTimer = setTimeout(() => {
            if (pending && showing) finish(new Error('广告没有播完，请再试一次'))
          }, 300000)
          resolve()
        })
        .catch((err) => {
          clearTimeout(timer)
          reject(err)
        })
    })

  return tryShow().catch((err) => {
    const retryable = canRetry(err) || shouldRecreate(err)
    if (!retryable) throw err
    phase = 'idle'
    loadPromise = null
    return startLoad(true).then(() => tryShow())
  })
}

function watchRewardedAd() {
  const adUnitId = String(env.rewardedVideoAdUnitId || '').trim()
  if (!adUnitId) {
    return Promise.reject(new Error('请先在流量主创建激励广告，并把广告位 ID 填到 config/env.js'))
  }
  if (pending || showing) return Promise.reject(new Error('广告正在准备，请稍候'))
  try {
    require('./interstitial-ad').dismissInterstitial()
  } catch (e) {}
  return new Promise((resolve, reject) => {
    pending = { resolve, reject }
    let attempt = 0
    const run = () => {
      attempt += 1
      startLoad(attempt > 1)
        .then(() => showAd())
        .then(() => {})
        .catch((err) => {
          if (!pending || showing) return
          const retryable = canRetry(err || lastError) || shouldRecreate(err || lastError)
          if (attempt >= MAX_WATCH_ATTEMPTS || !retryable) {
            finish(new Error(messageOf(err || lastError)))
            return
          }
          if (shouldRecreate(err || lastError)) resetAdInstance()
          setTimeout(run, 500)
        })
    }
    run()
  })
}

function isAdBusy() {
  return !!(pending || showing || loadPromise)
}

module.exports = { preloadRewardedAd, watchRewardedAd, resetAdInstance, isAdBusy, messageOf }