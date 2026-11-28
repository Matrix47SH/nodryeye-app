#!/usr/bin/env node
/** 诊断：首页热力图组件渲染情况 */
const automator = require('miniprogram-automator')
const path = require('path')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')

async function main() {
  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })
  try {
    await mp.reLaunch('/pages/index/index')
    await new Promise((r) => setTimeout(r, 3500))
    const page = await mp.currentPage()

    const heat = await page.$('.idx-heat')
    console.log('idx-heat exists:', !!heat)
    if (heat) {
      const wxml = await heat.outerWxml()
      console.log('outerWxml:', String(wxml).slice(0, 800))
    }

    console.log('hm exists:', !!(await page.$('.hm')))
    console.log('hm-row exists:', !!(await page.$('.hm-row')))
    console.log('hm-scroll exists:', !!(await page.$('.hm-scroll')))
    console.log('hm-label count:', (await page.$$('.hm-label')).length)
    console.log('hm-cell count:', (await page.$$('.hm-cell')).length)
  } finally {
    await mp.close()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
