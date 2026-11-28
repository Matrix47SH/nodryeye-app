/**
 * 共享层：干预项目字典（分类 + 自定义项目）与审批流
 *
 * 为什么抽到共享层：
 *   小程序 patient 云函数与网页 api 云函数共用同一份实现 ——
 *   患者提交的自定义项目，和 admin 在后台看到的待审批项，必须是同一套数据语义。
 *
 * 数据模型：
 *   categories    分类字典（预置 4 类在代码里，用户新增的进库）
 *   custom_items  自定义项目
 *
 * 生效规则（对应需求 6/7）：
 *   - 患者提交后 scope='personal'，**对自己立即生效**，无需等待审批
 *   - 同时进入 admin 待审批队列（status='pending'）
 *   - 审批通过 → scope='global'，**对所有用户生效**，关联的新分类一并通过
 *   - 审批驳回 → status='rejected'，仅阻止全局生效，提交者本人仍可继续用
 *     （不回滚用户已有记录，避免破坏其打卡数据）
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const _ = db.command

const { fail } = require('./db')
const { resolveActor, requireAdmin } = require('./auth')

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
 * 项目列表
 *
 * 返回：预置项目 + 自己的自定义项（含 personal/pending）+ 全局已审批项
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
  }))

  return {
    items: [
      ...PRESET_ITEMS.map((i) => ({ ...i, custom: false, scope: 'global', status: 'approved', mine: false })),
      ...fromDb,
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
 */
async function listApprovals(event, payload) {
  await requireAdminActor(event)

  const status = String((payload && payload.status) || 'pending')
  const validStatus = ['pending', 'approved', 'rejected', 'all']
  const wantAll = status === 'all' || !validStatus.includes(status)

  const catWhere = wantAll ? { source: 'user' } : { source: 'user', status }
  const itemWhere = wantAll ? {} : { status }

  const [cats, items] = await Promise.all([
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
  ])

  return {
    categories: (cats.data || []).map((r) => ({
      id: r._id,
      key: r.key,
      label: r.label,
      status: r.status,
      rejected_reason: r.rejected_reason || null,
      created_by: r.created_by,
      created_at: r.created_at,
    })),
    items: (items.data || []).map((r) => ({
      id: r._id,
      name: r.name,
      category_key: r.category_key,
      scope: r.scope,
      status: r.status,
      rejected_reason: r.rejected_reason || null,
      created_by: r.created_by,
      created_at: r.created_at,
    })),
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

module.exports = {
  PRESET_CATEGORIES,
  PRESET_ITEMS,
  PATIENT_ACTIONS,
  ADMIN_ACTIONS,
}
