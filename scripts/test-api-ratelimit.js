#!/usr/bin/env node
/**
 * api 云函数限频与路由的本地单元测试
 *
 * 为什么单独拆一个本地测试：
 *   限频要连续打 14 次请求，走云端会把微信开发者工具打崩（Connection closed），
 *   而限频逻辑本身是纯内存的，本地测更稳也更快。
 *
 * 用 stub 替换 wx-server-sdk，只验证路由匹配、状态码、限频，不碰数据库。
 *
 * 用法：node scripts/test-api-ratelimit.js
 */
const Module = require('module')
const path = require('path')

const API_DIR = path.resolve(__dirname, '..', 'cloud', 'functions', 'api')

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

/* ---------- stub wx-server-sdk ---------- */
const stub = {
  init: () => {},
  DYNAMIC_CURRENT_ENV: 'env',
  database: () => ({
    collection: () => ({
      where: () => ({
        limit: () => ({
          get: async () => ({ data: [] }),
          orderBy: () => ({ limit: () => ({ get: async () => ({ data: [] }) }) }),
        }),
      }),
      doc: () => ({ get: async () => null, update: async () => ({}) }),
      limit: () => ({ get: async () => ({ data: [] }) }),
    }),
    command: {},
  }),
  getWXContext: () => ({ OPENID: '' }),
}

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'wx-server-sdk') return 'wx-server-sdk-stub'
  return origResolve.call(this, request, ...args)
}
require.cache['wx-server-sdk-stub'] = {
  id: 'wx-server-sdk-stub',
  filename: 'wx-server-sdk-stub',
  loaded: true,
  exports: stub,
}

/* ---------- 加载被测模块 ---------- */
const api = require(path.join(API_DIR, 'index.js'))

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

function parse(res) {
  try {
    return JSON.parse(String(res.body))
  } catch {
    return null
  }
}

async function main() {
  console.log('\n=== api 限频与路由（本地单元测试）===\n')

  /* ---------- 1. 路由状态码 ---------- */
  console.log('[1] 路由状态码')

  let r = await api.main(httpEvent('GET', '/api/nope'))
  check('未知路径 → 404', r.statusCode === 404, `实际 ${r.statusCode}`)
  check('404 body 是 JSON', parse(r) !== null)
  check('404 body.ok=false', parse(r) && parse(r).ok === false)

  r = await api.main(httpEvent('POST', '/api/doctor/stats'))
  check('方法不匹配 → 405', r.statusCode === 405, `实际 ${r.statusCode}`)
  check('405 带 Allow 头', /GET/.test(String((r.headers || {}).Allow || '')))

  r = await api.main(httpEvent('GET', '/api/doctor/patients'))
  check('无 token → 401', r.statusCode === 401, `实际 ${r.statusCode}`)
  check(
    '401 提示未登录',
    parse(r) && /未登录/.test(parse(r).message || ''),
    JSON.stringify(parse(r))
  )

  r = await api.main(httpEvent('GET', '/api/doctor/patients/p_001', { query: { range: '7' } }))
  check('患者详情路径参数命中 action（非 404）', r.statusCode !== 404, `实际 ${r.statusCode}`)

  r = await api.main(httpEvent('GET', '/api/doctor/patients/'))
  check('尾斜杠归一化后仍能路由', r.statusCode !== 404, `实际 ${r.statusCode}`)

  r = await api.main(httpEvent('GET', '/api/doctor/patients/p_001?range=90'))
  check('URL 带查询串仍能路由', r.statusCode !== 404, `实际 ${r.statusCode}`)

  /* ---------- 2. 登录限频 ---------- */
  console.log('\n[2] 登录限频（10 次/分钟）')

  const phone = '13800009999'
  let sawLimit = false
  let limitRes = null
  for (let i = 0; i < 14; i += 1) {
    const res = await api.main(
      httpEvent('POST', '/api/auth/login', { body: { phone, password: 'x' } })
    )
    if (res.statusCode === 429) {
      sawLimit = true
      limitRes = res
      break
    }
  }
  check('连续登录触发 429', sawLimit)
  if (limitRes) {
    check('429 带 Retry-After 头', !!limitRes.headers['Retry-After'])
    check('429 提示含「频繁」', /频繁/.test(parse(limitRes).message || ''))
  }

  console.log('\n[3] 不同手机号独立计数')
  // 前一个手机号已被限频，新手机号的前 10 次应当正常通过（未继承计数）
  let earlyLimit = false
  for (let i = 0; i < 5; i += 1) {
    const res = await api.main(
      httpEvent('POST', '/api/auth/login', { body: { phone: '13800008888', password: 'x' } })
    )
    if (res.statusCode === 429) {
      earlyLimit = true
      break
    }
  }
  check('换手机号后不继承前一个的计数', !earlyLimit)

  console.log('\n[4] 注册接口独立限频（5 次/分钟）')
  let regLimited = false
  for (let i = 0; i < 8; i += 1) {
    const res = await api.main(
      httpEvent('POST', '/api/auth/register', {
        body: { phone: '13700007777', password: '12345678', name: 'x', inviteCode: 'Y' },
      })
    )
    if (res.statusCode === 429) {
      regLimited = true
      break
    }
  }
  check('注册接口有自己的限频额度', regLimited)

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
