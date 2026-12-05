#!/usr/bin/env node
/**
 * 迁移：message 表补齐 from_id_type
 *
 * 背景：
 *   from_id 的语义随 from_role 变化（患者侧写 openid、员工侧写 staff 账号 id、
 *   agent 写 'agent'）。新增 from_id_type 显式标注类型，
 *   下游就不用再靠 from_role 猜 from_id 是啥。
 *
 * 补齐规则（与写入侧保持一致）：
 *   patient          → openid
 *   doctor / terminal / distributor → staff
 *   agent            → agent
 *
 * 幂等：已有 from_id_type 的文档直接跳过。
 *
 * 用法：node scripts/migrate-message-from-id-type.js [--dry-run]
 */

const { execFileSync } = require('child_process')

const ENV_ID = process.env.ENV_ID || 'cloud1-d0gvqdxr91c6cf63c'
const COLLECTION = 'message'
const PAGE_SIZE = 100

function nosql(commandType, command) {
  const payload = JSON.stringify([
    { TableName: COLLECTION, CommandType: commandType, Command: JSON.stringify(command) },
  ])
  const out = execFileSync(
    'tcb',
    ['db', 'nosql', 'execute', '-e', ENV_ID, '--command', payload, '--json'],
    { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  )
  return JSON.parse(out)
}

/** 取出 tcb CLI 返回的文档数组（results 是二维数组） */
function extractDocs(res) {
  const groups = res?.data?.results
  if (!Array.isArray(groups)) return []
  const docs = []
  for (const group of groups) {
    if (Array.isArray(group)) docs.push(...group)
    else if (group) docs.push(group)
  }
  return docs
}

function getId(obj) {
  if (!obj) return null
  const raw = obj._id
  if (!raw) return null
  if (typeof raw === 'string') return raw
  if (raw.$oid) return raw.$oid
  if (raw._bsontype === 'ObjectID' || raw.toHexString) {
    try {
      return raw.toHexString()
    } catch {
      return String(raw)
    }
  }
  return String(raw)
}

function toNumber(value) {
  if (value === null || value === undefined) return 0
  if (typeof value === 'number') return value
  if (typeof value === 'string') return Number(value)
  if (typeof value === 'object') {
    const raw = value.$numberInt ?? value.$numberLong ?? value.$numberDouble ?? null
    if (raw !== null && raw !== undefined) return Number(raw)
  }
  return NaN
}

/** 从 from_role 推导 from_id_type */
function inferType(fromRole) {
  if (fromRole === 'patient') return 'openid'
  if (fromRole === 'agent') return 'agent'
  if (fromRole === 'doctor' || fromRole === 'terminal' || fromRole === 'distributor') {
    return 'staff'
  }
  return null
}

function isUpdateOk(res) {
  if (!res) return false
  const groups = res?.data?.results
  if (!Array.isArray(groups)) return false
  for (const group of groups) {
    const list = Array.isArray(group) ? group : [group]
    for (const r of list) {
      if (!r) continue
      if (r.errmsg) return false
      if (r.ok !== undefined && toNumber(r.ok) !== 1) return false
      if (r.nModified !== undefined) return toNumber(r.nModified) > 0
      if (r.n !== undefined) return toNumber(r.n) > 0
    }
  }
  return false
}

function main() {
  const dryRun = process.argv.includes('--dry-run')

  console.log(`环境：${ENV_ID}`)
  console.log(`集合：${COLLECTION}`)
  if (dryRun) console.log('模式：dry-run（不写库）')
  console.log('')

  let skip = 0
  const allDocs = []
  while (true) {
    const res = nosql('COMMAND', { find: COLLECTION, skip, limit: PAGE_SIZE })
    const docs = extractDocs(res)
    allDocs.push(...docs)
    if (docs.length < PAGE_SIZE) break
    skip += PAGE_SIZE
    if (skip > 20000) break
  }

  console.log(`存量消息：${allDocs.length} 条`)

  let migrated = 0
  let skipped = 0
  let unknown = 0
  const failed = []

  for (const doc of allDocs) {
    const id = getId(doc)
    if (!id) {
      skipped++
      continue
    }

    if (doc.from_id_type) {
      skipped++
      continue
    }

    const type = inferType(doc.from_role)
    if (!type) {
      unknown++
      console.log(`  · ${id}：未知 from_role=${doc.from_role || '(空)'}，跳过`)
      continue
    }

    if (dryRun) {
      console.log(`  ~ ${id} → from_id_type=${type}`)
      migrated++
      continue
    }

    const update = {
      updates: [
        {
          q: { _id: doc._id },
          u: { $set: { from_id_type: type } },
          multi: false,
        },
      ],
    }

    try {
      const out = nosql('UPDATE', { update: COLLECTION, ...update })
      if (isUpdateOk(out)) {
        console.log(`  ✓ ${id} → from_id_type=${type}`)
        migrated++
      } else {
        failed.push(`${id}: ${JSON.stringify(out).slice(0, 160)}`)
        console.log(`  ✗ ${id}：写入未成功`)
      }
    } catch (err) {
      failed.push(`${id}: ${String(err.message || err).slice(0, 120)}`)
      console.log(`  ✗ ${id}：${String(err.message || err).slice(0, 120)}`)
    }
  }

  console.log('')
  console.log(`迁移 ${migrated} 条 · 跳过 ${skipped} 条 · 角色未知 ${unknown} 条 · 失败 ${failed.length} 条`)
  if (failed.length > 0) {
    console.log('失败明细：')
    failed.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
    process.exit(1)
  }
  console.log('完成')
}

main()
