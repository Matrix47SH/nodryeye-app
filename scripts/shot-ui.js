#!/usr/bin/env node
/**
 * UI 走查截图
 *
 * 用微信开发者工具自动化打开关键页面并截图，用于人工核对视觉。
 * 重点验证主题色改造后的实际渲染：绿主色、橙点缀、层级关系。
 *
 * 用法：node scripts/shot-ui.js
 * 输出：.screenshots/ui-<page>.png
 */
const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const OUT_DIR = path.join(PROJECT_PATH, '.screenshots')

/** 走查页面清单 */
const PAGES = [
  { key: 'index', title: '今日' },
  { key: 'quick-log', title: '记录此刻' },
  { key: 'trend', title: '趋势' },
  { key: 'weekly', title: '周报' },
  { key: 'mine', title: '我的' },
  { key: 'agreement', title: '隐私政策', query: '?type=privacy' },
]

async function main() {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true })

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    for (const item of PAGES) {
      try {
        await mp.reLaunch(`/pages/${item.key}/index${item.query || ''}`)
        // automator 无 waitForTimeout，用 Node 侧延时等数据加载
        await new Promise((r) => setTimeout(r, 3500))

        const file = path.join(OUT_DIR, `ui-${item.key}.png`)
        await mp.screenshot({ path: file })
        console.log(`✓ ${item.title} → ${file}`)
      } catch (err) {
        console.log(`✗ ${item.title}：${err.message}`)
      }
    }
  } finally {
    await mp.close()
  }
}

main().catch((err) => {
  console.error('截图失败:', err && err.message ? err.message : err)
  process.exit(1)
})
