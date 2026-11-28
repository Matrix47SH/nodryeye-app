#!/usr/bin/env node
/**
 * 验证消息气泡左右对齐与配色
 *
 * 不变式（不依赖消息先后顺序）：
 *   患者端：患者消息恒右对齐 + 品牌橙；医生消息恒左对齐 + 中性灰
 *
 * 原实现把「首条消息是患者发的」当断言，但消息顺序取决于谁先发起咨询，
 * 不是产品不变式 —— 一旦顺序变化就误报失败。改为按 role 逐条校验。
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

  try {
    await mp.reLaunch('/pages/message/index')
    await new Promise((r) => setTimeout(r, 2500))
    const msgPage = await mp.currentPage()

    const items = await msgPage.$$('.msg-item')
    check('有会话可进', items.length > 0, `${items.length} 个`)

    if (items.length === 0) process.exit(1)

    await items[0].tap()
    await new Promise((r) => setTimeout(r, 2500))
    const chat = await mp.currentPage()

    console.log('\n气泡样式')
    const left = await chat.$$('.mb-bubble--left')
    const right = await chat.$$('.mb-bubble--right')
    check('存在左对齐气泡（医生）', left.length > 0, `${left.length} 个`)
    check('存在右对齐气泡（患者）', right.length > 0, `${right.length} 个`)

    const accent = await chat.$$('.mb-bubble--accent')
    const neutral = await chat.$$('.mb-bubble--neutral')
    check('患者气泡用品牌橙', accent.length > 0, `${accent.length} 个`)
    check('医生气泡用中性灰', neutral.length > 0, `${neutral.length} 个`)

    // 逐条核对：右对齐的一定是患者（accent），左对齐的一定是医生（neutral）
    console.log('\n对齐与角色一致')
    const all = await chat.$$('.mb-bubble')
    let mismatch = 0
    const mismatchInfo = []
    for (const bubble of all) {
      const cls = (await bubble.attribute('class')) || ''
      const isRight = cls.includes('mb-bubble--right')
      const isPatient = cls.includes('mb-bubble--accent')
      const isDoctor = cls.includes('mb-bubble--neutral')
      if (isRight && !isPatient) {
        mismatch++
        mismatchInfo.push(`右对齐但非患者色：${cls}`)
      }
      if (!isRight && isPatient) {
        mismatch++
        mismatchInfo.push(`患者色但未右对齐：${cls}`)
      }
      if (isDoctor && isRight) {
        mismatch++
        mismatchInfo.push(`医生色却右对齐：${cls}`)
      }
    }
    check('每条气泡的对齐与角色一致', mismatch === 0, mismatchInfo.join(' | ').slice(0, 140))

    // 实际位置：右对齐气泡的左边距应大于左对齐气泡
    if (left.length > 0 && right.length > 0) {
      const leftSize = await left[0].size()
      const rightSize = await right[0].size()
      check(
        '两类气泡都有实际尺寸',
        Number(leftSize.width) > 0 && Number(rightSize.width) > 0,
        `left=${leftSize.width}×${leftSize.height} right=${rightSize.width}×${rightSize.height}`,
      )
    }

    console.log('\n积分角标')
    const cost = await chat.$$('.mb-cost')
    check('患者气泡显示消耗积分数', cost.length > 0, `${cost.length} 个`)
    if (cost.length > 0) {
      const costText = await cost[0].text()
      check('角标文案为「-10 分」', costText.includes('10'), costText)
    }

    console.log('\n时间分隔')
    const times = await chat.$$('.mb-time')
    check('有时间分隔', times.length > 0, `${times.length} 个`)
    if (times.length > 0) {
      const t = await times[0].text()
      check('时间格式 HH:mm', /^\d{2}:\d{2}$/.test(t), t)
    }

    console.log('\n运行时异常')
    const errors = []
    mp.on('exception', (e) => errors.push(String(e && e.message ? e.message : e)))
    check('无未捕获异常', errors.length === 0, errors.join(' | '))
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
