/** 算图引擎由服务端常量决定，忽略客户端 bead_engine。改这里即可：local | remote */
const BEAD_ENGINE = 'local'

function readSecrets() {
  try {
    return require('./secrets')
  } catch (e) {
    return {}
  }
}

/** @returns {'local'|'remote'} */
function resolveBeadEngine() {
  const raw = BEAD_ENGINE || process.env.FUSE_BEAD_ENGINE || readSecrets().FUSE_BEAD_ENGINE || 'local'
  const s = String(raw).toLowerCase().trim()
  if (s === 'remote' || s === 'http' || s === 'upstream') return 'remote'
  return 'local'
}

function enginePublicInfo() {
  const engine = resolveBeadEngine()
  return {
    bead_engine: engine,
    bead_engine_local_available: true,
    bead_engine_local_runtime: 'fuseBeadLocal (Node JS)',
    bead_engine_switch: 'functions/memes/fuseBeadEngine.js 中 BEAD_ENGINE'
  }
}

module.exports = {
  resolveBeadEngine,
  enginePublicInfo
}
