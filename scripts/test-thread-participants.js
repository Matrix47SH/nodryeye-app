#!/usr/bin/env node
/**
 * 会话参与方（participants）模型自测（纯函数，不依赖云环境）
 *
 * 覆盖：
 *   1. 参与方构造（服务方 + 患者，服务方排第一）
 *   2. 老会话归一化（没有 participants 时按 doctor_id / patient_id 推导）
 *   3. 唯一键口径（医生型 / 终端型 / 经销商型）
 *   4. 冗余标量字段（doctor_id 只在医生型有值）
 *   5. 归属判定（findStaffParticipant / findPatientParticipant）
 *
 * 用法：node scripts/test-thread-participants.js
 */

const assert = require('assert')
const path = require('path')

const SHARED = path.resolve(__dirname, '..', 'cloud', 'functions', '_shared')
const tp = require(path.join(SHARED, 'thread-participants.js'))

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

console.log('\n会话参与方模型自测\n')

console.log('参与方构造')
test('服务方排第一、患者排第二', () => {
  const list = tp.buildParticipants({
    serviceRole: 'terminal',
    serviceId: 'staff_1',
    serviceName: '何药师',
    terminalId: 'term_1',
    orgId: 'org_1',
    patientId: 'pat_1',
    patientName: '张女士',
  })
  assert.strictEqual(list.length, 2)
  assert.strictEqual(list[0].role, 'terminal')
  assert.strictEqual(list[0].id, 'staff_1')
  assert.strictEqual(list[0].type, 'staff')
  assert.strictEqual(list[0].terminal_id, 'term_1')
  assert.strictEqual(list[0].org_id, 'org_1')
  assert.strictEqual(list[1].role, 'patient')
  assert.strictEqual(list[1].id, 'pat_1')
  assert.strictEqual(list[1].type, 'patient')
})

test('医生型不带 terminal_id / org_id', () => {
  const list = tp.buildParticipants({
    serviceRole: 'doctor',
    serviceId: 'doc_1',
    patientId: 'pat_1',
  })
  assert.strictEqual(list[0].terminal_id, undefined)
  assert.strictEqual(list[0].org_id, undefined)
})

console.log('\n老会话归一化')
test('没有 participants 时按旧字段推导', () => {
  const list = tp.normalizeParticipants({
    doctor_id: 'doc_1',
    patient_id: 'pat_1',
  })
  assert.strictEqual(list.length, 2)
  assert.strictEqual(list[0].role, 'doctor')
  assert.strictEqual(list[0].id, 'doc_1')
  assert.strictEqual(list[1].role, 'patient')
  assert.strictEqual(list[1].id, 'pat_1')
})

test('已有 participants 时原样返回', () => {
  const orig = [{ role: 'terminal', id: 's1', type: 'staff', name: 'A' }]
  const list = tp.normalizeParticipants({ participants: orig })
  assert.strictEqual(list, orig)
})

test('空会话返回空数组', () => {
  assert.deepStrictEqual(tp.normalizeParticipants(null), [])
  assert.deepStrictEqual(tp.normalizeParticipants({}), [])
})

console.log('\n会话类型')
test('老会话默认医生型', () => {
  assert.strictEqual(tp.normalizeThreadType({}), 'doctor')
  assert.strictEqual(tp.normalizeThreadType(null), 'doctor')
})

test('新会话保留 thread_type', () => {
  assert.strictEqual(tp.normalizeThreadType({ thread_type: 'terminal' }), 'terminal')
})

test('员工角色映射会话类型', () => {
  assert.strictEqual(tp.threadTypeOfRole('doctor'), 'doctor')
  assert.strictEqual(tp.threadTypeOfRole('terminal'), 'terminal')
  assert.strictEqual(tp.threadTypeOfRole('distributor'), 'distributor')
  assert.strictEqual(tp.threadTypeOfRole('admin'), 'doctor')
})

console.log('\n唯一键口径')
test('医生型：doctor_id + patient_id', () => {
  const w = tp.buildUniquenessWhere('doctor', { serviceId: 'doc_1', patientId: 'pat_1' })
  assert.deepStrictEqual(w, { doctor_id: 'doc_1', patient_id: 'pat_1' })
})

test('终端型：thread_type + terminal_id + patient_id', () => {
  const w = tp.buildUniquenessWhere('terminal', {
    serviceId: 'staff_1',
    terminalId: 'term_1',
    patientId: 'pat_1',
  })
  assert.deepStrictEqual(w, {
    thread_type: 'terminal',
    terminal_id: 'term_1',
    patient_id: 'pat_1',
  })
})

test('经销商型：thread_type + distributor_id + patient_id', () => {
  const w = tp.buildUniquenessWhere('distributor', {
    serviceId: 'deo_1',
    patientId: 'pat_1',
  })
  assert.deepStrictEqual(w, {
    thread_type: 'distributor',
    distributor_id: 'deo_1',
    patient_id: 'pat_1',
  })
})

console.log('\n冗余标量字段')
test('医生型 doctor_id 有值', () => {
  const f = tp.buildRedundantFields('doctor', {
    serviceId: 'doc_1',
    patientId: 'pat_1',
    patientOpenid: 'oX1',
  })
  assert.strictEqual(f.doctor_id, 'doc_1')
  assert.strictEqual(f.patient_id, 'pat_1')
  assert.strictEqual(f.patient_openid, 'oX1')
  assert.strictEqual(f.thread_type, 'doctor')
  assert.strictEqual(f.schema_version, 2)
})

test('终端型 doctor_id 为空串（老查询不会误命中）', () => {
  const f = tp.buildRedundantFields('terminal', {
    serviceId: 'staff_1',
    terminalId: 'term_1',
    patientId: 'pat_1',
  })
  assert.strictEqual(f.doctor_id, '')
  assert.strictEqual(f.terminal_id, 'term_1')
  assert.strictEqual(f.thread_type, 'terminal')
})

console.log('\n归属判定')
test('找到员工参与方', () => {
  const list = tp.buildParticipants({
    serviceRole: 'terminal',
    serviceId: 'staff_1',
    terminalId: 'term_1',
    patientId: 'pat_1',
  })
  assert.strictEqual(tp.findStaffParticipant(list, 'staff_1').role, 'terminal')
  assert.strictEqual(tp.findStaffParticipant(list, 'other'), null)
})

test('找到患者参与方', () => {
  const list = tp.buildParticipants({
    serviceRole: 'doctor',
    serviceId: 'doc_1',
    patientId: 'pat_1',
  })
  assert.strictEqual(tp.findPatientParticipant(list).id, 'pat_1')
  assert.strictEqual(tp.findPatientParticipant([]), null)
})

console.log('\nSchema 版本')
test('schema 版本为 2', () => {
  assert.strictEqual(tp.THREAD_SCHEMA_VERSION, 2)
})

console.log(`\n结果：${passed} 通过 / ${failed} 失败\n`)
process.exit(failed > 0 ? 1 : 0)
