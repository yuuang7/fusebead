function srgbToLinearExact(c) {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

// 输入多为 Lanczos 后的浮点值；4096 级线性插值误差 < 1e-6，远低于 ΔE 精度
const LIN_STEPS = 4095
const LIN_SCALE = LIN_STEPS / 255
const LIN_LUT = new Float64Array(LIN_STEPS + 2)
for (let i = 0; i <= LIN_STEPS; i++) LIN_LUT[i] = srgbToLinearExact(i / LIN_SCALE)
LIN_LUT[LIN_STEPS + 1] = LIN_LUT[LIN_STEPS]

function srgbToLinear(c) {
  if (!(c >= 0 && c <= 255)) return srgbToLinearExact(c)
  const t = c * LIN_SCALE
  const i = t | 0
  const f = t - i
  return LIN_LUT[i] + (LIN_LUT[i + 1] - LIN_LUT[i]) * f
}

function labF(t) {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116
}

function linearToSrgb(c) {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
  return Math.max(0, Math.min(255, Math.round(v * 255)))
}

function rgbToLab(r, g, b) {
  const R = srgbToLinear(r)
  const G = srgbToLinear(g)
  const B = srgbToLinear(b)
  let x = R * 0.4124564 + G * 0.3575761 + B * 0.1804375
  let y = R * 0.2126729 + G * 0.7151522 + B * 0.072175
  let z = R * 0.0193339 + G * 0.119192 + B * 0.9503041
  x /= 0.95047
  y /= 1.0
  z /= 1.08883
  const fx = labF(x)
  const fy = labF(y)
  const fz = labF(z)
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) }
}

function deltaE76(lab1, lab2) {
  const dL = lab1.L - lab2.L
  const da = lab1.a - lab2.a
  const db = lab1.b - lab2.b
  return Math.sqrt(dL * dL + da * da + db * db)
}

/** CIEDE2000 (Sharma et al.) */
function deltaE2000(lab1, lab2) {
  const L1 = lab1.L
  const a1 = lab1.a
  const b1 = lab1.b
  const L2 = lab2.L
  const a2 = lab2.a
  const b2 = lab2.b
  const C1 = Math.sqrt(a1 * a1 + b1 * b1)
  const C2 = Math.sqrt(a2 * a2 + b2 * b2)
  const Cab = (C1 + C2) / 2
  const G = 0.5 * (1 - Math.sqrt(Math.pow(Cab, 7) / (Math.pow(Cab, 7) + Math.pow(25, 7))))
  const a1p = (1 + G) * a1
  const a2p = (1 + G) * a2
  const C1p = Math.sqrt(a1p * a1p + b1 * b1)
  const C2p = Math.sqrt(a2p * a2p + b2 * b2)
  const h1p = Math.atan2(b1, a1p) * (180 / Math.PI)
  const h2p = Math.atan2(b2, a2p) * (180 / Math.PI)
  const dLp = L2 - L1
  const dCp = C2p - C1p
  let dhp = h2p - h1p
  if (dhp > 180) dhp -= 360
  if (dhp < -180) dhp += 360
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * Math.PI) / 360)
  const Lp = (L1 + L2) / 2
  const Cp = (C1p + C2p) / 2
  let hp = h1p + h2p
  if (Math.abs(h1p - h2p) > 180) hp += 360
  hp /= 2
  const T =
    1 -
    0.17 * Math.cos((hp - 30) * (Math.PI / 180)) +
    0.24 * Math.cos(2 * hp * (Math.PI / 180)) +
    0.32 * Math.cos((3 * hp + 6) * (Math.PI / 180)) -
    0.2 * Math.cos((4 * hp - 63) * (Math.PI / 180))
  const SL = 1 + (0.015 * Math.pow(Lp - 50, 2)) / Math.sqrt(20 + Math.pow(Lp - 50, 2))
  const SC = 1 + 0.045 * Cp
  const SH = 1 + 0.015 * Cp * T
  const dRo = 30 * Math.exp(-Math.pow((hp - 275) / 25, 2))
  const RC = 2 * Math.sqrt(Math.pow(Cp, 7) / (Math.pow(Cp, 7) + Math.pow(25, 7)))
  const RT = -RC * Math.sin(2 * dRo * (Math.PI / 180))
  const dE = Math.sqrt(
    Math.pow(dLp / SL, 2) + Math.pow(dCp / SC, 2) + Math.pow(dHp / SH, 2) + RT * (dCp / SC) * (dHp / SH)
  )
  return dE
}

function weightedRgb(lab1, lab2) {
  const dL = lab1.L - lab2.L
  const da = lab1.a - lab2.a
  const db = lab1.b - lab2.b
  return Math.sqrt(2 * dL * dL + da * da + db * db)
}

function deltaE(lab1, lab2, metric) {
  if (metric === 'lab76') return deltaE76(lab1, lab2)
  if (metric === 'weighted_rgb') return weightedRgb(lab1, lab2)
  return deltaE2000(lab1, lab2)
}

/** 线性光 0–1 → sRGB 0–255，保留小数，供格内平均后回写 */
function linearToSrgbFloat(c) {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
  return Math.max(0, Math.min(255, v * 255))
}

/** Lab → sRGB 0–255（对齐 fishes `lab_to_srgb`） */
function labToSrgb(lab) {
  const fy = (lab.L + 16) / 116
  const fx = fy + lab.a / 500
  const fz = fy - lab.b / 200
  const finv = (t) => (t > 0.206897 ? t * t * t : (t - 16 / 116) / 7.787)
  const x = finv(fx) * 0.95047
  const y = finv(fy)
  const z = finv(fz) * 1.08883
  const rl = x * 3.2404542 + y * -1.5371385 + z * -0.4985314
  const gl = x * -0.969266 + y * 1.8760108 + z * 0.041556
  const bl = x * 0.0556434 + y * -0.2040259 + z * 1.0572252
  return {
    r: linearToSrgb(Math.max(0, rl)),
    g: linearToSrgb(Math.max(0, gl)),
    b: linearToSrgb(Math.max(0, bl))
  }
}

module.exports = {
  rgbToLab,
  labToSrgb,
  deltaE,
  deltaE2000,
  linearToSrgb,
  linearToSrgbFloat,
  srgbToLinear
}
