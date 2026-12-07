#!/usr/bin/env node
/**
 * 星球表情（护盾环环心）本地单测
 *
 * 用 typescript 把 src/utils/shield-ring.ts 转成 CJS，喂一个记录调用的假 Canvas 2d 上下文，
 * 断言四态（thickening / stable / damaged / unknown）的星球配色、表情几何与文案。
 * 不依赖 devtools —— 表情是画出来的，wxml 断言抓不到。
 */
const fs = require('fs')
const path = require('path')
const ts = require('typescript')

const SRC = path.resolve(__dirname, '../src/utils/shield-ring.ts')
const W = 220
const H = 220
const DPR = 2
const CX = W / 2
const CY = H / 2

let pass = 0
let fail = 0

function check(label, cond, extra = '') {
  if (cond) {
    pass++
    console.log(`  ✓ ${label}${extra ? ' — ' + extra : ''}`)
  } else {
    fail++
    console.log(`  ✗ ${label}${extra ? ' — ' + extra : ''}`)
  }
}

/** 转译 shield-ring.ts 并取导出（不落盘，测试即用即弃） */
function loadModule() {
  const code = fs.readFileSync(SRC, 'utf8')
  const out = ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 },
  }).outputText
  const mod = { exports: {} }
  new Function('module', 'exports', out)(mod, mod.exports)
  return mod.exports
}

/** 假 Canvas 2d 上下文：记录每次绘制调用 + 当时的颜色 */
function makeCanvas() {
  const calls = []
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    lineCap: '',
    textAlign: '',
    textBaseline: '',
    font: '',
    scale() {},
    beginPath() {},
    arc(x, y, r, s, e) {
      calls.push({ op: 'arc', x, y, r, s, e })
    },
    moveTo(x, y) {
      calls.push({ op: 'moveTo', x, y })
    },
    quadraticCurveTo(cxp, cyp, x, y) {
      calls.push({ op: 'quad', cxp, cyp, x, y })
    },
    fill() {
      calls.push({ op: 'fill', color: ctx.fillStyle })
    },
    stroke() {
      calls.push({ op: 'stroke', color: ctx.strokeStyle })
    },
    fillText(text, x, y) {
      calls.push({ op: 'fillText', text, x, y })
    },
  }
  return { calls, canvas: { width: 0, height: 0, getContext: () => ctx } }
}

const SEGS = [
  { key: 'tear_film', pct: 60 },
  { key: 'eyelid', pct: 40 },
  { key: 'symptom', pct: 20 },
  { key: 'nerve', pct: 0 },
  { key: 'inflammation', pct: 100 },
]

/** 画一帧，返回便于断言的调用片段 */
function render(mod, state, value = 72) {
  const { calls, canvas } = makeCanvas()
  mod.drawShieldRing(canvas, W, H, DPR, SEGS, {
    value,
    label: mod.shieldCenterText(state),
    state,
  })
  return calls
}

const isWhite = (c) => /rgba\(255, 255, 255/.test(String(c))

/** 眼睛 = 半径 w*0.016 的实心圆点；口 = moveTo + quad + stroke */
function pickFace(calls) {
  const eyes = calls.filter((c) => c.op === 'arc' && Math.abs(c.r - W * 0.016) < 0.01)
  const quad = calls.find((c) => c.op === 'quad')
  const move = calls.find((c) => c.op === 'moveTo')
  const planet = calls.find((c) => c.op === 'fill')
  const valueText = calls.find((c) => c.op === 'fillText' && /^\d+$/.test(c.text))
  const labelText = calls.find((c) => c.op === 'fillText' && /[^\d—]/.test(c.text))
  return { eyes, quad, move, planet, valueText, labelText }
}

function main() {
  const mod = loadModule()

  console.log('\n[1] 导出与文案')
  ;['drawShieldRing', 'animateShieldRing', 'shieldStateText', 'shieldCenterText', 'shieldAdvice'].forEach(
    (name) => check(`导出 ${name}`, typeof mod[name] === 'function')
  )
  check('受损文案不用「受损」', !/受损/.test(mod.shieldStateText('damaged', -7)), mod.shieldStateText('damaged', -7))
  check('增厚文案带 delta', mod.shieldStateText('thickening', 5) === '护盾增厚 +5', mod.shieldStateText('thickening', 5))
  check('环心短词 4 字以内', ['thickening', 'stable', 'damaged', 'unknown'].every(
    (s) => [...mod.shieldCenterText(s)].length <= 4
  ), ['thickening', 'stable', 'damaged', 'unknown'].map((s) => mod.shieldCenterText(s)).join(' / '))

  console.log('\n[2] 建议文案只陈述记录')
  const advices = ['thickening', 'stable', 'damaged', 'unknown'].map((s) => mod.shieldAdvice(s))
  check('全部以「记录」开头', advices.every((t) => t.startsWith('记录')), advices.join(' | '))
  check('不含疗效承诺词', advices.every((t) => !/治疗|治愈|改善了病情|疗效/.test(t)))
  check('受损走温和建议', /要不要试试/.test(mod.shieldAdvice('damaged')), mod.shieldAdvice('damaged'))
  check('不含具体药名', advices.every((t) => !/眼药水|人工泪液|抗生素|激素/.test(t)))

  console.log('\n[3] 星球配色（受损降饱和，不用红色警报）')
  const EXPECT = { thickening: '#0E7A5A', stable: '#0A5C44', damaged: '#4F625B', unknown: '#6F827B' }
  Object.keys(EXPECT).forEach((state) => {
    const { planet } = pickFace(render(mod, state))
    check(`${state} 星球底色`, planet && planet.color === EXPECT[state], planet && planet.color)
  })
  const damaged = (EXPECT.damaged.match(/\w{2}/g) || []).map((h) => parseInt(h, 16))
  check('受损色不是红系（R 不显著高于 G/B）', damaged[0] <= damaged[1] + 20 && damaged[0] <= damaged[2] + 20,
    EXPECT.damaged)

  console.log('\n[4] 表情几何')
  const DEPTH = { thickening: W * 0.05, stable: W * 0.022, damaged: 0, unknown: 0 }
  Object.keys(DEPTH).forEach((state) => {
    const { eyes, quad, move } = pickFace(render(mod, state))
    check(`${state} 两点眼`, eyes.length === 2 && Math.abs(eyes[0].x - (CX - W * 0.06)) < 0.01
      && Math.abs(eyes[1].x - (CX + W * 0.06)) < 0.01, `${eyes.length} 个`)
    const depth = quad && move ? quad.cyp - move.y : null
    check(`${state} 口弧深度`, depth !== null && Math.abs(depth - DEPTH[state]) < 0.01, `${depth}`)
    check(`${state} 口弧不向上弯（无哭脸）`, depth !== null && depth >= 0, `${depth}`)
  })

  console.log('\n[5] 表情不遮挡读数')
  Object.keys(DEPTH).forEach((state) => {
    const { quad, move, valueText, labelText } = pickFace(render(mod, state))
    const mouthBottom = move.y + (quad.cyp - move.y) / 2
    const valueTop = valueText.y - W * 0.06
    const labelTop = labelText.y - W * 0.0225
    check(`${state} 口弧在数值之上`, mouthBottom < valueTop, `口底 ${mouthBottom.toFixed(1)} < 数值顶 ${valueTop.toFixed(1)}`)
    check(`${state} 数值在状态词之上`, valueText.y + W * 0.06 < labelTop,
      `数值底 ${(valueText.y + W * 0.06).toFixed(1)} < 词顶 ${labelTop.toFixed(1)}`)
  })
  const nullCalls = render(mod, 'unknown', null)
  const dash = nullCalls.find((c) => c.op === 'fillText' && c.text === '—')
  check('数据不足显示「—」', !!dash)

  console.log('\n[6] 护盾段')
  const segStrokes = render(mod, 'stable').filter((c) => c.op === 'stroke')
  const trackCount = segStrokes.filter((c) => c.color === '#E6EDEA').length
  const attrCount = segStrokes.filter((c) => Object.values(mod.SHIELD_COLORS).includes(c.color)).length
  check('5 段灰色轨道', trackCount === 5, `${trackCount} 次`)
  check('4 段属性色（pct 0 不画）', attrCount === 4, `${attrCount} 次`)

  console.log('\n[7] 注入动效（假时钟：每帧推进 50ms）')
  const { calls, canvas } = makeCanvas()
  const realNow = Date.now
  const realTimeout = global.setTimeout
  let now = 1000
  let frames = 0
  Date.now = () => now
  global.setTimeout = (fn) => {
    if (++frames > 100) throw new Error('动效未收敛')
    now += 50
    fn()
  }
  try {
    mod.animateShieldRing(canvas, W, H, DPR, SEGS, { value: 80, label: '护盾增厚', state: 'thickening' }, 700)
  } finally {
    Date.now = realNow
    global.setTimeout = realTimeout
  }
  const values = calls.filter((c) => c.op === 'fillText' && /^\d+$/.test(c.text)).map((c) => Number(c.text))
  check('逐帧重绘多帧', values.length > 5, `${values.length} 帧`)
  check('护盾值单调不降', values.every((v, i) => i === 0 || v >= values[i - 1]), values.join('→'))
  check('终值落在目标', values[values.length - 1] === 80, String(values[values.length - 1]))
  check('动效保留状态（星球色）', calls.some((c) => c.op === 'fill' && c.color === '#0E7A5A'))
  let threw = false
  try {
    mod.animateShieldRing(null, W, H, DPR, SEGS, { value: 80, label: 'x', state: 'stable' }, 700)
  } catch (err) {
    threw = true
  }
  check('canvas 为 null 不抛', !threw)

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
  process.exit(fail > 0 ? 1 : 0)
}

main()
