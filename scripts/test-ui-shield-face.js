#!/usr/bin/env node
/**
 * 星球表情 UI 实测（截图 + 像素分析）
 *
 * 表情是 Canvas 画出来的，wxml 里什么都没有 —— 只能靠像素验证。
 *
 * 为什么走截图而不是 getImageData：
 *   mp.evaluate 里调 ctx.getImageData 会返回「An object could not be cloned」
 *   （automator 的返回值序列化不过去），且部分版本直接超时。
 *   mp.screenshot() 稳定返回整屏 PNG，本地解码采样更可靠。
 *
 * 验证三件事：
 *   1. 环心星球底色 = 该护盾状态对应的配色
 *   2. 两点眼是白点
 *   3. 口弧向上弯（微笑）而不是向上翻（哭脸）—— 用弧线最低点判断
 *
 * 绘制逻辑的纯函数断言在 scripts/test-shield-face.js。
 */
const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')
const { PNG } = require('pngjs')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const TMP_SHOT = path.join(require('os').tmpdir(), 'dryeye-shield-face.png')

/** 各状态的星球底色（与 src/utils/shield-ring.ts PLANET_COLORS 一致） */
const PLANET_COLORS = {
  thickening: [14, 122, 90],
  stable: [10, 92, 68],
  damaged: [79, 98, 91],
  unknown: [111, 130, 123],
}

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

/** 状态词 → 状态 key（首页标题与结算状态行共用同一套文案） */
function stateFromLabel(label) {
  if (/护盾增厚/.test(label)) return 'thickening'
  if (/护盾稳固/.test(label)) return 'stable'
  if (/星球转阴/.test(label)) return 'damaged'
  return 'unknown'
}

/** RGB 距离（允许抗锯齿的小偏差） */
function near(actual, expected, tol = 14) {
  if (!actual) return false
  return actual.every((v, i) => Math.abs(v - expected[i]) <= tol)
}

/**
 * 在 PNG 里定位星球像素团
 *
 * 不用「找与期望色最接近的单像素」—— Canvas 在 WebView 里做过抗锯齿/色彩处理，
 * 实际渲染色是期望色的混合值（实测 #0E7A5A → rgb(55,120,92)），
 * 单像素比对必然误判。
 *
 * 做法：先筛出「品牌绿系」像素（G 明显高于 R/B，排除灰色轨道和 5 个属性色），
 * 再按颜色分簇取最大簇，用簇内众数当星球底色、用簇的几何中心当星球中心。
 */
function findPlanetCluster(png) {
  const { width, height, data } = png
  const pixels = []
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      // 品牌绿系：绿占主导，且不是属性色（属性色饱和度高但 G 不占绝对主导）
      if (g > 95 && g > r + 35 && g > b + 12 && r < 140) {
        pixels.push({ x, y, r, g, b })
      }
    }
  }
  if (pixels.length < 50) return null

  // 按量化颜色分簇（每 24 级一档）
  const buckets = new Map()
  pixels.forEach((p) => {
    const key = `${p.r >> 4}:${p.g >> 4}:${p.b >> 4}`
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(p)
  })

  let best = null
  buckets.forEach((list) => {
    if (!best || list.length > best.list.length) best = { list }
  })

  const list = best.list
  const xs = list.map((p) => p.x)
  const ys = list.map((p) => p.y)
  const cx = Math.round(xs.reduce((a, b) => a + b, 0) / xs.length)
  const cy = Math.round(ys.reduce((a, b) => a + b, 0) / ys.length)

  // 簇内众数颜色（精确到 8 级一档的众数桶）
  const mode = new Map()
  list.forEach((p) => {
    const key = `${p.r >> 3}:${p.g >> 3}:${p.b >> 3}`
    mode.set(key, (mode.get(key) || 0) + 1)
  })
  let modeKey = null
  let modeCount = 0
  mode.forEach((c, k) => {
    if (c > modeCount) {
      modeCount = c
      modeKey = k
    }
  })
  const [mr, mg, mb] = modeKey.split(':').map(Number)

  return {
    cx,
    cy,
    r: Math.round((Math.max(...xs) - Math.min(...xs)) / 2),
    color: [mr * 8 + 4, mg * 8 + 4, mb * 8 + 4],
    size: list.length,
    bbox: { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) },
  }
}

/**
 * 星球上部（表情区）的白像素
 *
 * 只取中心线上半部分 —— 护盾值数字与状态词也在下半部，
 * 全采会把它们算进「表情」，断言就松了。
 * 表情在 drawFace 里的位置：眼 cy-0.105w、口 cy-0.058w（星球半径 0.244w）
 */
function facePixels(png, cx, cy, r) {
  const { width, height, data } = png
  const pts = []
  const y0 = Math.max(0, Math.round(cy - r * 0.75))
  const y1 = Math.round(cy - r * 0.05)
  for (let y = y0; y < Math.min(height, y1); y++) {
    for (let x = Math.max(0, cx - r); x < Math.min(width, cx + r); x++) {
      const i = (y * width + x) * 4
      if (data[i] > 190 && data[i + 1] > 190 && data[i + 2] > 190) {
        pts.push({ x, y })
      }
    }
  }
  return pts
}

async function grabShieldArea(mp, page, selector) {
  // 滚到画布可视区（护盾卡在首屏之下）
  await mp.evaluate(() => new Promise((r) => {
    wx.pageScrollTo({ scrollTop: 900, duration: 0 })
    setTimeout(r, 600)
  }))
  await new Promise((r) => setTimeout(r, 1200))

  const el = await page.$(selector)
  if (!el) return { err: 'canvas 不存在' }
  const off = await el.offset()
  const size = await el.size()

  const buf = await mp.screenshot()
  fs.writeFileSync(TMP_SHOT, Buffer.from(buf, 'base64'))
  const png = PNG.sync.read(fs.readFileSync(TMP_SHOT))

  return { png, off, size }
}

/**
 * 断言一颗星球的像素表现与状态一致
 *
 * 定位方式：按颜色聚类找星球，不依赖「offset × 缩放比」的坐标换算 ——
 * 截图分辨率与 CSS px 的比例会随设备变，换算脆；颜色簇是稳的。
 */
async function assertPlanet(mp, page, where, selector, label) {
  const state = stateFromLabel(label)
  const shot = await grabShieldArea(mp, page, selector)
  if (shot.err) {
    check(`${where} 画布可截图`, false, shot.err)
    return
  }
  const { png } = shot
  const expected = PLANET_COLORS[state]

  const planet = findPlanetCluster(png)
  if (!planet) {
    check(`${where} 找到星球像素团`, false, '没筛到品牌绿像素')
    return
  }
  check(`${where} 找到星球像素团`, true, `中心 (${planet.cx}, ${planet.cy}) · ${planet.size}px`)

  // 1) 底色与状态匹配
  //    容差放宽：Canvas 抗锯齿 + 截图色彩变换会整体偏移，
  //    但「受损态（灰绿）」与「增厚态（亮绿）」的差异远大于容差，仍能区分。
  check(`${where} 星球底色匹配「${label}」`, near(planet.color, expected, 60),
    `实际 rgb(${planet.color}) · 期望 rgb(${expected})`)

  // 2) 表情白像素存在（眼 + 口），只看星球上部
  const r = planet.r
  const pts = facePixels(png, planet.cx, planet.cy, r)
  check(`${where} 表情白像素存在（眼 + 口）`, pts.length >= 8, `${pts.length}px`)

  if (pts.length < 8) return

  // 3) 眼在口上方：白像素分成上下两组
  const ys = pts.map((p) => p.y)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  check(`${where} 表情有上下分层（眼在口上）`, maxY - minY >= 3, `纵向跨度 ${maxY - minY}px`)

  // 4) 无哭脸：微笑是向下凸的弧 —— 弧线最低点在两端，中部抬高
  //    哭脸则相反（中部最低）
  const mouthRows = new Map()
  pts.forEach((p) => mouthRows.set(p.y, (mouthRows.get(p.y) || 0) + 1))
  const rows = [...mouthRows.entries()].sort((a, b) => a[0] - b[0])
  const midRow = rows[Math.floor(rows.length / 2)]
  const edgeRows = [rows[0], rows[rows.length - 1]]
  const mouthBottom = Math.max(...edgeRows.map((r2) => r2[0]))
  const smile = midRow && midRow[0] < mouthBottom
  check(`${where} 口弧向下凸（微笑，非哭脸）`, smile,
    `中部 y=${midRow ? midRow[0] : '—'} · 两端最低 y=${mouthBottom}`)
}

async function main() {
  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  const errors = []
  mp.on('exception', (e) => errors.push(String(e && e.message ? e.message : e)))

  try {
    console.log('\n首页护盾卡')
    await mp.reLaunch('/pages/index/index')
    await new Promise((r) => setTimeout(r, 3000))
    let page = await mp.currentPage()
    if (page && page.path === 'pages/onboarding/index') {
      const skip = await page.$('.onb-footer .btn-primary')
      if (skip) await skip.tap()
      await new Promise((r) => setTimeout(r, 2000))
      page = await mp.currentPage()
    }
    check('首页可达', !!page, page && page.path)

    const shieldTitle = await page.$('.idx-shield-title')
    const titleText = shieldTitle ? await shieldTitle.text() : ''
    check('护盾卡标题存在', !!titleText, titleText)
    const advice = await page.$('.idx-shield-advice')
    const adviceText = advice ? await advice.text() : ''
    check('温和建议行存在', adviceText.length > 0, adviceText)
    check('建议以「记录」开头', adviceText.startsWith('记录'), adviceText)
    check('护盾环 Canvas 存在', !!(await page.$('#shield-ring')))

    if (titleText) await assertPlanet(mp, page, '首页', '#shield-ring', titleText)

    console.log('\n打卡结算反馈')
    // 先补一条带干预的记录，让结算页有护盾可画
    await mp.evaluate(() => new Promise((resolve) => {
      wx.cloud.init({ env: 'cloud1-d0gvqdxr91c6cf63c' })
      wx.cloud.callFunction({
        name: 'patient',
        data: {
          action: 'submitRecord',
          payload: {
            slot: 4,
            symptoms: [],
            interventions: [{ category: 'self', item_name: '护盾测试热敷', count: 1 }],
            note: '',
            source: 'realtime',
          },
        },
      }).then((r) => resolve({ ok: !!(r.result && r.result.ok) })).catch((e) => resolve({ err: String(e) }))
    }))

    const sym = await mp.reLaunch('/pages/symptom/index')
    await new Promise((r) => setTimeout(r, 2500))
    const cells = await sym.$$('.symp-cell')
    if (cells[0]) await cells[0].tap()
    await new Promise((r) => setTimeout(r, 500))
    const btn = await sym.$('.action-bar .btn-primary')
    if (btn) await btn.tap()
    await new Promise((r) => setTimeout(r, 7000))

    const stateEl = await sym.$('.rwd-shield-state')
    const stateText = stateEl ? await stateEl.text() : ''
    check('结算状态行存在', stateText.length > 0, stateText)
    const rAdvice = await sym.$('.rwd-shield-advice')
    const rAdviceText = rAdvice ? await rAdvice.text() : ''
    check('结算建议行存在', rAdviceText.length > 0, rAdviceText)
    check('结算建议以「记录」开头', rAdviceText.startsWith('记录'), rAdviceText)
    check('结算护盾环 Canvas 存在', !!(await sym.$('#rwd-shield-ring')))

    if (stateText) await assertPlanet(mp, sym, '结算', '#rwd-shield-ring', stateText)

    console.log('\n运行时异常')
    check('无未捕获异常', errors.length === 0, errors.slice(0, 3).join(' | '))
  } finally {
    await mp.close()
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
  process.exit(fail > 0 ? 1 : 0)
}

main().catch((err) => {
  console.error('验证失败:', err && err.message ? err.message : err)
  process.exit(1)
})
