const https = require('https')
const http = require('http')
const { URL } = require('url')

const API = '/api/v1/instruments/fuse-bead'
const DEFAULT_ORIGIN = ''
const DEFAULT_HOST = ''
const DEFAULT_TASK_TTL_SEC = 300
const DEFAULT_OUTPUT_TTL_SEC = 300
const META_TTL_CACHE_MS = 60000

let upstreamTtlCache = null
let upstreamTtlCacheAt = 0

function readSecrets() {
  try {
    return require('./secrets')
  } catch (e) {
    return {}
  }
}

function isIpv4Host(hostname) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname || '')
}

function readOrigin() {
  const secrets = readSecrets()
  return (process.env.FUSE_BEAD_ORIGIN || secrets.FUSE_BEAD_ORIGIN || DEFAULT_ORIGIN).replace(/\/$/, '')
}

function readHostHeader(originUrl) {
  const secrets = readSecrets()
  const fromEnv = process.env.FUSE_BEAD_HOST || secrets.FUSE_BEAD_HOST
  if (fromEnv) return String(fromEnv).trim()
  try {
    const host = new URL(originUrl).hostname
    if (isIpv4Host(host)) return DEFAULT_HOST
  } catch (e) {}
  return ''
}

function tlsInsecure(hostname) {
  const secrets = readSecrets()
  const env = process.env.FUSE_BEAD_TLS_INSECURE
  if (env === '1' || String(env).toLowerCase() === 'true') return true
  if (secrets.FUSE_BEAD_TLS_INSECURE === true) return true
  if (isIpv4Host(hostname)) return true
  return false
}

function loadConfig() {
  const secrets = readSecrets()
  const origin = readOrigin()
  const token = process.env.FUSE_BEAD_API_TOKEN || secrets.FUSE_BEAD_API_TOKEN || ''
  if (!token) {
    throw new Error(
      '未配置拼豆 API Token：在 functions/memes/secrets.js 填写 FUSE_BEAD_API_TOKEN，或在云开发控制台为 memes 配置同名环境变量'
    )
  }
  const url = new URL(origin)
  return {
    origin,
    token,
    hostname: url.hostname,
    port: url.port || (url.protocol === 'https:' ? 443 : 80),
    https: url.protocol === 'https:',
    hostHeader: readHostHeader(origin),
    tlsInsecure: tlsInsecure(url.hostname)
  }
}

function publicInfo() {
  const origin = readOrigin()
  let hostname = ''
  try {
    hostname = new URL(origin).hostname
  } catch (e) {}
  const hostHeader = readHostHeader(origin)
  return {
    origin,
    host_header: hostHeader || '(同 URL 域名)',
    tls_insecure: tlsInsecure(hostname),
    api_base: origin + API,
    meta_path: API + '/meta',
    convert_path: API + '/convert/json',
    tasks_path: API + '/tasks/{task_id}'
  }
}

function stripJsonObjectKey(text, key) {
  const needle = '"' + key + '"'
  const start = text.indexOf(needle)
  if (start < 0) return text
  const brace = text.indexOf('{', start + needle.length)
  if (brace < 0) return text
  let depth = 0
  let inStr = false
  let esc = false
  for (let j = brace; j < text.length; j++) {
    const c = text[j]
    if (inStr) {
      if (esc) {
        esc = false
        continue
      }
      if (c === '\\') {
        esc = true
        continue
      }
      if (c === '"') inStr = false
      continue
    }
    if (c === '"') {
      inStr = true
      continue
    }
    if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) {
        return text.slice(0, start) + '"' + key + '":{}' + text.slice(j + 1)
      }
    }
  }
  return text
}

function extractJsonStringField(text, parentKey, fieldKey) {
  const parentAt = text.indexOf('"' + parentKey + '"')
  if (parentAt < 0) return ''
  const fieldAt = text.indexOf('"' + fieldKey + '"', parentAt)
  if (fieldAt < 0) return ''
  let i = text.indexOf(':', fieldAt + fieldKey.length + 2)
  if (i < 0) return ''
  i++
  while (i < text.length && /\s/.test(text[i])) i++
  if (text[i] !== '"') return ''
  i++
  let out = ''
  let esc = false
  for (; i < text.length; i++) {
    const c = text[i]
    if (esc) {
      out += c
      esc = false
      continue
    }
    if (c === '\\') {
      esc = true
      continue
    }
    if (c === '"') break
    out += c
  }
  return out
}

function extractBase64Field(text, field) {
  return extractJsonStringField(text, 'images_base64', field)
}

function isCompletePng(buf) {
  if (!buf || buf.length < 32) return false
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return false
  const end = buf.length - 8
  for (let i = Math.max(0, end - 24); i <= end; i++) {
    if (buf[i] === 0x49 && buf[i + 1] === 0x45 && buf[i + 2] === 0x4e && buf[i + 3] === 0x44) {
      return true
    }
  }
  return false
}

function sanitizePngBuffer(buf) {
  if (!buf || !buf.length) return null
  return isCompletePng(buf) ? buf : null
}

function parseTaskJson(text) {
  if (!text) return null
  let data
  try {
    data = JSON.parse(text.length > 250000 ? stripJsonObjectKey(text, 'images_base64') : text)
  } catch (e) {
    throw new Error('拼豆接口返回非 JSON：' + text.slice(0, 200))
  }
  return unwrap(data)
}

async function readTtls() {
  if (upstreamTtlCache && Date.now() - upstreamTtlCacheAt < META_TTL_CACHE_MS) {
    return upstreamTtlCache
  }
  let taskSec = DEFAULT_TASK_TTL_SEC
  let outputSec = DEFAULT_OUTPUT_TTL_SEC
  try {
    const meta = await fetchMeta()
    if (meta && meta.task_ttl_sec != null) taskSec = Math.max(30, Number(meta.task_ttl_sec) || DEFAULT_TASK_TTL_SEC)
    if (meta && meta.output_ttl_sec != null) outputSec = Math.max(30, Number(meta.output_ttl_sec) || DEFAULT_OUTPUT_TTL_SEC)
  } catch (e) {
    console.warn('[fuse-bead] readTtls fallback defaults', e && e.message)
  }
  upstreamTtlCache = { task_ttl_sec: taskSec, output_ttl_sec: outputSec }
  upstreamTtlCacheAt = Date.now()
  return upstreamTtlCache
}

function requestJson(method, path, body, timeoutMs) {
  return requestRaw(method, path, body, timeoutMs).then((out) => {
    if (out.statusCode >= 400) {
      let data = null
      try {
        data = out.text ? JSON.parse(out.text) : null
      } catch (e) {}
      const detail = (data && (data.detail || data.message || data.error)) || out.text.slice(0, 200)
      throw new Error(String(detail || '拼豆接口错误 HTTP ' + out.statusCode))
    }
    if (!out.text) return null
    try {
      return JSON.parse(out.text)
    } catch (e) {
      throw new Error('拼豆接口返回非 JSON：' + out.text.slice(0, 200))
    }
  })
}

function requestRaw(method, path, body, timeoutMs) {
  let cfg
  try {
    cfg = loadConfig()
  } catch (e) {
    return Promise.reject(e)
  }
  const url = new URL(cfg.origin + path)
  const lib = cfg.https ? https : http
  const payload = body == null ? null : Buffer.from(JSON.stringify(body))
  const headers = {
    Authorization: 'Bearer ' + cfg.token,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'Content-Length': payload ? payload.length : 0
  }
  if (cfg.hostHeader) headers.Host = cfg.hostHeader

  const requestOptions = {
    hostname: cfg.hostname,
    port: cfg.port,
    path: url.pathname + url.search,
    method,
    headers,
    timeout: timeoutMs || 120000
  }
  if (cfg.https && cfg.tlsInsecure) {
    requestOptions.agent = new https.Agent({ rejectUnauthorized: false })
  }

  console.log(
    '[fuse-bead]',
    method,
    cfg.origin + path,
    cfg.hostHeader ? 'Host=' + cfg.hostHeader : '',
    cfg.tlsInsecure ? 'tls-insecure' : ''
  )

  return new Promise((resolve, reject) => {
    const req = lib.request(requestOptions, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          text: Buffer.concat(chunks).toString('utf8')
        })
      })
    })
    req.on('error', reject)
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('拼豆接口请求超时'))
    })
    if (payload) req.write(payload)
    req.end()
  })
}

async function fetchMeta() {
  return requestJson('GET', API + '/meta', null, 30000)
}

async function convertJson(params, timeoutMs) {
  return requestJson('POST', API + '/convert/json', params, timeoutMs || 120000)
}

function unwrap(data) {
  if (data && data.data && typeof data.data === 'object' && (data.data.status || data.data.result || data.data.task_id)) {
    return data.data
  }
  return data
}

function peekJsonString(text, field) {
  const m = String(text || '').match(new RegExp('"' + field + '"\\s*:\\s*"([^"]*)"'))
  return m ? m[1] : ''
}

function peekJsonInt(text, field) {
  const m = String(text || '').match(new RegExp('"' + field + '"\\s*:\\s*(\\d+)'))
  return m ? Number(m[1]) : 0
}

/** 只读响应前段拿到 status，避免每次轮询下载数 MB 的 images_base64 */
async function probeTask(taskId) {
  const cfg = loadConfig()
  const url = new URL(cfg.origin + API + '/tasks/' + encodeURIComponent(taskId))
  const lib = cfg.https ? https : http
  const headers = {
    Authorization: 'Bearer ' + cfg.token,
    Accept: 'application/json'
  }
  if (cfg.hostHeader) headers.Host = cfg.hostHeader
  const requestOptions = {
    hostname: cfg.hostname,
    port: cfg.port,
    path: url.pathname + url.search,
    method: 'GET',
    headers,
    timeout: 45000
  }
  if (cfg.https && cfg.tlsInsecure) {
    requestOptions.agent = new https.Agent({ rejectUnauthorized: false })
  }
  console.log('[fuse-bead] probe', cfg.origin + API + '/tasks/' + encodeURIComponent(taskId))

  return new Promise((resolve, reject) => {
    let text = ''
    let settled = false
    const finish = (payload) => {
      if (settled) return
      settled = true
      resolve(payload)
    }
    const fail = (err) => {
      if (settled) return
      settled = true
      reject(err)
    }
    const req = lib.request(requestOptions, (res) => {
      if (res.statusCode >= 400) {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8')
          let detail = body.slice(0, 200)
          try {
            const j = JSON.parse(body)
            detail = (j.detail || j.message || j.error || detail) + ''
          } catch (e) {}
          fail(new Error(detail || '拼豆接口错误 HTTP ' + res.statusCode))
        })
        return
      }
      res.on('data', (c) => {
        if (settled) return
        text += c.toString('utf8')
        const status = peekJsonString(text, 'status').toLowerCase()
        if (!status) return
        const early =
          status === 'queued' ||
          status === 'processing' ||
          isTaskDone({ status }) ||
          isTaskFailed({ status }) ||
          isTaskCancelled({ status })
        if (!early) return
        req.destroy()
        finish({
          status,
          error: peekJsonString(text, 'error'),
          message: peekJsonString(text, 'message'),
          job_id: peekJsonString(text, 'job_id') || taskId,
          partial: text
        })
      })
      res.on('end', () => {
        if (settled) return
        const task = parseTaskJson(text)
        const result = (task && task.result) || {}
        finish({
          status: String((task && task.status) || '').toLowerCase(),
          error: (task && task.error) || '',
          message: (task && task.message) || (result && result.message) || '',
          job_id: result.job_id || taskId,
          partial: text,
          task
        })
      })
    })
    req.on('error', fail)
    req.on('timeout', () => {
      req.destroy()
      fail(new Error('拼豆任务探测超时'))
    })
    req.end()
  })
}

async function fetchTask(taskId) {
  const out = await requestRaw('GET', API + '/tasks/' + encodeURIComponent(taskId), null, 180000)
  if (out.statusCode >= 400) {
    let data = null
    try {
      data = out.text ? JSON.parse(out.text) : null
    } catch (e) {}
    const detail = (data && (data.detail || data.message || data.error)) || out.text.slice(0, 200)
    throw new Error(String(detail || '拼豆接口错误 HTTP ' + out.statusCode))
  }
  console.log('[fuse-bead] GET /tasks bytes=', (out.text && out.text.length) || 0)
  return parseTaskJson(out.text)
}

function requestBuffer(path, timeoutMs) {
  let cfg
  try {
    cfg = loadConfig()
  } catch (e) {
    return Promise.reject(e)
  }
  const url = new URL(cfg.origin + path)
  const lib = cfg.https ? https : http
  const headers = {
    Authorization: 'Bearer ' + cfg.token,
    Accept: 'image/png,application/octet-stream,*/*'
  }
  if (cfg.hostHeader) headers.Host = cfg.hostHeader
  const requestOptions = {
    hostname: cfg.hostname,
    port: cfg.port,
    path: url.pathname + url.search,
    method: 'GET',
    headers,
    timeout: timeoutMs || 60000
  }
  if (cfg.https && cfg.tlsInsecure) {
    requestOptions.agent = new https.Agent({ rejectUnauthorized: false })
  }
  console.log('[fuse-bead] GET file', cfg.origin + path)
  return new Promise((resolve, reject) => {
    const req = lib.request(requestOptions, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const buf = Buffer.concat(chunks)
        if (res.statusCode >= 400) {
          reject(new Error('下载拼豆文件失败 HTTP ' + res.statusCode))
          return
        }
        resolve(buf)
      })
    })
    req.on('error', reject)
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('下载拼豆文件超时'))
    })
    req.end()
  })
}

async function downloadFile(jobId, filename, timeoutMs) {
  return requestBuffer(API + '/files/' + encodeURIComponent(jobId) + '/' + filename, timeoutMs || 120000)
}

function toApiPath(urlOrPath) {
  if (!urlOrPath) return ''
  const s = String(urlOrPath)
  const idx = s.indexOf('/api/v1/')
  if (idx >= 0) return s.slice(idx)
  if (s.charAt(0) === '/') return s
  return ''
}

async function downloadByUrl(urlOrPath) {
  const path = toApiPath(urlOrPath)
  if (!path) return null
  return requestBuffer(path, 120000)
}

function decodePngBase64(raw) {
  if (!raw) return null
  let s = String(raw).trim()
  const comma = s.indexOf('base64,')
  if (comma >= 0) s = s.slice(comma + 7)
  s = s.replace(/\s+/g, '')
  const buf = Buffer.from(s, 'base64')
  return sanitizePngBuffer(buf)
}

function extractConvertResult(task) {
  if (!task || typeof task !== 'object') return null
  let result = task.result
  if (typeof result === 'string') {
    try {
      result = JSON.parse(result)
    } catch (e) {
      result = null
    }
  }
  if (result && typeof result === 'object') return result
  if (task.images_base64 || task.job_id || task.sheet_url) return task
  return null
}

function isTaskDone(task) {
  const s = String((task && task.status) || '').toLowerCase()
  return s === 'done' || s === 'success' || s === 'succeeded' || s === 'completed' || s === 'ok'
}

function isTaskFailed(task) {
  const s = String((task && task.status) || '').toLowerCase()
  return s === 'failed' || s === 'error' || s === 'fail'
}

function isTaskCancelled(task) {
  const s = String((task && task.status) || '').toLowerCase()
  return s === 'cancelled' || s === 'canceled'
}

function resultFileJobId(result, taskId) {
  const id = (result && result.job_id) || taskId || ''
  return String(id).trim()
}

/** 从 result 的 *_url 字段下载 PNG（下游不再内嵌 images_base64） */
async function downloadResultPng(result, baseName, taskId) {
  if (!result || typeof result !== 'object') return null
  const stem = String(baseName || 'sheet').replace(/\.png$/i, '')
  const urlKeys = [stem + '_url', stem + 'Url']
  for (let i = 0; i < urlKeys.length; i++) {
    const rel = result[urlKeys[i]]
    if (!rel) continue
    try {
      const buf = sanitizePngBuffer(await downloadByUrl(rel))
      if (buf) return buf
    } catch (e) {
      console.warn('[fuse-bead] downloadResultPng url', urlKeys[i], e && e.message)
    }
  }
  const jobId = resultFileJobId(result, taskId)
  if (jobId) {
    try {
      const buf = sanitizePngBuffer(await downloadFile(jobId, stem + '.png', 120000))
      if (buf) return buf
    } catch (e) {
      console.warn('[fuse-bead] downloadResultPng file', jobId, stem, e && e.message)
    }
  }
  return null
}

function peekPngDimensions(buf) {
  if (!buf || buf.length < 24) return null
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null
  const width = buf.readUInt32BE(16)
  const height = buf.readUInt32BE(20)
  if (!width || !height || width > 16384 || height > 16384) return null
  return { width, height }
}

module.exports = {
  loadConfig,
  publicInfo,
  fetchMeta,
  readTtls,
  convertJson,
  fetchTask,
  probeTask,
  peekJsonString,
  peekJsonInt,
  downloadFile,
  downloadByUrl,
  decodePngBase64,
  isCompletePng,
  sanitizePngBuffer,
  peekPngDimensions,
  extractConvertResult,
  isTaskDone,
  isTaskFailed,
  isTaskCancelled,
  resultFileJobId,
  downloadResultPng
}
