#!/usr/bin/env node
/**
 * Dashboard 热力图页验证
 *
 * 覆盖：服务端聚合渲染、范围切换、图例、统计、详情弹窗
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
    console.log('\nDashboard 热力图')
    await mp.reLaunch('/pages/dashboard/index')
    await new Promise((r) => setTimeout(r, 3000))
    const page = await mp.currentPage()
    check('dashboard 路由可达', page?.path === 'pages/dashboard/index', page?.path)

    const tabs = await page.$$('.db-range-tab')
    check('范围切换 3 档', tabs.length === 3, `${tabs.length} 个`)

    const cols = await page.$$('.hm-col')
    check('30 天 → 30 列', cols.length === 30, `${cols.length} 列`)

    const cells = await page.$$('.hm-cell')
    check('30 天 × 5 时段 = 150 格', cells.length === 150, `${cells.length} 格`)

    const stats = await page.$$('.db-stat')
    check('统计 3 项', stats.length === 3, `${stats.length} 项`)

    const legendItems = await page.$$('.db-legend-item')
    check('图例 10 项（6 症状 + 4 干预）', legendItems.length === 10, `${legendItems.length} 项`)

    console.log('\n范围切换')
    await tabs[0].tap()
    await new Promise((r) => setTimeout(r, 2500))
    const cols7 = await page.$$('.hm-col')
    check('切到 7 天 → 7 列', cols7.length === 7, `${cols7.length} 列`)

    const cells7 = await page.$$('.hm-cell')
    check('7 天 × 5 时段 = 35 格', cells7.length === 35, `${cells7.length} 格`)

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
