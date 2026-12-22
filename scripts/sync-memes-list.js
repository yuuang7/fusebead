#!/usr/bin/env node
/**
 * 将 memes 侧列表相关文件同步到 memesList 部署包（微信云函数不能引用上级目录）。
 * 改 listShared / galleryShared / polyfills 后执行：node scripts/sync-memes-list.js
 */
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const files = [
  ['functions/memes/listShared.js', 'functions/memesList/listShared.js'],
  ['functions/memes/galleryShared.js', 'functions/memesList/galleryShared.js'],
  ['functions/memes/polyfills.js', 'functions/memesList/polyfills.js']
]

files.forEach(([fromRel, toRel]) => {
  const from = path.join(root, fromRel)
  const to = path.join(root, toRel)
  fs.copyFileSync(from, to)
  console.log('sync', fromRel, '->', toRel)
})