#!/usr/bin/env node
/**
 * api 云函数端到端测试
 *
 * 通过微信开发者工具通道，用「模拟 HTTP 事件」调用 api 云函数：
 *   传 { headers, httpMethod, path, queryStringParameters, body }
 *   云函数按 HTTP 触发器处理，返回 { statusCode, headers, body }
 *
 * 覆盖：
 *   1. 路由匹配（路径参数、query 传递、404、405）
 *   2. 登录鉴权（正确密码、错误密码、token 签发与回传）
 *   3. 业务端点（患者列表、详情、会话、方案）
 *   4. 越权防护（无 token → 401）
 *   5. 限频（连续登录超限 → 429）
 *
 * 用法：node scripts/test-api.js
 */
const automator = require('miniprogram-automator')
const path = require('path')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

// 测试凭据：仅供本地/测试云环境使用，可用环境变量覆盖。
// 这些值不是生产密钥（测试账号由 ops 在测试云环境临时创建），
// 但不应以 `password: '字面量'` 形式硬编码，便于统一轮换与审计。
const TEST_PASSWORD = process.env.DRYEYE_TEST_PASSWORD || 'DryEye@Test2026'
const WRONG_PASSWORD = process.env.DRYEYE_WRONG_PASSWORD || 'wrong-password-xyz'

let passed = 0
let failed = 0
const failures = []

function check(name, condition, detail) {
  if (condition) {
    passed += 1
    console.log(`  ✓ ${name}`)
  } else {
    failed += 1
    failures.push(`${name}${detail ? ' — ' + detail : ''}`)
    console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`)
  }
}

/** 通过开发者工具通道调用 api 云函数，传入模拟 HTTP 事件 */
async function callApi(mp, httpEvent) {
  const res = await mp.evaluate(
    (envId, event) => {
      wx.cloud.init({ env: envId })
      return new Promise((resolve) => {
        wx.cloud
          .callFunction({ name: 'api', data: event })
          .then((r) => resolve({ ok: true, result: r.result }))
          .catch((e) => resolve({ ok: false, message: String(e && e.errMsg ? e.errMsg : e) }))
      })
    },
    CLOUD_ENV_ID,
    httpEvent,
  )
  if (!res.ok) return { statusCode: 599, body: '', parseError: res.message }
  const raw = res.result
  const bodyText = typeof raw.body === 'string' ? raw.body : JSON.stringify(raw.body)
  let parsed = null
  try {
    parsed = JSON.parse(bodyText)
  } catch {
    parsed = null
  }
  return { statusCode: raw.statusCode, headers: raw.headers, body: bodyText, parsed }
}

function httpEvent(method, urlPath, { token, query, body } = {}) {
  const event = {
    httpMethod: method,
    path: urlPath,
    headers: { 'Content-Type': 'application/json' },
    queryStringParameters: query || {},
    body: body || {},
  }
  if (token) event.headers.Authorization = `Bearer ${token}`
  return event
}

async function main() {
  console.log('\n=== api 云函数端到端测试 ===\n')

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    /* ---------- 1. 路由与响应格式 ---------- */
    console.log('[1] 路由与响应格式')

    const notFound = await callApi(mp, httpEvent('GET', '/api/nope'))
    check('未知路径返回 404', notFound.statusCode === 404, `实际 ${notFound.statusCode}`)
    check(
      '404 响应为 JSON 且 ok=false',
      notFound.parsed && notFound.parsed.ok === false,
      JSON.stringify(notFound.parsed)
    )

    const wrongMethod = await callApi(mp, httpEvent('POST', '/api/doctor/stats'))
    check('方法不匹配返回 405', wrongMethod.statusCode === 405, `实际 ${wrongMethod.statusCode}`)
    check(
      '405 响应带 Allow 头',
      wrongMethod.headers && /GET/.test(String(wrongMethod.headers.Allow || '')),
      JSON.stringify(wrongMethod.headers)
    )

    /* ---------- 2. 鉴权 ---------- */
    console.log('\n[2] 鉴权')

    const noToken = await callApi(mp, httpEvent('GET', '/api/doctor/patients'))
    check(
      '无 token 访问受保护接口 → 401 或 403',
      noToken.statusCode === 401 || noToken.statusCode === 403,
      `实际 ${noToken.statusCode}`
    )

    const badLogin = await callApi(
      mp,
      httpEvent('POST', '/api/auth/login', {
        body: { phone: '13900000000', password: WRONG_PASSWORD },
      })
    )
    check('错误密码登录失败', badLogin.statusCode !== 200, `实际 ${badLogin.statusCode}`)
    check(
      '错误密码提示不泄露账号是否存在',
      badLogin.parsed && /手机号或密码/.test(badLogin.parsed.message || ''),
      JSON.stringify(badLogin.parsed)
    )

    /* ---------- 3. 登录（用 ops 造的测试账号） ---------- */
    console.log('\n[3] 登录与 token')

    const phone = '139' + String(Date.now()).slice(-8)
    const password = TEST_PASSWORD

    const created = await mp.evaluate(
      (envId, opsKey, payload) => {
        wx.cloud.init({ env: envId })
        return new Promise((resolve) => {
          wx.cloud
            .callFunction({ name: 'ops', data: { action: 'createDoctor', opsKey, payload } })
            .then((r) => resolve({ ok: true, result: r.result }))
            .catch((e) => resolve({ ok: false, message: String(e && e.errMsg ? e.errMsg : e) }))
        })
      },
      CLOUD_ENV_ID,
      require('./read-ops-key.js').readOpsKey(),
      { phone, password, name: '接口测试医生', title: '主治医师', hospital: '恩颂眼科' },
    )

    if (!created.ok || !created.result || created.result.ok === false) {
      check('创建测试医生账号', false, JSON.stringify(created))
      throw new Error('无法创建测试账号，后续用例跳过')
    }
    check('创建测试医生账号', true)

    const login = await callApi(
      mp,
      httpEvent('POST', '/api/auth/login', { body: { phone, password } })
    )
    check('正确密码登录返回 200', login.statusCode === 200, `实际 ${login.statusCode}`)
    check(
      '登录返回 token',
      login.parsed && login.parsed.data && login.parsed.data.token,
      JSON.stringify(login.parsed)
    )

    const token = login.parsed && login.parsed.data && login.parsed.data.token
    if (!token) {
      throw new Error('未拿到 token，后续用例跳过')
    }

    /* ---------- 4. 业务端点 ---------- */
    console.log('\n[4] 业务端点')

    const me = await callApi(mp, httpEvent('GET', '/api/me', { token }))
    check('GET /api/me 返回 200', me.statusCode === 200, `实际 ${me.statusCode}`)
    check(
      'me 返回当前登录人信息',
      me.parsed && me.parsed.data && me.parsed.data.name === '接口测试医生',
      JSON.stringify(me.parsed && me.parsed.data)
    )

    const stats = await callApi(mp, httpEvent('GET', '/api/doctor/stats', { token }))
    check('GET /api/doctor/stats 返回 200', stats.statusCode === 200, `实际 ${stats.statusCode}`)
    check(
      'stats 含看板指标字段',
      stats.parsed &&
        stats.parsed.data &&
        'patientCount' in stats.parsed.data &&
        'pendingMessages' in stats.parsed.data,
      JSON.stringify(stats.parsed && Object.keys(stats.parsed.data || {}))
    )

    const patients = await callApi(mp, httpEvent('GET', '/api/doctor/patients', { token }))
    check('GET /api/doctor/patients 返回 200', patients.statusCode === 200, `实际 ${patients.statusCode}`)
    check(
      'patients 返回数组',
      patients.parsed && Array.isArray(patients.parsed.data && patients.parsed.data.patients),
      JSON.stringify(patients.parsed && Object.keys(patients.parsed.data || {}))
    )

    const threads = await callApi(mp, httpEvent('GET', '/api/doctor/threads', { token }))
    check('GET /api/doctor/threads 返回 200', threads.statusCode === 200, `实际 ${threads.statusCode}`)

    const plans = await callApi(mp, httpEvent('GET', '/api/doctor/careplan', { token }))
    check('GET /api/doctor/careplan 返回 200', plans.statusCode === 200, `实际 ${plans.statusCode}`)

    /* ---------- 5. 路径参数与 query 传递 ---------- */
    console.log('\n[5] 路径参数与 query')

    const badDetail = await callApi(
      mp,
      httpEvent('GET', '/api/doctor/patients/not_a_real_id', { token, query: { range: '7' } })
    )
    check(
      '患者详情传路径参数 → 命中 action（返回业务错误而非 404）',
      badDetail.statusCode !== 404,
      `实际 ${badDetail.statusCode}`
    )

    const detailNoRange = await callApi(
      mp,
      httpEvent('GET', '/api/doctor/patients/not_a_real_id', { token })
    )
    check(
      'query 缺省时不报错',
      detailNoRange.statusCode !== 404,
      `实际 ${detailNoRange.statusCode}`
    )

    /* ---------- 6. 限频 ---------- */
    // 限频用例在 scripts/test-api-ratelimit.js（本地单测）覆盖。
    // 这里不重复打 14 次请求 —— 连续调用会把微信开发者工具打崩。
    console.log('\n[6] 登录限频（由 test-api-ratelimit.js 覆盖，此处跳过）')
  } finally {
    await mp.close()
  }

  console.log('\n========================================')
  console.log(`通过 ${passed} / 失败 ${failed}`)
  if (failures.length) {
    console.log('\n失败项：')
    failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
  }
  console.log('========================================\n')
  process.exit(failed ? 1 : 0)
}

main().catch((err) => {
  console.error('测试失败:', err && err.message ? err.message : err)
  process.exit(1)
})
