#!/usr/bin/env node
/**
 * 冷启动真实验证：模拟全新用户第一次打开小程序
 *
 * 覆盖：
 *   1. 清空本地 storage 后进入 → 跳 onboarding
 *   2. 走完 3 步引导
 *   3. 首页真实调用云函数 getHomeData 并渲染
 *   4. 快捷打卡真实写入云端
 *   5. 大字模式真实切换并全局生效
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
    console.log('\n清空本地缓存（模拟全新用户）')
    await mp.evaluate(() => {
      try {
        wx.clearStorageSync()
      } catch (e) {
        console.error(e)
      }
    })
    await new Promise((r) => setTimeout(r, 500))

    console.log('\n冷启动 → 首启引导')
    await mp.reLaunch('/pages/index/index')
    await new Promise((r) => setTimeout(r, 2500))
    let page = await mp.currentPage()
    check('未完成引导时跳转到 onboarding', page?.path === 'pages/onboarding/index', page?.path)

    if (page?.path !== 'pages/onboarding/index') {
      console.log('  · 未跳转（可能已有缓存），跳到引导页直接测')
      await mp.reLaunch('/pages/onboarding/index')
      await new Promise((r) => setTimeout(r, 1500))
      page = await mp.currentPage()
    }

    console.log('\n引导第 1 步')
    const dots = await page.$$('.onb-progress-dot')
    check('进度点 3 个', dots.length === 3, `${dots.length} 个`)
    const title1 = await page.$('.onb-title')
    check('封面标题存在', !!title1)
    const features = await page.$$('.onb-feature')
    check('价值点 3 个', features.length === 3, `${features.length} 个`)

    const start = await page.$('.onb-footer .btn-primary')
    check('「开始使用」按钮存在', !!start)
    if (start) {
      await start.tap()
      await new Promise((r) => setTimeout(r, 900))
    }

    console.log('\n引导第 2 步（数据授权）')
    const consentTitle = await page.$('.onb-consent-title')
    const ct = consentTitle ? await consentTitle.text() : ''
    check('进入数据授权步', ct.includes('同意'), ct)

    const agreeBtn = await page.$('.onb-footer .btn-primary')
    check('「同意并继续」按钮存在', !!agreeBtn)

    // Taro Button 的 disabled 是组件属性（不体现为 class），
    // 用「点击后是否进入下一步」来验证真实行为
    if (agreeBtn) {
      await agreeBtn.tap()
      await new Promise((r) => setTimeout(r, 800))
    }
    const jumpedEarly = !!(await page.$('.onb-font-card'))
    check('未勾选时点击不跳转', !jumpedEarly, '仍在第 2 步')

    const toggle = await page.$('.onb-consent-toggle')
    if (toggle) {
      await toggle.tap()
      await new Promise((r) => setTimeout(r, 500))
    }
    const checkOn = await page.$('.onb-consent-check--on')
    check('勾选后显示对勾', !!checkOn)

    const agree = await page.$('.onb-footer .btn-primary')
    if (agree) {
      await agree.tap()
      await new Promise((r) => setTimeout(r, 900))
    }

    console.log('\n引导第 3 步（字号）')
    const fontCards = await page.$$('.onb-font-card')
    check('字号卡 2 张', fontCards.length === 2, `${fontCards.length} 张`)

    const largeCard = await page.$('.onb-font-card--active')
    check('默认选中标准字号', !!largeCard)

    const enter = await page.$('.onb-footer .btn-primary')
    if (enter) {
      await enter.tap()
      await new Promise((r) => setTimeout(r, 3000))
    }

    page = await mp.currentPage()
    check('引导完成进入首页', page?.path === 'pages/index/index', page?.path)

    console.log('\n首页真实云端数据')
    const cols = await page.$$('.hm-col')
    check('热力图 7 列（云端返回）', cols.length === 7, `${cols.length} 列`)

    const cells = await page.$$('.hm-cell')
    check('热力图 35 格', cells.length === 35, `${cells.length} 格`)

    const streakNum = await page.$('.idx-hero-streak-num')
    const streakText = streakNum ? await streakNum.text() : ''
    check('连续天数有真实数值', /^\d+$/.test(streakText), streakText)

    const pointsNum = await page.$('.idx-hero-points-num')
    const pointsText = pointsNum ? await pointsNum.text() : ''
    check('今日积分有真实数值', /^\d+$/.test(pointsText), pointsText)

    console.log('\n快捷打卡真实写入')
    await mp.navigateTo('/pages/quick-log/index')
    await new Promise((r) => setTimeout(r, 2000))
    const ql = await mp.currentPage()

    // 症状 / 干预两个 chip 列表默认收起（点标题才展开），
    // 直接 $$('.sc-chip') 拿到的是空数组 —— 必须先点标题展开。
    const symHead = await ql.$('.sc-head')
    if (symHead) {
      await symHead.tap()
      await new Promise((r) => setTimeout(r, 400))
    }
    const symChips = await ql.$$('.sc-chip')
    if (symChips.length > 0) await symChips[0].tap()
    await new Promise((r) => setTimeout(r, 300))

    const intvHead = await ql.$('.ic-head')
    if (intvHead) {
      await intvHead.tap()
      await new Promise((r) => setTimeout(r, 400))
    }
    const intvChips = await ql.$$('.ic-chip')
    if (intvChips.length > 0) await intvChips[0].tap()
    await new Promise((r) => setTimeout(r, 400))

    const save = await ql.$('.action-bar .btn-primary')
    check('保存按钮可用', !!save)
    if (save) {
      await save.tap()
      await new Promise((r) => setTimeout(r, 3500))
      const done = await ql.$('.ql-done')
      check('提交成功进入完成态', !!done)
      const title = await ql.$('.ql-done-title')
      const t = title ? await title.text() : ''
      check('完成态标题「已记录」', t === '已记录', t)
    }

    console.log('\n大字模式全局生效')
    await mp.reLaunch('/pages/mine/index')
    await new Promise((r) => setTimeout(r, 2500))
    const mine = await mp.currentPage()

    const switches = await mine.$$('.mine-switch')
    check('字号开关存在', switches.length > 0, `${switches.length} 个`)

    // 点开关本身：onClick 挂在 .mine-row 上，点击会冒泡触发
    if (switches.length > 0) {
      await switches[0].tap()
      await new Promise((r) => setTimeout(r, 1200))
    }

    // 回到首页验证 class 生效
    await mp.reLaunch('/pages/index/index')
    await new Promise((r) => setTimeout(r, 2500))
    const idx = await mp.currentPage()
    const idxRoot = await idx.$('.idx')
    const idxCls = idxRoot ? await idxRoot.attribute('class') : ''
    check('首页根节点带 font-scale-large', /font-scale-large/.test(idxCls || ''), idxCls)

    // 关闭大字模式，恢复干净状态
    await mp.reLaunch('/pages/mine/index')
    await new Promise((r) => setTimeout(r, 2000))
    const mine2 = await mp.currentPage()
    const switches2 = await mine2.$$('.mine-switch')
    if (switches2.length > 0) {
      await switches2[0].tap()
      await new Promise((r) => setTimeout(r, 1200))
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
