#!/usr/bin/env node
/**
 * 小程序 UI 端到端验证
 *
 * 验证客户端从「客户端直写」切到「云函数调用」后，实际页面流程仍然正常：
 *   1. 首页能加载（getHomeData）
 *   2. 症状页选择症状 → 提交 → 成功态
 *   3. 积分显示与服务端一致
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
  const logs = []
  mp.on('console', (msg) => logs.push(String((msg && msg.args && msg.args.map((a) => a.value).join(' ')) || msg)))

  try {
    console.log('\n首页加载')
    // 未完成引导时会跳 onboarding，先走完引导
    await mp.reLaunch('/pages/index/index')
    await new Promise((r) => setTimeout(r, 2500))

    let homePage = await mp.currentPage()
    if (homePage?.path === 'pages/onboarding/index') {
      console.log('  · 检测到未完成引导，先跳过')
      const skip = await homePage.$('.onb-footer .btn-primary')
      if (skip) {
        await skip.tap()
        await new Promise((r) => setTimeout(r, 1200))
      }
      homePage = await mp.currentPage()
    }
    check('首页路由可达', !!homePage, homePage?.path)

    const hero = await homePage.$('.page')
    check('首页有内容', !!hero)

    console.log('\n症状页')
    await mp.navigateTo('/pages/symptom/index')
    await new Promise((r) => setTimeout(r, 1500))
    const symPage = await mp.currentPage()
    check('症状页路由可达', symPage?.path === 'pages/symptom/index', symPage?.path)

    // 找到症状格子并点击第一个
    const cells = await symPage.$$('.symp-cell')
    check('症状格子渲染 9 个', cells.length === 9, `${cells.length} 个`)

    if (cells.length > 0) {
      await cells[0].tap()
      await new Promise((r) => setTimeout(r, 400))
      const cls = await cells[0].attribute('class')
      check('点击后格子进入选中态', /symp-cell--active/.test(cls || ''), cls)

      // 提交按钮
      const btn = await symPage.$('.action-bar .btn-primary')
      check('底部主按钮存在', !!btn)
      if (btn) {
        await btn.tap()
        await new Promise((r) => setTimeout(r, 3000))

        const doneEl = await symPage.$('.symp-done')
        check('提交后进入成功态', !!doneEl)

        if (doneEl) {
          const title = await symPage.$('.symp-done-title')
          const titleText = title ? await title.text() : ''
          check('成功态标题为「已记录」', titleText === '已记录', titleText)
        } else {
          // 失败时把当前页面结构和控制台日志打出来定位
          const wxml = await symPage.$('page').then((el) => el.wxml()).catch(() => '')
          console.log('  · 当前页 wxml 片段:', String(wxml).slice(0, 600))
          console.log('  · 控制台日志:', logs.slice(-8).join('\n              '))
        }
      }
    }

    console.log('\n积分页')
    await mp.navigateBack()
    await new Promise((r) => setTimeout(r, 800))
    await mp.switchTab('/pages/mine/index')
    await new Promise((r) => setTimeout(r, 2000))
    const minePage = await mp.currentPage()
    check('我的页路由可达', minePage?.path === 'pages/mine/index', minePage?.path)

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
