#!/usr/bin/env node
/**
 * 主要属性归类字段（产品 / 干预）端到端测试
 *
 * 覆盖：
 *   1. 产品带属性创建 → 返回字段 + 列表带属性 + 字典随列表下发（5 项）
 *   2. 编辑：只改能力值不清归类；整组写回
 *   3. 校验：非法属性 key / 能力值越界被拒
 *   4. 干预项目同样带属性创建并可查
 *   5. 存量无属性数据 → 默认值（'' / 0）不炸
 *
 * 用法：node scripts/test-attribute-fields.js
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
    httpEvent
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

async function createAdminAndLogin(mp) {
  const phone = '133' + String(Date.now()).slice(-8)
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
    { phone, password: TEST_PASSWORD, name: '属性测试管理员', role: 'admin' }
  )
  if (!created.ok || !created.result || created.result.ok === false) {
    throw new Error(`创建管理员失败：${JSON.stringify(created)}`)
  }
  const login = await callApi(
    mp,
    httpEvent('POST', '/api/auth/login', { body: { phone, password: TEST_PASSWORD } })
  )
  const token = login.parsed && login.parsed.data && login.parsed.data.token
  if (!token) throw new Error(`登录失败：${login.body}`)
  return token
}

async function main() {
  console.log('\n=== 主要属性归类字段（产品 / 干预）测试 ===\n')

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  let adminToken = ''

  try {
    const token = await createAdminAndLogin(mp)
    adminToken = token

    console.log('[1] 产品带属性创建')
    const created = await callApi(
      mp,
      httpEvent('POST', '/api/admin/products', {
        token,
        body: {
          name: `属性测试产品${Date.now() % 100000}`,
          category: '测试',
          duration_days: 30,
          price: 1,
          attribute_key: 'tear_film',
          attribute_power: 4,
          attribute_note: '补充水液层',
        },
      })
    )
    check('创建成功', created.statusCode === 200, created.body)
    const prodId = created.parsed?.data?.id
    check(
      '返回属性字段',
      created.parsed?.data?.attribute_key === 'tear_film' &&
        created.parsed?.data?.attribute_power === 4 &&
        created.parsed?.data?.attribute_note === '补充水液层',
      JSON.stringify(created.parsed?.data)
    )

    const list = await callApi(mp, httpEvent('GET', '/api/admin/products', { token }))
    const row = (list.parsed?.data?.products || []).find((x) => x.id === prodId)
    check('列表行含属性字段', !!row && row.attribute_key === 'tear_film' && row.attribute_power === 4, JSON.stringify(row))
    const dict = list.parsed?.data?.attributes || []
    check(
      '属性字典随列表下发（5 项）',
      dict.length === 5 && ['inflammation', 'tear_film', 'symptom', 'nerve', 'eyelid'].every((k) => dict.some((a) => a.key === k)),
      JSON.stringify(dict.map((a) => a.key))
    )

    console.log('\n[2] 编辑语义')
    const upd1 = await callApi(
      mp,
      httpEvent('POST', `/api/admin/products/${prodId}`, {
        token,
        body: { attribute_power: 5 },
      })
    )
    check(
      '只改能力值不清归类',
      upd1.statusCode === 200 && upd1.parsed?.data?.attribute_key === 'tear_film' && upd1.parsed?.data?.attribute_power === 5,
      JSON.stringify(upd1.parsed?.data)
    )
    const upd2 = await callApi(
      mp,
      httpEvent('POST', `/api/admin/products/${prodId}`, {
        token,
        body: { attribute_key: '', attribute_power: 0, attribute_note: '' },
      })
    )
    check(
      '整组清空归类',
      upd2.statusCode === 200 && upd2.parsed?.data?.attribute_key === '' && upd2.parsed?.data?.attribute_power === 0,
      JSON.stringify(upd2.parsed?.data)
    )

    console.log('\n[3] 校验')
    const badKey = await callApi(
      mp,
      httpEvent('POST', '/api/admin/products', {
        token,
        body: {
          name: '非法属性测试',
          duration_days: 1,
          price: 1,
          attribute_key: 'not_a_key',
        },
      })
    )
    check('非法属性 key 被拒', badKey.statusCode === 400, `实际 ${badKey.statusCode} ${badKey.body}`)

    const badPower = await callApi(
      mp,
      httpEvent('POST', '/api/admin/products', {
        token,
        body: {
          name: '越界能力值测试',
          duration_days: 1,
          price: 1,
          attribute_key: 'eyelid',
          attribute_power: 6,
        },
      })
    )
    check('能力值越界被拒', badPower.statusCode === 400, `实际 ${badPower.statusCode} ${badPower.body}`)

    console.log('\n[4] 干预项目带属性创建')
    const item = await callApi(
      mp,
      httpEvent('POST', '/api/admin/intervention-items', {
        token,
        body: {
          name: `属性测试干预${Date.now() % 100000}`,
          category_key: 'home',
          attribute_key: 'eyelid',
          attribute_power: 3,
          attribute_note: '睑缘清洁',
        },
      })
    )
    check('干预项目创建成功', item.statusCode === 200, item.body)
    check(
      '干预项目返回属性字段',
      item.parsed?.data?.attribute_key === 'eyelid' && item.parsed?.data?.attribute_power === 3,
      JSON.stringify(item.parsed?.data)
    )
    const items = await callApi(mp, httpEvent('GET', '/api/admin/intervention-items', { token }))
    const itemRow = (items.parsed?.data?.items || []).find((x) => x.id === item.parsed?.data?.id)
    check('干预列表含属性字段', !!itemRow && itemRow.attribute_key === 'eyelid', JSON.stringify(itemRow))
    check('干预列表同样下发属性字典', (items.parsed?.data?.attributes || []).length === 5)

    console.log('\n[5] 存量无属性数据降级')
    const oldRow = (list.parsed?.data?.products || []).find((x) => x.id !== prodId && !x.attribute_key)
    if (oldRow) {
      check(
        '无属性老数据默认值不炸',
        oldRow.attribute_key === '' && oldRow.attribute_power === 0 && oldRow.attribute_note === '',
        JSON.stringify(oldRow)
      )
    } else {
      check('无属性老数据默认值不炸（本次列表无老数据，跳过对照）', true)
    }
  } finally {
    await mp.close()
    void adminToken
  }

  console.log('\n========================================')
  console.log(`通过 ${passed} / 失败 ${failed}`)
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
