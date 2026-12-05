/**
 * 共享层：干预项目字典（分类 + 自定义项目）与审批流
 *
 * 为什么抽到共享层：
 *   小程序 patient 云函数与网页 api 云函数共用同一份实现 ——
 *   患者提交的自定义项目，和 admin 在后台看到的待审批项，必须是同一套数据语义。
 *
 * 数据模型：
 *   categories         分类字典（预置 4 类在代码里，用户新增的进库）
 *   custom_items       自定义项目（旧表，见「过渡期双读」）
 *   intervention_item  干预项目目录（**唯一权威源**，含 product_id 关联）
 *   product            可购买实体（与机构无从属关系）
 *
 * 两层拆分（产品 / 项目）：
 *   product 只管「可购买实体」（价格 / 疗程 / 注册证号）；
 *   intervention_item 管「所有可勾选的干预项目」（行为类 + 商品类），
 *   通过 product_id 引用产品 —— 患者打卡后自动写 patient_product_usage，复购统计才有数据。
 *
 * 生效规则（对应需求 6/7）：
 *   - 患者提交后 scope='personal'，**对自己立即生效**，无需等待审批
 *   - 同时进入 admin 待审批队列（status='pending'）
 *   - 审批通过 → scope='global'，**对所有用户生效**，关联的新分类一并通过
 *   - 审批驳回 → status='rejected'，仅阻止全局生效，提交者本人仍可继续用
 *     （不回滚用户已有记录，避免破坏其打卡数据）
 *
 * 过渡期双读：
 *   intervention_item 是新目录，custom_items 是旧表。
 *   旧表里审批通过的全局项已迁入新表，迁移未完成前两个表都读，
 *   按 name + category_key 去重（新目录优先）。
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const _ = db.command

const { fail } = require('./db')
const { resolveActor, requireAdmin, ROLES } = require('./auth')
// 主要属性字典（干预/产品对干眼病因侧的归类，游戏化「武器」底座）
const attributes = require('./attributes')

/** 预置分类（与 src/utils/constants.ts INTERVENTION_CATEGORIES 同步） */
const PRESET_CATEGORIES = [
  { key: 'drug', label: '药品' },
  { key: 'device', label: '器械' },
  { key: 'home', label: '居家护理' },
  { key: 'self', label: '自护理' },
]

/** 预置项目（与 src/utils/constants.ts PRESET_ITEMS 同步） */
const PRESET_ITEMS = [
  { name: '玻璃酸钠滴眼液', category: 'drug' },
  { name: '环孢素滴眼液', category: 'drug' },
  { name: '其他眼药水', category: 'drug' },
  { name: '湿房镜', category: 'device' },
  { name: '热敷眼罩', category: 'device' },
  { name: '睑缘清洁湿巾', category: 'device' },
  { name: '热敷', category: 'home' },
  { name: '睑缘清洁', category: 'home' },
  { name: '冷敷', category: 'home' },
  { name: '眼部按摩', category: 'home' },
  { name: '20-20-20 休息', category: 'self' },
  { name: '有意识眨眼', category: 'self' },
  { name: '调整屏幕/环境', category: 'self' },
]

const PRESET_KEYS = new Set(PRESET_CATEGORIES.map((c) => c.key))

/** 取患者身份，否则抛 401 */
async function requirePatient(event) {
  const actor = await resolveActor(event, { allowPatient: true, allowStaff: false })
  if (!actor || !actor.openid) {
    const err = new Error('未登录或登录已过期')
    err.statusCode = 401
    throw err
  }
  return actor
}

/** 取 Admin 身份，否则抛 401/403 */
async function requireAdminActor(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  return requireAdmin(actor)
}

/** 生成分类 key（中文名无法 slug 化，用唯一短码） */
function makeCategoryKey() {
  return `cat_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
}

/**
 * 分类列表
 *
 * 返回：预置 4 类 + 自己创建的（含 pending）+ 全局已审批的
 */
async function listCategories(event) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const res = await db.collection('categories')
    .where(_.or([{ created_by: _.exists(true) }, { status: 'approved' }]))
    .limit(300)
    .get()
    .catch(() => ({ data: [] }))

  const own = []
  const globalOnes = []
  for (const row of res.data || []) {
    const isMine = row.created_by === openid
    const isGlobalApproved = row.status === 'approved'
    if (isMine) own.push(row)
    else if (isGlobalApproved) globalOnes.push(row)
  }

  const fromDb = [...own, ...globalOnes].map((r) => ({
    key: r.key,
    label: r.label,
    source: r.source || 'user',
    status: r.status,
    mine: r.created_by === openid,
  }))

  return {
    categories: [
      ...PRESET_CATEGORIES.map((c) => ({ ...c, source: 'preset', status: 'approved', mine: false })),
      ...fromDb,
    ],
  }
}

/**
 * 项目列表（患者侧）
 *
 * 返回：预置项目 + 干预目录（intervention_item）+ 自己的自定义项（含 personal/pending）
 *
 * 每个条目带 item_id（目录 ID）与 product_id（关联产品）：
 *   - item_id 让打卡时能精确定位干预项
 *   - product_id 非空表示该干预由某产品实现，打卡后会自动写复购记录
 */
async function listItems(event) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const res = await db.collection('custom_items')
    .where(_.or([{ created_by: openid }, { scope: 'global', status: 'approved' }]))
    .limit(500)
    .get()
    .catch(() => ({ data: [] }))

  const fromDb = (res.data || []).map((r) => ({
    name: r.name,
    category: r.category_key,
    custom: true,
    scope: r.scope,
    status: r.status,
    mine: r.created_by === openid,
    item_id: r._id || null,
    product_id: r.product_id || null,
    product_name: r.product_name || '',
  }))

  // 干预目录（过渡期双读，与 listInterventionItems 同一套可见性口径）
  const catalog = await loadMergedItems(openid, {})
  const fromCatalog = catalog.map(({ row }) => ({
    name: row.name,
    category: row.category_key,
    custom: row.source !== 'preset',
    scope: row.scope || 'personal',
    status: row.status || 'pending',
    mine: row.created_by === openid,
    item_id: row._id || null,
    product_id: row.product_id || null,
    // 商品名：小程序在项目名后显示「该干预由某产品实现」的小标记
    product_name: row.product_name || '',
  }))

  // 预置项：优先用目录里的同名项补上 item_id / product_id
  const preset = PRESET_ITEMS.map((i) => {
    const hit = fromCatalog.find((c) => c.name === i.name && c.category === i.category)
    return {
      ...i,
      custom: false,
      scope: 'global',
      status: 'approved',
      mine: false,
      item_id: hit ? hit.item_id : null,
      product_id: hit ? hit.product_id : null,
      product_name: hit ? hit.product_name : '',
    }
  })

  return {
    items: [
      ...preset,
      ...fromCatalog.filter((c) => !PRESET_ITEMS.some((p) => p.name === c.name && p.category === c.category)),
      ...fromDb.filter(
        (c) =>
          !PRESET_ITEMS.some((p) => p.name === c.name && p.category === c.category) &&
          !fromCatalog.some((x) => x.name === c.name && x.category === c.category)
      ),
    ],
  }
}

/**
 * 新增分类（需求 6）
 *
 * 提交后 status='pending'，对自己立即可用；admin 审批通过后全局生效。
 */
async function submitCategory(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const label = String((payload && payload.label) || '').trim().slice(0, 12)
  if (!label) return fail('分类名不能为空')

  // 同名去重：预置 + 库中已有的
  if (PRESET_CATEGORIES.some((c) => c.label === label)) return fail('该分类已存在')
  const dup = await db.collection('categories')
    .where({ label })
    .limit(1)
    .get()
    .catch(() => ({ data: [] }))
  if ((dup.data || []).length > 0) return fail('该分类已存在')

  const key = makeCategoryKey()
  await db.collection('categories').add({
    data: {
      created_by: openid,
      key,
      label,
      source: 'user',
      status: 'pending',
      created_at: Date.now(),
      approved_by: null,
      approved_at: null,
    },
  })

  return { key, label, status: 'pending' }
}

/**
 * 新增自定义项目（需求 5/7）
 *
 * name + category_key 必填；category_key 可以是预置 key，
 * 也可以是新建分类的 key（配合 submitCategory 或一次性 new_category_label）。
 */
async function submitCustomItem(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const name = String((payload && payload.name) || '').trim().slice(0, 30)
  if (!name) return fail('项目名不能为空')

  let categoryKey = String((payload && payload.category_key) || '').trim()

  // 一次性带新分类名 → 先建分类再挂项目
  const newCategoryLabel = String((payload && payload.new_category_label) || '').trim()
  if (!categoryKey && newCategoryLabel) {
    const catRes = await submitCategory(event, { label: newCategoryLabel })
    if (!catRes || catRes.ok === false) return catRes
    categoryKey = catRes.key
  }

  if (!categoryKey) return fail('请选择项目类别')
  if (!PRESET_KEYS.has(categoryKey)) {
    const catRes = await db.collection('categories')
      .where({ key: categoryKey })
      .limit(1)
      .get()
      .catch(() => ({ data: [] }))
    const cat = (catRes.data || [])[0]
    if (!cat) return fail('项目类别不存在')
    // 只能挂到自己的分类或已审批的全局分类
    if (cat.created_by !== openid && cat.status !== 'approved') return fail('项目类别不可用')
  }

  // 同分类下同名去重（只查自己的 + 全局的）
  const dup = await db.collection('custom_items')
    .where({ name, category_key: categoryKey })
    .limit(5)
    .get()
    .catch(() => ({ data: [] }))
  const dupHit = (dup.data || []).some((r) => r.created_by === openid || r.scope === 'global')
  if (dupHit) return fail('该项目已存在')

  const ref = await db.collection('custom_items').add({
    data: {
      created_by: openid,
      name,
      category_key: categoryKey,
      // 提交即对自己生效，无需等待审批
      scope: 'personal',
      status: 'pending',
      created_at: Date.now(),
      approved_by: null,
      approved_at: null,
      rejected_reason: null,
    },
  })

  return { id: ref._id, name, category: categoryKey, scope: 'personal', status: 'pending' }
}

/* ------------------------------------------------------------------ */
/* Admin 审批                                                          */
/* ------------------------------------------------------------------ */

/**
 * 审批列表（分类 + 项目）
 *
 * payload.status: 'pending'（默认）| 'approved' | 'rejected' | 'all'
 * 用于后台「待审批 / 已通过 / 已驳回」分页切换。
 *
 * 项目合并两个来源（过渡期双读，与 loadMergedItems 的去重口径一致）：
 *   intervention_item 医生 / admin 自建的干预项目（source 取行内标记）
 *   custom_items      患者提交的自定义项目（source='patient'）
 * 每行带 source（提交来源，后台按「医生提交 / 患者提交」筛选）
 * 与 origin（数据表，后台按此选择对应的审批 action）。
 */
async function listApprovals(event, payload) {
  await requireAdminActor(event)

  const status = String((payload && payload.status) || 'pending')
  const validStatus = ['pending', 'approved', 'rejected', 'all']
  const wantAll = status === 'all' || !validStatus.includes(status)

  const catWhere = wantAll ? { source: 'user' } : { source: 'user', status }
  const itemWhere = wantAll ? {} : { status }
  // 干预项目目录：预置项（source='preset'）不进审批流，只看用户 / 医生 / admin 建的
  const submittedSources = _.in(['user', 'admin', 'doctor', 'patient'])
  const catalogWhere = wantAll ? { source: submittedSources } : { source: submittedSources, status }

  const [cats, customRes, catalogRes] = await Promise.all([
    db.collection('categories')
      .where(catWhere)
      .orderBy('created_at', 'asc')
      .limit(200)
      .get()
      .catch(() => ({ data: [] })),
    db.collection('custom_items')
      .where(itemWhere)
      .orderBy('created_at', 'asc')
      .limit(200)
      .get()
      .catch(() => ({ data: [] })),
    db.collection('intervention_item')
      .where(catalogWhere)
      .orderBy('created_at', 'asc')
      .limit(200)
      .get()
      .catch(() => ({ data: [] })),
  ])

  // 去重键 name + category_key，新目录（intervention_item）优先，旧表同键记录丢弃
  const items = []
  const seen = new Set()
  const pushItem = (r, origin, source) => {
    const key = `${r.name || ''}||${r.category_key || ''}`
    if (seen.has(key)) return
    seen.add(key)
    items.push({
      id: r._id,
      name: r.name,
      category_key: r.category_key,
      scope: r.scope,
      status: r.status,
      rejected_reason: r.rejected_reason || null,
      source,
      origin,
      created_by: r.created_by,
      created_at: r.created_at,
    })
  }
  for (const r of catalogRes.data || []) pushItem(r, 'intervention_item', r.source || 'user')
  for (const r of customRes.data || []) pushItem(r, 'custom_items', r.source || 'patient')
  items.sort((a, b) => (a.created_at || 0) - (b.created_at || 0))

  return {
    categories: (cats.data || []).map((r) => ({
      id: r._id,
      key: r.key,
      label: r.label,
      status: r.status,
      rejected_reason: r.rejected_reason || null,
      // 分类只能由患者端提交（submitCategory）
      source: 'patient',
      created_by: r.created_by,
      created_at: r.created_at,
    })),
    items,
  }
}

/**
 * 审批通过（需求 7：项目及其分类对所有用户生效）
 */
async function approveItem(event, payload) {
  const admin = await requireAdminActor(event)

  const type = String((payload && payload.type) || '')
  const id = String((payload && payload.id) || '')
  if (!id) return fail('缺少审批对象')
  if (type !== 'category' && type !== 'item') return fail('审批类型无效')

  const now = Date.now()
  const collection = type === 'category' ? 'categories' : 'custom_items'

  const docRes = await db.collection(collection).doc(id).get().catch(() => null)
  const doc = docRes && docRes.data
  if (!doc) return fail('审批对象不存在')

  // 项目通过 → 全局生效；分类通过 → approved
  const update = {
    status: 'approved',
    approved_by: admin.sid,
    approved_at: now,
    ...(type === 'item' ? { scope: 'global' } : {}),
  }
  await db.collection(collection).doc(id).update({ data: update })

  // 项目关联的自建分类若仍 pending，一并通过（需求 7「其分类对所有用户生效」）
  if (type === 'item' && doc.category_key && !PRESET_KEYS.has(doc.category_key)) {
    await db.collection('categories')
      .where({ key: doc.category_key, status: 'pending' })
      .update({ data: { status: 'approved', approved_by: admin.sid, approved_at: now } })
      .catch(() => null)
  }

  return { id, type, status: 'approved' }
}

/**
 * 审批驳回
 *
 * 只阻止全局生效，提交者本人仍可继续使用该项目。
 */
async function rejectItem(event, payload) {
  const admin = await requireAdminActor(event)

  const type = String((payload && payload.type) || '')
  const id = String((payload && payload.id) || '')
  const reason = String((payload && payload.reason) || '').trim().slice(0, 100)
  if (!id) return fail('缺少审批对象')
  if (type !== 'category' && type !== 'item') return fail('审批类型无效')

  const collection = type === 'category' ? 'categories' : 'custom_items'
  const docRes = await db.collection(collection).doc(id).get().catch(() => null)
  if (!(docRes && docRes.data)) return fail('审批对象不存在')

  await db.collection(collection).doc(id).update({
    data: {
      status: 'rejected',
      rejected_reason: reason || null,
      approved_by: admin.sid,
      approved_at: Date.now(),
    },
  })

  return { id, type, status: 'rejected' }
}

/* ------------------------------------------------------------------ */
/* 干预项目目录（intervention_item）                                    */
/* ------------------------------------------------------------------ */

/**
 * 合法干预分类 key（预置 4 类）
 */
const VALID_CATEGORY_KEYS = new Set(['drug', 'device', 'home', 'self'])

/**
 * 取员工身份（医生 / admin），否则抛 401
 */
async function requireStaffActor(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  if (!actor) {
    const err = new Error('未登录或登录已过期')
    err.statusCode = 401
    throw err
  }
  return actor
}

/** 正整数解析：非法 / ≤0 → 兜底值 */
function toPositiveInt(value, fallback = 1) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.floor(n)
}

/**
 * 分类列表（员工侧：医生 / admin）
 *
 * 与患者侧 listCategories 的区别：员工能看到全部自建分类（含他人创建的 pending），
 * 因为后台的「干预项目管理」页需要按分类筛选干预项，并把中文标签展示出来。
 *
 * 返回：预置 4 类 + categories 表里自建的分类（带 label 与 status）。
 */
async function listCategoriesForStaff(event) {
  await requireStaffActor(event)

  const res = await db
    .collection('categories')
    .limit(300)
    .get()
    .catch(() => ({ data: [] }))

  const fromDb = (res.data || []).map((r) => ({
    key: r.key,
    label: r.label,
    source: r.source || 'user',
    status: r.status || 'pending',
  }))

  return {
    categories: [
      ...PRESET_CATEGORIES.map((c) => ({ ...c, source: 'preset', status: 'approved' })),
      ...fromDb,
    ],
  }
}

/** 干预项 → 返回结构（字段名与 src/utils/types.ts InterventionItem 一致） */
function formatItemRow(row, extra = {}) {
  return {
    id: row._id,
    name: row.name || '',
    category_key: row.category_key || '',
    product_id: row.product_id || null,
    product_name: row.product_name || '',
    qty_per_use: row.qty_per_use === undefined ? 1 : row.qty_per_use,
    cycle_days: row.cycle_days === undefined ? null : row.cycle_days,
    source: row.source || 'user',
    scope: row.scope || 'personal',
    status: row.status || 'pending',
    created_by: row.created_by || null,
    created_at: row.created_at === undefined ? null : row.created_at,
    approved_by: row.approved_by || null,
    approved_at: row.approved_at === undefined ? null : row.approved_at,
    rejected_reason: row.rejected_reason || null,
    // 主要属性归类（存量未归类时给默认值）
    ...attributes.toAttributeOut(row),
    ...extra,
  }
}

/**
 * 拉取新目录 + 旧 custom_items，做过渡期双读去重
 *
 * 去重键：name + category_key。新目录优先，同键时旧表记录被丢弃。
 *
 * creatorId：可见性基准 —— 全局已审批的 + 该 id 创建的（含 pending）。
 * 传 null 表示只看全局已审批。
 */
async function loadMergedItems(creatorId, { categoryKey = '' } = {}) {
  const [newRes, oldRes] = await Promise.all([
    db.collection('intervention_item').limit(500).get().catch(() => ({ data: [] })),
    db.collection('custom_items').limit(500).get().catch(() => ({ data: [] })),
  ])

  const merged = []
  const seen = new Set()

  for (const row of newRes.data || []) {
    const key = `${row.name || ''}||${row.category_key || ''}`
    seen.add(key)
    merged.push({ row, origin: 'intervention_item' })
  }

  for (const row of oldRes.data || []) {
    const key = `${row.name || ''}||${row.category_key || ''}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.push({ row, origin: 'custom_items' })
  }

  // 可见性：全局已审批 + 自己创建的（含 pending）
  const visible = merged.filter(({ row }) => {
    const isGlobalApproved = row.scope === 'global' && row.status === 'approved'
    const isMine = !!creatorId && row.created_by === creatorId
    return isGlobalApproved || isMine
  })

  return categoryKey
    ? visible.filter(({ row }) => row.category_key === categoryKey)
    : visible
}

/**
 * 从已加载的目录里按 item_id 或 name+category 匹配干预项（纯函数）
 *
 * 打卡写入链路用：患者提交干预时可能带 item_id（目录 ID），
 * 也可能只有 item_name（老客户端 / 离线兜底），后者按 name+category 匹配。
 *
 * @param {Array<{ row: object }>} merged loadMergedItems 的结果
 * @returns {null | object} 命中的原始文档
 */
function matchInterventionItem(merged, { itemId = '', name = '', categoryKey = '' }) {
  if (itemId) {
    const byId = merged.find((i) => i.row._id === itemId)
    if (byId) return byId.row
  }

  const targetName = String(name || '').trim()
  if (!targetName) return null

  const byName = merged.filter((i) => i.row.name === targetName)
  if (byName.length === 0) return null
  if (categoryKey) {
    const hit = byName.find((i) => i.row.category_key === categoryKey)
    if (hit) return hit.row
  }
  return byName[0].row
}

/**
 * 按 item_id 或 name+category 匹配干预项（单次查询便捷版）
 *
 * @returns {Promise<null | object>} 命中的原始文档
 */
async function findInterventionItem({ itemId = '', name = '', categoryKey = '' }) {
  const merged = await loadMergedItems(null, {})
  return matchInterventionItem(merged, { itemId, name, categoryKey })
}

/**
 * 干预项目列表（医生 / admin）
 *
 * 返回：全局已审批的 + 自己创建的（含 pending），可按分类筛选。
 * 过渡期会合并 custom_items 的旧数据。
 */
async function listInterventionItems(event, payload) {
  const actor = await requireStaffActor(event)

  const categoryKey = String(
    (payload && (payload.category_key || payload.categoryKey || payload.category)) || ''
  ).trim()
  // 分类筛选：预置 4 类之外，还允许自建分类（categories 表里的 key）。
  // 只做格式校验，不查库 —— 查不到就是空结果，不该因此报错。
  if (categoryKey && !/^[\w-]{1,64}$/.test(categoryKey)) return fail('分类取值无效')

  const merged = await loadMergedItems(actor.sid, { categoryKey })

  const items = merged.map(({ row, origin }) =>
    formatItemRow(row, {
      mine: !!actor.sid && row.created_by === actor.sid,
      // 数据来源标记：intervention_item（新目录）/ custom_items（旧表过渡）
      origin,
    })
  )

  // product_name 回填：干预项里存的是写入时的商品名快照，
  // 产品改名后快照会过期 —— 这里按 product_id 回查一次产品表补齐。
  await backfillProductNames(items)

  return {
    items,
    total: items.length,
    // 主要属性字典随列表下发（单一来源在 attributes.js）
    attributes: attributes.ATTRIBUTES,
  }
}

/**
 * 按 product_id 回查产品表，补齐 items 里的 product_name
 *
 * 只查有 product_id 的项，一次查询解决（避免 N+1）。
 * 产品不存在或已删除时保留原快照，不清空。
 */
async function backfillProductNames(items) {
  const productIds = [...new Set(items.map((i) => i.product_id).filter(Boolean))]
  if (productIds.length === 0) return

  const res = await db
    .collection('product')
    .where({ _id: _.in(productIds) })
    .limit(productIds.length)
    .get()
    .catch(() => ({ data: [] }))

  const nameMap = new Map()
  for (const p of res.data || []) {
    if (p && p._id && p.name) nameMap.set(p._id, p.name)
  }

  for (const item of items) {
    if (!item.product_id) continue
    const name = nameMap.get(item.product_id)
    if (name) item.product_name = name
  }
}

/**
 * 新建干预项目（医生 / admin）
 *
 * 权限差异：
 *   - admin  建的项目：scope='global' + status='approved'，立即全局生效
 *   - doctor 建的项目：scope='personal' + status='pending'，进审批队列
 *
 * payload: { name, category_key, product_id, qty_per_use, cycle_days,
 *            attribute_key, attribute_power, attribute_note }
 */
async function createInterventionItem(event, payload) {
  const actor = await requireStaffActor(event)

  const attr = attributes.parseAttributeFields(payload)
  if (attr.error) return attr.error

  const name = String((payload && payload.name) || '').trim().slice(0, 30)
  if (!name) return fail('请填写干预项目名称')

  const categoryKey = String((payload && (payload.category_key || payload.categoryKey)) || '').trim()
  if (!categoryKey) return fail('请选择干预分类')
  if (!VALID_CATEGORY_KEYS.has(categoryKey)) {
    // 自建分类：必须存在于 categories 表，且已审批通过（admin 才能挂到未审批的分类）
    const catRes = await db.collection('categories')
      .where({ key: categoryKey })
      .limit(1)
      .get()
      .catch(() => ({ data: [] }))
    const cat = (catRes.data || [])[0]
    if (!cat) return fail('干预分类无效')
    if (cat.status !== 'approved' && actor.role !== ROLES.ADMIN) {
      return fail('该分类尚未审批通过')
    }
  }

  const qtyPerUse = toPositiveInt(payload && payload.qty_per_use, 1)
  const cycleDays = toPositiveInt(payload && payload.cycle_days, 1)

  // product_id 可选：挂上后患者打卡自动写复购记录
  const productId = String((payload && (payload.product_id || payload.productId)) || '').trim()
  let productName = ''
  if (productId) {
    const productRes = await db.collection('product').doc(productId).get().catch(() => null)
    if (!(productRes && productRes.data)) return fail('关联的产品不存在')
    productName = productRes.data.name || ''
  }

  // 同分类下同名去重（新目录 + 旧表）
  const existing = await loadMergedItems(actor.sid)
  if (existing.some((i) => i.row.name === name && i.row.category_key === categoryKey)) {
    return fail('该干预项目已存在')
  }

  const isAdmin = actor.role === ROLES.ADMIN
  const now = Date.now()

  const addRes = await db.collection('intervention_item').add({
    data: {
      name,
      category_key: categoryKey,
      product_id: productId || null,
      product_name: productName,
      qty_per_use: qtyPerUse,
      cycle_days: cycleDays,
      ...attr.data,
      // 来源标记：admin 后台新建 / 医生自建（后台「来源」列与审批筛选按此展示）
      source: isAdmin ? 'admin' : 'doctor',
      scope: isAdmin ? 'global' : 'personal',
      status: isAdmin ? 'approved' : 'pending',
      created_by: actor.sid,
      created_at: now,
      approved_by: isAdmin ? actor.sid : null,
      approved_at: isAdmin ? now : null,
      rejected_reason: null,
    },
  })

  return {
    id: addRes._id,
    name,
    category_key: categoryKey,
    product_id: productId || null,
    product_name: productName,
    qty_per_use: qtyPerUse,
    cycle_days: cycleDays,
    ...attr.data,
    scope: isAdmin ? 'global' : 'personal',
    status: isAdmin ? 'approved' : 'pending',
  }
}

/**
 * 关联产品（医生 / admin）
 *
 * 把某个干预项挂到 product 上。传入 product_id=null 表示解除关联。
 */
async function linkProduct(event, payload) {
  const actor = await requireStaffActor(event)

  const itemId = String((payload && (payload.item_id || payload.itemId)) || '').trim()
  if (!itemId) return fail('缺少干预项目标识')

  const docRes = await db.collection('intervention_item').doc(itemId).get().catch(() => null)
  const doc = docRes && docRes.data
  if (!doc) return fail('干预项目不存在')

  // 只有 admin 能改全局项；医生只能改自己创建的
  const isAdmin = actor.role === ROLES.ADMIN
  if (!isAdmin && doc.created_by !== actor.sid) return fail('无权修改该干预项目')

  const rawProductId = payload && (payload.product_id || payload.productId)
  const productId = String(
    rawProductId === undefined || rawProductId === null ? '' : rawProductId
  ).trim()

  let productName = ''
  if (productId) {
    const productRes = await db.collection('product').doc(productId).get().catch(() => null)
    if (!(productRes && productRes.data)) return fail('关联的产品不存在')
    productName = productRes.data.name || ''
  }

  await db.collection('intervention_item').doc(itemId).update({
    data: {
      product_id: productId || null,
      product_name: productName,
      updated_at: Date.now(),
    },
  })

  return { id: itemId, product_id: productId || null, product_name: productName }
}

/**
 * 审批通过干预项目（admin）
 *
 * 医生的个人项目审批通过后转 scope='global'，对所有人生效。
 */
async function approveInterventionItem(event, payload) {
  const admin = await requireAdminActor(event)

  const id = String((payload && (payload.id || payload.item_id)) || '').trim()
  if (!id) return fail('缺少审批对象')

  const docRes = await db.collection('intervention_item').doc(id).get().catch(() => null)
  if (!(docRes && docRes.data)) return fail('审批对象不存在')

  const now = Date.now()
  await db.collection('intervention_item').doc(id).update({
    data: {
      status: 'approved',
      scope: 'global',
      approved_by: admin.sid,
      approved_at: now,
      rejected_reason: null,
    },
  })

  return { id, status: 'approved', scope: 'global' }
}

/**
 * 驳回干预项目（admin）
 *
 * 驳回后仅对创建者本人保持个人可见，不影响其已有打卡数据。
 */
async function rejectInterventionItem(event, payload) {
  const admin = await requireAdminActor(event)

  const id = String((payload && (payload.id || payload.item_id)) || '').trim()
  const reason = String((payload && payload.reason) || '').trim().slice(0, 100)
  if (!id) return fail('缺少审批对象')

  const docRes = await db.collection('intervention_item').doc(id).get().catch(() => null)
  if (!(docRes && docRes.data)) return fail('审批对象不存在')

  await db.collection('intervention_item').doc(id).update({
    data: {
      status: 'rejected',
      rejected_reason: reason || null,
      approved_by: admin.sid,
      approved_at: Date.now(),
    },
  })

  return { id, status: 'rejected' }
}

/** 患者侧 action */
const PATIENT_ACTIONS = {
  listCategories,
  listItems,
  submitCategory,
  submitCustomItem,
}

/** Admin 侧 action */
const ADMIN_ACTIONS = {
  listApprovals,
  approveItem,
  rejectItem,
}

/** 干预项目目录 action（医生 / admin 共用；admin 额外有审批动作） */
const ITEM_ACTIONS = {
  listInterventionItems,
  listCategoriesForStaff,
  createInterventionItem,
  linkProduct,
  approveInterventionItem,
  rejectInterventionItem,
}

module.exports = {
  PRESET_CATEGORIES,
  PRESET_ITEMS,
  PATIENT_ACTIONS,
  ADMIN_ACTIONS,
  ITEM_ACTIONS,
  findInterventionItem,
  loadMergedItems,
  matchInterventionItem,
}
