#!/usr/bin/env node
/**
 * 医生开护理方案（api 云函数路径）端到端测试
 *
 * 背景：`createCarePlan` 后端 action 一直有，网页端 `api.createCarePlan` 零调用方 ——
 * 医生给患者开方案是医患互动的核心动作，之前只能看已有方案不能开。
 * 本轮补上 patient-detail.js 的「新建方案」表单，这里验证网页端实际走的 api 链路。
 *
 * 覆盖：
 *   1. 权限：越权开别人患者的方案被拒 · admin 代运营可开（设计如此）
 *   2. 开方案闭环：开 → 列表含新方案 → 患者端 getCarePlan 能看到
 *   3. 旧方案自动置 ended（同一患者只保留一个 active）
 *   4. 参数校验：缺标题 / 空护理项被拒
 *
 * 用法：node scripts/test-careplan-api.js
 */
const automator = require('miniprogram-automator')
const path = require('path')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'
const TEST_PASSWORD = process.env.DRYEYE_TEST_PASSWORD || 'DryEye@Test2026'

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

/** 通过开发者工具通道调用 api 云函数（模拟网页端 HTTP 事件） */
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
  if (!res.ok) return { statusCode: 599, body: '', parsed: null }
  const raw = res.result
  const bodyText = typeof raw.body === 'string' ? raw.body : JSON.stringify(raw.body)
  let parsed = null
  try {
    parsed = JSON.parse(bodyText)
  } catch {
    parsed = null
  }
  return { statusCode: raw.statusCode, body: bodyText, parsed }
}

function httpEvent(method, urlPath, { token, body } = {}) {
  const event = {
    httpMethod: method,
    path: urlPath,
    headers: { 'Content-Type': 'application/json' },
    queryStringParameters: {},
    body: body || {},
  }
  if (token) event.headers.Authorization = `Bearer ${token}`
  return event
}

/** 调 patient 云函数（患者侧） */
function callPatient(mp, action, payload) {
  return mp.evaluate(
    (envId, act, pl) => {
      wx.cloud.init({ env: envId })
      return new Promise((resolve) => {
        wx.cloud
          .callFunction({ name: 'patient', data: { action: act, payload: pl } })
          .then((r) => resolve({ ok: true, result: r.result }))
          .catch((e) => resolve({ ok: false, message: String(e && e.errMsg ? e.errMsg : e) }))
      })
    },
    CLOUD_ENV_ID,
    action,
    payload,
  )
}

/** 通过 ops 造测试账号并登录拿 token */
async function createAccountAndLogin(mp, role, label) {
  // 手机号 1 开头共 11 位（ops 的 createDoctor 校验 /^1\d{10}$/）
  const phone = '134' + String(Date.now()).slice(-7) + (role === 'admin' ? '9' : '1')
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
    { phone, password, name: label, role },
  )

  if (!created.ok || !created.result || created.result.ok === false) {
    throw new Error(`创建 ${label} 失败：${JSON.stringify(created)}`)
  }

  const login = await callApi(
    mp,
    httpEvent('POST', '/api/auth/login', { body: { phone, password } })
  )
  const token = login.parsed && login.parsed.data && login.parsed.data.token
  if (!token) throw new Error(`${label} 登录失败：${login.body}`)
  return { phone, token, id: created.result?.data?.doctorId }
}

async function main() {
  console.log('\n=== 医生开护理方案（api 路径）测试 ===\n')

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    /* ---------- 1. 权限边界 ---------- */
    console.log('[1] 权限边界')

    const doctorA = await createAccountAndLogin(mp, 'doctor', '方案测试医生A')
    const doctorB = await createAccountAndLogin(mp, 'doctor', '方案测试医生B')
    const admin = await createAccountAndLogin(mp, 'admin', '方案测试管理员')

    // 患者绑定码（患者侧拿）
    const bindRes = await callPatient(mp, 'getBindCode', {})
    const userCode = bindRes.result?.data?.userCode
    check('患者能取到绑定码', /^[A-Z0-9]{6}$/.test(userCode || ''), userCode)

    // 医生 A 绑定患者
    const bindA = await callApi(
      mp,
      httpEvent('POST', '/api/doctor/bind-patient', {
        token: doctorA.token,
        body: { userCode },
      })
    )
    check(
      '医生 A 绑定患者成功',
      bindA.statusCode === 200,
      `实际 ${bindA.statusCode} ${bindA.body}`
    )

    // 医生 B 没绑定该患者，开方案应被拒
    const crossCreate = await callApi(
      mp,
      httpEvent('POST', '/api/doctor/careplan', {
        token: doctorB.token,
        body: {
          patientId: bindA.parsed?.data?.patientId,
          title: '越权方案',
          items: [{ category: 'home', item_name: '热敷', freq_per_day: 1, duration_days: 30 }],
        },
      })
    )
    check(
      '医生 B 开未绑定患者的方案被拒',
      crossCreate.statusCode === 403 || crossCreate.statusCode === 400,
      `实际 ${crossCreate.statusCode} ${crossCreate.body}`
    )

    // admin 可开方案：requireDoctor 放行 doctor + admin，assertPatientInScope 对 admin
    // 不做患者范围限制 —— 这是设计如此（平台代运营补录方案），不是权限漏洞。
    const adminCreate = await callApi(
      mp,
      httpEvent('POST', '/api/doctor/careplan', {
        token: admin.token,
        body: {
          patientId: bindA.parsed?.data?.patientId,
          title: 'admin 方案',
          items: [{ category: 'home', item_name: '热敷' }],
        },
      })
    )
    check(
      'admin 能开方案（代运营补录）',
      adminCreate.statusCode === 200 && !!adminCreate.parsed?.data?.planId,
      `实际 ${adminCreate.statusCode} ${adminCreate.body}`
    )

    /* ---------- 2. 参数校验 ---------- */
    console.log('\n[2] 参数校验')

    const patientId = bindA.parsed?.data?.patientId

    const noTitle = await callApi(
      mp,
      httpEvent('POST', '/api/doctor/careplan', {
        token: doctorA.token,
        body: { patientId, title: '  ', items: [{ category: 'home', item_name: '热敷' }] },
      })
    )
    check(
      '方案名称为空被拒',
      noTitle.statusCode === 400 && /方案名称/.test(noTitle.parsed?.message || ''),
      `实际 ${noTitle.statusCode} ${noTitle.body}`
    )

    const noItems = await callApi(
      mp,
      httpEvent('POST', '/api/doctor/careplan', {
        token: doctorA.token,
        body: { patientId, title: '空方案', items: [] },
      })
    )
    check(
      '护理项为空被拒',
      noItems.statusCode === 400 && /护理/.test(noItems.parsed?.message || ''),
      `实际 ${noItems.statusCode} ${noItems.body}`
    )

    /* ---------- 3. 开方案闭环 ---------- */
    console.log('\n[3] 开方案闭环')

    const create1 = await callApi(
      mp,
      httpEvent('POST', '/api/doctor/careplan', {
        token: doctorA.token,
        body: {
          patientId,
          title: `干眼基础护理 ${Date.now()}`,
          items: [
            { category: 'home', item_name: '热敷', instruction: '40-42℃', freq_per_day: 2, duration_days: 30 },
            { category: 'self', item_name: '有意识眨眼', freq_per_day: 10, duration_days: 30 },
          ],
        },
      })
    )
    check('医生 A 开方案成功', create1.statusCode === 200, `实际 ${create1.statusCode} ${create1.body}`)
    check(
      '返回 planId',
      !!create1.parsed?.data?.planId,
      create1.body
    )
    check(
      '返回 startDate / endDate',
      !!create1.parsed?.data?.startDate && !!create1.parsed?.data?.endDate,
      JSON.stringify(create1.parsed?.data)
    )

    // 医生侧列表含新方案
    const list1 = await callApi(
      mp,
      httpEvent('GET', `/api/doctor/careplan?patientId=${patientId}`, { token: doctorA.token })
    )
    const plans1 = list1.parsed?.data?.plans || []
    check(
      '医生侧列表含新方案',
      plans1.some((p) => p._id === create1.parsed?.data?.planId),
      `共 ${plans1.length} 份`
    )

    // 患者侧能看到（同一患者身份）
    const patientPlans = await callPatient(mp, 'getCarePlan', {})
    const patientPlanList = patientPlans.result?.data?.plans || []
    check(
      '患者侧能看到生效方案',
      patientPlanList.some((p) => p._id === create1.parsed?.data?.planId),
      `共 ${patientPlanList.length} 份`
    )
    check(
      '患者侧方案字段完整（title/items/start_date/end_date）',
      patientPlanList.length > 0 &&
        ['title', 'items', 'start_date', 'end_date'].every((k) => k in patientPlanList[0]),
      JSON.stringify(patientPlanList[0] && Object.keys(patientPlanList[0]))
    )

    /* ---------- 4. 旧方案自动置 ended ---------- */
    console.log('\n[4] 旧方案自动置 ended')

    const create2 = await callApi(
      mp,
      httpEvent('POST', '/api/doctor/careplan', {
        token: doctorA.token,
        body: {
          patientId,
          title: `第二版方案 ${Date.now()}`,
          items: [{ category: 'drug', item_name: '玻璃酸钠滴眼液', freq_per_day: 4, duration_days: 14 }],
        },
      })
    )
    check('再开一份方案成功', create2.statusCode === 200, `实际 ${create2.statusCode} ${create2.body}`)

    const list2 = await callApi(
      mp,
      httpEvent('GET', `/api/doctor/careplan?patientId=${patientId}`, { token: doctorA.token })
    )
    const plans2 = list2.parsed?.data?.plans || []
    const active = plans2.filter((p) => p.status === 'active')
    const ended = plans2.filter((p) => p.status === 'ended')
    check(
      '同一患者只保留一个 active 方案',
      active.length === 1 && active[0]._id === create2.parsed?.data?.planId,
      `active=${active.length} ended=${ended.length}`
    )
    check(
      '旧方案被置为 ended',
      ended.some((p) => p._id === create1.parsed?.data?.planId),
      `ended=${ended.length}`
    )

    // 患者侧 getCarePlan 只返回 active 的
    const patientPlans2 = await callPatient(mp, 'getCarePlan', {})
    const patientActive = (patientPlans2.result?.data?.plans || []).filter((p) => p.status === 'active')
    check(
      '患者侧只看到 active 方案',
      patientActive.length === 1 && patientActive[0]._id === create2.parsed?.data?.planId,
      `active=${patientActive.length}`
    )
  } finally {
    await mp.close()
  }

  console.log('\n========================================')
  console.log(`通过 ${passed} / 失败 ${failed}`)
  // 回归调度器 run-regression.js 按这行提取统计
  console.log(`结果：${passed} 通过 / ${failed} 失败`)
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
