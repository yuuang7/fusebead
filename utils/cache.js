/**
 * 只读接口的轻量缓存，用于降低云函数调用次数。
 *
 * - 单飞：同键并发只发出一个真实请求，其余复用同一个 Promise
 * - TTL：有效期内直接复用上次结果（瞬间返回，同时也不额外发请求）
 * - 失效：写操作必须显式调用 drop()，否则会读到过期数据
 *
 * 只用于读请求；轮询类（getJob）等必须拿最新状态的接口禁止使用。
 */
const store = {}
const inflight = {}

function memo(key, ttlMs, loader) {
  const hit = store[key]
  if (hit && Date.now() < hit.expiresAt) return Promise.resolve(hit.value)
  if (inflight[key]) return inflight[key]

  inflight[key] = Promise.resolve()
    .then(loader)
    .then(
      (value) => {
        store[key] = { value, expiresAt: Date.now() + ttlMs }
        delete inflight[key]
        return value
      },
      (err) => {
        delete inflight[key]
        throw err
      }
    )
  return inflight[key]
}

function drop(key) {
  delete inflight[key]
  delete store[key]
}

function dropPrefix(prefix) {
  Object.keys(store).forEach((key) => {
    if (key.indexOf(prefix) === 0) delete store[key]
  })
}

module.exports = {
  memo,
  drop,
  dropPrefix
}
