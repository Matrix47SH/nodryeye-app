#!/usr/bin/env node
/**
 * 模拟 DED 回复（用于验证患者端未读红点）
 *
 * 走真实云函数 doctor.replyMessage —— 会话属于哪个医生就用哪个医生的 token，
 * 否则越权会被拒。
 *
 * 用法：node scripts/simulate-doctor-reply.js ["内容"]
 */
const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

// 测试凭据：仅供测试云环境使用，可用环境变量覆盖（非生产密钥）
const TEST_PASSWORD = process.env.DRYEYE_TEST_PASSWORD || 'DryEye@2026'


/** 已知测试医生账号（手机号 → 密码） */
const KNOWN_DOCTORS = [
  { phone: '13900000001', password: TEST_PASSWORD },
  { phone: '13900000003', password: TEST_PASSWORD },
  { phone: '13900000004', password: TEST_PASSWORD },
  { phone: '13900000006', password: TEST_PASSWORD },
  { phone: '13900000007', password: TEST_PASSWORD },
]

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
  const content = process.argv[2] || '建议继续热敷，每次 10 分钟，避开午后。'

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    // 患者端会话列表：优先挑未结算的会话
    const threads = await callFn(mp, 'patient', { action: 'listThreads' })
    const list = threads.result?.data?.threads || []
    if (list.length === 0) {
      console.error('FAIL：患者没有会话，先发一条咨询')
      process.exit(1)
    }

    // 已结算的会话不能回复 → 优先用未结算的
    const openThreads = list.filter((t) => !t.resolved && t.settlementStatus !== 'settled')
    const candidates = openThreads.length > 0 ? openThreads : list
    console.log(
      `候选会话 ${candidates.length} 个（未结算 ${openThreads.length} / 共 ${list.length}）`
    )

    // 逐个会话尝试（每个会话归属不同医生）
    let replied = false
    for (const target of candidates) {
      for (const doc of KNOWN_DOCTORS) {
        const login = await callFn(mp, 'doctor', {
          action: 'login',
          payload: { phone: doc.phone, password: doc.password },
        })
        if (!login.result?.ok) continue

        const reply = await callFn(mp, 'doctor', {
          action: 'replyMessage',
          payload: { threadId: target.id, content },
          token: login.result.data.token,
        })
        if (reply.result?.ok) {
          console.log(`✓ DED（${doc.phone}）已回复会话 ${target.id}`)
          console.log(`  内容：${content}`)
          console.log(`  产生待结算 ${reply.result.data.pendingAmount} 分`)
          replied = true
          break
        }
      }
      if (replied) break
    }

    if (!replied) {
      console.error('FAIL：所有会话都无法回复')
      process.exit(1)
    }

    // 补分保证下次还能回复
    const opsKey = readOpsKey()
    if (opsKey) {
      await callFn(mp, 'ops', {
        action: 'grantPoints',
        opsKey,
        payload: { allPatients: true, points: 50 },
      })
    }
  } finally {
    await mp.close()
  }
}

main().catch((err) => {
  console.error('失败:', err && err.message ? err.message : err)
  process.exit(1)
})
