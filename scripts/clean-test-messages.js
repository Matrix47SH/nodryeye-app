#!/usr/bin/env node
/**
 * 清理测试产生的消息数据
 *
 * 删除含测试关键字的消息，并把会话重置为空。
 * 用法：node scripts/clean-test-messages.js
 */

const { execFileSync } = require('child_process')

const ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

/** 测试消息关键字 */
const TEST_KEYWORDS = ['自动化测试消息', 'UI 测试消息', 'UI 测试用 DED 回复', '建议继续热敷']

function nosql(tableName, commandType, command) {
  const payload = JSON.stringify([
    { TableName: tableName, CommandType: commandType, Command: JSON.stringify(command) },
  ])
  const out = execFileSync(
    'tcb',
    ['db', 'nosql', 'execute', '-e', ENV_ID, '--command', payload, '--json'],
    { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  )
  return JSON.parse(out)
}

function toNumber(raw, fallback = 0) {
  if (typeof raw === 'number') return raw
  if (raw && typeof raw === 'object') {
    if (raw.$numberInt !== undefined) return Number(raw.$numberInt)
    if (raw.$numberLong !== undefined) return Number(raw.$numberLong)
  }
  const n = Number(raw)
  return Number.isFinite(n) ? n : fallback
}

function getId(obj) {
  if (!obj) return null
  const raw = obj._id
  if (typeof raw === 'string') return raw
  if (raw && raw.$oid) return raw.$oid
  return null
}

// 1. 找测试消息
const res = nosql('message', 'COMMAND', { find: 'message', limit: 200 })
const groups = res?.data?.results || []
const testMessages = []
groups.forEach((g) => {
  if (!Array.isArray(g)) return
  g.forEach((m) => {
    if (!m || !m.content) return
    if (TEST_KEYWORDS.some((kw) => String(m.content).includes(kw))) {
      testMessages.push(m)
    }
  })
})

console.log(`找到 ${testMessages.length} 条测试消息`)
testMessages.forEach((m) => {
  nosql('message', 'DELETE', {
    delete: 'message',
    deletes: [{ q: { thread_id: m.thread_id, content: m.content }, limit: 0 }],
  })
})

// 2. 重置会话的 last_preview / 未读
const threadRes = nosql('message_thread', 'COMMAND', { find: 'message_thread', limit: 50 })
const tGroups = threadRes?.data?.results || []
let reset = 0
tGroups.forEach((g) => {
  if (!Array.isArray(g)) return
  g.forEach((t) => {
    if (!t) return
    const preview = String(t.last_preview || '')
    if (TEST_KEYWORDS.some((kw) => preview.includes(kw))) {
      nosql('message_thread', 'UPDATE', {
        update: 'message_thread',
        updates: [
          {
            q: { doctor_id: t.doctor_id, patient_openid: t.patient_openid },
            u: {
              $set: {
                last_preview: '',
                patient_unread: 0,
                doctor_unread: 0,
              },
            },
            multi: false,
          },
        ],
      })
      reset++
    }
  })
})
console.log(`重置 ${reset} 个会话`)

// 3. 清理 grant 类型的积分流水（测试补分）
const logRes = nosql('points_log', 'COMMAND', {
  find: 'points_log',
  filter: { type: 'grant' },
  limit: 50,
})
const lGroups = logRes?.data?.results || []
let removedLogs = 0
lGroups.forEach((g) => {
  if (!Array.isArray(g)) return
  g.forEach((l) => {
    if (!l) return
    nosql('points_log', 'DELETE', {
      delete: 'points_log',
      deletes: [{ q: { type: 'grant', note: '测试补分' }, limit: 0 }],
    })
    removedLogs++
  })
})
console.log(`删除 ${removedLogs} 条测试补分流水`)

console.log('\n清理完成')
