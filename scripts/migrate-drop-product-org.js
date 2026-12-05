#!/usr/bin/env node
/**
 * 迁移：product 表去掉 org_id（产品不再从属于机构）
 *
 * 背景：
 *   机构与产品不是从属关系 —— 任何机构都能用系统里的产品。
 *   原设计里 product.org_id 让「产品」看起来像「某机构的私有商品」，
 *   与「干预项目引用产品」的两层模型冲突。
 *
 * 做法：
 *   把存量 product.org_id 的值搬到 legacy_org_id（保留数据，不删除），
 *   再把 org_id 字段从文档里移除。
 *
 * 幂等：
 *   - 已经是 legacy_org_id / 没有 org_id 的文档直接跳过
 *   - 重复执行不会产生副作用
 *
 * 用法：node scripts/migrate-drop-product-org.js [--dry-run]
 */

const { execFileSync } = require('child_process')

const ENV_ID = process.env.ENV_ID || 'cloud1-d0gvqdxr91c6cf63c'
const COLLECTION = 'product'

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

function main() {
  const dryRun = process.argv.includes('--dry-run')

  console.log(`环境：${ENV_ID}`)
  console.log(`集合：${COLLECTION}`)
  if (dryRun) console.log('模式：dry-run（不写库）')
  console.log('')

  const res = nosql('COMMAND', { find: COLLECTION, limit: 500 })
  const docs = extractDocs(res)
  console.log(`存量产品：${docs.length} 条`)

  let moved = 0
  let skipped = 0
  const failed = []

  for (const doc of docs) {
    const id = getId(doc)
    const hasOrgId = Object.prototype.hasOwnProperty.call(doc, 'org_id')
    const hasLegacy = Object.prototype.hasOwnProperty.call(doc, 'legacy_org_id')

    if (!id) {
      skipped++
      continue
    }

    // 已经有 legacy_org_id 且没有 org_id → 已迁移过
    if (hasLegacy && !hasOrgId) {
      skipped++
      continue
    }

    const legacyOrgId = hasLegacy ? doc.legacy_org_id : doc.org_id || null

    if (dryRun) {
      console.log(`  · ${doc.name || '(无名)'} → legacy_org_id=${legacyOrgId || '(空)'}`)
      moved++
      continue
    }

    // $unset 删掉 org_id；$set 写 legacy_org_id（值为 null 时也要写，表示原本无机构）
    const update = {
      updates: [
        {
          q: { _id: doc._id },
          u: {
            $set: { legacy_org_id: legacyOrgId },
            $unset: { org_id: '' },
          },
          multi: false,
        },
      ],
    }

    try {
      const out = nosql('UPDATE', { update: COLLECTION, ...update })
      if (out && out.ok) {
        console.log(`  ✓ ${doc.name || '(无名)'} → legacy_org_id=${legacyOrgId || '(空)'}`)
        moved++
      } else {
        failed.push(`${doc.name || id}: ${JSON.stringify(out).slice(0, 120)}`)
        console.log(`  ✗ ${doc.name || '(无名)'}：写入未成功`)
      }
    } catch (err) {
      failed.push(`${doc.name || id}: ${String(err.message || err).slice(0, 120)}`)
      console.log(`  ✗ ${doc.name || '(无名)'}：${String(err.message || err).slice(0, 120)}`)
    }
  }

  console.log('')
  console.log(`迁移 ${moved} 条 · 跳过 ${skipped} 条 · 失败 ${failed.length} 条`)
  if (failed.length > 0) {
    console.log('失败明细：')
    failed.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
    process.exit(1)
  }
  console.log('完成')
}

main()
