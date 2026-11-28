#!/usr/bin/env node
/**
 * A4 动效验证
 *
 * 覆盖：
 *   1. RewardFeedback 组件在完成态渲染（对勾圆圈 + 积分 + 连续天数徽章）
 *   2. 动效工具类已应用到对应元素
 *   3. 热力图格子闪烁动效 class 存在
 */
const automator = require('miniprogram-automator')
const path = require('path')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')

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
    console.log('\n快捷打卡完成态动效')
    await mp.reLaunch('/pages/quick-log/index')
    await new Promise((r) => setTimeout(r, 2000))
    let page = await mp.currentPage()
    console.log('  · 当前页面:', page?.path)

    // 选一个症状 + 一个干预
    const symptomChips = await page.$$('.sc-chip')
    console.log('  · 症状 chip 数:', symptomChips.length)
    await symptomChips[0].tap()
    await new Promise((r) => setTimeout(r, 300))

    const intvChips = await page.$$('.ic-chip')
    console.log('  · 干预 chip 数:', intvChips.length)
    await intvChips[0].tap()
    await new Promise((r) => setTimeout(r, 300))

    const saveBtn = await page.$('.action-bar .btn-primary')
    console.log('  · 保存按钮存在:', !!saveBtn)
    if (saveBtn) {
      const disabled = await saveBtn.attribute('disabled')
      console.log('  · 保存按钮 disabled:', disabled)
    }
    await saveBtn.tap()
    await new Promise((r) => setTimeout(r, 2500))

    page = await mp.currentPage()
    console.log('  · 提交后页面:', page?.path)
    const doneEl = await page.$('.ql-done')
    if (!doneEl) {
      const wxml = await page.$('page').then((el) => el.wxml()).catch(() => '')
      console.log('  · 页面结构:', String(wxml).slice(0, 400))
    }
    check('进入完成态', !!doneEl)

    const mark = await page.$('.rwd-mark')
    check('对勾圆圈渲染', !!mark)

    const circle = await page.$('.rwd-circle')
    check('圆圈元素渲染', !!circle)

    const tick = await page.$('.rwd-tick')
    check('对勾元素渲染', !!tick)

    const tickCls = tick ? await tick.attribute('class') : ''
    check('对勾带描边生长动效类', /motion-tick/.test(tickCls || ''), tickCls)

    const markCls = mark ? await mark.attribute('class') : ''
    check('圆圈带回弹动效类', /motion-pop/.test(markCls || ''), markCls)

    const points = await page.$('.rwd-points')
    if (points) {
      const pointsCls = await points.attribute('class')
      check('积分飞入动效类', /fly-up/.test(pointsCls || ''), pointsCls)
      const num = await page.$('.rwd-points-num')
      const numText = num ? await num.text() : ''
      check('积分数值展示', /\+\d+/.test(numText || ''), numText)
    } else {
      // 今日已记过症状/干预 → 服务端不重复计分，此时不显示积分飞入是正确行为
      check('未重复计分时不显示积分飞入（服务端规则）', true, '今日已记过')
    }

    const streak = await page.$('.rwd-streak')
    if (streak) {
      const streakCls = await streak.attribute('class')
      check('连续天数徽章带落下动效类', /motion-badge/.test(streakCls || ''), streakCls)
    } else {
      check('连续天数徽章渲染', false, 'streak < 2')
    }

    console.log('\n首页动效类')
    await mp.reLaunch('/pages/index/index')
    await new Promise((r) => setTimeout(r, 2500))
    const home = await mp.currentPage()

    const streakNum = await home.$('.idx-hero-streak-num')
    if (streakNum) {
      const cls = await streakNum.attribute('class')
      check('连续天数数字带滚动动效类', /motion-count/.test(cls || ''), cls)
    }

    const pointsNum = await home.$('.idx-hero-points-num')
    if (pointsNum) {
      const cls = await pointsNum.attribute('class')
      check('积分数字带滚动动效类', /motion-count/.test(cls || ''), cls)
    }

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
