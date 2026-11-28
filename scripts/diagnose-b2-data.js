#!/usr/bin/env node
/**
 * B2 数据诊断：查清
 *   1. DED A 名下会话与消息的 from_role 分布
 *   2. 绑定患者近 30 天的症状/干预记录条数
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
  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    const login = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: '13900000001', password: TEST_PASSWORD },
    })
    const token = login.result?.data?.token
    console.log('登录:', login.result?.ok ? 'OK' : login.result?.message)

    const threads = await callFn(mp, 'doctor', {
      action: 'listThreads',
      payload: {},
      token,
    })
    const list = threads.result?.data?.threads || []
    console.log(`\nDED A 会话数：${list.length}`)
    list.forEach((t) => {
      console.log(
        `  · ${t.id} | patient=${t.patientId} | userCode=${t.userCode} | unread=${t.unread} | ${t.lastPreview}`,
      )
    })

    for (const t of list) {
      const msgs = await callFn(mp, 'doctor', {
        action: 'getMessages',
        payload: { threadId: t.id },
        token,
      })
      const arr = msgs.result?.data?.messages || []
      const roles = {}
      arr.forEach((m) => {
        roles[m.fromRole] = (roles[m.fromRole] || 0) + 1
      })
      console.log(`\n会话 ${t.id} 消息数 ${arr.length}：`, JSON.stringify(roles))
      arr.slice(0, 6).forEach((m) => {
        console.log(`   ${m.fromRole} | ${String(m.content).slice(0, 40)}`)
      })
    }

    const patients = await callFn(mp, 'doctor', {
      action: 'listPatients',
      payload: {},
      token,
    })
    const plist = patients.result?.data?.patients || []
    console.log(`\nDED A 患者数：${plist.length}`)
    plist.forEach((p) => {
      console.log(
        `  · ${p.patientId} | ${p.userCode} | 近7天 ${p.recordDays7d} 天 | 未读 ${p.unread}`,
      )
    })

    // 查这位患者近 30 天的记录
    if (plist.length > 0) {
      const detail = await callFn(mp, 'doctor', {
        action: 'getPatientDetail',
        payload: { patientId: plist[0].patientId, range: 30 },
        token,
      })
      const d = detail.result?.data
      console.log('\n患者详情：')
      console.log('  统计:', JSON.stringify(d?.stats))
      const nonEmpty = Object.entries(d?.records || {}).filter(([, v]) => v.length > 0)
      console.log(`  有记录的日期数：${nonEmpty.length}`)
      nonEmpty.slice(0, 5).forEach(([date, v]) => {
        console.log(`    ${date}: ${v.length} 条`)
      })
    }

    // 患者端自己的数据
    const dash = await callFn(mp, 'patient', { action: 'getDashboard' })
    console.log('\n患者端看板:', dash.result?.ok ? 'OK' : dash.result?.message)
    const pd = dash.result?.data
    if (pd) {
      console.log('  统计:', JSON.stringify(pd.stats || {}))
    }

    const plan = await callFn(mp, 'patient', { action: 'getCarePlan' })
    console.log('  护理方案:', plan.result?.ok ? 'OK' : plan.result?.message)

    console.log('\nOPS grantPoints 探针:', readOpsKey() ? '有 key' : '无 key')
  } finally {
    await mp.close()
  }
}

main().catch((err) => {
  console.error('失败:', err && err.message ? err.message : err)
  process.exit(1)
})
