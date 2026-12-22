// node scripts/bench/global-layout.test.js
const assert = require('node:assert/strict')
const { optimizeAcrossScales } = require('../../functions/memes/fuseBeadLocal/globalLayout')

// 近处可选色相同，区块可以跟随更大的明暗趋势；只有一格能换时避免掉成孤点。
function fixture(distantTone, single = false) {
  const w = 12, h = 8, k = 2
  const palette = [{ L: 48, a: 10, b: 10 }, { L: 52, a: 10, b: 10 }]
  const n = w * h
  const swappable = i => single ? i === 0 : i % w < 3 && i / w < 3
  const source = Array.from({ length: n }, (_, i) => ({
    L: swappable(i) ? 50 : distantTone,
    a: 10, b: 10
  }))
  const labels = new Int32Array(n)
  const rows = Int32Array.from(labels, (_, i) => i)
  const candidates = Array.from(labels, (_, i) => swappable(i) ? [0, 1] : [0])
  const unary = Float32Array.from({ length: n * k }, (_, i) => i % k ? 0.1 : 0)
  const edges = {
    right: new Float32Array(n),
    down: new Float32Array(n),
    rightDe: new Float32Array(n).fill(5),
    downDe: new Float32Array(n).fill(5)
  }
  optimizeAcrossScales({ source, labels, rows, candidates, unary, w, h, palette, edges, edgeCost: () => 0 })
  return labels
}

assert.equal(fixture(57)[0], 1, '较远区域有相同方向的色差时，应共同补足大尺度明暗')
assert.equal(fixture(44)[0], 0, '局部相同、整体明暗不同，可以得到不同色号')
assert.equal(fixture(57, true)[0], 0, '为了补足整体明暗也不能新增孤立色号')

console.log('global layout: identical local detail can follow different large-scale tones')
