module.exports = {
  /** 拼豆下游 HTTPS 根地址 */
  FUSE_BEAD_ORIGIN: 'https://your-fuse-bead-api.example',
  /** 按 IP 访问时设置的 Host 头，域名访问可留空 */
  FUSE_BEAD_HOST: '',
  FUSE_BEAD_API_TOKEN: '你的_API_TOKEN',
  /** 与小程序 config/env.js adminOpenids 相同 */
  ADMIN_OPENIDS: [],
  /** 访问 IP 时默认跳过证书域名校验；也可显式 true */
  FUSE_BEAD_TLS_INSECURE: true,
  /** false=入队（与 curl sync:false 一致）；true=同步阻塞 */
  FUSE_BEAD_USE_SYNC: false,
  /** remote=下游拼豆 API；local=云函数 fuseBeadPy（Python，无需 Token） */
  FUSE_BEAD_ENGINE: 'remote'
}
