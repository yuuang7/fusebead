const KEYS = {
  access: 'memes_access',
  refresh: 'memes_refresh',
  user: 'memes_user',
  jobMeta: 'memes_job_meta',
  profile: 'memes_wx_profile',
  beadEngine: 'memes_bead_engine',
  saveCredits: 'memes_save_credits',
  beadLibrary: 'memes_bead_library',
  memberUntil: 'memes_member_until'
}

function get(key, fallback) {
  try {
    const value = wx.getStorageSync(key)
    return value === '' || value === undefined ? fallback : value
  } catch (e) {
    return fallback
  }
}

function set(key, value) {
  try {
    wx.setStorageSync(key, value)
  } catch (e) {
    console.warn('storage set failed', key, e)
  }
}

function remove(key) {
  try {
    wx.removeStorageSync(key)
  } catch (e) {
    console.warn('storage remove failed', key, e)
  }
}

module.exports = {
  KEYS,
  getAccess() {
    return get(KEYS.access, '')
  },
  getRefresh() {
    return get(KEYS.refresh, '')
  },
  getUser() {
    return get(KEYS.user, null)
  },
  getJobMeta() {
    return get(KEYS.jobMeta, {})
  },
  getProfile() {
    return get(KEYS.profile, null)
  },
  saveProfile(profile) {
    set(KEYS.profile, profile || null)
  },
  saveTokens(tokens) {
    set(KEYS.access, (tokens && tokens.access_token) || '')
    set(KEYS.refresh, (tokens && tokens.refresh_token) || '')
  },
  saveUser(user) {
    set(KEYS.user, user || null)
  },
  saveJobMeta(meta) {
    set(KEYS.jobMeta, meta || {})
  },
  getBeadEngine() {
    return get(KEYS.beadEngine, '')
  },
  saveBeadEngine(engine) {
    set(KEYS.beadEngine, engine || '')
  },
  getSaveCredits() {
    const n = Number(get(KEYS.saveCredits, 0))
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
  },
  getBeadLibrary() {
    const raw = get(KEYS.beadLibrary, null)
    if (!raw || typeof raw !== 'object') return { enabled: false, catalogs: {} }
    return {
      enabled: !!raw.enabled,
      catalogs: raw.catalogs && typeof raw.catalogs === 'object' ? raw.catalogs : {}
    }
  },
  saveBeadLibrary(library) {
    set(KEYS.beadLibrary, library || { enabled: false, catalogs: {} })
  },
  getMemberUntil() {
    const n = Number(get(KEYS.memberUntil, 0))
    return Number.isFinite(n) ? n : 0
  },
  setMemberUntil(ms) {
    set(KEYS.memberUntil, Number(ms) || 0)
  },
  setSaveCredits(count) {
    const n = Math.max(0, Math.floor(Number(count) || 0))
    set(KEYS.saveCredits, n)
    return n
  },
  clearAuth() {
    remove(KEYS.access)
    remove(KEYS.refresh)
    remove(KEYS.user)
  }
}
