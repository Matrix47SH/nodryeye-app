#!/usr/bin/env node
/**
 * Seed：产品表（product）
 *
 * 背景（产品两层拆分）：
 *   product         可购买实体（价格 / 疗程 / 注册证号）
 *   intervention_item 所有可勾选的干预项目（行为类 + 商品类），通过 product_id 引用产品
 *
 * 为什么需要这个脚本：
 *   云端 product 表为空，导致 5 项商品类干预
 *   （玻璃酸钠滴眼液 / 环孢素滴眼液 / 湿房镜 / 热敷眼罩 / 睑缘清洁湿巾）
 *   的 product_id 为 null —— 患者打卡后写不进 patient_product_usage，复购链路无数据。
 *
 * 幂等：按 name 判断。已存在则更新字段（不重复插入），不存在则新建。
 *
 * _id 用 32 位十六进制字符串（与 wx-server-sdk 生成的自增 id 同形）：
 *   tcb CLI 直写时若不指定 _id，云端会生成 MongoDB ObjectId 主键；
 *   而干预项里存的 product_id 是字符串，ObjectId 主键与字符串查询匹配不上
 *   （实测：where({_id: "6b0b..."}) 命中 0 条，需用 $oid 对象才命中）。
 *   显式写字符串 _id 才能让 product_id → product 的引用真正生效。
 *
 * 注册证号说明（2026-12-01 改为留空）：
 *   registration_no **一律留空**（''）—— 由 admin 在后台「产品管理」逐条补录，
 *   或后续由产品/法务提供真实注册证号后再写入。
 *   原因：审核时页面上出现的注册证号如果是编造的，属于虚假宣传风险；
 *   留空只是「该字段未填」，不构成误导。
 *   字段本身在代码里是选填（后端不校验非空），留空不影响任何链路。
 *
 * 用法：node scripts/seed-products.js [--dry-run]
 */

const { execFileSync } = require('child_process')

const ENV_ID = process.env.ENV_ID || 'cloud1-d0gvqdxr91c6cf63c'
const PRODUCT_COLLECTION = 'product'

/**
 * 产品种子数据（7 条）
 *
 * 名称必须与 scripts/seed-intervention-items.js 里 PRESET_ITEMS 的 product_name 一致，
 * 否则干预项挂不上产品（seed 脚本按名称精确匹配）。
 *
 * 前 5 条对应 5 项商品类干预；后 2 条是额外的商品，用于验证「干预项关联非预置产品」。
 *
 * registration_no：留空，待产品/法务提供真实编号后在后台补录。
 */
const PRODUCTS = [
  {
    _id: 'seedprod0000000000000001',
    name: '玻璃酸钠滴眼液',
    brand: '示例品牌甲',
    category: '药品',
    spec: '10ml:5mg',
    duration_days: 30,
    price: 68,
    // 注册证号留空，待补录真实编号
    registration_no: '',
    status: 'active',
  },
  {
    _id: 'seedprod0000000000000002',
    name: '环孢素滴眼液',
    brand: '示例品牌乙',
    category: '药品',
    spec: '0.05% × 30 支',
    duration_days: 90,
    price: 328,
    // 注册证号留空，待补录真实编号
    registration_no: '',
    status: 'active',
  },
  {
    _id: 'seedprod0000000000000003',
    name: '湿房镜',
    brand: '示例品牌丙',
    category: '器械',
    spec: '单片装 · 防雾镀膜',
    duration_days: 60,
    price: 128,
    // 注册证号留空，待补录真实编号
    registration_no: '',
    status: 'active',
  },
  {
    _id: 'seedprod0000000000000004',
    name: '热敷眼罩',
    brand: '示例品牌丁',
    category: '器械',
    spec: '10 片/盒 · 恒温 42℃',
    duration_days: 10,
    price: 58,
    // 注册证号留空，待补录真实编号
    registration_no: '',
    status: 'active',
  },
  {
    _id: 'seedprod0000000000000005',
    name: '睑缘清洁湿巾',
    brand: '示例品牌戊',
    category: '器械',
    spec: '30 片/盒 · 无酒精',
    duration_days: 30,
    price: 45,
    // 注册证号留空，待补录真实编号
    registration_no: '',
    status: 'active',
  },
  {
    _id: 'seedprod0000000000000006',
    name: '人工泪液（单支装）',
    brand: '示例品牌己',
    category: '药品',
    spec: '0.4ml × 30 支',
    duration_days: 30,
    price: 98,
    // 注册证号留空，待补录真实编号
    registration_no: '',
    status: 'active',
  },
  {
    _id: 'seedprod0000000000000007',
    name: 'Omega-3 软胶囊',
    brand: '示例品牌庚',
    category: '营养补充',
    spec: '60 粒/瓶',
    duration_days: 60,
    price: 218,
    // 注册证号留空，待补录真实编号
    registration_no: '',
    status: 'active',
  },
]

/* ------------------------------------------------------------------ */
/* tcb CLI 封装                                                        */
/* ------------------------------------------------------------------ */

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
 * tcb CLI 读回的 _id 可能是 MongoDB ObjectId 对象（{$oid: "..."}），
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

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

function main() {
  const dryRun = process.argv.includes('--dry-run')

  console.log(`环境：${ENV_ID}`)
  if (dryRun) console.log('模式：dry-run（不写库）')
  console.log('')

  const existing = findAll(PRODUCT_COLLECTION)
  console.log(`产品表：已有 ${existing.length} 条`)

  // name → 文档（同名多条时取最新录入的一条）
  const byName = new Map()
  for (const doc of existing) {
    const name = String(doc.name || '').trim()
    if (!name) continue
    const prev = byName.get(name)
    if (!prev) {
      byName.set(name, doc)
      continue
    }
    const prevTs = typeof prev.created_at === 'number' ? prev.created_at : 0
    const curTs = typeof doc.created_at === 'number' ? doc.created_at : 0
    if (curTs > prevTs) byName.set(name, doc)
  }

  let created = 0
  let updated = 0

  console.log('')
  console.log('产品种子数据')
  for (const p of PRODUCTS) {
    const hit = byName.get(p.name)
    const now = Date.now()

    if (!hit) {
      const doc = { ...p, created_at: now, updated_at: now }
      if (dryRun) {
        console.log(`  · ${p.name} → 新建（_id=${p._id}）`)
      } else {
        insertOne(PRODUCT_COLLECTION, doc)
        console.log(`  ✓ ${p.name} → 新建（_id=${p._id}）`)
      }
      byName.set(p.name, doc)
      created++
      continue
    }

    // 已存在：按 name 更新业务字段；_id 保持不变（避免打断已有的 product_id 引用）
    const patch = {
      brand: p.brand,
      category: p.category,
      spec: p.spec,
      duration_days: p.duration_days,
      price: p.price,
      registration_no: p.registration_no,
      status: p.status,
      updated_at: now,
    }
    const hitId = getId(hit)
    if (dryRun) {
      console.log(`  = ${p.name} → 已存在（_id=${hitId}），更新字段`)
    } else {
      updateOne(PRODUCT_COLLECTION, { _id: hit._id }, patch)
      console.log(`  = ${p.name} → 已存在（_id=${hitId}），更新字段`)
    }
    updated++
  }

  console.log('')
  console.log(`新增 ${created} 条 · 更新 ${updated} 条 · 产品表合计 ${byName.size} 条`)

  console.log('')
  console.log('提示：注册证号为示例数据（虚构编号），上线前需替换为真实注册证号。')
  console.log('')
  console.log('下一步：node scripts/seed-intervention-items.js')
  console.log('      （按产品名匹配，给 5 项商品类干预补上 product_id）')
  console.log('')
  console.log('完成')
}

main()
