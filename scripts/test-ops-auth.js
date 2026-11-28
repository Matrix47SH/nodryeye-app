#!/usr/bin/env node
/**
 * 运维接口访问控制验证
 *
 * 验证：
 *   1. 无密钥 → 403
 *   2. 错误密钥 → 403
 *   3. 正确密钥 → 放行
 *   4. patient 云函数不受 OPS_KEY 影响（患者正常用）
 */
const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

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

async function main() {
  const secrets = JSON.parse(
    fs.readFileSync(path.join(PROJECT_PATH, '.secrets', 'env.json'), 'utf8'),
  )

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    console.log('\n运维接口访问控制')
    const noKey = await callFn(mp, 'ops', { action: 'list' })
    check(
      '无密钥被拒绝',
      noKey.result?.ok === false && noKey.result?.statusCode === 403,
      noKey.result?.message,
    )

    const wrongKey = await callFn(mp, 'ops', { action: 'list', opsKey: 'wrong-key-xxx' })
    check(
      '错误密钥被拒绝',
      wrongKey.result?.ok === false && wrongKey.result?.statusCode === 403,
      wrongKey.result?.message,
    )

    const rightKey = await callFn(mp, 'ops', { action: 'list', opsKey: secrets.OPS_KEY })
    check('正确密钥放行', rightKey.result?.ok === true, rightKey.result?.message)

    console.log('\npatient 云函数不受影响')
    const home = await callFn(mp, 'patient', { action: 'getHomeData' })
    check('患者端正常可用', home.result?.ok === true, home.result?.message)

    console.log('\n种子数据幂等（带密钥）')
    const seed = await callFn(mp, 'ops', { action: 'seed', opsKey: secrets.OPS_KEY })
    const actions = (seed.result?.data?.results || []).map((r) => r.action)
    check(
      'seed 幂等（全部 updated）',
      actions.length === 2 && actions.every((a) => a === 'updated'),
      actions.join(','),
    )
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
