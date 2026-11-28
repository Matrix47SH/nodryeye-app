#!/usr/bin/env node
/**
 * 种子数据：两个 DED 账号
 *
 * DED A（13900000001）绑定全部患者 → 用于正常工作流
 * DED B（13900000002）不绑定任何患者 → 用于越权测试
 *
 * 走 ops 云函数（不依赖 tcb CLI 登录）。
 */

const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

// 测试凭据：仅供测试云环境使用，可用环境变量覆盖（非生产密钥）
const TEST_PASSWORD = process.env.DRYEYE_TEST_PASSWORD || 'DryEye@2026'


function readOpsKey() {
  try {
    const secrets = JSON.parse(
      fs.readFileSync(path.join(PROJECT_PATH, '.secrets', 'env.json'), 'utf8')
    )
    return secrets.OPS_KEY || ''
  } catch {
    return ''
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
  const opsKey = readOpsKey()
  if (!opsKey) {
    console.error('FAIL：读不到 OPS_KEY')
    process.exit(1)
  }

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    console.log('\nDED A（绑定全部患者）')
    const a = await callFn(mp, 'ops', {
      action: 'createDoctor',
      opsKey,
      payload: {
        phone: '13900000001',
        password: TEST_PASSWORD,
        name: '林医生',
        title: '主治医师',
        hospital: '恩颂眼科',
        bindAllPatients: true,
      },
    })
    console.log(
      a.result?.ok
        ? `  ✓ ${a.result.data.name}（${a.result.data.doctorId}）绑定 ${a.result.data.boundCount} 位患者`
        : `  ✗ 失败：${a.result?.message}`,
    )

    console.log('\nDED B（不绑定，用于越权测试）')
    const b = await callFn(mp, 'ops', {
      action: 'createDoctor',
      opsKey,
      payload: {
        phone: '13900000002',
        password: TEST_PASSWORD,
        name: '周医生',
        title: '副主任医师',
        hospital: '恩颂眼科',
      },
    })
    console.log(
      b.result?.ok
        ? `  ✓ ${b.result.data.name}（${b.result.data.doctorId}）绑定 ${b.result.data.boundCount} 位患者`
        : `  ✗ 失败：${b.result?.message}`,
    )

    console.log('\nDED A 重新绑定（确保患者关系有效）')
    const rebind = await callFn(mp, 'ops', {
      action: 'createDoctor',
      opsKey,
      payload: {
        phone: '13900000001',
        password: TEST_PASSWORD,
        name: '林医生',
        title: '主治医师',
        hospital: '恩颂眼科',
        bindAllPatients: true,
      },
    })
    console.log(
      rebind.result?.ok
        ? `  ✓ 绑定 ${rebind.result.data.boundCount} 位患者`
        : `  ✗ 失败：${rebind.result?.message}`,
    )
  } finally {
    await mp.close()
  }
}

main().catch((err) => {
  console.error('失败:', err && err.message ? err.message : err)
  process.exit(1)
})
