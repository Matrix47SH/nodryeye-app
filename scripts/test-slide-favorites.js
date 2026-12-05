#!/usr/bin/env node
/**
 * 图文收藏（slide_favorite）端到端测试
 *
 * 覆盖：
 *   1. toggle 幂等翻转（收藏 ↔ 取消）
 *   2. 收藏态标注（getOnboardingSlides / getSlide 带 favorited）
 *   3. 我的收藏列表：字段完整、按收藏时间倒序
 *   4. 边界：收藏不存在的图文被拒 · admin 停用后收藏沉淀仍在 · 已删除自动失效
 *
 * 用法：node scripts/test-slide-favorites.js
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
    payload
  )
}

async function createAdminAndLogin(mp) {
  const phone = '137' + String(Date.now()).slice(-8)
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
    { phone, password: TEST_PASSWORD, name: '收藏测试管理员', role: 'admin' }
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
  console.log('\n=== 图文收藏（slide_favorite）测试 ===\n')

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  const cleanup = []
  let adminToken = ''

  try {
    const token = await createAdminAndLogin(mp)
    adminToken = token

    // 造两张测试图文（自建自删，不动运营的真实内容）
    const mkSlide = async (title) => {
      const res = await callApi(
        mp,
        httpEvent('POST', '/api/admin/slides', {
          token,
          body: { title, subtitle: '收藏测试', body: `${title} 的正文内容`, kind: 'tip', theme: 'moss' },
        })
      )
      if (res.statusCode !== 200 || !res.parsed?.data?.id) {
        throw new Error(`建测试图文失败：${res.body}`)
      }
      cleanup.push(res.parsed.data.id)
      return res.parsed.data.id
    }
    const slideA = await mkSlide(`收藏测试A${Date.now() % 100000}`)
    const slideB = await mkSlide(`收藏测试B${Date.now() % 100000}`)

    console.log('[1] toggle 幂等翻转')
    const t1 = await callPatient(mp, 'toggleSlideFavorite', { id: slideA })
    check('收藏成功 → favorited=true', t1.result?.data?.favorited === true, JSON.stringify(t1.result))
    const t2 = await callPatient(mp, 'toggleSlideFavorite', { id: slideA })
    check('再点一次 → favorited=false', t2.result?.data?.favorited === false, JSON.stringify(t2.result))
    const t3 = await callPatient(mp, 'toggleSlideFavorite', { id: slideA })
    check('又收藏回来 → favorited=true', t3.result?.data?.favorited === true, JSON.stringify(t3.result))

    console.log('\n[2] 收藏态标注')
    const single = await callPatient(mp, 'getSlide', { id: slideA })
    check('getSlide 带 favorited=true', single.result?.data?.slide?.favorited === true, JSON.stringify(single.result?.data?.slide?.favorited))
    const list = await callPatient(mp, 'getOnboardingSlides')
    const inList = (list.result?.data?.slides || []).find((s) => s.id === slideA)
    check('getOnboardingSlides 里该条 favorited=true', !!inList && inList.favorited === true, JSON.stringify(inList && inList.favorited))
    const other = (list.result?.data?.slides || []).find((s) => s.id === slideB)
    check('未收藏的条目 favorited=false', !!other && other.favorited === false, JSON.stringify(other && other.favorited))

    console.log('\n[3] 我的收藏列表')
    await callPatient(mp, 'toggleSlideFavorite', { id: slideB })
    const favs = await callPatient(mp, 'listMySlideFavorites')
    const favList = favs.result?.data?.slides || []
    const posA = favList.findIndex((s) => s.id === slideA)
    const posB = favList.findIndex((s) => s.id === slideB)
    check('两张都在收藏列表', posA >= 0 && posB >= 0, `A@${posA} B@${posB}`)
    // B 后收藏 → 倒序应排在 A 前面
    check('按收藏时间倒序（后收藏的在前）', posB === 0 && posA === 1, `A@${posA} B@${posB}`)
    const rowA = favList[posA]
    check(
      '收藏行字段完整（title/body/kind/favorited_at）',
      !!rowA.title && !!rowA.body && !!rowA.kind && !!rowA.favorited_at,
      JSON.stringify(Object.keys(rowA || {}))
    )

    console.log('\n[4] 边界')
    const bad = await callPatient(mp, 'toggleSlideFavorite', { id: 'nonexistent_slide_id' })
    check('收藏不存在的图文被拒', bad.result?.ok === false, JSON.stringify(bad.result))

    // admin 停用 → 收藏沉淀仍在（用户自己的收集不该被下线动作清掉）
    const dis = await callApi(
      mp,
      httpEvent('POST', `/api/admin/slides/${slideA}/status`, { token, body: { enabled: false } })
    )
    check('admin 停用成功', dis.statusCode === 200, dis.body)
    const favs2 = await callPatient(mp, 'listMySlideFavorites')
    const stillThere = (favs2.result?.data?.slides || []).some((s) => s.id === slideA)
    check('停用后收藏列表仍含该卡片', stillThere)
    const gone = await callPatient(mp, 'getSlide', { id: slideA })
    check('但详情页按「已下线」处理（slide=null）', gone.result?.data?.slide === null, JSON.stringify(gone.result?.data))

    // 停用状态下仍可取消收藏
    const un = await callPatient(mp, 'toggleSlideFavorite', { id: slideA })
    check('停用后仍可取消收藏', un.result?.data?.favorited === false, JSON.stringify(un.result))

    // 图文删除 → 收藏自动失效
    const del = await callApi(
      mp,
      httpEvent('POST', `/api/admin/slides/${slideB}/delete`, { token, body: {} })
    )
    check('admin 删除图文成功', del.statusCode === 200, del.body)
    const favs3 = await callPatient(mp, 'listMySlideFavorites')
    const afterDelete = (favs3.result?.data?.slides || []).some((s) => s.id === slideB)
    check('删除后收藏列表不再返回该卡片', !afterDelete)
  } finally {
    // 清理剩余测试图文（已删的会返回「图文不存在」，忽略即可）
    for (const id of cleanup) {
      try {
        await callApi(mp, httpEvent('POST', `/api/admin/slides/${id}/delete`, { token: adminToken, body: {} }))
      } catch {
        // 清理失败不影响测试结论
      }
    }
    await mp.close()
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
