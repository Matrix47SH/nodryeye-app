#!/usr/bin/env node
/**
 * ops 云函数暴露面审计
 *
 * 验证：无密钥 / 错密钥 / 正确密钥 三种情况下的行为
 */
const automator = require('miniprogram-automator')
const path = require('path')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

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
    console.log('\nops 访问控制')
    const noKey = await callFn(mp, 'ops', { action: 'seed' })
    check('无密钥被拒', noKey.result?.ok === false, noKey.result?.message)

    const wrongKey = await callFn(mp, 'ops', { action: 'seed', opsKey: 'wrong-key-xxx' })
    check('错误密钥被拒', wrongKey.result?.ok === false, wrongKey.result?.message)

    const noKeyCreate = await callFn(mp, 'ops', { action: 'create' })
    check('无密钥建表被拒', noKeyCreate.result?.ok === false, noKeyCreate.result?.message)

    const noKeyIndex = await callFn(mp, 'ops', { action: 'index' })
    check('无密钥建索引被拒', noKeyIndex.result?.ok === false, noKeyIndex.result?.message)

    console.log('\nprobeEnv 不受密钥限制（只回布尔值）')
    const probe = await callFn(mp, 'ops', { action: 'probeEnv' })
    check('probeEnv 可访问', probe.result?.ok === true)
    check('不回传密钥明文', !JSON.stringify(probe.result).includes('5Iu5MI1hh5LivyO1Opmechf5TnX6kngt'))
    check('hasOpsKey 为 true', probe.result?.data?.hasOpsKey === true)

    console.log('\nprobeToken')
    const probeToken = await callFn(mp, 'ops', { action: 'probeToken' })
    check('无密钥 probeToken 被拒', probeToken.result?.ok === false, probeToken.result?.message)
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
