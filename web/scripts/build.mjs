import esbuild from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const repoRoot = path.resolve(root, '..')
const outDir = path.join(repoRoot, 'docs')
const base = process.env.GITHUB_PAGES_BASE || '/w-memes/'
const buildId = (process.env.GITHUB_SHA || '').slice(0, 7) || Date.now().toString(36)
const webModules = path.join(root, 'node_modules')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

await esbuild.build({
  entryPoints: [path.join(root, 'src/main.js')],
  inject: [path.join(root, 'scripts/inject.js')],
  bundle: true,
  outfile: path.join(outDir, 'assets/app.js'),
  platform: 'browser',
  format: 'iife',
  target: ['es2020'],
  sourcemap: true,
  nodePaths: [webModules],
  alias: {
    buffer: path.join(webModules, 'buffer'),
    pngjs: path.join(webModules, 'pngjs'),
    'jpeg-js': path.join(webModules, 'jpeg-js'),
    zlib: path.join(webModules, 'browserify-zlib'),
    stream: path.join(webModules, 'stream-browserify'),
    util: path.join(webModules, 'util'),
    assert: path.join(webModules, 'assert'),
    events: path.join(webModules, 'events')
  },
  define: {
    'process.env.NODE_DEBUG': '""',
    global: 'globalThis'
  },
  loader: {
    '.json': 'json'
  },
  logLevel: 'info'
})

const css = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8')
fs.mkdirSync(path.join(outDir, 'assets'), { recursive: true })
fs.writeFileSync(path.join(outDir, 'assets/style.css'), css)
fs.writeFileSync(path.join(outDir, '.nojekyll'), '')
fs.writeFileSync(
  path.join(outDir, 'index.html'),
  `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="description" content="拼豆图纸生成器：图片转拼豆施工图，浏览器本地算图。" />
  <title>拼豆图纸吖 · 在线生成</title>
  <link rel="stylesheet" href="${base}assets/style.css" />
</head>
<body>
  <div id="app"></div>
  <script src="${base}assets/app.js?v=${buildId}" defer></script>
</body>
</html>`
)

console.log('Built GitHub Pages site →', outDir)