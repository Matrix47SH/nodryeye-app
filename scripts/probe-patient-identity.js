#!/usr/bin/env node
/**
 * 探针：当前小程序用户是谁？与 DED 绑定的患者是同一人吗？
 */
const automator = require('miniprogram-automator')
const path = require('path')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

// 测试凭据：仅供测试云环境使用，可用环境变量覆盖（非生产密钥）
const TEST_PASSWORD = process.env.DRYEYE_TEST_PASSWORD || 'DryEye@2026'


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
    const bind = await callFn(mp, 'patient', { action: 'getBindCode' })
    console.log('患者端 getBindCode:', JSON.stringify(bind.result?.data || bind.result))

    const heat = await callFn(mp, 'patient', { action: 'getHeatmap', payload: { range: 30 } })
    console.log('getHeatmap:', heat.result?.ok ? 'OK' : heat.result?.message)
    const stats = heat.result?.data?.stats
    console.log('  统计:', JSON.stringify(stats))

    const trend = await callFn(mp, 'patient', { action: 'getTrend', payload: { range: 30 } })
    console.log('getTrend:', trend.result?.ok ? 'OK' : trend.result?.message)

    const threads = await callFn(mp, 'patient', { action: 'listThreads' })
    console.log('患者端 listThreads:', JSON.stringify(threads.result?.data || threads.result?.message))

    const doctors = await callFn(mp, 'patient', { action: 'listDoctors' })
    console.log('患者端 listDoctors:', JSON.stringify(doctors.result?.data || doctors.result?.message))

    const login = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: '13900000001', password: TEST_PASSWORD },
    })
    const token = login.result?.data?.token
    const dPatients = await callFn(mp, 'doctor', {
      action: 'listPatients',
      payload: {},
      token,
    })
    console.log('\nDED A 患者:', JSON.stringify(dPatients.result?.data?.patients || []))
  } finally {
    await mp.close()
  }
}

main().catch((err) => {
  console.error('失败:', err && err.message ? err.message : err)
  process.exit(1)
})
