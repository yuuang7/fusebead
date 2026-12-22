const storage = require('./storage')

function active() {
  return Date.now() < storage.getMemberUntil()
}

function remember(status) {
  const until = Number(status && status.memberUntil) || 0
  storage.setMemberUntil(status && status.member ? until : 0)
}

function untilText(ms) {
  const n = Number(ms) || 0
  if (!n) return ''
  const d = new Date(n)
  const p = (v) => (v < 10 ? '0' + v : '' + v)
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
}

module.exports = {
  active,
  remember,
  untilText
}
