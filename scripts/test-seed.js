#!/usr/bin/env node
/**
 * 种子数据 + 账号鉴权验证
 *
 * 验证：
 *   1. seed 幂等（第二次应为 updated，不是 created）
 *   2. admin 账号密码可校验通过
 *   3. 错误密码校验失败
 *   4. token 签发/校验链路可用
 */
const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

/** 运维函数需要密钥 */
const OPS_KEY = JSON.parse(
  fs.readFileSync(path.join(PROJECT_PATH, '.secrets', 'env.json'), 'utf8'),
).OPS_KEY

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
    console.log('\n种子数据幂等')
    const seed1 = await callFn(mp, 'ops', { action: 'seed', opsKey: OPS_KEY })
    const seed2 = await callFn(mp, 'ops', { action: 'seed', opsKey: OPS_KEY })
    const actions1 = (seed1.result.data.results || []).map((r) => r.action)
    const actions2 = (seed2.result.data.results || []).map((r) => r.action)
    check(
      '第一次 seed 成功',
      seed1.ok && seed1.result.ok && actions1.length === 2,
      actions1.join(','),
    )
    check(
      '第二次 seed 全部为 updated（不重复创建）',
      actions2.length === 2 && actions2.every((a) => a === 'updated'),
      actions2.join(','),
    )

    console.log('\n账号鉴权')
    const auth = await callFn(mp, 'ops', { action: 'verifyAuth', opsKey: OPS_KEY })
    const data = auth.result && auth.result.data
    if (!data) {
      check('账号鉴权验证', false, JSON.stringify(auth).slice(0, 200))
    } else {
      check('正确密码校验通过', data.correctPasswordValid === true)
      check('错误密码校验失败', data.wrongPasswordRejected === true)
      check('staff_account 字段完整', data.hasRequiredFields === true, (data.missing || []).join(','))
      check('token 可签发且校验通过', data.tokenRoundTrip === true)
    }

    console.log('\n集合可读性')
    const list = await callFn(mp, 'ops', { action: 'list', opsKey: OPS_KEY })
    const names = (list.result.data.names || [])
    const unreadable = names.filter((n) => !n.readable)
    check('全部 20 个集合可读', unreadable.length === 0, unreadable.map((n) => n.name).join(','))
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
