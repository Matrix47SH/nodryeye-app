#!/usr/bin/env node
/**
 * Admin 运营接口端到端测试：反馈箱 / 需求墙 / 终端管理
 *
 * 覆盖本轮补上的三个「黑洞」：
 *   1. feedback    —— 患者能写，运营此前读不到（数据黑洞）
 *   2. feature_request —— 患者能看能投，运营此前没有状态管理入口
 *   3. terminal    —— 此前只有「新建 / 列表」，没有编辑与启停
 *
 * 同时验证权限边界：医生角色访问 admin 接口 → 403。
 *
 * 用法：node scripts/test-admin-ops-api.js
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

/** 通过 ops 造测试账号并登录拿 token */
async function createAccountAndLogin(mp, role, label) {
  // 手机号必须 1 开头共 11 位（ops 的 createDoctor 校验 /^1\d{10}$/）
  const phone = '136' + String(Date.now()).slice(-7) + (role === 'admin' ? '9' : '1')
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
  console.log('\n=== Admin 运营接口测试（反馈 / 需求墙 / 终端）===\n')

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  /** 测试中创建的反馈 / 需求 id（结束时清理） */
  const createdFeedbackIds = []
  const createdFeatureIds = []
  /** 终端 id（测试中新建 + 结束后删除） */
  const createdTerminalIds = []
  let adminToken = ''

  try {
    /* ---------- 1. 权限边界 ---------- */
    console.log('[1] 权限边界')

    const doctor = await createAccountAndLogin(mp, 'doctor', '运营测试医生')
    const admin = await createAccountAndLogin(mp, 'admin', '运营测试管理员')
    adminToken = admin.token

    for (const path of ['/api/admin/feedbacks', '/api/admin/features', '/api/admin/terminals']) {
      const res = await callApi(mp, httpEvent('GET', path, { token: doctor.token }))
      check(
        `医生访问 ${path} → 403`,
        res.statusCode === 403,
        `实际 ${res.statusCode} ${res.body}`,
      )
    }

    const noToken = await callApi(mp, httpEvent('GET', '/api/admin/feedbacks'))
    check(
      '无 token 访问 → 401/403',
      noToken.statusCode === 401 || noToken.statusCode === 403,
      `实际 ${noToken.statusCode}`,
    )

    /* ---------- 2. 反馈箱 ---------- */
    console.log('\n[2] 反馈箱（feedback）')

    const list = await callApi(mp, httpEvent('GET', '/api/admin/feedbacks', { token: admin.token }))
    check('列表返回 200', list.statusCode === 200, `实际 ${list.statusCode} ${list.body}`)
    check(
      '列表含 feedbacks 数组',
      list.parsed && list.parsed.data && Array.isArray(list.parsed.data.feedbacks),
      JSON.stringify(list.parsed && Object.keys(list.parsed.data || {})),
    )
    check(
      '反馈项字段完整',
      list.parsed &&
        list.parsed.data.feedbacks.length > 0 &&
        ['id', 'type', 'content', 'status', 'patientName'].every(
          (k) => k in list.parsed.data.feedbacks[0]
        ),
      JSON.stringify(list.parsed && list.parsed.data.feedbacks[0]),
    )

    // 患者端写入一条反馈 → admin 必须能读到（这是「黑洞」的核心断言）
    const submitted = await mp.evaluate(
      (envId) => {
        wx.cloud.init({ env: envId })
        return new Promise((resolve) => {
          wx.cloud
            .callFunction({
              name: 'patient',
              data: {
                action: 'submitFeedback',
                payload: {
                  type: 'suggestion',
                  content: `运营测试反馈 ${Date.now()}`,
                  contact: '',
                },
              },
            })
            .then((r) => resolve({ ok: true, result: r.result }))
            .catch((e) => resolve({ ok: false, message: String(e && e.errMsg ? e.errMsg : e) }))
        })
      },
      CLOUD_ENV_ID,
    )
    check(
      '患者端提交反馈成功',
      submitted.ok && submitted.result && submitted.result.ok === true,
      JSON.stringify(submitted),
    )

    const pendingList = await callApi(
      mp,
      httpEvent('GET', '/api/admin/feedbacks', { token: admin.token, query: { status: 'pending' } })
    )
    const pendingItems = (pendingList.parsed?.data?.feedbacks || []).filter((f) =>
      String(f.content || '').startsWith('运营测试反馈'),
    )
    check(
      'admin 能读到患者刚提交的反馈（黑洞已闭环）',
      pendingItems.length > 0,
      `待处理 ${pendingList.parsed?.data?.feedbacks?.length || 0} 条`,
    )

    if (pendingItems.length > 0) {
      const fbId = pendingItems[0].id
      createdFeedbackIds.push(fbId)

      const advance = await callApi(
        mp,
        httpEvent('POST', `/api/admin/feedbacks/${fbId}`, {
          token: admin.token,
          body: { status: 'processing' },
        })
      )
      check(
        '推进反馈状态成功',
        advance.statusCode === 200 && advance.parsed?.data?.status === 'processing',
        `实际 ${advance.statusCode} ${advance.body}`,
      )

      const reply = await callApi(
        mp,
        httpEvent('POST', `/api/admin/feedbacks/${fbId}`, {
          token: admin.token,
          body: { status: 'processing', reply: '已收到，正在处理' },
        })
      )
      check('写处理备注成功', reply.statusCode === 200, `实际 ${reply.statusCode}`)

      const badStatus = await callApi(
        mp,
        httpEvent('POST', `/api/admin/feedbacks/${fbId}`, {
          token: admin.token,
          body: { status: 'not_a_status' },
        })
      )
      check(
        '非法状态被拒',
        badStatus.statusCode === 400 && /状态/.test(badStatus.parsed?.message || ''),
        `实际 ${badStatus.statusCode} ${badStatus.body}`,
      )
    }

    /* ---------- 3. 需求墙 ---------- */
    console.log('\n[3] 需求墙（feature_request）')

    const create = await callApi(
      mp,
      httpEvent('POST', '/api/admin/features', {
        token: admin.token,
        body: { title: `运营测试需求 ${Date.now()}`, desc: '测试用' },
      })
    )
    check('新建需求成功', create.statusCode === 200, `实际 ${create.statusCode} ${create.body}`)
    const featureId = create.parsed?.data?.id
    check('新建返回 id', !!featureId, create.body)
    if (featureId) createdFeatureIds.push(featureId)
    check(
      '新建后状态为 candidate',
      create.parsed?.data?.status === 'candidate',
      JSON.stringify(create.parsed?.data),
    )

    const noTitle = await callApi(
      mp,
      httpEvent('POST', '/api/admin/features', { token: admin.token, body: { title: '  ' } })
    )
    check(
      '标题为空被拒',
      noTitle.statusCode === 400 && /标题/.test(noTitle.parsed?.message || ''),
      `实际 ${noTitle.statusCode} ${noTitle.body}`,
    )

    const featureList = await callApi(
      mp,
      httpEvent('GET', '/api/admin/features', { token: admin.token })
    )
    check(
      '需求列表含新建项',
      (featureList.parsed?.data?.features || []).some((f) => f.id === featureId),
      `共 ${featureList.parsed?.data?.features?.length || 0} 条`,
    )
    check(
      '需求项不含 voted_users（不下发投票者身份）',
      featureList.parsed?.data?.features?.every((f) => !('voted_users' in f)),
      '',
    )

    if (featureId) {
      const update = await callApi(
        mp,
        httpEvent('POST', `/api/admin/features/${featureId}`, {
          token: admin.token,
          body: { status: 'developing' },
        })
      )
      check(
        '推进需求状态成功',
        update.statusCode === 200 && update.parsed?.data?.status === 'developing',
        `实际 ${update.statusCode} ${update.body}`,
      )

      const badStatus = await callApi(
        mp,
        httpEvent('POST', `/api/admin/features/${featureId}`, {
          token: admin.token,
          body: { status: 'unknown' },
        })
      )
      check(
        '非法需求状态被拒',
        badStatus.statusCode === 400 && /状态/.test(badStatus.parsed?.message || ''),
        `实际 ${badStatus.statusCode}`,
      )
    }

    /* ---------- 4. 终端管理 ---------- */
    console.log('\n[4] 终端管理')

    const orgs = await callApi(mp, httpEvent('GET', '/api/admin/orgs', { token: admin.token }))
    const orgList = orgs.parsed?.data?.orgs || []
    check('能取到机构列表', orgList.length > 0, `${orgList.length} 家`)

    if (orgList.length === 0) {
      check('跳过终端新建（无机构可挂）', true)
    } else {
      const orgId = orgList[0].id
      const termName = `运营测试终端 ${Date.now()}`

      const createTerm = await callApi(
        mp,
        httpEvent('POST', '/api/admin/terminals', {
          token: admin.token,
          body: { orgId, name: termName, province: '浙江省', city: '杭州市' },
        })
      )
      check(
        '新建终端成功',
        createTerm.statusCode === 200,
        `实际 ${createTerm.statusCode} ${createTerm.body}`,
      )
      const termId = createTerm.parsed?.data?.id
      if (termId) createdTerminalIds.push(termId)

      if (termId) {
        const rename = await callApi(
          mp,
          httpEvent('POST', `/api/admin/terminals/${termId}`, {
            token: admin.token,
            body: { name: `${termName}-改`, city: '宁波市' },
          })
        )
        check(
          '编辑终端成功',
          rename.statusCode === 200,
          `实际 ${rename.statusCode} ${rename.body}`,
        )

        const afterList = await callApi(
          mp,
          httpEvent('GET', '/api/admin/terminals', { token: admin.token })
        )
        const edited = (afterList.parsed?.data?.terminals || []).find((t) => t.id === termId)
        check(
          '编辑已落库（名称与城市都改了）',
          edited && edited.name === `${termName}-改` && edited.city === '宁波市',
          JSON.stringify(edited),
        )

        const disable = await callApi(
          mp,
          httpEvent('POST', `/api/admin/terminals/${termId}/status`, {
            token: admin.token,
            body: { status: 'disabled' },
          })
        )
        check(
          '停用终端成功',
          disable.statusCode === 200 && disable.parsed?.data?.status === 'disabled',
          `实际 ${disable.statusCode} ${disable.body}`,
        )

        const badStatus = await callApi(
          mp,
          httpEvent('POST', `/api/admin/terminals/${termId}/status`, {
            token: admin.token,
            body: { status: 'whatever' },
          })
        )
        check(
          '非法终端状态被拒',
          badStatus.statusCode === 400 && /状态/.test(badStatus.parsed?.message || ''),
          `实际 ${badStatus.statusCode}`,
        )

        const noName = await callApi(
          mp,
          httpEvent('POST', `/api/admin/terminals/${termId}`, {
            token: admin.token,
            body: { name: '   ' },
          })
        )
        check(
          '终端名称清空被拒',
          noName.statusCode === 400 && /名称/.test(noName.parsed?.message || ''),
          `实际 ${noName.statusCode} ${noName.body}`,
        )
      }
    }
  } finally {
    // 清理：反馈改状态、需求改状态、终端改状态（不硬删，避免误删运营数据）
    if (adminToken) {
      for (const id of createdFeedbackIds) {
        await callApi(
          mp,
          httpEvent('POST', `/api/admin/feedbacks/${id}`, {
            token: adminToken,
            body: { status: 'closed', reply: '（自动化测试数据）' },
          })
        ).catch(() => {})
      }
      for (const id of createdFeatureIds) {
        await callApi(
          mp,
          httpEvent('POST', `/api/admin/features/${id}`, {
            token: adminToken,
            body: { status: 'launched' },
          })
        ).catch(() => {})
      }
      for (const id of createdTerminalIds) {
        await callApi(
          mp,
          httpEvent('POST', `/api/admin/terminals/${id}/status`, {
            token: adminToken,
            body: { status: 'disabled' },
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
