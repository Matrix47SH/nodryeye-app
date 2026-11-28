#!/usr/bin/env node
/**
 * 种子：患者向 DED 发一条消息
 *
 * 走真实 patient 云函数 sendMessage（会扣患者 10 分），
 * 保证 from_role='patient' 的消息真实存在于会话中。
 *
 * 用法：node scripts/seed-patient-message.js ["消息内容"]
 */
const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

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
          .catch((err) =>
            resolve({ ok: false, message: String(err && err.errMsg ? err.errMsg : err) })
          )
      })
    },
    CLOUD_ENV_ID,
    name,
    data,
  )
}

async function main() {
  const content = process.argv[2] || '最近眼睛干得厉害，异物感比较明显，需要调整护理方案吗？'

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    // 补分，保证发送成功
    const opsKey = readOpsKey()
    if (opsKey) {
      await callFn(mp, 'ops', {
        action: 'grantPoints',
        opsKey,
        payload: { allPatients: true, points: 100 },
      })
    }

    const doctors = await callFn(mp, 'patient', { action: 'listDoctors' })
    const list = doctors.result?.data?.doctors || []
    if (list.length === 0) {
      console.error('FAIL：患者未绑定任何医生')
      process.exit(1)
    }

    const doctor = list[0]
    console.log(`目标医生：${doctor.name}（${doctor.id}）`)

    const sent = await callFn(mp, 'patient', {
      action: 'sendMessage',
      payload: { doctorId: doctor.id, content },
    })

    if (!sent.result?.ok) {
      console.error(`FAIL：${sent.result?.message}`)
      process.exit(1)
    }

    console.log(`✓ 患者已发送：${content}`)
    console.log(`  消耗 ${sent.result.data.costPoints} 分，余额 ${sent.result.data.balance}`)
    console.log(`  会话 ${sent.result.data.threadId}`)
  } finally {
    await mp.close()
  }
}

main().catch((err) => {
  console.error('失败:', err && err.message ? err.message : err)
  process.exit(1)
})
