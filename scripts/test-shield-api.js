#!/usr/bin/env node
/**
 * 星球防护护盾（getProgress.shield）端到端测试
 *
 * 纯结算逻辑在 test-progress-unit 的 [7] 组（13 例）覆盖；
 * 这里只验证云函数链路真的把 shield 带出来了、结构完整（对已有测试数据做结构断言，不锁具体数值）。
 *
 * 用法：node scripts/test-shield-api.js
 */
const automator = require('miniprogram-automator')
const path = require('path')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

let passed = 0
let failed = 0
const failures = []

function check(name, condition, detail) {
  if (condition) {
    passed += 1
    console.log(`  ✓ ${name}`)
  } else {
    failed += 1
    failures.push(`${name}${detail ? ' — ' + detail : ''}`)
    console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`)
  }
}

function callPatient(mp, action, payload) {
  return mp.evaluate(
    (envId, act, pl) => {
      wx.cloud.init({ env: envId })
      return new Promise((resolve) => {
        wx.cloud
          .callFunction({ name: 'patient', data: { action: act, payload: pl } })
          .then((r) => resolve({ ok: true, result: r.result }))
          .catch((e) => resolve({ ok: false, message: String(e && e.errMsg ? e.errMsg : e) }))
      })
    },
    CLOUD_ENV_ID,
    action,
    payload
  )
}

async function main() {
  console.log('\n=== 星球防护护盾（getProgress.shield）测试 ===\n')

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    const res = await callPatient(mp, 'getProgress', {})
    const shield = res.result?.data?.shield

    check('getProgress 带 shield 字段', !!shield, JSON.stringify(shield).slice(0, 120))
    if (shield) {
      check(
        '护盾值为 null 或 0-100',
        shield.value === null || (typeof shield.value === 'number' && shield.value >= 0 && shield.value <= 100),
        String(shield.value)
      )
      check(
        'state 取值合法',
        ['thickening', 'stable', 'damaged', 'unknown'].includes(shield.state),
        shield.state
      )
      check(
        '5 个属性段齐全（key/label/game_tag/pct）',
        Array.isArray(shield.segments) &&
          shield.segments.length === 5 &&
          shield.segments.every((s) => s.key && s.label && s.game_tag && typeof s.pct === 'number'),
        JSON.stringify(shield.segments?.map((s) => s.key))
      )
      check(
        '段 pct 在 0-100',
        shield.segments.every((s) => s.pct >= 0 && s.pct <= 100),
        JSON.stringify(shield.segments?.map((s) => s.pct))
      )
      check('windowDays=7', shield.windowDays === 7, String(shield.windowDays))
      // 护盾值与「我的进步」的症状口径同源：双窗口不足时 value 为 null 且 state 为 unknown
      const severity = res.result?.data?.severity
      if (severity && severity.recentCount === 0) {
        check('无近期症状 → value=null 且 state=unknown', shield.value === null && shield.state === 'unknown')
      } else {
        check('有近期症状 → value 有值', typeof shield.value === 'number', String(shield.value))
      }
    }
  } finally {
    await mp.close()
  }

  console.log('\n========================================')
  console.log(`通过 ${passed} / 失败 ${failed}`)
  console.log(`结果：${passed} 通过 / ${failed} 失败`)
  if (failures.length) {
    console.log('\n失败项：')
    failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
  }
  console.log('========================================\n')
  process.exit(failed ? 1 : 0)
}

main().catch((err) => {
  console.error('测试失败:', err && err.message ? err.message : err)
  process.exit(1)
})
