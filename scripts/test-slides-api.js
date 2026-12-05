#!/usr/bin/env node
/**
 * 开屏 Hero 图文（onboarding_slide）admin CRUD 端到端测试
 *
 * 覆盖：
 *   1. 权限边界：医生角色访问 admin 图文接口 → 403
 *   2. 列表 / 新建 / 编辑 / 启停 / 删除 / 排序
 *   3. 字段校验：标题必填、非法主题/类型被拒、外链被清空
 *   4. 患者端公开读：只返回 enabled 的
 *   5. 清理：测试完删掉自己建的图文，不污染运营数据
 *
 * 用法：node scripts/test-slides-api.js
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

/** 通过开发者工具通道调用 api 云函数，传入模拟 HTTP 事件 */
async function callApi(mp, httpEvent) {
  const res = await mp.evaluate(
    (envId, event) => {
      wx.cloud.init({ env: envId })
      return new Promise((resolve) => {
        wx.cloud
          .callFunction({ name: 'api', data: event })
          .then((r) => resolve({ ok: true, result: r.result }))
          .catch((e) => resolve({ ok: false, message: String(e && e.errMsg ? e.errMsg : err) }))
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

/** 通过 ops 造一个测试账号并登录拿 token */
async function createAccountAndLogin(mp, role, label) {
  // 手机号必须是 1 开头共 11 位（ops 的 createDoctor 校验 /^1\d{10}$/）
  // 138 + 7 位时间戳 + 1 位角色标记 = 11 位
  const phone = '138' + String(Date.now()).slice(-7) + (role === 'admin' ? '9' : '1')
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
    throw new Error(`创建 ${label} 账号失败：${JSON.stringify(created)}`)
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
  console.log('\n=== 开屏图文 admin CRUD 测试 ===\n')

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  /** 本次测试创建的图文 id（结束时清理） */
  const createdIds = []
  /** admin token 必须在 try 外声明 —— finally 里要用它清理 */
  let adminToken = ''

  try {
    /* ---------- 1. 权限边界 ---------- */
    console.log('[1] 权限边界')

    const doctor = await createAccountAndLogin(mp, 'doctor', '图文测试医生')
    const admin = await createAccountAndLogin(mp, 'admin', '图文测试管理员')
    adminToken = admin.token

    const doctorList = await callApi(mp, httpEvent('GET', '/api/admin/slides', { token: doctor.token }))
    check(
      '医生角色访问 admin 图文接口 → 403',
      doctorList.statusCode === 403,
      `实际 ${doctorList.statusCode} ${doctorList.body}`
    )

    const doctorCreate = await callApi(
      mp,
      httpEvent('POST', '/api/admin/slides', { token: doctor.token, body: { title: '越权测试' } })
    )
    check(
      '医生角色新建图文 → 403',
      doctorCreate.statusCode === 403,
      `实际 ${doctorCreate.statusCode}`
    )

    const noToken = await callApi(mp, httpEvent('GET', '/api/admin/slides'))
    check(
      '无 token 访问 → 401/403',
      noToken.statusCode === 401 || noToken.statusCode === 403,
      `实际 ${noToken.statusCode}`
    )

    /* ---------- 2. 列表 ---------- */
    console.log('\n[2] 列表')

    const list = await callApi(mp, httpEvent('GET', '/api/admin/slides', { token: admin.token }))
    check('admin 列表返回 200', list.statusCode === 200, `实际 ${list.statusCode} ${list.body}`)
    check(
      '列表含 slides 数组',
      list.parsed && list.parsed.data && Array.isArray(list.parsed.data.slides),
      JSON.stringify(list.parsed && Object.keys(list.parsed.data || {}))
    )
    check(
      '列表项字段完整（id/title/theme/kind/order/enabled）',
      list.parsed &&
        list.parsed.data.slides.length > 0 &&
        ['id', 'title', 'theme', 'kind', 'order', 'enabled'].every(
          (k) => k in list.parsed.data.slides[0]
        ),
      JSON.stringify(list.parsed && list.parsed.data.slides[0])
    )

    /* ---------- 3. 新建 ---------- */
    console.log('\n[3] 新建')

    const title = `图文测试-${Date.now()}`
    const create = await callApi(
      mp,
      httpEvent('POST', '/api/admin/slides', {
        token: admin.token,
        body: {
          title,
          subtitle: '这是副标题',
          body: '这是正文\n第二段',
          link: '/pages/trend/index',
          image_url: 'https://example.com/a.jpg',
          theme: 'moss',
          kind: 'tip',
          order: 88,
          enabled: true,
        },
      })
    )
    check('新建成功返回 200', create.statusCode === 200, `实际 ${create.statusCode} ${create.body}`)
    const slideId = create.parsed && create.parsed.data && create.parsed.data.id
    check('新建返回 id', !!slideId, create.body)
    if (slideId) createdIds.push(slideId)

    check(
      '新建后字段写入正确',
      create.parsed &&
        create.parsed.data &&
        create.parsed.data.title === title &&
        create.parsed.data.body === '这是正文\n第二段' &&
        create.parsed.data.theme === 'moss' &&
        create.parsed.data.kind === 'tip' &&
        create.parsed.data.order === 88,
      JSON.stringify(create.parsed && create.parsed.data)
    )

    const noTitle = await callApi(
      mp,
      httpEvent('POST', '/api/admin/slides', { token: admin.token, body: { title: '  ' } })
    )
    check(
      '标题为空被拒',
      noTitle.statusCode === 400 && /标题/.test(noTitle.parsed?.message || ''),
      `实际 ${noTitle.statusCode} ${noTitle.body}`
    )

    const badTheme = await callApi(
      mp,
      httpEvent('POST', '/api/admin/slides', {
        token: admin.token,
        body: { title: '主题非法', theme: 'rainbow' },
      })
    )
    check(
      '非法主题被拒',
      badTheme.statusCode === 400 && /主题/.test(badTheme.parsed?.message || ''),
      `实际 ${badTheme.statusCode} ${badTheme.body}`
    )

    const badKind = await callApi(
      mp,
      httpEvent('POST', '/api/admin/slides', {
        token: admin.token,
        body: { title: '类型非法', kind: 'news' },
      })
    )
    check(
      '非法内容类型被拒',
      badKind.statusCode === 400 && /类型/.test(badKind.parsed?.message || ''),
      `实际 ${badKind.statusCode} ${badKind.body}`
    )

    /* ---------- 4. 外链与非法图片被清空 ---------- */
    console.log('\n[4] 链接与图片白名单')

    const extLink = await callApi(
      mp,
      httpEvent('POST', '/api/admin/slides', {
        token: admin.token,
        body: { title: `外链测试-${Date.now()}`, link: 'https://evil.example.com' },
      })
    )
    check(
      '站外链接被清空（只允许 /pages/）',
      extLink.statusCode === 200 && extLink.parsed?.data?.link === '',
      JSON.stringify(extLink.parsed?.data)
    )
    if (extLink.parsed?.data?.id) createdIds.push(extLink.parsed.data.id)

    const badImage = await callApi(
      mp,
      httpEvent('POST', '/api/admin/slides', {
        token: admin.token,
        body: { title: `图片测试-${Date.now()}`, image_url: 'javascript:alert(1)' },
      })
    )
    check(
      '非 https / 非 cloud:// 图片地址被清空',
      badImage.statusCode === 200 && badImage.parsed?.data?.image_url === '',
      JSON.stringify(badImage.parsed?.data)
    )
    if (badImage.parsed?.data?.id) createdIds.push(badImage.parsed.data.id)

    /* ---------- 5. 编辑 ---------- */
    console.log('\n[5] 编辑')

    const update = await callApi(
      mp,
      httpEvent('POST', `/api/admin/slides/${slideId}`, {
        token: admin.token,
        body: { title: `${title}-改`, subtitle: '改过的副标题' },
      })
    )
    check('编辑返回 200', update.statusCode === 200, `实际 ${update.statusCode} ${update.body}`)
    check(
      '编辑只改传入字段（theme 保持不变）',
      update.parsed?.data?.title === `${title}-改` &&
        update.parsed?.data?.subtitle === '改过的副标题' &&
        update.parsed?.data?.theme === 'moss',
      JSON.stringify(update.parsed?.data)
    )

    /* ---------- 6. 启停 ---------- */
    console.log('\n[6] 启停')

    const disable = await callApi(
      mp,
      httpEvent('POST', `/api/admin/slides/${slideId}/status`, {
        token: admin.token,
        body: { enabled: false },
      })
    )
    check(
      '停用成功',
      disable.statusCode === 200 && disable.parsed?.data?.enabled === false,
      `实际 ${disable.statusCode} ${disable.body}`
    )

    /* ---------- 7. 患者端公开读 ---------- */
    console.log('\n[7] 患者端公开读')

    const patient = await mp.evaluate(
      (envId) => {
        wx.cloud.init({ env: envId })
        return new Promise((resolve) => {
          wx.cloud
            .callFunction({ name: 'patient', data: { action: 'getOnboardingSlides' } })
            .then((r) => resolve({ ok: true, result: r.result }))
            .catch((e) => resolve({ ok: false, message: String(e && e.errMsg ? e.errMsg : e) }))
        })
      },
      CLOUD_ENV_ID,
    )
    const pubSlides =
      patient.ok && patient.result && patient.result.data ? patient.result.data.slides : null
    check(
      '患者端能读到开屏图文',
      Array.isArray(pubSlides) && pubSlides.length > 0,
      JSON.stringify(patient)
    )
    check(
      '已停用的图文不出现在患者端',
      Array.isArray(pubSlides) && !pubSlides.some((s) => s.id === slideId),
      `slideId=${slideId}`
    )
    check(
      '患者端字段含 theme/kind',
      Array.isArray(pubSlides) && pubSlides.length > 0 && 'theme' in pubSlides[0] && 'kind' in pubSlides[0],
      JSON.stringify(pubSlides && pubSlides[0])
    )

    /* ---------- 7b. 单条正文（阅读页） ---------- */
    console.log('\n[7b] 单条正文（患者端阅读页）')

    // slideId 在上一步被停用了 —— 先重新启用才能测「正文可读」
    await callApi(
      mp,
      httpEvent('POST', `/api/admin/slides/${slideId}/status`, {
        token: admin.token,
        body: { enabled: true },
      })
    )

    const oneSlide = await mp.evaluate(
      (envId, id) => {
        wx.cloud.init({ env: envId })
        return new Promise((resolve) => {
          wx.cloud
            .callFunction({ name: 'patient', data: { action: 'getSlide', payload: { id } } })
            .then((r) => resolve({ ok: true, result: r.result }))
            .catch((e) => resolve({ ok: false, message: String(e && e.errMsg ? e.errMsg : e) }))
        })
      },
      CLOUD_ENV_ID,
      slideId,
    )
    check(
      '患者能读到单条正文',
      oneSlide.ok && oneSlide.result?.data?.slide?.body === '这是正文\n第二段',
      JSON.stringify(oneSlide.result?.data?.slide || oneSlide.result)
    )

    // 再停用 → 正文也不该能读到（内容已下线）
    await callApi(
      mp,
      httpEvent('POST', `/api/admin/slides/${slideId}/status`, {
        token: admin.token,
        body: { enabled: false },
      })
    )

    const afterDisable = await mp.evaluate(
      (envId, id) => {
        wx.cloud.init({ env: envId })
        return new Promise((resolve) => {
          wx.cloud
            .callFunction({ name: 'patient', data: { action: 'getSlide', payload: { id } } })
            .then((r) => resolve({ ok: true, result: r.result }))
            .catch((e) => resolve({ ok: false, message: String(e && e.errMsg ? e.errMsg : e) }))
        })
      },
      CLOUD_ENV_ID,
      slideId,
    )
    check(
      '停用后正文不可读（内容已下线）',
      afterDisable.result?.data?.slide === null,
      JSON.stringify(afterDisable.result?.data)
    )

    const offline = await mp.evaluate(
      (envId) => {
        wx.cloud.init({ env: envId })
        return new Promise((resolve) => {
          wx.cloud
            .callFunction({
              name: 'patient',
              data: { action: 'getSlide', payload: { id: 'not_a_real_slide_id' } },
            })
            .then((r) => resolve({ ok: true, result: r.result }))
            .catch((e) => resolve({ ok: false, message: String(e && e.errMsg ? e.errMsg : e) }))
        })
      },
      CLOUD_ENV_ID,
    )
    check(
      '不存在的 id 返回空 slide（不报错）',
      offline.result?.data?.slide === null || offline.result?.data?.slide === undefined,
      JSON.stringify(offline.result?.data)
    )

    /* ---------- 8. 排序 ---------- */
    console.log('\n[8] 排序')

    const all = await callApi(mp, httpEvent('GET', '/api/admin/slides', { token: admin.token }))
    const slidesNow = all.parsed?.data?.slides || []
    const ids = slidesNow.map((s) => s.id)
    const reversed = [...ids].reverse()
    // 记录每条的原始 order（排序测试会改掉，结束时必须逐条还原 —— 测试不能污染运营数据）
    const originalOrders = new Map(slidesNow.map((s) => [s.id, s.order]))

    const reorder = await callApi(
      mp,
      httpEvent('POST', '/api/admin/slides-order', { token: admin.token, body: { ids: reversed } })
    )
    check('排序接口返回 200', reorder.statusCode === 200, `实际 ${reorder.statusCode} ${reorder.body}`)

    const after = await callApi(mp, httpEvent('GET', '/api/admin/slides', { token: admin.token }))
    const afterIds = (after.parsed?.data?.slides || []).map((s) => s.id)
    check(
      '排序生效（列表顺序与传入一致）',
      JSON.stringify(afterIds) === JSON.stringify(reversed),
      `期望 ${reversed.length} 项，实际 ${afterIds.length} 项`
    )

    // 逐条还原原始 order（而不是只还原 id 顺序 —— 那样会让 seed 数据的 order 漂移）
    for (const [id, order] of originalOrders) {
      await callApi(
        mp,
        httpEvent('POST', `/api/admin/slides/${id}`, {
          token: admin.token,
          body: { order },
        })
      )
    }

    /* ---------- 9. 删除 ---------- */
    console.log('\n[9] 删除')

    const del = await callApi(
      mp,
      httpEvent('POST', `/api/admin/slides/${slideId}/delete`, { token: admin.token, body: {} })
    )
    check('删除成功', del.statusCode === 200, `实际 ${del.statusCode} ${del.body}`)

    const delAgain = await callApi(
      mp,
      httpEvent('POST', `/api/admin/slides/${slideId}/delete`, { token: admin.token, body: {} })
    )
    check(
      '删除不存在的图文 → 400',
      delAgain.statusCode === 400 && /不存在/.test(delAgain.parsed?.message || ''),
      `实际 ${delAgain.statusCode} ${delAgain.body}`
    )
  } finally {
    // 清理：删掉本次测试建的所有图文（删失败的会在报告里提示）
    if (adminToken) {
      for (const id of createdIds) {
        try {
          await callApi(
            mp,
            httpEvent('POST', `/api/admin/slides/${id}/delete`, { token: adminToken, body: {} })
          )
        } catch {
          console.log(`  ⚠ 清理图文 ${id} 失败`)
        }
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
