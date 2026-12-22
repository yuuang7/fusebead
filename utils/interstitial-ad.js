const env = require('../config/env')

/** 微信限制：启动后一段时间内不能展示插屏 */
const STARTUP_GUARD_MS = 30000
/** 两次插屏至少间隔，避免页面来回切换时连弹 */
const INTERVAL_MS = 60000

let current = null
let showing = false
let displayed = false
let lastShownAt = 0

function launchAt() {
  try {
    return getApp().globalData.launchedAt || Date.now()
  } catch (e) {
    return Date.now()
  }
}

function destroyCurrent() {
  const ad = current
  current = null
  showing = false
  if (!ad) return
  try {
    ad.destroy()
  } catch (e) {}
}

function dismissInterstitial() {
  destroyCurrent()
  displayed = false
}

function showInterstitialAd() {
  const adUnitId = String(env.interstitialAdUnitId || '').trim()
  if (!adUnitId || typeof wx === 'undefined' || !wx.createInterstitialAd) return
  if (showing) return
  const now = Date.now()
  if (now - launchAt() < STARTUP_GUARD_MS) return
  if (now - lastShownAt < INTERVAL_MS) return

  const ad = wx.createInterstitialAd({ adUnitId })
  current = ad
  showing = true
  displayed = false
  const markShown = () => {
    if (current !== ad) return
    displayed = true
    lastShownAt = Date.now()
  }
  const fail = () => {
    if (current !== ad || displayed) return
    destroyCurrent()
  }

  ad.onClose(() => {
    if (current !== ad) return
    lastShownAt = Date.now()
    displayed = false
    destroyCurrent()
  })
  ad.onError(() => {
    if (displayed || current !== ad) return
    fail()
  })

  ad.show()
    .then(markShown)
    .catch(() => {
      if (current !== ad || displayed || typeof ad.load !== 'function') throw new Error('interstitial show failed')
      return ad.load().then(() => ad.show()).then(markShown)
    })
    .catch(fail)
}

module.exports = { showInterstitialAd, dismissInterstitial }
