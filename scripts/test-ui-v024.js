#!/usr/bin/env node
/**
 * 首页 + 快捷打卡 UI 验证（A2）
 *
 * 覆盖：
 *   1. 首页热力图渲染 7 天 × 5 时段
 *   2. 底部单一主 CTA「记录此刻」
 *   3. quick-log 页：时段 pill / 滑块 / 症状 chip / 干预 chip
 *   4. 快捷打卡提交成功
 *   5. 「和上次一样」一键复用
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
    console.log('\n首页')
    await mp.reLaunch('/pages/index/index')
    await new Promise((r) => setTimeout(r, 3000))
    let page = await mp.currentPage()

    // 未完成引导 → 走完 3 步
    if (page?.path === 'pages/onboarding/index') {
      console.log('  · 走完 onboarding 引导')
      // Step1 开始
      const start = await page.$('.onb-footer .btn-primary')
      if (start) {
        await start.tap()
        await new Promise((r) => setTimeout(r, 900))
      }
      // Step2 勾选同意
      const toggle = await page.$('.onb-consent-toggle')
      if (toggle) {
        await toggle.tap()
        await new Promise((r) => setTimeout(r, 500))
      }
      const agree = await page.$('.onb-footer .btn-primary')
      if (agree) {
        await agree.tap()
        await new Promise((r) => setTimeout(r, 900))
      }
      // Step3 进入
      const enter = await page.$('.onb-footer .btn-primary')
      if (enter) {
        await enter.tap()
        await new Promise((r) => setTimeout(r, 2500))
      }
      await mp.reLaunch('/pages/index/index')
      await new Promise((r) => setTimeout(r, 3000))
      page = await mp.currentPage()
    }

    check('首页路由可达', page?.path === 'pages/index/index', page?.path)

    const heatCols = await page.$$('.hm-col')
    check('热力图渲染 7 天', heatCols.length === 7, `${heatCols.length} 列`)

    const squares = await page.$$('.hm-cell')
    check('热力图渲染 35 格（7 天 × 5 时段）', squares.length === 35, `${squares.length} 格`)

    const legend = await page.$$('.idx-legend-item')
    check('图例 5 档', legend.length === 5, `${legend.length} 项`)

    const actionBtns = await page.$$('.action-bar .btn')
    check('底部只有 1 个主 CTA', actionBtns.length === 1, `${actionBtns.length} 个`)

    const ctaText = await actionBtns[0]?.text()
    check('主 CTA 文案为「记录此刻」', (ctaText || '').includes('记录此刻'), ctaText)

    const subItems = await page.$$('.idx-sub-item')
    check('次级文字链 2 条', subItems.length === 2, `${subItems.length} 条`)

    const reuse = await page.$('.idx-reuse')
    check('「和上次一样」入口存在', !!reuse)

    console.log('\n快捷打卡页')
    await mp.navigateTo('/pages/quick-log/index')
    await new Promise((r) => setTimeout(r, 1800))
    const ql = await mp.currentPage()
    check('quick-log 路由可达', ql?.path === 'pages/quick-log/index', ql?.path)

    const slots = await ql.$$('.ql-slot')
    check('时段 pill 渲染 5 个', slots.length === 5, `${slots.length} 个`)

    const presets = await ql.$$('.qs-preset')
    check('严重度快捷档 5 个', presets.length === 5, `${presets.length} 个`)

    // 症状 / 干预 chip 列表默认收起，点标题才展开 —— 不展开就数不到 chip
    const symHead = await ql.$('.sc-head')
    if (symHead) {
      await symHead.tap()
      await new Promise((r) => setTimeout(r, 400))
    }
    const symptomChips = await ql.$$('.sc-chip')
    check('症状 chip 渲染 9 个', symptomChips.length === 9, `${symptomChips.length} 个`)

    const intvHead = await ql.$('.ic-head')
    if (intvHead) {
      await intvHead.tap()
      await new Promise((r) => setTimeout(r, 400))
    }
    const intvChips = await ql.$$('.ic-chip')
    check('干预 chip ≥5 个（含「更多」）', intvChips.length >= 5, `${intvChips.length} 个`)

    // 选一个症状 + 一个干预
    await symptomChips[0].tap()
    await new Promise((r) => setTimeout(r, 300))
    const chipCls = await symptomChips[0].attribute('class')
    check('症状 chip 可选中', /sc-chip--active/.test(chipCls || ''), chipCls)

    await intvChips[0].tap()
    await new Promise((r) => setTimeout(r, 300))

    // 提交
    const saveBtn = await ql.$('.action-bar .btn-primary')
    check('底部保存按钮存在', !!saveBtn)
    if (saveBtn) {
      await saveBtn.tap()
      await new Promise((r) => setTimeout(r, 3000))
      const done = await ql.$('.ql-done')
      check('提交后进入完成态', !!done)
      if (done) {
        const title = await ql.$('.ql-done-title')
        const t = title ? await title.text() : ''
        check('完成态标题为「已记录」', t === '已记录', t)
      }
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
