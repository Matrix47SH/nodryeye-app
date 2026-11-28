#!/usr/bin/env node
/**
 * 验证线上索引是否全部到位
 *
 * 对每个集合读 listIndexes，核对字段与方向是否符合定义。
 */

const { execFileSync } = require('child_process')
const { COLLECTION_INDEXES } = require('../cloud/functions/ops/indexes')

const ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

function nosql(collection, command) {
  const payload = JSON.stringify([
    { TableName: collection, CommandType: 'COMMAND', Command: JSON.stringify(command) },
  ])
  const out = execFileSync(
    'tcb',
    ['db', 'nosql', 'execute', '-e', ENV_ID, '--command', payload, '--json'],
    { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  )
  return JSON.parse(out)
}

/** 读集合的索引列表：[{name, key:{field:1|-1}, unique}] */
function readIndexes(collection) {
  const parsed = nosql(collection, { listIndexes: collection })
  const results = parsed?.data?.results
  if (!Array.isArray(results)) return null

  const list = []
  results.forEach((group) => {
    if (!Array.isArray(group)) return
    group.forEach((ix) => {
      if (!ix || !ix.name) return
      const key = {}
      if (ix.key) {
        Object.keys(ix.key).forEach((f) => {
          const v = ix.key[f]
          key[f] = typeof v === 'object' && v && v.$numberInt ? Number(v.$numberInt) : v
        })
      }
      list.push({ name: ix.name, key, unique: !!ix.unique })
    })
  })
  return list
}

let pass = 0
let fail = 0

function check(label, cond, extra = '') {
  if (cond) {
    pass++
    console.log(`  ✓ ${label}${extra ? ' — ' + extra : ''}`)
  } else {
    fail++
    console.log(`  ✗ ${label}${extra ? ' — ' + extra : ''}`)
  }
}

console.log('\n线上索引核对\n')

COLLECTION_INDEXES.forEach((group) => {
  const collection = group.name
  const indexes = readIndexes(collection)

  if (!indexes) {
    console.log(`  ✗ ${collection}：无法读取索引列表`)
    fail++
    return
  }

  const byKey = (def) => {
    const expected = def.keys.map((k) => `${k.field}:${k.order === 'desc' ? -1 : 1}`).join(',')
    return indexes.find((ix) => {
      const actual = Object.keys(ix.key)
        .map((f) => `${f}:${ix.key[f]}`)
        .join(',')
      return actual === expected
    })
  }

  group.indexes.forEach((def) => {
    const found = byKey(def)
    const label = `${collection} · ${def.name}`
    if (!found) {
      check(label, false, '未找到匹配的索引')
      return
    }
    const uniqueOk = def.unique ? found.unique : true
    check(label, uniqueOk, found.name + (def.unique ? '（唯一）' : ''))
  })
})

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exit(fail > 0 ? 1 : 0)
