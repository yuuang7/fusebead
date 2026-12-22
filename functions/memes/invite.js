const INVITE_POINTS = 2
const JOB_RETENTION = 50
const DAY_MS = 24 * 60 * 60 * 1000
const LEGACY_CREDITS_CAP = 50
/** 给弱网下的相册保存确认留出跨会话重试时间，避免保存成功却被很快自动退款。 */
const SAVE_HOLD_MS = 24 * 60 * 60 * 1000
const DEFAULT_REDEEM_COUNTS = {
  member3: 7,
  member7: 13,
  member15: 6,
  luckin: 2
}
const DEFAULT_GOODS = [
  { goodsId: 'member3', title: '会员 3 天', days: 3, cost: 30, detail: '保存不扣次数，不用看广告', kind: '', contactMessage: '', enabled: true, sort: 10, redeemCount: 7 },
  { goodsId: 'member7', title: '会员 7 天', days: 7, cost: 50, detail: '保存不扣次数，不用看广告', kind: '', contactMessage: '', enabled: true, sort: 20, redeemCount: 13 },
  { goodsId: 'member15', title: '会员 15 天', days: 15, cost: 80, detail: '保存不扣次数，不用看广告', kind: '', contactMessage: '', enabled: true, sort: 30, redeemCount: 6 },
  {
    goodsId: 'luckin',
    title: '瑞幸咖啡券',
    days: 0,
    cost: 188,
    detail: '兑换后扣除积分，由客服发放',
    kind: 'contact',
    contactMessage: '188积分兑换9.9瑞幸咖啡券',
    enabled: true,
    sort: 40,
    redeemCount: 2
  }
]
const { AsyncLocalStorage } = require('async_hooks')
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
/** 管理员 openid：secrets.ADMIN_OPENIDS 或环境变量 ADMIN_OPENIDS（逗号分隔），须与 config/env.js adminOpenids 一致 */
function readAdminOpenids() {
  const out = []
  const push = (id) => {
    const s = String(id || '').trim()
    if (s && out.indexOf(s) < 0) out.push(s)
  }
  try {
    const secrets = require('./secrets')
    const fromSecrets = secrets.ADMIN_OPENIDS
    if (Array.isArray(fromSecrets)) fromSecrets.forEach(push)
    else if (typeof fromSecrets === 'string') fromSecrets.split(',').forEach(push)
  } catch (e) {
    /* secrets.js 未配置时忽略 */
  }
  const fromEnv = process.env.ADMIN_OPENIDS
  if (fromEnv) String(fromEnv).split(',').forEach(push)
  return out
}

const ADMIN_OPENIDS = readAdminOpenids()
/** 管理员云端积分下限（展示与扣减保护，视为无限） */
const ADMIN_POINTS = 999999
const reviewStore = new AsyncLocalStorage()

function runWithReview(on, fn) {
  return reviewStore.run(on === true, fn)
}

function inReview() {
  return reviewStore.getStore() === true
}

function canFillInvite(user) {
  return !!(user && user.inviteOpen === true && !user.invitedBy)
}

function isAdminUser(user, openid) {
  if (user && user.admin) return true
  const id = String(openid || (user && (user.owner || user._openid)) || '').trim()
  return ADMIN_OPENIDS.indexOf(id) >= 0
}

function makeInviteCode() {
  let code = ''
  for (let i = 0; i < 6; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]
  }
  return code
}

function normalizeCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

function createInviteApi({ db, _, ok, fail, ensureCollection, secCheck, downloadCloudBuffer, deleteCloudFiles }) {
  let ready = null

  function ensureUsers() {
    if (!ready) {
      ready = ensureCollection('users').catch((e) => {
        ready = null
        throw e
      })
    }
    return ready
  }

  async function findUser(openid) {
    const users = db.collection('users')
    const byOwner = await users.where({ owner: openid }).limit(1).get()
    if (byOwner.data && byOwner.data[0]) return byOwner.data[0]
    const byOpenid = await users.where({ _openid: openid }).limit(1).get()
    return (byOpenid.data && byOpenid.data[0]) || null
  }

  async function uniqueCode() {
    const users = db.collection('users')
    for (let i = 0; i < 8; i++) {
      const code = makeInviteCode()
      const hit = await users.where({ inviteCode: code }).limit(1).get()
      if (!hit.data || !hit.data.length) return code
    }
    throw new Error('邀请码生成失败，请重试')
  }

  /** 已有图纸的账号直接开通。库里还没有任何图纸时，第一个打开的人开通，因此不需要种子码。 */
  async function shouldActivate(openid) {
    await ensureCollection('jobs')
    const mine = await db.collection('jobs').where({ owner: openid }).limit(1).get()
    if (mine.data && mine.data.length) return true
    const anyJob = await db.collection('jobs').limit(1).get()
    if (anyJob.data && anyJob.data.length) return false
    const activated = await db.collection('users').where({ activated: true }).limit(1).get()
    return !(activated.data && activated.data.length)
  }

  function memberUntilMs(user) {
    const n = Number(user && user.memberUntil) || 0
    return n > Date.now() ? n : 0
  }

  async function releaseStaleSaveHold(user) {
    if (!user || !user._id || !user.saveSpentPending) return user
    if (Date.now() - (Number(user.saveSpentAt) || 0) <= SAVE_HOLD_MS) return user
    try {
      await db.runTransaction(async (transaction) => {
        const doc = await transaction.collection('users').doc(user._id).get()
        const row = doc.data || {}
        if (!row.saveSpentPending) return
        if (Date.now() - (Number(row.saveSpentAt) || 0) <= SAVE_HOLD_MS) return
        await transaction.collection('users').doc(user._id).update({
          data: { points: _.inc(1), saveSpentPending: false, saveSpentAt: 0 }
        })
      })
    } catch (e) {}
    const next = await findUser(user.owner || user._openid || '')
    return next || user
  }

  function chinaDay(now) {
    const t = new Date((now || Date.now()) + 8 * 60 * 60 * 1000)
    const p = (n) => (n < 10 ? '0' + n : '' + n)
    return t.getUTCFullYear() + '-' + p(t.getUTCMonth() + 1) + '-' + p(t.getUTCDate())
  }

  function checkInDaysOf(user) {
    const days = Array.isArray(user && user.checkInDays) ? user.checkInDays.slice() : []
    if (user && user.checkInDay && days.indexOf(user.checkInDay) < 0) days.push(user.checkInDay)
    return days.filter((day) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day))
  }

  function viewOf(user) {
    const memberUntil = memberUntilMs(user)
    const member = memberUntil > Date.now()
    const points = (user && user.points) || 0
    const review = inReview()
    const admin = !!(user && user.admin)
    return {
      activated: true,
      invited: !!(user && user.invitedBy),
      code: (user && user.inviteCode) || '',
      used: (user && user.inviteUsed) || 0,
      points: review ? Math.max(points, 999) : admin ? Math.max(points, ADMIN_POINTS) : points,
      reviewAccess: review,
      reward: INVITE_POINTS,
      checkedIn: !!(user && user.checkInDay === chinaDay()),
      checkInDays: checkInDaysOf(user),
      canFillInvite: canFillInvite(user),
      member,
      memberUntil: member ? memberUntil : 0,
      retentionMax: JOB_RETENTION
    }
  }

  async function ensureInviteUser(openid) {
    await ensureUsers()
    let user = await findUser(openid)
    if (!user) {
      const inviteCode = await uniqueCode()
      const added = await db.collection('users').add({
        data: {
          _openid: openid,
          owner: openid,
          nickname: '微信用户',
          channel: 'miniprogram',
          activated: true,
          inviteCode,
          inviteUsed: 0,
          points: 0,
          welcomePoints: false,
          memberUntil: 0,
          invitedBy: '',
          inviteOpen: true,
          createdAt: db.serverDate()
        }
      })
      await db.collection('users').doc(added._id).update({
        data: { points: _.inc(1), welcomePoints: true }
      })
      return {
        _id: added._id,
        activated: true,
        inviteCode,
        inviteUsed: 0,
        points: 1,
        welcomePoints: true,
        invitedBy: '',
        inviteOpen: true
      }
    }
    const patch = { owner: user.owner || openid }
    const welcome = user.welcomePoints !== true && !user.inviteCode && (user.points == null || user.points === '' || user.points === 0)
    if (!user.activated) patch.activated = true
    if (!user.inviteCode) patch.inviteCode = await uniqueCode()
    if (welcome) {
      patch.welcomePoints = true
      patch.points = _.inc(1)
      patch.inviteOpen = true
    }
    if (!user.activated || !user.inviteCode || !user.owner || welcome) {
      await db.collection('users').doc(user._id).update({ data: patch })
      const assigned = Object.assign({}, patch)
      delete assigned.points
      user = Object.assign({}, user, assigned)
      if (welcome) user.points = (Number(user.points) || 0) + 1
    }
    return user
  }

  async function syncInviteUsed(user, openid) {
    if (!user || !user._id) return user
    try {
      const counted = await db.collection('users').where({ invitedBy: openid }).count()
      const total = (counted && counted.total) || 0
      if (total > (user.inviteUsed || 0)) {
        await db.collection('users').doc(user._id).update({ data: { inviteUsed: total } })
        user.inviteUsed = total
      }
    } catch (e) {}
    return user
  }

  function goodFromDoc(doc) {
    const kind = doc.kind === 'contact' ? 'contact' : ''
    const days = kind === 'contact' ? 0 : Math.max(0, Math.round(Number(doc.days) || 0))
    return {
      _id: doc._id,
      id: String(doc.goodsId || ''),
      title: String(doc.title || ''),
      days,
      cost: Math.max(0, Math.round(Number(doc.cost) || 0)),
      detail: String(doc.detail || ''),
      kind,
      contactMessage: String(doc.contactMessage || ''),
      enabled: doc.enabled !== false,
      sort: Number(doc.sort) || 0,
      redeemCount: Math.max(0, Math.round(Number(
        doc.redeemCount != null && doc.redeemCount !== ''
          ? doc.redeemCount
          : (Object.prototype.hasOwnProperty.call(DEFAULT_REDEEM_COUNTS, doc.goodsId) ? DEFAULT_REDEEM_COUNTS[doc.goodsId] : 0)
      )))
    }
  }

  let goodsReady = null
  function ensureGoods() {
    if (!goodsReady) {
      goodsReady = ensureCollection('mall_goods').catch((e) => {
        goodsReady = null
        throw e
      })
    }
    return goodsReady
  }

  let goodsCache = null

  function dropGoodsCache() {
    goodsCache = null
  }

  async function readGoods() {
    if (goodsCache) return goodsCache
    await ensureGoods()
    let res = await db.collection('mall_goods').limit(100).get()
    if (!res.data || !res.data.length) {
      for (let i = 0; i < DEFAULT_GOODS.length; i++) {
        const item = DEFAULT_GOODS[i]
        const hit = await db.collection('mall_goods').where({ goodsId: item.goodsId }).limit(1).get()
        if (hit.data && hit.data.length) continue
        await db.collection('mall_goods').add({ data: item })
      }
      res = await db.collection('mall_goods').limit(100).get()
    }
    const rows = res.data || []
    for (let i = 0; i < rows.length; i++) {
      const doc = rows[i]
      if (!doc || doc.redeemCount != null && doc.redeemCount !== '') continue
      const redeemCount = Object.prototype.hasOwnProperty.call(DEFAULT_REDEEM_COUNTS, doc.goodsId)
        ? DEFAULT_REDEEM_COUNTS[doc.goodsId]
        : 0
      try {
        await db.collection('mall_goods').doc(doc._id).update({ data: { redeemCount } })
        doc.redeemCount = redeemCount
      } catch (e) {}
    }
    for (let i = 0; i < rows.length; i++) {
      const doc = rows[i]
      if (!doc || doc.goodsId !== 'luckin') continue
      if (doc.detail !== '联系客服发送兑换申请，由客服核对积分后发放') continue
      const detail = '兑换后扣除积分，由客服发放'
      try {
        await db.collection('mall_goods').doc(doc._id).update({ data: { detail } })
        doc.detail = detail
      } catch (e) {}
    }
    goodsCache = rows.map(goodFromDoc).filter((item) => item.id)
    return goodsCache
  }

  function sortedGoods(rows) {
    return rows.slice().sort((a, b) => a.sort - b.sort || String(a.title).localeCompare(String(b.title)))
  }

  function publicGood(item) {
    return {
      id: item.id,
      title: item.title,
      days: item.days,
      cost: item.cost,
      detail: item.detail,
      kind: item.kind,
      contactMessage: item.contactMessage,
      redeemCount: item.redeemCount || 0
    }
  }

  async function rememberAdmin(user, openid) {
    if (!isAdminUser(user, openid)) return user
    if (!user || !user._id) {
      if (user) user.admin = true
      return user
    }
    user.admin = true
    const needPoints = (Number(user.points) || 0) < ADMIN_POINTS
    if (user.admin === true && !needPoints) return user
    const patch = { admin: true }
    if (needPoints) {
      patch.points = ADMIN_POINTS
      user.points = ADMIN_POINTS
    }
    try {
      await db.collection('users').doc(user._id).update({ data: patch })
    } catch (e) {}
    return user
  }

  async function payloadOf(user, openid) {
    const view = viewOf(user || {})
    const realOpenid = String(openid || '').trim()
    view.openid = realOpenid
    view.admin = isAdminUser(user, realOpenid)
    console.log('[memes] 真实 openid=', realOpenid)
    try {
      view.goods = sortedGoods(await readGoods()).filter((item) => item.enabled).map(publicGood)
    } catch (e) {
      view.goods = DEFAULT_GOODS.filter((item) => item.enabled !== false).map((item) => publicGood(goodFromDoc(item)))
    }
    return view
  }

  async function requireAdmin(openid) {
    const user = await rememberAdmin(await ensureInviteUser(openid), openid)
    if (!isAdminUser(user, openid)) return { error: fail('没有权限', 40300) }
    return { user }
  }

  async function getInvite(openid) {
    let user = await ensureInviteUser(openid)
    if (typeof user.inviteUsed !== 'number') user = await syncInviteUsed(user, openid)
    user = await rememberAdmin(user, openid)
    user = await releaseStaleSaveHold(user)
    return ok(await payloadOf(user, openid))
  }

  async function assertActivated() {
    return null
  }

  async function redeemInvite(event, openid) {
    const code = normalizeCode(event.code)
    if (!code) return fail('请填写邀请码')
    const self = await ensureInviteUser(openid)
    if (self.invitedBy) return ok(await payloadOf(self, openid))
    if (!canFillInvite(self)) return fail('只有新用户可以填写邀请码')
    const found = await db.collection('users').where({ inviteCode: code }).limit(1).get()
    const inviter = found.data && found.data[0]
    if (!inviter) return fail('邀请码无效')
    const inviterOpenid = inviter.owner || inviter._openid || ''
    if (inviterOpenid && inviterOpenid === openid) return fail('不能使用自己的邀请码')
    let applied = false
    try {
      await db.runTransaction(async (transaction) => {
        const selfDoc = await transaction.collection('users').doc(self._id).get()
        const inviterDoc = await transaction.collection('users').doc(inviter._id).get()
        const selfRow = selfDoc.data || {}
        const inviterRow = inviterDoc.data || {}
        if (selfRow.invitedBy) return
        if (!canFillInvite(selfRow)) throw new Error('只有新用户可以填写邀请码')
        if (inviterRow.inviteCode !== code) throw new Error('邀请码无效')
        applied = true
        await transaction.collection('users').doc(inviter._id).update({
          data: {
            inviteUsed: _.inc(1),
            points: _.inc(INVITE_POINTS)
          }
        })
        await transaction.collection('users').doc(self._id).update({
          data: {
            activated: true,
            invitedBy: inviterOpenid,
            inviteOpen: false
          }
        })
      })
    } catch (e) {
      return fail((e && e.message) || '兑换失败，请重试')
    }
    if (applied) {
      self.activated = true
      self.invitedBy = inviterOpenid
      self.inviteOpen = false
      return ok(await payloadOf(self, openid))
    }
    const next = await findUser(openid)
    return ok(await payloadOf(next || self, openid))
  }

  async function regenerateInvite(openid) {
    const user = await ensureInviteUser(openid)
    const inviteCode = await uniqueCode()
    await db.collection('users').doc(user._id).update({
      data: { inviteCode }
    })
    user.inviteCode = inviteCode
    await syncInviteUsed(user, openid)
    return ok(await payloadOf(user, openid))
  }

  async function checkIn(openid) {
    const user = await ensureInviteUser(openid)
    const day = chinaDay()
    let next = null
    try {
      await db.runTransaction(async (transaction) => {
        const doc = await transaction.collection('users').doc(user._id).get()
        const row = doc.data || {}
        if (row.checkInDay === day || (Array.isArray(row.checkInDays) && row.checkInDays.indexOf(day) >= 0)) {
          throw new Error('今天已经签到')
        }
        const days = checkInDaysOf(row)
        if (days.indexOf(day) < 0) days.push(day)
        const kept = days.length > 800 ? days.slice(days.length - 800) : days
        next = Object.assign({}, user, row, {
          points: (Number(row.points) || 0) + 1,
          checkInDay: day,
          checkInDays: kept
        })
        await transaction.collection('users').doc(user._id).update({
          data: { points: _.inc(1), checkInDay: day, checkInDays: kept }
        })
      })
    } catch (e) {
      return fail((e && e.message) || '签到失败')
    }
    return ok(await payloadOf(next || user, openid))
  }

  async function grantSavePoint(openid) {
    const user = await ensureInviteUser(openid)
    let next = null
    const grantedAt = Date.now()
    try {
      await db.runTransaction(async (transaction) => {
        const doc = await transaction.collection('users').doc(user._id).get()
        const row = doc.data || {}
        if (Date.now() - (Number(row.lastSaveGrantAt) || 0) < 8000) throw new Error('请稍后再试')
        next = Object.assign({}, user, row, {
          points: (Number(row.points) || 0) + 1,
          lastSaveGrantAt: grantedAt
        })
        await transaction.collection('users').doc(user._id).update({
          data: { points: _.inc(1), lastSaveGrantAt: grantedAt }
        })
      })
    } catch (e) {
      return fail((e && e.message) || '增加积分失败')
    }
    return ok(await payloadOf(next || user, openid))
  }

  async function spendSavePoint(openid) {
    if (inReview()) {
      const user = await ensureInviteUser(openid)
      return ok(await payloadOf(user, openid))
    }
    let user = await rememberAdmin(await releaseStaleSaveHold(await ensureInviteUser(openid)), openid)
    if (isAdminUser(user, openid)) {
      return ok(await payloadOf(user, openid))
    }
    if (memberUntilMs(user) > 0) {
      if (user.saveSpentPending) {
        try {
          await db.runTransaction(async (transaction) => {
            const doc = await transaction.collection('users').doc(user._id).get()
            const row = doc.data || {}
            if (!row.saveSpentPending) return
            user = Object.assign({}, user, row, {
              points: (Number(row.points) || 0) + 1,
              saveSpentPending: false
            })
            await transaction.collection('users').doc(user._id).update({
              data: { points: _.inc(1), saveSpentPending: false }
            })
          })
        } catch (e) {}
      }
      return ok(await payloadOf(user, openid))
    }
    const spentAt = Date.now()
    try {
      await db.runTransaction(async (transaction) => {
        const doc = await transaction.collection('users').doc(user._id).get()
        const row = doc.data || {}
        if (memberUntilMs(row) > 0) {
          user = Object.assign({}, user, row)
          return
        }
        if (row.saveSpentPending) {
          user = Object.assign({}, user, row, { saveSpentPending: true, saveSpentAt: spentAt })
          await transaction.collection('users').doc(user._id).update({
            data: { saveSpentAt: spentAt }
          })
          return
        }
        if ((row.points || 0) < 1) throw new Error('积分不够')
        user = Object.assign({}, user, row, {
          points: (Number(row.points) || 0) - 1,
          saveSpentPending: true,
          saveSpentAt: spentAt
        })
        await transaction.collection('users').doc(user._id).update({
          data: {
            points: _.inc(-1),
            saveSpentPending: true,
            saveSpentAt: spentAt
          }
        })
      })
    } catch (e) {
      return fail((e && e.message) || '积分不够')
    }
    const payload = await payloadOf(user, openid)
    if (!payload.member && user.saveSpentPending) payload.saveSpent = true
    return ok(payload)
  }

  async function confirmSavePoint(openid) {
    const user = await ensureInviteUser(openid)
    let next = user
    await db.runTransaction(async (transaction) => {
      const doc = await transaction.collection('users').doc(user._id).get()
      const row = doc.data || {}
      if (row.saveSpentPending) {
        await transaction.collection('users').doc(user._id).update({
          data: { saveSpentPending: false, saveSpentAt: 0 }
        })
      }
      next = Object.assign({}, user, row, { saveSpentPending: false, saveSpentAt: 0 })
    })
    return ok(await payloadOf(next, openid))
  }

  async function refundSavePoint(openid) {
    const user = await ensureInviteUser(openid)
    if (memberUntilMs(user) > 0) return ok(await payloadOf(user, openid))
    let next = user
    try {
      await db.runTransaction(async (transaction) => {
        const doc = await transaction.collection('users').doc(user._id).get()
        const row = doc.data || {}
        if (memberUntilMs(row) > 0) {
          next = Object.assign({}, user, row)
          return
        }
        if (!row.saveSpentPending) throw new Error('没有可退回的积分')
        next = Object.assign({}, user, row, {
          points: (Number(row.points) || 0) + 1,
          saveSpentPending: false
        })
        await transaction.collection('users').doc(user._id).update({
          data: { points: _.inc(1), saveSpentPending: false, saveSpentAt: 0 }
        })
      })
    } catch (e) {
      return fail((e && e.message) || '积分退回失败')
    }
    return ok(await payloadOf(next, openid))
  }

  async function migrateLegacyCredits(event, openid) {
    const n = Math.max(0, Math.min(LEGACY_CREDITS_CAP, Math.floor(Number(event.count) || 0)))
    const user = await ensureInviteUser(openid)
    if (!user.legacyCreditsMigrated) {
      try {
        await db.runTransaction(async (transaction) => {
          const doc = await transaction.collection('users').doc(user._id).get()
          const row = doc.data || {}
          if (row.legacyCreditsMigrated) return
          const patch = { legacyCreditsMigrated: true }
          if (n > 0) patch.points = _.inc(n)
          await transaction.collection('users').doc(user._id).update({ data: patch })
        })
      } catch (e) {
        return fail((e && e.message) || '次数并入失败')
      }
    }
    const next = await findUser(openid)
    return ok(await payloadOf(next || user, openid))
  }

  async function retentionMaxFor(openid) {
    const user = await ensureInviteUser(openid)
    return viewOf(user).retentionMax
  }

  function makeOrderId() {
    return 'LK' + Date.now().toString(36).toUpperCase() + CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]
  }

  async function redeemMall(event, openid) {
    const goods = (await readGoods()).find((item) => item.id === event.goodsId && item.enabled)
    if (!goods) return fail('商品不存在')
    const self = await rememberAdmin(await ensureInviteUser(openid), openid)
    const admin = isAdminUser(self, openid)
    const review = inReview() && goods.kind !== 'contact'
    if (!review && !admin && (self.points || 0) < goods.cost) return fail('积分不够')
    const order = goods.kind === 'contact'
      ? {
          id: makeOrderId(),
          goodsId: goods.id,
          title: goods.title,
          cost: goods.cost,
          status: 'pending',
          createdAt: Date.now()
        }
      : null
    try {
      await db.runTransaction(async (transaction) => {
        const doc = await transaction.collection('users').doc(self._id).get()
        const row = doc.data || {}
        if (!review && !admin && (row.points || 0) < goods.cost) throw new Error('积分不够')
        const patch = {}
        if (!review && !admin) patch.points = _.inc(-goods.cost)
        if (goods.days) {
          const base = Math.max(Date.now(), Number(row.memberUntil) || 0)
          patch.memberUntil = base + goods.days * DAY_MS
        }
        if (order) {
          const prev = Array.isArray(row.mallOrders) ? row.mallOrders : []
          patch.mallOrders = prev.slice(-19).concat([order])
        }
        await transaction.collection('users').doc(self._id).update({ data: patch })
      })
    } catch (e) {
      return fail((e && e.message) || '兑换失败，请重试')
    }
    if (order) {
      try {
        await ensureCollection('mall_orders')
        await db.collection('mall_orders').add({
          data: {
            owner: openid,
            _openid: openid,
            orderId: order.id,
            goodsId: order.goodsId,
            title: order.title,
            cost: order.cost,
            status: 'pending',
            createdAt: db.serverDate()
          }
        })
      } catch (e) {}
    }
    const next = await findUser(openid)
    try {
      if (goods._id) {
        dropGoodsCache()
        await db.collection('mall_goods').doc(goods._id).update({ data: { redeemCount: _.inc(1) } })
      }
    } catch (e) {}
    const payload = await payloadOf(next || self, openid)
    if (order) {
      payload.redeemed = {
        id: order.id,
        goodsId: order.goodsId,
        title: order.title,
        cost: order.cost,
        kind: 'contact'
      }
    }
    return ok(payload)
  }

  async function recordMallRedeem(event, openid) {
    const goods = (await readGoods()).find((item) => item.id === event.goodsId && item.enabled && item.kind === 'contact')
    if (!goods) return fail('商品不存在')
    const self = await rememberAdmin(await ensureInviteUser(openid), openid)
    const admin = isAdminUser(self, openid)
    if (!admin && (self.points || 0) < goods.cost) return fail('积分不够')
    let next = self
    try {
      await db.runTransaction(async (transaction) => {
        const doc = await transaction.collection('users').doc(self._id).get()
        const row = doc.data || {}
        if (!admin && (row.points || 0) < goods.cost) throw new Error('积分不够')
        next = Object.assign({}, self, row, admin ? row : {
          points: (Number(row.points) || 0) - goods.cost
        })
        const update = {}
        if (!admin) update.points = _.inc(-goods.cost)
        if (Object.keys(update).length) {
          await transaction.collection('users').doc(self._id).update({ data: update })
        }
        if (goods._id) {
          await transaction.collection('mall_goods').doc(goods._id).update({
            data: { redeemCount: _.inc(1) }
          })
        }
      })
    } catch (e) {
      return fail((e && e.message) || '兑换失败，请重试')
    }
    dropGoodsCache()
    return ok(await payloadOf(next, openid))
  }

  async function listMallGoods(openid) {
    const gate = await requireAdmin(openid)
    if (gate.error) return gate.error
    return ok({ goods: sortedGoods(await readGoods()) })
  }

  async function saveMallGood(event, openid) {
    const gate = await requireAdmin(openid)
    if (gate.error) return gate.error
    const raw = event.goods || {}
    const title = String(raw.title || '').trim().slice(0, 20)
    if (!title) return fail('请填写名称')
    const kind = raw.kind === 'contact' ? 'contact' : ''
    const days = kind === 'contact' ? 0 : Math.round(Number(raw.days) || 0)
    const cost = Math.round(Number(raw.cost) || 0)
    if (cost < 1 || cost > 100000) return fail('积分需要在 1 到 100000 之间')
    if (!kind && (days < 1 || days > 3650)) return fail('会员天数需要在 1 到 3650 之间')
    const detail = String(raw.detail || '').trim().slice(0, 80)
    const contactMessage = String(raw.contactMessage || '').trim().slice(0, 40)
    if (kind === 'contact' && !contactMessage) return fail('请填写发给客服的话')
    const sort = Math.round(Number(raw.sort) || 0)
    const enabled = raw.enabled !== false
    dropGoodsCache()
    await ensureGoods()
    const data = { title, kind, days, cost, detail, contactMessage, sort, enabled }
    const id = String(raw._id || '')
    if (id) {
      let row = null
      try {
        const existing = await db.collection('mall_goods').doc(id).get()
        row = existing && existing.data
      } catch (e) {
        row = null
      }
      if (!row) return fail('商品不存在')
      data.goodsId = row.goodsId
      await db.collection('mall_goods').doc(id).update({ data })
    } else {
      data.goodsId = 'g' + Date.now().toString(36)
      data.redeemCount = 0
      await db.collection('mall_goods').add({ data })
    }
    return ok({ goods: sortedGoods(await readGoods()) })
  }

  async function removeMallGood(event, openid) {
    const gate = await requireAdmin(openid)
    if (gate.error) return gate.error
    const id = String(event.id || '')
    if (!id) return fail('商品不存在')
    dropGoodsCache()
    await ensureGoods()
    try {
      await db.collection('mall_goods').doc(id).remove()
    } catch (e) {
      return fail('商品不存在')
    }
    return ok({ goods: sortedGoods(await readGoods()) })
  }

  let noticesReady = null
  function ensureNotices() {
    if (!noticesReady) {
      noticesReady = ensureCollection('announcements').catch((e) => {
        noticesReady = null
        throw e
      })
    }
    return noticesReady
  }

  function noticeImage(value) {
    const image = String(value || '').trim()
    if (!image) return ''
    if (image.indexOf('cloud://') !== 0 || image.indexOf('/notices/') < 0 || image.length > 300) return null
    return image
  }

  function noticeOf(doc) {
    const image = noticeImage(doc.image)
    return {
      _id: doc._id,
      id: doc._id,
      title: String(doc.title || ''),
      body: String(doc.body || ''),
      image: image || '',
      published: doc.published === true,
      updatedAt: Number(doc.updatedAt) || 0
    }
  }

  async function readNotices() {
    await ensureNotices()
    const res = await db.collection('announcements').limit(50).get()
    return (res.data || [])
      .map(noticeOf)
      .sort((a, b) => b.updatedAt - a.updatedAt || String(b.id).localeCompare(String(a.id)))
  }

  async function getAnnouncement() {
    const rows = await readNotices()
    return ok({
      notices: rows
        .filter((item) => item.published && item.title && (item.body || item.image))
        .map((item) => ({ id: item.id, title: item.title, body: item.body, image: item.image }))
    })
  }

  async function listAnnouncements(openid) {
    const gate = await requireAdmin(openid)
    if (gate.error) return gate.error
    return ok({ notices: await readNotices() })
  }

  async function saveAnnouncement(event, openid) {
    const gate = await requireAdmin(openid)
    if (gate.error) return gate.error
    const raw = event.notice || {}
    const title = String(raw.title || '').trim().slice(0, 40)
    const body = String(raw.body || '').trim().slice(0, 800)
    const published = raw.published === true
    const image = noticeImage(raw.image)
    if (image === null) return fail('图片无效')
    if (!title) return fail('请填写标题')
    if (published && !body && !image) return fail('发布前请填写内容或上传图片')
    if (secCheck) await secCheck.checkTexts(openid, [title, body])
    await ensureNotices()
    const data = { title, body, image, published, updatedAt: Date.now() }
    const id = String(raw._id || '')
    let previous = ''
    if (id) {
      let row = null
      try {
        const existing = await db.collection('announcements').doc(id).get()
        row = existing && existing.data
      } catch (e) {
        row = null
      }
      if (!row) return fail('公告不存在')
      previous = noticeImage(row.image) || ''
      if (image && image !== previous && secCheck && downloadCloudBuffer) {
        await secCheck.checkImageFileID(image, downloadCloudBuffer)
      }
      await db.collection('announcements').doc(id).update({ data })
    } else {
      if (image && secCheck && downloadCloudBuffer) {
        await secCheck.checkImageFileID(image, downloadCloudBuffer)
      }
      data.createdAt = Date.now()
      await db.collection('announcements').add({ data })
    }
    if (previous && previous !== image && deleteCloudFiles) await deleteCloudFiles([previous])
    return ok({ notices: await readNotices() })
  }

  async function removeAnnouncement(event, openid) {
    const gate = await requireAdmin(openid)
    if (gate.error) return gate.error
    const id = String(event.id || '')
    if (!id) return fail('公告不存在')
    await ensureNotices()
    let previous = ''
    try {
      const existing = await db.collection('announcements').doc(id).get()
      previous = noticeImage(existing && existing.data && existing.data.image) || ''
      await db.collection('announcements').doc(id).remove()
    } catch (e) {
      return fail('公告不存在')
    }
    if (previous && deleteCloudFiles) await deleteCloudFiles([previous])
    return ok({ notices: await readNotices() })
  }

  let suggestionsReady = null
  function ensureSuggestions() {
    if (!suggestionsReady) {
      suggestionsReady = ensureCollection('suggestions').catch((e) => {
        suggestionsReady = null
        throw e
      })
    }
    return suggestionsReady
  }

  function authorLabel(nickname, openid) {
    const name = String(nickname || '').trim()
    const tail = String(openid || '').slice(-4)
    if (!name || name === '微信用户' || name === '拼豆玩家') return tail ? '用户 ' + tail : '微信用户'
    return name
  }

  function suggestionOf(doc, openid, withAuthor) {
    const owner = doc.owner || doc._openid || ''
    return {
      id: doc._id,
      content: String(doc.content || ''),
      createdAt: Number(doc.createdAt) || 0,
      author: withAuthor ? authorLabel(doc.nickname, owner) : '',
      mine: owner === openid
    }
  }

  async function submitSuggestion(event, openid) {
    await ensureInviteUser(openid)
    const content = String(event.content || '').trim().slice(0, 400)
    if (content.length < 2) return fail('再写具体一点')
    if (secCheck) await secCheck.checkTexts(openid, [content])
    await ensureSuggestions()
    const createdAt = Date.now()
    await db.collection('suggestions').add({
      data: {
        owner: openid,
        _openid: openid,
        nickname: '',
        content,
        createdAt
      }
    })
    return ok(suggestionOf({ _id: '', owner: openid, nickname: '', content, createdAt }, openid, false))
  }

  async function listSuggestions(event, openid) {
    const scope = event.scope === 'all' ? 'all' : 'mine'
    if (scope === 'all') {
      const gate = await requireAdmin(openid)
      if (gate.error) return gate.error
    }
    await ensureSuggestions()
    const query = scope === 'all'
      ? db.collection('suggestions')
      : db.collection('suggestions').where({ owner: openid })
    const res = await query.limit(80).get()
    const suggestions = (res.data || [])
      .map((doc) => suggestionOf(doc, openid, scope === 'all'))
      .sort((a, b) => b.createdAt - a.createdAt)
    return ok({ scope, suggestions })
  }

  return {
    getInvite,
    redeemInvite,
    regenerateInvite,
    assertActivated,
    retentionMaxFor,
    redeemMall,
    recordMallRedeem,
    grantSavePoint,
    checkIn,
    spendSavePoint,
    confirmSavePoint,
    refundSavePoint,
    migrateLegacyCredits,
    listMallGoods,
    saveMallGood,
    removeMallGood,
    getAnnouncement,
    listAnnouncements,
    saveAnnouncement,
    removeAnnouncement,
    submitSuggestion,
    listSuggestions,
    runWithReview
  }
}

module.exports = {
  createInviteApi,
  runWithReview,
  INVITE_POINTS
}
