#!/usr/bin/env node
/**
 * 迁移：message_thread 补齐 participants（会话参与方数组）
 *
 * 背景：
 *   会话模型从「医生 + 患者两个固定位置」改成「参与方数组」，
 *   终端（药店）、经销商也能作为服务方与患者对话。
 *   存量会话只有 doctor_id / patient_id，需要补一份 participants。
 *
 * 做什么：
 *   分页读 message_thread →
 *     已有 participants 的跳过（幂等）→
 *     构造 participants:[{role:'doctor',id:doctor_id,type:'staff'},
 *                        {role:'patient',id:patient_id,type:'patient'}]
 *     + schema_version:2 + thread_type:'doctor' →
 *     回写
 *
 * 幂等：
 *   - 已有 participants 且 schema_version>=2 的文档直接跳过
 *   - 重复执行不会产生副作用
 *
 * 用法：node scripts/migrate-thread-participants.js [--dry-run]
 */

const { execFileSync } = require('child_process')

const ENV_ID = process.env.ENV_ID || 'cloud1-d0gvqdxr91c6cf63c'
const COLLECTION = 'message_thread'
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

/**
 * 取 id 并统一为字符串
 *
 * tcb CLI 读回的 _id 是 MongoDB ObjectId 对象（{$oid: "..."}），
 * 直接把对象写进更新条件会匹配不上。
 */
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

/**
 * 判断一次 UPDATE 是否成功
 *
 * tcb CLI 的返回没有顶层 ok 字段，成功时是
 *   { data: { results: [[{ n: 1, nModified: 1, ok: 1, ... }]] } }
 * 失败时 results 为空或带 errmsg。
 */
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

/**
 * 数字归一化
 *
 * tcb CLI 读回的数字是 MongoDB 扩展 JSON：{"$numberInt": "2"} / {"$numberLong": "..."}，
 * 直接 Number() 会得到 NaN。
 */
function toNumber(value) {
  if (value === null || value === undefined) return 0
  if (typeof value === 'number') return value
  if (typeof value === 'string') return Number(value)
  if (typeof value === 'object') {
    const raw =
      value.$numberInt ?? value.$numberLong ?? value.$numberDouble ?? null
    if (raw !== null && raw !== undefined) return Number(raw)
  }
  return NaN
}

/** 是否已迁移 */
function isMigrated(doc) {
  const hasParticipants =
    Array.isArray(doc.participants) && doc.participants.length > 0
  const version = toNumber(doc.schema_version)
  return hasParticipants && version >= 2
}

/** 构造参与方数组 */
function buildParticipants(doc) {
  const participants = []
  if (doc.doctor_id) {
    participants.push({
      role: 'doctor',
      id: String(doc.doctor_id),
      type: 'staff',
      name: '',
    })
  }
  if (doc.patient_id) {
    participants.push({
      role: 'patient',
      id: String(doc.patient_id),
      type: 'patient',
      name: '',
    })
  }
  return participants
}

function main() {
  const dryRun = process.argv.includes('--dry-run')

  console.log(`环境：${ENV_ID}`)
  console.log(`集合：${COLLECTION}`)
  if (dryRun) console.log('模式：dry-run（不写库）')
  console.log('')

  // 全量读（会话量级不大，一次读完；超 500 用 skip 分页）
  let skip = 0
  const allDocs = []
  while (true) {
    const res = nosql('COMMAND', {
      find: COLLECTION,
      skip,
      limit: PAGE_SIZE,
    })
    const docs = extractDocs(res)
    allDocs.push(...docs)
    if (docs.length < PAGE_SIZE) break
    skip += PAGE_SIZE
    if (skip > 5000) break
  }

  console.log(`存量会话：${allDocs.length} 条`)

  let migrated = 0
  let skipped = 0
  let invalid = 0
  const failed = []

  for (const doc of allDocs) {
    const id = getId(doc)

    if (!id) {
      skipped++
      continue
    }

    // 幂等：已迁移过直接跳过
    if (isMigrated(doc)) {
      skipped++
      continue
    }

    // 没有 doctor_id / patient_id 的残缺会话不参与方
    if (!doc.doctor_id || !doc.patient_id) {
      invalid++
      console.log(`  · ${id}：缺少 doctor_id / patient_id，跳过`)
      continue
    }

    const participants = buildParticipants(doc)
    const setData = {
      participants,
      schema_version: 2,
      thread_type: doc.thread_type || 'doctor',
    }

    if (dryRun) {
      console.log(`  ~ ${id} → participants ${participants.length} 人`)
      migrated++
      continue
    }

    const update = {
      updates: [
        {
          q: { _id: doc._id },
          u: { $set: setData },
          multi: false,
        },
      ],
    }

    try {
      const out = nosql('UPDATE', { update: COLLECTION, ...update })
      if (isUpdateOk(out)) {
        console.log(`  ✓ ${id} → ${participants.map((p) => p.role).join(' + ')}`)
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
  console.log(
    `迁移 ${migrated} 条 · 跳过 ${skipped} 条 · 数据残缺 ${invalid} 条 · 失败 ${failed.length} 条`
  )
  if (failed.length > 0) {
    console.log('失败明细：')
    failed.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
    process.exit(1)
  }
  console.log('完成')
}

main()
