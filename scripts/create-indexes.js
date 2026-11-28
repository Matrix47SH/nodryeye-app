#!/usr/bin/env node
/**
 * 通过 tcb CLI 创建数据库索引
 *
 * 用法：node scripts/create-indexes.js [--dry-run]
 *
 * 原理：tcb db nosql execute 可执行原始 MongoDB 命令，
 * 用 createIndexes 命令按集合建索引。先读现有索引，跳过已存在的。
 */

const { execFileSync } = require('child_process')
const path = require('path')
const { COLLECTION_INDEXES } = require('../cloud/functions/ops/indexes')

const ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'
const DRY_RUN = process.argv.includes('--dry-run')

/** 执行一条 nosql 命令 */
function nosql(tableName, commandType, command) {
  const payload = JSON.stringify([
    { TableName: tableName, CommandType: commandType, Command: JSON.stringify(command) },
  ])

  const out = execFileSync(
    'tcb',
    ['db', 'nosql', 'execute', '-e', ENV_ID, '--command', payload, '--json'],
    { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  )
  return out.trim()
}

/** 读集合现有索引名 */
function listIndexNames(collection) {
  try {
    const out = nosql(collection, 'COMMAND', { listIndexes: collection })
    // 返回结构：{ data: { results: [ [ {name, key, ...}, ... ] ] } }
    const parsed = JSON.parse(out)
    const results = parsed && parsed.data && parsed.data.results
    if (!Array.isArray(results)) return null

    const names = []
    results.forEach((group) => {
      if (!Array.isArray(group)) return
      group.forEach((ix) => {
        if (ix && ix.name) names.push(ix.name)
      })
    })
    return names
  } catch (err) {
    return null // 读不到就当作集合可能还不存在
  }
}

/** 建一条索引 */
function createIndex(collection, def) {
  const key = {}
  def.keys.forEach((k) => {
    key[k.field] = k.order === 'desc' ? -1 : 1
  })

  const indexSpec = { name: def.name, key }
  if (def.unique) indexSpec.unique = true

  return nosql(collection, 'COMMAND', {
    createIndexes: collection,
    indexes: [indexSpec],
  })
}

function main() {
  let created = 0
  let skipped = 0
  let failed = 0

  for (const group of COLLECTION_INDEXES) {
    const collection = group.name
    const existing = listIndexNames(collection)

    if (existing === null) {
      console.log(`  ? ${collection}：无法读取现有索引，尝试直接建`)
    }

    for (const def of group.indexes) {
      const fullName = `${collection}_${def.name}`

      if (existing && existing.includes(def.name)) {
        console.log(`  = ${fullName} 已存在，跳过`)
        skipped++
        continue
      }

      if (DRY_RUN) {
        console.log(`  ~ ${fullName} 将创建（dry-run）`)
        created++
        continue
      }

      try {
        const out = createIndex(collection, def)
        const failedMatch = /fail|error|already exists|IndexAlreadyExists/i.test(out)
        if (failedMatch && !/success/i.test(out)) {
          console.log(`  ✗ ${fullName} 失败`)
          console.log(`      ${out.slice(0, 300)}`)
          failed++
        } else {
          console.log(`  ✓ ${fullName} 已创建`)
          created++
        }
      } catch (err) {
        const msg = String(err && err.stdout ? err.stdout : err.message)
        if (/IndexAlreadyExists|already exists/i.test(msg)) {
          console.log(`  = ${fullName} 已存在，跳过`)
          skipped++
        } else {
          console.log(`  ✗ ${fullName} 失败 — ${msg.slice(0, 300)}`)
          failed++
        }
      }
    }
  }

  console.log(`\n新建 ${created} · 跳过 ${skipped} · 失败 ${failed}`)
  process.exit(failed > 0 ? 1 : 0)
}

main()
