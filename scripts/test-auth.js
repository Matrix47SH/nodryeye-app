#!/usr/bin/env node
/**
 * 鉴权模块自测
 *
 * 覆盖：token 签发/校验/过期/篡改、密码哈希/校验、角色断言。
 * 不依赖云环境，纯本地运行。
 *
 * 用法：node scripts/test-auth.js
 */

const assert = require('assert')
const path = require('path')

const SHARED = path.resolve(__dirname, '..', 'cloud', 'functions', '_shared')
const auth = require(path.join(SHARED, 'auth.js'))

let passed = 0
let failed = 0

function test(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    failed++
    console.error(`  ✗ ${name}`)
    console.error(`    ${err.message}`)
  }
}

console.log('\n鉴权模块自测\n')

console.log('token 签发与校验')
test('签发的 token 可被校验', () => {
  const token = auth.signToken({ sid: 'doc_1', role: 'doctor', pv: 1, ttl: 3600 })
  const payload = auth.verifyToken(token)
  assert.ok(payload, '校验结果不应为空')
  assert.strictEqual(payload.sid, 'doc_1')
  assert.strictEqual(payload.role, 'doctor')
})

test('篡改 payload 后校验失败', () => {
  const token = auth.signToken({ sid: 'doc_1', role: 'doctor', pv: 1, ttl: 3600 })
  const [encoded, sig] = token.split('.')
  const forged = Buffer.from(JSON.stringify({ sid: 'admin_1', role: 'admin', pv: 1, exp: 9999999999 }))
    .toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  assert.strictEqual(auth.verifyToken(`${forged}.${sig}`), null)
})

test('签名不匹配时校验失败', () => {
  const token = auth.signToken({ sid: 'doc_1', role: 'doctor', pv: 1, ttl: 3600 })
  const [encoded] = token.split('.')
  assert.strictEqual(auth.verifyToken(`${encoded}.deadbeef`), null)
})

test('过期 token 校验失败', () => {
  const token = auth.signToken({ sid: 'doc_1', role: 'doctor', pv: 1, ttl: -10 })
  assert.strictEqual(auth.verifyToken(token), null)
})

test('格式非法的 token 校验失败', () => {
  assert.strictEqual(auth.verifyToken('garbage'), null)
  assert.strictEqual(auth.verifyToken(''), null)
  assert.strictEqual(auth.verifyToken(null), null)
  assert.strictEqual(auth.verifyToken('a.b.c'), null)
})

console.log('\n密码哈希')
test('相同密码两次哈希结果不同（盐生效）', () => {
  const a = auth.hashPassword('pass123')
  const b = auth.hashPassword('pass123')
  assert.notStrictEqual(a.hash, b.hash)
  assert.notStrictEqual(a.salt, b.salt)
})

test('正确密码校验通过', () => {
  const { hash, salt } = auth.hashPassword('pass123')
  assert.strictEqual(auth.verifyPassword('pass123', hash, salt), true)
})

test('错误密码校验失败', () => {
  const { hash, salt } = auth.hashPassword('pass123')
  assert.strictEqual(auth.verifyPassword('wrong', hash, salt), false)
})

test('空哈希或空盐时校验失败', () => {
  assert.strictEqual(auth.verifyPassword('pass123', '', ''), false)
  assert.strictEqual(auth.verifyPassword('pass123', null, null), false)
})

console.log('\n角色断言')
test('requireRole 拒绝未登录', () => {
  assert.throws(() => auth.requireRole(null, auth.ROLES.DOCTOR), (e) => e.statusCode === 401)
})

test('requireRole 拒绝角色不匹配', () => {
  const actor = { type: 'staff', role: 'distributor', sid: 'x' }
  assert.throws(() => auth.requireRole(actor, auth.ROLES.DOCTOR), (e) => e.statusCode === 403)
})

test('requireRole 接受角色匹配', () => {
  const actor = { type: 'staff', role: 'doctor', sid: 'x' }
  assert.ok(auth.requireRole(actor, auth.ROLES.DOCTOR))
})

test('requireAdmin 拒绝非 admin', () => {
  const actor = { type: 'staff', role: 'doctor', sid: 'x' }
  assert.throws(() => auth.requireAdmin(actor), (e) => e.statusCode === 403)
})

test('requireAdmin 接受 admin', () => {
  const actor = { type: 'staff', role: 'admin', sid: 'x' }
  assert.ok(auth.requireAdmin(actor))
})

console.log('\nToken 提取')
test('从 Authorization 头提取 Bearer token', () => {
  assert.strictEqual(auth.extractToken({ headers: { Authorization: 'Bearer abc123' } }), 'abc123')
  assert.strictEqual(auth.extractToken({ headers: { authorization: 'bearer abc123' } }), 'abc123')
})

test('无 Authorization 头时返回 null', () => {
  assert.strictEqual(auth.extractToken({ headers: {} }), null)
  assert.strictEqual(auth.extractToken({}), null)
  assert.strictEqual(auth.extractToken(null), null)
})

console.log(`\n结果：${passed} 通过 / ${failed} 失败\n`)
process.exit(failed > 0 ? 1 : 0)
