#!/usr/bin/env node
/**
 * 语音记录积分验证（需求 8）
 *
 * 覆盖：
 *   1. consumeVoicePoints 扣除 POINTS.VOICE 积分，写 voice 流水
 *   2. refundVoicePoints 原路退还，写 voice_refund 流水
 *   3. 重复退还不重复加分（同 refId 幂等）
 *   4. 缺少 refId 的退还被拒
 *
 * 说明：语音识别依赖「微信同声传译」插件，插件未添加时不做转写断言，
 * 只验证积分账务正确性。
 *
 * 用法：node scripts/test-voice-points.js
 */
const automator = require('miniprogram-automator')
const path = require('path')
const { POINT_TYPE_VALUES } = require('../cloud/functions/_shared/point-types')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

/** 语音转文字分值（与 patient/index.js POINTS.VOICE 同源） */
const VOICE_COST = 2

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

function callFn(mp, name, data) {
  return mp.evaluate(
    (envId, fnName, payload) => {
      wx.cloud.init({ env: envId })
      return new Promise((resolve) => {
        wx.cloud
          .callFunction({ name: fnName, data: payload })
          .then((res) => resolve({ ok: true, result: res.result }))
          .catch((err) => resolve({ ok: false, message: String(err && err.errMsg ? err.errMsg : err) }))
      })
    },
    CLOUD_ENV_ID,
    name,
    data,
  )
}

async function getBalance(mp) {
  const res = await callFn(mp, 'patient', { action: 'getPoints' })
  return res.result?.data?.balance ?? null
}

async function main() {
  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    console.log('\n[1] 语音扣积分')
    const refId = `voice_test_${Date.now()}`
    const consumeRes = await callFn(mp, 'patient', {
      action: 'consumeVoicePoints',
      payload: { refId },
    })
    check('consumeVoicePoints 成功', consumeRes.result?.ok === true, consumeRes.result?.message)
    check('扣除分值正确', consumeRes.result?.data?.consumed === VOICE_COST)

    console.log('\n[2] 转写失败退还')
    const refundRes = await callFn(mp, 'patient', {
      action: 'refundVoicePoints',
      payload: { refId },
    })
    check('refundVoicePoints 成功', refundRes.result?.ok === true, refundRes.result?.message)
    check('退还分值正确', refundRes.result?.data?.refunded === VOICE_COST)
    check('首次退还未标记重复', refundRes.result?.data?.duplicated !== true)

    console.log('\n[3] 重复退还不重复加分（幂等）')
    const refundAgain = await callFn(mp, 'patient', {
      action: 'refundVoicePoints',
      payload: { refId },
    })
    check('重复退还返回 duplicated 标记', refundAgain.result?.data?.duplicated === true)
    check('重复退还不再加分', refundAgain.result?.data?.refunded === 0)

    console.log('\n[4] 参数校验')
    const noRef = await callFn(mp, 'patient', {
      action: 'refundVoicePoints',
      payload: {},
    })
    check('缺少 refId 的退还被拒', noRef.result?.ok === false, noRef.result?.message)

    console.log('\n[5] 流水类型合法')
    check(
      'voice / voice_refund 在合法类型表内',
      POINT_TYPE_VALUES.includes('voice') && POINT_TYPE_VALUES.includes('voice_refund'),
    )
  } finally {
    await mp.close()
  }

  console.log('\n========================================')
  console.log(`通过 ${pass} / 失败 ${fail}`)
  console.log('========================================\n')
  process.exit(fail ? 1 : 0)
}

main().catch((err) => {
  console.error('测试失败:', err && err.message ? err.message : err)
  process.exit(1)
})
