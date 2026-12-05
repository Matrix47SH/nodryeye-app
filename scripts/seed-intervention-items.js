#!/usr/bin/env node
/**
 * Seed：干预项目目录（intervention_item）
 *
 * 背景（产品两层拆分）：
 *   product         只管可购买实体
 *   intervention_item 管所有可勾选的干预项目（行为类 + 商品类），通过 product_id 引用产品
 *
 * 本脚本做两件事：
 *   1. 把 13 项预置干预项写入 intervention_item
 *      （source='preset', scope='global', status='approved'）
 *   2. 把 custom_items 里已有的 approved 全局项也迁入 intervention_item
 *
 * 商品映射：
 *   5 项商品类干预按 product_name 在 product 表里查同名产品：
 *   - 查到 → 写入实际 product_id（复购链路生效）
 *   - 查不到 → product_id 留 null，干预项照常可用，只是不产生复购记录
 *
 * 幂等：按 name + category_key 判断是否已存在；已存在则只补齐 product_id 等字段。
 *
 * 用法：node scripts/seed-intervention-items.js [--dry-run]
 */

const { execFileSync } = require('child_process')

const ENV_ID = process.env.ENV_ID || 'cloud1-d0gvqdxr91c6cf63c'
const ITEMS_COLLECTION = 'intervention_item'
const CUSTOM_COLLECTION = 'custom_items'
const PRODUCT_COLLECTION = 'product'

/**
 * 13 项预置干预项
 *
 * 与 src/utils/constants.ts PRESET_INTERVENTION_ITEMS 保持一致。
 * product_name：去 product 表按此名查同名产品；
 *   null = 行为类干预，不是商品，不产生复购记录。
 */
const PRESET_ITEMS = [
  // 药品类
  { name: '玻璃酸钠滴眼液', category_key: 'drug', product_name: '玻璃酸钠滴眼液', qty_per_use: 1, cycle_days: 30 },
  { name: '环孢素滴眼液', category_key: 'drug', product_name: '环孢素滴眼液', qty_per_use: 1, cycle_days: 90 },
  { name: '其他眼药水', category_key: 'drug', product_name: null, qty_per_use: 1, cycle_days: 30 },
  // 器械类
  { name: '湿房镜', category_key: 'device', product_name: '湿房镜', qty_per_use: 1, cycle_days: 60 },
  { name: '热敷眼罩', category_key: 'device', product_name: '热敷眼罩', qty_per_use: 1, cycle_days: 10 },
  { name: '睑缘清洁湿巾', category_key: 'device', product_name: '睑缘清洁湿巾', qty_per_use: 1, cycle_days: 30 },
  // 居家护理（行为类）
  { name: '热敷', category_key: 'home', product_name: null, qty_per_use: 1, cycle_days: 1 },
  { name: '睑缘清洁', category_key: 'home', product_name: null, qty_per_use: 1, cycle_days: 1 },
  { name: '冷敷', category_key: 'home', product_name: null, qty_per_use: 1, cycle_days: 1 },
  { name: '眼部按摩', category_key: 'home', product_name: null, qty_per_use: 1, cycle_days: 1 },
  // 自护理（行为类）
  { name: '20-20-20 休息', category_key: 'self', product_name: null, qty_per_use: 1, cycle_days: 1 },
  { name: '有意识眨眼', category_key: 'self', product_name: null, qty_per_use: 1, cycle_days: 1 },
  { name: '调整屏幕/环境', category_key: 'self', product_name: null, qty_per_use: 1, cycle_days: 1 },
]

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
 * 直接把对象写进关联字段会导致云函数用字符串查询匹配不上。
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

/** 读取集合全部文档 */
function findAll(collection) {
  const res = nosql(collection, 'COMMAND', { find: collection, limit: 500 })
  return extractDocs(res)
}

/** 按条件查一条 */
function findOne(collection, filter) {
  const res = nosql(collection, 'COMMAND', { find: collection, filter, limit: 1 })
  const docs = extractDocs(res)
  return docs.length > 0 ? docs[0] : null
}

/** 更新一条（multi: false） */
function updateOne(collection, filter, set) {
  return nosql(collection, 'UPDATE', {
    update: collection,
    updates: [{ q: filter, u: { $set: set }, multi: false }],
  })
}

/** 插入一条 */
function insertOne(collection, doc) {
  return nosql(collection, 'INSERT', { insert: collection, documents: [doc] })
}

/**
 * 产品名 → 产品文档 ID
 *
 * 精确匹配优先；同名多条时取最新录入的一条（created_at 倒序）。
 */
function buildProductIndex(products) {
  const byName = new Map()
  for (const p of products) {
    const name = String(p.name || '').trim()
    if (!name) continue
    const id = getId(p)
    if (!id) continue
    const prev = byName.get(name)
    if (!prev) {
      byName.set(name, { id, doc: p })
      continue
    }
    const prevTs = typeof prev.doc.created_at === 'number' ? prev.doc.created_at : 0
    const curTs = typeof p.created_at === 'number' ? p.created_at : 0
    if (curTs > prevTs) byName.set(name, { id, doc: p })
  }
  return byName
}

function main() {
  const dryRun = process.argv.includes('--dry-run')

  console.log(`环境：${ENV_ID}`)
  if (dryRun) console.log('模式：dry-run（不写库）')
  console.log('')

  const products = findAll(PRODUCT_COLLECTION)
  const productIndex = buildProductIndex(products)
  console.log(`产品表：${products.length} 条（可按名关联 ${productIndex.size} 个）`)

  const existingItems = findAll(ITEMS_COLLECTION)
  const existingByKey = new Map(
    existingItems.map((r) => [`${r.name || ''}||${r.category_key || ''}`, r])
  )
  console.log(`干预项目目录：已有 ${existingItems.length} 条`)
  console.log('')

  let created = 0
  let updated = 0
  let migrated = 0
  const unlinked = []

  /* ---------- 1. 13 项预置干预项 ---------- */
  console.log('预置干预项（13 项）')
  for (const item of PRESET_ITEMS) {
    const key = `${item.name}||${item.category_key}`
    const productHit = item.product_name ? productIndex.get(item.product_name) : null
    const productId = productHit ? productHit.id : null
    const productName = productHit ? item.product_name : ''

    if (item.product_name && !productId) {
      unlinked.push(`${item.name} → 产品「${item.product_name}」未找到`)
    }

    const now = Date.now()
    const fields = {
      name: item.name,
      category_key: item.category_key,
      product_id: productId,
      product_name: productName,
      qty_per_use: item.qty_per_use,
      cycle_days: item.cycle_days,
      source: 'preset',
      scope: 'global',
      status: 'approved',
      rejected_reason: null,
    }

    const existing = existingByKey.get(key)
    if (!existing) {
      if (dryRun) {
        console.log(`  · ${item.name}（${item.category_key}）→ 新建 product_id=${productId || '(无)'}`)
      } else {
        insertOne(ITEMS_COLLECTION, {
          ...fields,
          created_by: null,
          created_at: now,
          approved_by: null,
          approved_at: now,
        })
        console.log(`  ✓ ${item.name}（${item.category_key}）→ 新建 product_id=${productId || '(无)'}`)
      }
      created++
      continue
    }

    // 已存在：只补齐 product_id / 商品映射（source/scope/status 不覆盖，避免踩掉人工改动）
    const patch = {
      product_id: productId,
      product_name: productName,
      qty_per_use: item.qty_per_use,
      cycle_days: item.cycle_days,
    }
    if (dryRun) {
      console.log(`  = ${item.name}（${item.category_key}）→ 已存在，product_id=${productId || '(无)'}`)
    } else {
      updateOne(ITEMS_COLLECTION, { _id: existing._id }, patch)
      console.log(`  = ${item.name}（${item.category_key}）→ 已存在，product_id=${productId || '(无)'}`)
    }
    updated++
  }

  /* ---------- 2. 迁移 custom_items 里的 approved 全局项 ---------- */
  console.log('')
  console.log('迁移 custom_items（approved 全局项）')
  const customItems = findAll(CUSTOM_COLLECTION)
  let migratedCount = 0

  for (const row of customItems) {
    if (row.scope !== 'global' || row.status !== 'approved') continue

    const name = String(row.name || '').trim()
    const categoryKey = String(row.category_key || '').trim()
    if (!name || !categoryKey) continue

    const key = `${name}||${categoryKey}`
    if (existingByKey.has(key)) continue

    const now = Date.now()
    const doc = {
      name,
      category_key: categoryKey,
      product_id: row.product_id || null,
      product_name: row.product_name || '',
      qty_per_use: Number(row.qty_per_use) > 0 ? Number(row.qty_per_use) : 1,
      cycle_days: Number(row.cycle_days) > 0 ? Number(row.cycle_days) : 1,
      source: row.source || 'user',
      scope: 'global',
      status: 'approved',
      created_by: row.created_by || null,
      created_at: row.created_at || now,
      approved_by: row.approved_by || null,
      approved_at: row.approved_at || now,
      rejected_reason: null,
    }

    if (dryRun) {
      console.log(`  · ${name}（${categoryKey}）→ 迁入`)
    } else {
      insertOne(ITEMS_COLLECTION, doc)
      console.log(`  ✓ ${name}（${categoryKey}）→ 迁入`)
    }
    existingByKey.set(key, doc)
    migratedCount++
  }

  if (migratedCount === 0) {
    console.log('  （无需要迁移的项）')
  }

  console.log('')
  console.log(
    `新增 ${created} 条 · 更新 ${updated} 条 · 迁移 ${migratedCount} 条 · 目录合计 ${existingByKey.size} 条`
  )

  if (unlinked.length > 0) {
    console.log('')
    console.log('未挂上产品的商品类干预（product_id 留 null，不产生复购记录）：')
    unlinked.forEach((u) => console.log(`  · ${u}`))
  }

  console.log('')
  console.log('完成')
}

main()
