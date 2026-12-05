#!/usr/bin/env node
/**
 * 内部调用鉴权测试（2026-12-05 上线前检测新增）
 *
 * 验证三个原本无鉴权的云函数现在会挡住任意小程序用户调用：
 *   - agent.handlePatientMessage（可伪造他人身份触发自动回复）
 *   - agent.diagnose
 *   - settleDayStatus（可触发全库结算）
 *   - generateWeekly（可触发全库周报生成）
 *
 * 通过条件：
 *   1. 无 internalKey → 被拒（403 / 失败消息）
 *   2. 错 internalKey → 被拒
 *   3. 正确 internalKey + 可信来源 → 放行（内部通道可用）
 *
 * 注意：开发者工具里调云函数时 SOURCE 恒为 'wx_devtools'（实测），
 * 真实小程序用户是 'wx_client' —— 那条拒绝分支由
 * scripts/test-internal-auth-unit.js（stub getWXContext）覆盖。
 *
 * 用法：node scripts/test-internal-auth.js
 */
const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

let pass = 0
let fail = 0
const failures = []

function check(label, cond, extra = '') {
  if (cond) {
    pass++
    console.log(`  ✓ ${label}${extra ? ' — ' + extra : ''}`)
  } else {
    fail++
    failures.push(`${label}${extra ? ' — ' + extra : ''}`)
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

/** 判断「被拒」：返回 ok=false 或抛出错误 */
function isRejected(res) {
  if (!res.ok) return true
  const r = res.result
  if (!r) return true
  if (r.ok === false) return true
  return false
}

/** 读本地 INTERNAL_KEY */
function readInternalKey() {
  try {
    const secrets = JSON.parse(
      fs.readFileSync(path.join(PROJECT_PATH, '.secrets', 'env.json'), 'utf8'),
    )
    return secrets.INTERNAL_KEY || ''
  } catch {
    return ''
  }
}

async function main() {
  const internalKey = readInternalKey()
  if (!internalKey) {
    console.error('缺少 INTERNAL_KEY（.secrets/env.json），先跑 node scripts/sync-secrets.js')
    process.exit(1)
  }

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    console.log('\n[1] 无 internalKey → 必须被拒')
    for (const fn of ['settleDayStatus', 'generateWeekly']) {
      const res = await callFn(mp, fn, {})
      check(`${fn} 无密钥被拒`, isRejected(res), JSON.stringify(res).slice(0, 120))
    }

    const agentNoKey = await callFn(mp, 'agent', {
      action: 'handlePatientMessage',
      payload: {
        threadId: '2e6547306af08d880025f9c011d3799a',
        patientOpenid: 'oGbj3xYKMlUHXuIAEFDi_7c-WFfg',
        doctorId: '6af08d018cf084ad37ad7967',
        patientMessage: '越权测试',
      },
    })
    check('agent.handlePatientMessage 无密钥被拒', isRejected(agentNoKey), JSON.stringify(agentNoKey).slice(0, 120))

    console.log('\n[2] 错 internalKey → 必须被拒')
    for (const fn of ['settleDayStatus', 'generateWeekly']) {
      const res = await callFn(mp, fn, { internalKey: 'wrong-key-xxx' })
      check(`${fn} 错密钥被拒`, isRejected(res), JSON.stringify(res).slice(0, 120))
    }
    const agentWrong = await callFn(mp, 'agent', {
      action: 'handlePatientMessage',
      internalKey: 'wrong-key-xxx',
      payload: { threadId: 'x', patientOpenid: 'y', patientMessage: 'z' },
    })
    check('agent 错密钥被拒', isRejected(agentWrong), JSON.stringify(agentWrong).slice(0, 120))

    console.log('\n[3] 正确密钥 + 开发者工具来源 → 放行（内部通道可用）')
    // 开发者工具里调云函数时 SOURCE 恒为 'wx_devtools'（实测），
    // 真实小程序用户是 'wx_client' —— 那条分支由本地单元测试覆盖。
    for (const fn of ['settleDayStatus', 'generateWeekly']) {
      const res = await callFn(mp, fn, { internalKey })
      check(`${fn} 内部通道可用`, !isRejected(res), JSON.stringify(res).slice(0, 160))
    }
    const agentClient = await callFn(mp, 'agent', {
      action: 'handlePatientMessage',
      internalKey,
      payload: {
        threadId: '2e6547306af08d880025f9c011d3799a',
        patientOpenid: 'oGbj3xYKMlUHXuIAEFDi_7c-WFfg',
        doctorId: '6af08d018cf084ad37ad7967',
        patientMessage: '越权测试',
      },
    })
    check('agent 内部通道可用', !isRejected(agentClient), JSON.stringify(agentClient).slice(0, 160))

    console.log('\n[4] agent.diagnose 也必须鉴权')
    const diag = await callFn(mp, 'agent', { action: 'diagnose' })
    check('agent.diagnose 无密钥被拒', isRejected(diag), JSON.stringify(diag).slice(0, 120))
  } finally {
    await mp.close()
  }

  console.log('\n========================================')
  console.log(`通过 ${pass} / 失败 ${fail}`)
  if (failures.length) {
    console.log('\n失败项：')
    failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
  }
  console.log('========================================\n')
  process.exit(fail > 0 ? 1 : 0)
}

main().catch((err) => {
  console.error('测试失败:', err && err.message ? err.message : err)
  process.exit(1)
})
