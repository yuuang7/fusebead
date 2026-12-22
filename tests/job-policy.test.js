const assert = require('assert')
const policy = require('../functions/memes/jobPolicy')

assert.strictEqual(policy.canFinish('queued'), true)
assert.strictEqual(policy.canFinish('processing'), true)
assert.strictEqual(policy.canFinish('cancelled'), false)
assert.strictEqual(policy.canFinish('failed'), false)
assert.strictEqual(policy.canFinish('succeeded'), false)

assert.strictEqual(policy.ownsUpload({ owner: 'u1' }, 'u1'), true)
assert.strictEqual(policy.ownsUpload({ _openid: 'u1' }, 'u1'), true)
assert.strictEqual(policy.ownsUpload({ owner: 'u2' }, 'u1'), false)
assert.strictEqual(policy.ownsUpload({}, 'u1'), false)

assert.strictEqual(
  policy.pixnoteCloudPath('mard-221', 'kawaii', 'cloud-face', ''),
  'pixnote/mard-221/kawaii/cloud-face/default-tight.png'
)
assert.strictEqual(
  policy.pixnoteCloudPath('mard-221', 'kawaii', 'cloud-face', 'pink'),
  'pixnote/mard-221/kawaii/cloud-face/pink-tight.png'
)

assert.strictEqual(policy.localLockMs(300), 330000)

console.log('job-policy tests passed')
