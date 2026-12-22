/**
 * 复制为同目录 env.js（env.js 已 gitignore，不会上传）后填写真实值。
 * 微信开发者工具也可在 project.private.config.json 覆盖 appid。
 */
const ENV = {
  appEnv: 'development',
  /** 云开发环境 ID，控制台「设置 - 环境 ID」 */
  cloudEnv: '',
  wechatAppId: '',
  wechatChannel: 'miniprogram',
  /** 积分商城管理员 openid；须与云函数 secrets.js / ADMIN_OPENIDS 环境变量一致 */
  adminOpenids: [],
  maxUploadMb: 10,
  beadEngine: 'local',
  jobRetentionMax: 50,
  pollIntervalMs: 1500,
  pollMaxIntervalMs: 5000,
  pollMaxAttempts: 128,
  jobWatchFallbackMs: 30000,
  jobWaitMaxMs: 360000,
  downloadConcurrency: 4,
  /** 流量主广告位 ID，未开通可留空 */
  rewardedVideoAdUnitId: '',
  interstitialAdUnitId: ''
}

ENV.isDev = ENV.appEnv !== 'production'
ENV.maxUploadBytes = ENV.maxUploadMb * 1024 * 1024

module.exports = ENV