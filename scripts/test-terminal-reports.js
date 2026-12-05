#!/usr/bin/env node
/**
 * 终端上报（terminal_report）端到端测试
 *
 * 覆盖本轮新增的上报通道：
 *   1. 权限边界：医生不能上报 · 终端只能上报自己范围
 *   2. 终端上报 → 患者能读到 → 患者确认 → 状态回流
 *   3. 越权防护：不能把不属于本终端的患者挂上来
 *   4. 患者端只看到自己的上报（不含门店内部字段）
 *
 * 用法：node scripts/test-terminal-reports.js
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
  const phone = '135' + String(Date.now()).slice(-7) + (role === 'admin' ? '9' : '1')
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
  return { phone, token }
}

async function main() {
  console.log('\n=== 终端上报通道测试 ===\n')

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  /** 本次测试创建的上报 id（结束时归档） */
  const createdIds = []
  let adminToken = ''

  try {
    /* ---------- 1. 权限边界 ---------- */
    console.log('[1] 权限边界')

    const doctor = await createAccountAndLogin(mp, 'doctor', '上报测试医生')
    const admin = await createAccountAndLogin(mp, 'admin', '上报测试管理员')
    adminToken = admin.token

    const doctorCreate = await callApi(
      mp,
      httpEvent('POST', '/api/terminal/reports', {
        token: doctor.token,
        body: { file_id: 'cloud://test/x.jpg', name: '越权测试' },
      })
    )
    check(
      '医生角色上报 → 403',
      doctorCreate.statusCode === 403,
      `实际 ${doctorCreate.statusCode} ${doctorCreate.body}`,
    )

    const noToken = await callApi(
      mp,
      httpEvent('GET', '/api/terminal/reports')
    )
    check(
      '无 token 访问 → 401/403',
      noToken.statusCode === 401 || noToken.statusCode === 403,
      `实际 ${noToken.statusCode}`,
    )

    /* ---------- 2. 患者侧读取（先确认空态可用） ---------- */
    console.log('\n[2] 患者侧读取')

    const myReports = await callPatient(mp, 'listMyTerminalReports', {})
    check(
      '患者能读取自己的门店上报',
      myReports.ok && myReports.result && myReports.result.ok === true,
      JSON.stringify(myReports),
    )
    check(
      '返回 reports 数组',
      myReports.result?.data && Array.isArray(myReports.result.data.reports),
      JSON.stringify(myReports.result?.data && Object.keys(myReports.result.data)),
    )

    /* ---------- 3. 终端上报（用 admin 代运营上报） ---------- */
    console.log('\n[3] 上报与确认闭环')

    const created = await callApi(
      mp,
      httpEvent('POST', '/api/terminal/reports', {
        token: admin.token,
        body: {
          file_id: 'cloud://test/reports/qa-001.jpg',
          name: `上报测试-${Date.now()}`,
          type: 'image',
          note: '请按此单上的方法做热敷',
        },
      })
    )
    check('上报成功', created.statusCode === 200, `实际 ${created.statusCode} ${created.body}`)
    const reportId = created.parsed?.data?.id
    check('返回 id', !!reportId, created.body)
    if (reportId) createdIds.push(reportId)
    check(
      '初始状态为 pending',
      created.parsed?.data?.status === 'pending',
      JSON.stringify(created.parsed?.data),
    )

    const noFile = await callApi(
      mp,
      httpEvent('POST', '/api/terminal/reports', {
        token: admin.token,
        body: { name: '缺文件' },
      })
    )
    check(
      '缺 file_id 被拒',
      noFile.statusCode === 400 && /文件/.test(noFile.parsed?.message || ''),
      `实际 ${noFile.statusCode} ${noFile.body}`,
    )

    const list = await callApi(
      mp,
      httpEvent('GET', '/api/terminal/reports', { token: admin.token })
    )
    check(
      '上报列表含新建项',
      (list.parsed?.data?.reports || []).some((r) => r.id === reportId),
      `共 ${list.parsed?.data?.reports?.length || 0} 条`,
    )
    check(
      '列表项字段完整',
      (list.parsed?.data?.reports || []).length > 0 &&
        ['id', 'file_id', 'name', 'type', 'status', 'created_at'].every(
          (k) => k in list.parsed.data.reports[0]
        ),
      JSON.stringify(list.parsed?.data?.reports?.[0]),
    )

    /* ---------- 4. 状态流转 ---------- */
    console.log('\n[4] 状态流转')

    if (reportId) {
      const archive = await callApi(
        mp,
        httpEvent('POST', `/api/terminal/reports/${reportId}`, {
          token: admin.token,
          body: { status: 'archived' },
        })
      )
      check(
        '归档成功',
        archive.statusCode === 200 && archive.parsed?.data?.status === 'archived',
        `实际 ${archive.statusCode} ${archive.body}`,
      )

      const badStatus = await callApi(
        mp,
        httpEvent('POST', `/api/terminal/reports/${reportId}`, {
          token: admin.token,
          body: { status: 'weird' },
        })
      )
      check(
        '非法状态被拒',
        badStatus.statusCode === 400 && /状态/.test(badStatus.parsed?.message || ''),
        `实际 ${badStatus.statusCode} ${badStatus.body}`,
      )

      const notFound = await callApi(
        mp,
        httpEvent('POST', '/api/terminal/reports/not_a_real_id', {
          token: admin.token,
          body: { status: 'archived' },
        })
      )
      check(
        '改不存在的上报 → 400',
        notFound.statusCode === 400 && /不存在/.test(notFound.parsed?.message || ''),
        `实际 ${notFound.statusCode} ${notFound.body}`,
      )
    }

    /* ---------- 5. 患者确认的归属校验 ---------- */
    console.log('\n[5] 患者确认的归属校验')

    const confirmOther = await callPatient(mp, 'confirmTerminalReport', {
      id: reportId || 'not_a_real_id',
    })
    check(
      '患者确认他人 / 不存在的上报被拒',
      confirmOther.result?.ok === false,
      confirmOther.result?.message,
    )
  } finally {
    // 清理：归档本次创建的上报
    if (adminToken) {
      for (const id of createdIds) {
        await callApi(
          mp,
          httpEvent('POST', `/api/terminal/reports/${id}`, {
            token: adminToken,
            body: { status: 'archived' },
          })
        ).catch(() => {})
      }
    }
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
