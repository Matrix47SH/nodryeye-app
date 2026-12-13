#!/usr/bin/env node
/**
 * 内部调用鉴权 —— 本地单元测试（stub wx-server-sdk，不连云）
 *
 * 为什么需要本地测试：
 *   开发者工具里调用云函数时 SOURCE 恒为 'wx_devtools'，
 *   真实小程序用户是 'wx_client' —— 这条分支在开发者工具里测不出来，
 *   只能 stub getWXContext 精确构造。
 *
 * 覆盖：
 *   1. SOURCE=wx_client + 正确密钥 → 拒绝（小程序端拿不到密钥也拿不到来源白名单）
 *   2. SOURCE=wx_http + 正确密钥 → 拒绝
 *   3. SOURCE=wx_trigger + 正确密钥 → 放行（定时触发器）
 *   4. SOURCE=wx_devtools + 正确密钥 → 放行（开发者工具内部调用）
 *   5. SOURCE='scf' + 正确密钥 → 放行（云函数→云函数调用，实测值）
 *   6. SOURCE 为逗号组合值（如 'wx_devtools,scf' / 'wx_client,scf'）→ 放行
 *   7. 客户端直达（'wx_client' / 'wx_http' / 'wx_client,wx_http'）→ 拒绝
 *   8. SOURCE 空 + 正确密钥 → 拒绝（拿不到来源 fail closed）
 *   9. 未配置 INTERNAL_KEY → 一律拒绝（fail closed）
 *  10. 错密钥 + 可信来源 → 拒绝
 *
 * 用法：node scripts/test-internal-auth-unit.js
 */
const path = require('path')
const Module = require('module')
const assert = require('assert')

const PROJECT_PATH = path.resolve(__dirname, '..')
const INTERNAL_AUTH_PATH = path.join(
  PROJECT_PATH,
  'cloud',
  'functions',
  '_shared',
  'internal-auth.js',
)
const SECRETS_PATH = path.join(PROJECT_PATH, 'cloud', 'functions', '_shared', 'secrets.js')

let pass = 0
let fail = 0
const failures = []

function check(label, cond, extra = '') {
  if (cond) {
    pass++
    console.log(`  ✓ ${label}${extra ? ' — ' + extra : ''}`)
  } else {
    fail++
    failures.push(`${label}${extra ? ' — ' + extra : ''}`)
    console.log(`  ✗ ${label}${extra ? ' — ' + extra : ''}`)
  }
}

/* ---------- stub wx-server-sdk（按测试用例切换 SOURCE） ---------- */

let currentSource = ''
const stub = {
  init: () => {},
  DYNAMIC_CURRENT_ENV: 'env',
  getWXContext: () => ({ SOURCE: currentSource, OPENID: '' }),
  database: () => ({
    collection: () => ({
      where: () => ({ limit: () => ({ get: async () => ({ data: [] }) }) }),
      doc: () => ({ get: async () => null, update: async () => ({}) }),
      limit: () => ({ get: async () => ({ data: [] }) }),
    }),
    command: {},
  }),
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

/* ---------- stub secrets（可控 INTERNAL_KEY） ---------- */

let fakeInternalKey = 'test-internal-key-0123456789abcdef'
require.cache[SECRETS_PATH] = {
  id: SECRETS_PATH,
  filename: SECRETS_PATH,
  loaded: true,
  exports: {
    getSecret: (name) => (name === 'INTERNAL_KEY' ? fakeInternalKey : ''),
    requireSecret: (name) => {
      const v = name === 'INTERNAL_KEY' ? fakeInternalKey : ''
      if (!v) throw new Error(`${name} 未配置`)
      return v
    },
    loadLocalSecrets: () => ({ INTERNAL_KEY: fakeInternalKey }),
  },
}

const { isInternalCall, requireInternalCall } = require(INTERNAL_AUTH_PATH)

/* ---------- 用例 ---------- */

console.log('\n=== 内部调用鉴权 · 本地单元测试 ===\n')

console.log('[1] 小程序端 / HTTP 来源 → 必须拒绝')
for (const src of ['wx_client', 'wx_http', 'wx_crawler', 'wx_paycallback']) {
  currentSource = src
  const allowed = isInternalCall({ internalKey: fakeInternalKey })
  check(`SOURCE=${src} 被拒`, allowed === false)
}

console.log('\n[2] 定时触发器 / 开发者工具 / 云调用 → 必须放行')
for (const src of ['wx_devtools', 'scf']) {
  currentSource = src
  const allowed = isInternalCall({ internalKey: fakeInternalKey })
  check(`SOURCE=${src} 放行`, allowed === true)
}

console.log('\n[2b] 逗号组合 SOURCE → 必须放行（实测值）')
// 实测值：开发者工具里 patient → agent 的 SOURCE 是 'wx_devtools,scf'
// 生产路径：真实小程序用户走 patient → agent 是 'wx_client,scf' —— 必须放行，
// 否则线上 Agent 全程不工作（密钥只有服务端能附加，客户端伪造不了 SOURCE）。
for (const src of ['wx_devtools,scf', 'scf,wx_devtools', 'wx_client,scf']) {
  currentSource = src
  const allowed = isInternalCall({ internalKey: fakeInternalKey })
  check(`SOURCE=${src} 放行`, allowed === true)
}

console.log('\n[2c] 客户端直达（不含 scf）→ 必须拒绝')
for (const src of ['wx_client', 'wx_http', 'wx_client,wx_http']) {
  currentSource = src
  const allowed = isInternalCall({ internalKey: fakeInternalKey })
  check(`SOURCE=${src} 被拒`, allowed === false)
}

console.log('\n[3] 来源不可知 → 必须拒绝（fail closed）')
currentSource = ''
check('SOURCE 空 被拒', isInternalCall({ internalKey: fakeInternalKey }) === false)

console.log('\n[3b] 定时触发器 → 免密钥放行（平台不传 internalKey）')
// 实测（2026-12-13，真机触发器跑通）：
//   定时触发器 → SOURCE=空，event = {Type:'Timer', TriggerName, Time, Message}
//   客户端调用 → SOURCE=wx_devtools / wx_client
//   所以判据是「SOURCE 为空 + Type=Timer」两个条件叠加。
currentSource = ''
check('SOURCE 空 + Type=Timer 无密钥也放行', isInternalCall({ Type: 'Timer' }) === true)
check('SOURCE 空 + Type=Timer 带错密钥也放行（触发器用不上密钥）',
  isInternalCall({ Type: 'Timer', internalKey: 'wrong' }) === true)
// 只满足一个条件都不行
currentSource = ''
check('SOURCE 空但无 Type → 不走豁免', isInternalCall({}) === false)
check('SOURCE 空但 Type=Other → 不走豁免', isInternalCall({ Type: 'Other' }) === false)
currentSource = 'wx_client'
check('SOURCE=wx_client + Type=Timer 被拒（SOURCE 非空说明是客户端路径）',
  isInternalCall({ Type: 'Timer' }) === false)
currentSource = 'wx_devtools'
check('SOURCE=wx_devtools + Type=Timer 被拒', isInternalCall({ Type: 'Timer' }) === false)
// 组合 SOURCE 不能当成触发器
currentSource = 'wx_client,scf'
check('SOURCE=wx_client,scf + Type=Timer 被拒', isInternalCall({ Type: 'Timer' }) === false)

console.log('\n[4] 密钥不对 → 一律拒绝')
// 用 wx_devtools 而不是 wx_trigger —— 触发器走免密钥豁免路径，
// 密钥校验只对「走密钥通道的来源」生效。
currentSource = 'wx_devtools'
check('缺 internalKey 被拒', isInternalCall({}) === false)
check('错 internalKey 被拒', isInternalCall({ internalKey: 'wrong' }) === false)
check('空串 internalKey 被拒', isInternalCall({ internalKey: '' }) === false)

console.log('\n[5] 未配置 INTERNAL_KEY → 一律拒绝（fail closed）')
fakeInternalKey = ''
currentSource = 'wx_devtools'
check('未配置密钥时被拒（即使来源可信）', isInternalCall({ internalKey: '' }) === false)
currentSource = ''
check('未配置密钥时触发器仍放行（豁免路径不依赖密钥）', isInternalCall({ Type: 'Timer' }) === true)
fakeInternalKey = 'test-internal-key-0123456789abcdef'

console.log('\n[6] requireInternalCall 抛 403')
currentSource = 'wx_client'
let thrown = null
try {
  requireInternalCall({ internalKey: fakeInternalKey }, '每日结算')
} catch (err) {
  thrown = err
}
check('拒绝时抛错', thrown !== null)
check('错误码 403', thrown && thrown.statusCode === 403, thrown ? String(thrown.statusCode) : 'no throw')
check(
  '错误文案含功能名',
  thrown && /每日结算/.test(thrown.message || ''),
  thrown ? thrown.message : '',
)

currentSource = 'wx_trigger'
let notThrown = null
try {
  requireInternalCall({ internalKey: fakeInternalKey }, '每日结算')
} catch (err) {
  notThrown = err
}
check('可信来源时不抛错', notThrown === null)

console.log('\n========================================')
console.log(`通过 ${pass} / 失败 ${fail}`)
if (failures.length) {
  console.log('\n失败项：')
  failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
}
console.log('========================================\n')
assert.ok(pass > 0, '至少要跑通一条用例')
process.exit(fail > 0 ? 1 : 0)
