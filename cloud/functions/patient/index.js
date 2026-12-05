/**
 * 云函数：patient
 * 患者端统一入口（小程序 callFunction）
 *
 * 设计要点：
 * 1. action 路由 —— 单一函数避免多函数冷启动，一次冷启动后续调用都命中热实例
 * 2. submitRecord 内部用事务一次写入症状+干预+day_status+积分，
 *    把原来串行 6 次网络往返压缩到 1 次调用（打卡 30 秒的物理基础）
 * 3. 积分余额以 points_account 为权威，本地 storage 只是缓存
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const _ = db.command

const { respond, fail, today, formatDate, daysAgo } = require('./_shared/db')
const { resolveActor, ROLES } = require('./_shared/auth')
const { getDB } = require('./_shared/db')
const security = require('./_shared/security')
const points = require('./_shared/points')
const { aggregateCells, computeStats, toDateStr } = require('./_shared/heatmap')
const {
  PATIENT_ACTIONS,
  PRESET_CATEGORIES,
  loadMergedItems,
  matchInterventionItem,
} = require('./_shared/catalog-actions')
const { POINT_TYPES } = require('./_shared/point-types')
const tp = require('./_shared/thread-participants')
const tqr = require('./_shared/terminal-qrcode')
const { getSecret } = require('./_shared/secrets')
// 患者数据授权（需求 13）：患者审批 / 撤销授权 + 处方上传
const accessGrants = require('./_shared/access-grants')
const progress = require('./_shared/progress')
// 开屏 Hero 图文（患者端公开读；admin CRUD 在共享层）
const slides = require('./_shared/slides')
// 终端上报（门店服务留痕）：患者端读 + 确认
const terminalReports = require('./_shared/terminal-reports')

/** 积分规则（需与 src/utils/constants.ts 保持同步） */
const POINTS = {
  LOGIN: 1,
  SYMPTOM: 5,
  INTERVENTION: 5,
  BACKFILL: 3,
  DAILY_MAX: 11,
  MESSAGE: 10,
  MESSAGE_REPLY: 5,
  /** 语音记录转文字（需求 8） */
  VOICE: 2,
}

/**
 * 记录「内容审核服务不可用」
 *
 * 审核服务挂着的时候我们放行内容（否则 UGC 全瘫），但必须留痕 ——
 * 运营要能看出「审核一直没通」，审计也要有据可查。
 */
async function recordModerationUnavailable(actor, action, content) {
  try {
    await db.collection('audit_log').add({
      data: {
        actor_id: (actor && (actor.sid || actor.openid)) || 'unknown',
        actor_role: (actor && actor.role) || 'patient',
        action: `moderation_unavailable:${action}`,
        detail: {
          reason: 'openapi unavailable (-604101 等)',
          preview: String(content || '').slice(0, 40),
        },
        created_at: Date.now(),
      },
    })
  } catch (err) {
    // 审计写失败不阻断主流程
    console.error('[audit] 记录审核不可用失败:', err && err.message ? err.message : err)
  }
}

/** 9 项症状标签 */
const SYMPTOM_LABELS = {
  dry: '干', gritty: '涩', foreign: '异物感', itchy: '痒',
  burning: '灼烧', stinging: '刺痛', pain: '疼痛', red: '红', swollen: '肿',
}

/**
 * 取某个日期当天的当前时刻时间戳（用于补录记录落日）
 */
function timestampOnDate(dateStr) {
  const now = new Date()
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds()).getTime()
}

/**
 * 取得当前患者 openid
 */
async function requirePatient(event) {
  const actor = await resolveActor(event, { allowPatient: true, allowStaff: false })
  if (!actor || !actor.openid) {
    const err = new Error('未登录或登录已过期')
    err.statusCode = 401
    throw err
  }
  return actor
}

/**
 * 确保 patient_profile 存在（首次进入自动建档）
 */
async function ensureProfile(openid) {
  const res = await db.collection('patient_profile').where({ openid }).limit(1).get()
  if (res.data && res.data.length > 0) return res.data[0]

  // 生成 6 位绑定码
  const userCode = await generateUserCode()
  const addRes = await db.collection('patient_profile').add({
    data: {
      openid,
      user_code: userCode,
      org_id: null,
      doctor_id: null,
      // 区域属性（经销商按区域过滤数据，建档时未知，先置空后续可补）
      province: null,
      city: null,
      nickname: '',
      created_at: Date.now(),
    },
  })
  return {
    _id: addRes._id,
    openid,
    user_code: userCode,
    org_id: null,
    doctor_id: null,
    province: null,
    city: null,
  }
}

/** 生成不重复的 6 位绑定码 */
async function generateUserCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  for (let attempt = 0; attempt < 10; attempt++) {
    let code = ''
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)]
    }
    const res = await db.collection('patient_profile').where({ user_code: code }).limit(1).get()
    if (!res.data || res.data.length === 0) return code
  }
  // 兜底：用时间戳后 6 位
  return String(Date.now()).slice(-6)
}

/**
 * 计算连续打卡天数
 */
async function calcStreak(openid) {
  const statusRes = await db.collection('day_status')
    .where({ _openid: openid })
    .limit(400)
    .get()

  const recorded = new Set(
    (statusRes.data || [])
      .filter((r) => r.status === 'has_record' || r.status === 'no_symptom')
      .map((r) => r.date),
  )

  let streak = 0
  const cursor = new Date()
  for (let i = 0; i < 400; i++) {
    const key = formatDate(cursor)
    if (recorded.has(key)) {
      streak++
      cursor.setDate(cursor.getDate() - 1)
    } else {
      // 今天还没记录不算断签，从昨天继续
      if (i === 0) {
        cursor.setDate(cursor.getDate() - 1)
        continue
      }
      break
    }
  }
  return streak
}

/**
 * 合法干预分类 key 集合
 *
 * = 预置 4 类 ∪ 已审批的用户分类 ∪ 自己创建的分类（含 pending）
 * 用于 submitRecord 的 category 白名单校验：
 * 自定义分类在审批前也能用于自己的记录，未知 key 仍兜底 'self'，老记录零迁移。
 */
async function loadValidCategoryKeys(openid) {
  const keys = new Set(PRESET_CATEGORIES.map((c) => c.key))
  const res = await db.collection('categories')
    .where(_.or([{ created_by: openid }, { status: 'approved' }]))
    .limit(300)
    .get()
    .catch(() => ({ data: [] }))
  for (const r of res.data || []) keys.add(r.key)
  return keys
}

/**
 * 取患者的 DED 医生 ID（用于 patient_product_usage.doctor_id）
 *
 * 优先取 active 的 doctor_patient_binding；没有绑定时退回 patient_profile.doctor_id。
 * 都取不到则写 null —— 没有医生不等于不记录产品使用。
 */
async function resolvePatientDoctorId(profile) {
  const bindingRes = await db.collection('doctor_patient_binding')
    .where({ patient_id: profile._id, status: 'active' })
    .limit(1)
    .get()
    .catch(() => ({ data: [] }))

  const binding = (bindingRes.data || [])[0]
  if (binding && binding.doctor_id) return binding.doctor_id
  return (profile && profile.doctor_id) || null
}

/**
 * 日期加天数（YYYY-MM-DD）
 */
function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  dt.setDate(dt.getDate() + days)
  const p = (n) => String(n).padStart(2, '0')
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`
}

/**
 * 幂等写入 patient_product_usage（复购链路核心）
 *
 * 幂等键：patient_id + product_id + start_date
 * 同一天重复打卡不重复写。
 *
 * 写失败不影响打卡本身（打卡已成功才走到这里），只记日志。
 *
 * @returns {Promise<boolean>} 是否写入成功
 */
async function writeProductUsage({ profile, doctorId, item, product, startDate }) {
  const productId = item.product_id
  if (!productId) return false

  // 周期优先级：干预项 cycle_days → 产品疗程 duration_days → 30 天兜底
  const cycleDays = Number(item.cycle_days) > 0
    ? Math.floor(Number(item.cycle_days))
    : (Number(product.duration_days) > 0 ? Math.floor(Number(product.duration_days)) : 30)
  const purchaseQty = Number(item.qty_per_use) > 0 ? Math.floor(Number(item.qty_per_use)) : 1

  const where = {
    patient_id: profile._id,
    product_id: productId,
    start_date: startDate,
  }

  const existRes = await db.collection('patient_product_usage')
    .where(where)
    .limit(1)
    .get()
    .catch(() => ({ data: [] }))

  if (existRes.data && existRes.data.length > 0) {
    // 已存在：只刷新「最近购买日期」，不重复插入
    const existing = existRes.data[0]
    await db.collection('patient_product_usage')
      .doc(existing._id)
      .update({ data: { last_purchase_date: startDate } })
      .catch(() => null)
    return false
  }

  const now = Date.now()
  await db.collection('patient_product_usage').add({
    data: {
      patient_id: profile._id,
      patient_openid: profile.openid,
      product_id: productId,
      product_name: product.name || item.product_name || item.name || '',
      brand: product.brand || '',
      doctor_id: doctorId || null,
      org_id: (profile && profile.org_id) || null,
      start_date: startDate,
      expected_cycle_days: cycleDays,
      next_purchase_date: addDays(startDate, cycleDays),
      repurchase_count: 0,
      purchase_qty: purchaseQty,
      last_purchase_date: startDate,
      source: 'checkin',
      status: 'active',
      created_at: now,
    },
  })

  return true
}

/**
 * 解析干预项 → 关联产品（复购链路）
 *
 * 优先级：
 *   1. payload 带 item_id → 直接按 ID 查目录
 *   2. 否则按 name + category 匹配目录（老客户端 / 离线兜底只有名字）
 *
 * catalog：已加载的目录快照（loadMergedItems 的结果），避免逐条查库。
 *
 * 返回：{ itemId, productId, qtyPerUse, cycleDays }
 *   未命中目录或没挂 product 时 productId 为 null。
 */
function resolveInterventionProduct(catalog, intervention) {
  const item = matchInterventionItem(catalog, {
    itemId: intervention.item_id || '',
    name: intervention.item_name,
    categoryKey: intervention.category,
  })
  if (!item) {
    return { itemId: null, productId: null, qtyPerUse: 1, cycleDays: null }
  }

  const qtyPerUse = Number(item.qty_per_use) > 0 ? Math.floor(Number(item.qty_per_use)) : 1
  const cycleDays = Number(item.cycle_days) > 0 ? Math.floor(Number(item.cycle_days)) : null

  return {
    itemId: item._id || null,
    productId: item.product_id || null,
    qtyPerUse,
    cycleDays,
    // 主要属性归类（星球护盾「武器」定位，未归类时为空）
    attributeKey: item.attribute_key || '',
    attributePower: Number(item.attribute_power) || 0,
    attributeNote: item.attribute_note || '',
  }
}

/**
 * 武器部署清单（星球防护 P2：结算反馈展示）
 *
 * 当天（dateStr）全部干预记录 → 按属性归类 + 能力值，
 * 每件带属性字典描述（游戏化定位）—— 归类信息来自目录快照，未归类如实标记。
 */
async function buildDeployedWeapons(openid, dateStr, catalog) {
  const dayStart = new Date(`${dateStr}T00:00:00`).getTime()
  const dayEnd = new Date(`${dateStr}T23:59:59`).getTime()
  const res = await db.collection('intervention_record')
    .where({ _openid: openid, created_at: _.gte(dayStart).and(_.lte(dayEnd)) })
    .limit(100)
    .get()
    .catch(() => ({ data: [] }))

  const { ATTRIBUTES } = require('./_shared/attributes')

  return (res.data || []).map((r) => {
    const item = matchInterventionItem(catalog, {
      itemId: r.item_id || '',
      name: r.item_name,
      categoryKey: r.category,
    }) || {}
    const key = item.attribute_key || ''
    const dict = ATTRIBUTES.find((a) => a.key === key) || null
    return {
      item_name: r.item_name || '',
      count: Number(r.count) || 1,
      attribute_key: key,
      attribute_label: dict ? dict.label : '',
      game_tag: dict ? dict.game_tag : '',
      attribute_desc: dict ? dict.desc : '',
      attribute_power: Number(item.attribute_power) || 0,
      attribute_note: item.attribute_note || '',
    }
  })
}

/**
 * 提交打卡记录（核心路径）
 *
 * payload: { slot, symptoms:[{code,severity}], interventions:[{category,item_name,item_id,count,duration_min,custom}], note, source, date }
 * date 仅补录时传入，缺省为今天
 *
 * 复购链路：干预项挂了 product_id 时，自动幂等写 patient_product_usage，
 * 让「产品使用 / 复购统计」真正有数据（此前该表只被读、从不写）。
 */
async function submitRecord(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const slot = Number(payload.slot)
  const symptoms = Array.isArray(payload.symptoms) ? payload.symptoms : []
  const interventions = Array.isArray(payload.interventions) ? payload.interventions : []
  const note = String(payload.note || '').slice(0, 100)
  const source = payload.source === 'backfill' ? 'backfill' : 'realtime'
  const isBackfill = source === 'backfill'

  if (!slot || slot < 1 || slot > 5) {
    return fail('时段无效')
  }

  // 补录目标日期：必须是合法日期且不能是未来
  const dateStr = isBackfill ? String(payload.date || '') : today()
  if (isBackfill) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return fail('日期格式无效')
    if (dateStr > today()) return fail('不能补录未来的日期')
  }

  const now = Date.now()
  // 补录记录的 created_at 落在目标日期当天，热力图按 created_at 归日才正确
  const recordTs = isBackfill ? timestampOnDate(dateStr) : now

  // 规范化症状
  const normalizedSymptoms = symptoms
    .filter((s) => SYMPTOM_LABELS[s.code])
    .map((s) => ({
      code: s.code,
      label: SYMPTOM_LABELS[s.code],
      severity: Math.max(0, Math.min(10, Number(s.severity) || 0)),
    }))

  // 规范化干预
  const validCatKeys = await loadValidCategoryKeys(openid)
  const normalizedInterventions = interventions
    .filter((i) => i && i.item_name)
    .map((i) => ({
      category: validCatKeys.has(i.category) ? i.category : 'self',
      item_name: String(i.item_name).slice(0, 30),
      item_id: i.item_id ? String(i.item_id) : null,
      custom: !!i.custom,
      count: Math.max(1, Math.min(99, Number(i.count) || 1)),
      duration_min: i.duration_min ? Math.max(0, Math.min(600, Number(i.duration_min))) : null,
      note: String(i.note || '').slice(0, 100),
    }))

  // 归一化之后再判空：避免无效数据被过滤后仍写入 day_status 产生幻影记录
  if (normalizedSymptoms.length === 0 && normalizedInterventions.length === 0) {
    return fail('请至少记录一项症状或干预')
  }

  // ---- 解析干预项 → 关联产品（复购链路）----
  // 目录只加载一次，逐条在内存里匹配：命中且挂了 product 的才能产生复购记录。
  const catalog = await loadMergedItems(null, {})
  const resolved = normalizedInterventions.map((iv) => {
    const match = resolveInterventionProduct(catalog, iv)
    return {
      ...iv,
      item_id: match.itemId,
      product_id: match.productId,
      qty_per_use: match.qtyPerUse,
      cycle_days: match.cycleDays,
    }
  })

  const dayLogRes = await db.collection('points_log')
    .where({ _openid: openid, date: dateStr })
    .get()
  const dayLogs = dayLogRes.data || []
  const alreadySymptom = dayLogs.some((l) => l.type === 'symptom')
  const alreadyIntervention = dayLogs.some((l) => l.type === 'intervention')

  let earned = 0
  const logTypes = []

  // 打卡前的连续天数：用于判断这一次是否刚好跨过里程碑阈值
  const prevStreak = await calcStreak(openid)

  // ---- 事务：写入记录 + day_status ----
  await db.runTransaction(async (transaction) => {
    // 1. 症状记录
    if (normalizedSymptoms.length > 0) {
      await transaction.collection('symptom_record').add({
        data: {
          _openid: openid,
          created_at: recordTs,
          source,
          slot,
          symptoms: normalizedSymptoms,
          note,
        },
      })
    }

    // 2. 干预记录
    for (const iv of resolved) {
      await transaction.collection('intervention_record').add({
        data: {
          _openid: openid,
          created_at: recordTs,
          source,
          slot,
          category: iv.category,
          item_name: iv.item_name,
          custom: iv.custom,
          count: iv.count,
          duration_min: iv.duration_min,
          note: iv.note || '',
          plan_id: payload.plan_id || null,
          plan_item: payload.plan_item || null,
          // 两层拆分的关联字段：干预项 ID + 关联产品 ID
          item_id: iv.item_id || null,
          product_id: iv.product_id || null,
        },
      })
    }

    // 3. day_status（幂等：命中更新，未命中新增）
    const statusRes = await transaction.collection('day_status')
      .where({ _openid: openid, date: dateStr })
      .limit(1)
      .get()
    const statusData = {
      status: 'has_record',
      backfill: isBackfill,
      updated_at: now,
    }
    if (statusRes.data && statusRes.data.length > 0) {
      await transaction.collection('day_status').doc(statusRes.data[0]._id).update({ data: statusData })
    } else {
      await transaction.collection('day_status').add({
        data: { _openid: openid, date: dateStr, ...statusData },
      })
    }
  })

  // ---- 复购链路：幂等写 patient_product_usage ----
  // 放在打卡事务之外：产品使用记录写失败不应回滚打卡成功的结果。
  let usageWritten = 0
  const productItems = resolved.filter((iv) => iv.product_id)
  if (productItems.length > 0) {
    const profile = await ensureProfile(openid)
    const doctorId = await resolvePatientDoctorId(profile)

    // 产品批量取（一次查询，避免逐条查库）
    const productIds = [...new Set(productItems.map((iv) => iv.product_id))]
    const productRes = await db.collection('product')
      .where({ _id: _.in(productIds) })
      .limit(productIds.length)
      .get()
      .catch(() => ({ data: [] }))
    const productMap = new Map((productRes.data || []).map((p) => [p._id, p]))

    for (const iv of productItems) {
      const product = productMap.get(iv.product_id)
      if (!product) continue
      try {
        const created = await writeProductUsage({
          profile,
          doctorId,
          item: iv,
          product,
          startDate: dateStr,
        })
        if (created) usageWritten += 1
      } catch (err) {
        console.error('[patient] writeProductUsage failed', err)
      }
    }
  }

  // ---- 积分（独立事务，避免与记录写入耦合导致整体回滚）----
  // 补录积分按 BACKFILL 计分，且流水落在目标日期
  const symptomPoints = isBackfill ? POINTS.BACKFILL : POINTS.SYMPTOM
  const interventionPoints = isBackfill ? POINTS.BACKFILL : POINTS.INTERVENTION

  if (normalizedSymptoms.length > 0 && !alreadySymptom) {
    await points.award({
      openid,
      type: points.POINT_TYPES.SYMPTOM,
      points: symptomPoints,
      date: dateStr,
      note: isBackfill ? '补录症状' : '记录症状',
    })
    earned += symptomPoints
    logTypes.push('symptom')
  }
  if (normalizedInterventions.length > 0 && !alreadyIntervention) {
    await points.award({
      openid,
      type: points.POINT_TYPES.INTERVENTION,
      points: interventionPoints,
      date: dateStr,
      note: isBackfill ? '补录干预' : '记录干预',
    })
    earned += interventionPoints
    logTypes.push('intervention')
  }

  const balance = await points.getBalance(openid)
  const streak = await calcStreak(openid)

  // 本次打卡刚好跨过的里程碑（没跨过则为 null）
  const achieved = progress.detectAchievedMilestone(prevStreak, streak)

  return {
    earned,
    balance: balance.balance,
    todayPoints: balance.todayPoints,
    streak,
    // 本次达成的里程碑天数（1/3/7/14/30/60/100），未达成则为 0
    milestoneDays: achieved ? achieved.days : 0,
    milestoneTitle: achieved ? achieved.title : '',
    logTypes,
    recordedAt: recordTs,
    // 本次打卡新增的产品使用记录数（复购链路写入结果）
    usageWritten,
    // 今日武器部署清单（星球防护 P2）：当天全量干预，按属性归类 + 能力值
    deployed: await buildDeployedWeapons(openid, dateStr, catalog),
  }
}

/**
 * 补录
 */
async function submitBackfill(event, payload) {
  const actor = await requirePatient(event)
  const date = String(payload.date || '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('日期格式无效')
  if (date > today()) return fail('不能补录未来的日期')

  return submitRecord(event, {
    ...payload,
    date,
    source: 'backfill',
  })
}

/**
 * 列出待补录日期（day_status 为 missing 且早于今天）
 */
async function listMissingDays(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const earliestDate = payload.earliestDate || daysAgo(365)
  const todayStr = today()

  const res = await db.collection('day_status')
    .where({ _openid: openid, status: 'missing' })
    .limit(200)
    .get()

  const days = (res.data || [])
    .filter((d) => d.date >= earliestDate && d.date < todayStr)
    .map((d) => d.date)
    .sort((a, b) => (a < b ? 1 : -1))

  return { missingDays: days }
}

/**
 * 标记某天为「无症状」
 */
async function markNoSymptom(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid
  const date = String(payload.date || '')

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('日期格式无效')
  if (date > today()) return fail('不能标记未来的日期')

  const res = await db.collection('day_status')
    .where({ _openid: openid, date })
    .limit(1)
    .get()

  const data = { status: 'no_symptom', backfill: true, updated_at: Date.now() }
  if (res.data && res.data.length > 0) {
    await db.collection('day_status').doc(res.data[0]._id).update({ data })
  } else {
    await db.collection('day_status').add({
      data: { _openid: openid, date, ...data },
    })
  }

  return { date, status: 'no_symptom' }
}

/**
 * 重新结算某天的 day_status（记录增删后调用）
 *
 * 规则：
 *   - 当天有症状或干预记录 → has_record
 *   - 无记录但用户标记过 no_symptom → 保持 no_symptom
 *   - 两者都没有 → missing
 */
async function resettleDayStatus(openid, date) {
  const db = getDB()
  const startTs = new Date(`${date}T00:00:00`).getTime()
  const endTs = new Date(`${date}T23:59:59`).getTime()

  const [symRes, intRes, statusRes] = await Promise.all([
    db.collection('symptom_record')
      .where({ _openid: openid, created_at: _.gte(startTs).and(_.lte(endTs)) })
      .limit(100)
      .get(),
    db.collection('intervention_record')
      .where({ _openid: openid, created_at: _.gte(startTs).and(_.lte(endTs)) })
      .limit(100)
      .get(),
    db.collection('day_status').where({ _openid: openid, date }).limit(1).get(),
  ])

  const hasRecord =
    (symRes.data || []).length > 0 || (intRes.data || []).length > 0
  const existing = (statusRes.data || [])[0]
  const wasNoSymptom = existing && existing.status === 'no_symptom'

  const status = hasRecord ? 'has_record' : wasNoSymptom ? 'no_symptom' : 'missing'
  const data = { status, backfill: existing ? !!existing.backfill : false, updated_at: Date.now() }

  if (existing) {
    await db.collection('day_status').doc(existing._id).update({ data })
  } else {
    await db.collection('day_status').add({
      data: { _openid: openid, date, ...data },
    })
  }

  return status
}

/**
 * 编辑一条已提交的症状记录
 *
 * payload: { recordId, symptoms:[{code,severity}] }
 * 只允许改近 EDITABLE_DAYS 天的记录；不涉及积分（积分按每日参与计一次）。
 */
async function updateRecord(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid
  const recordId = String(payload.recordId || '')
  if (!recordId) return fail('缺少记录 ID')

  const editableCutoff = daysAgo(7)
  const res = await db.collection('symptom_record').doc(recordId).get().catch(() => null)
  const record = res && res.data
  if (!record) return fail('记录不存在')
  if (record._openid !== openid) return fail('无权编辑该记录')

  const date = toDateStr(record.created_at)
  if (!date || date < editableCutoff) return fail('超过 7 天的记录不可编辑')

  const symptoms = Array.isArray(payload.symptoms) ? payload.symptoms : []
  const normalized = symptoms
    .filter((s) => SYMPTOM_LABELS[s.code])
    .map((s) => ({
      code: s.code,
      label: SYMPTOM_LABELS[s.code],
      severity: Math.max(0, Math.min(10, Number(s.severity) || 0)),
    }))

  if (normalized.length === 0) return fail('请至少保留一项症状')

  await db.collection('symptom_record').doc(recordId).update({
    data: { symptoms: normalized, updated_at: Date.now() },
  })

  const status = await resettleDayStatus(openid, date)
  return { recordId, date, status, symptoms: normalized }
}

/**
 * 删除一条记录（症状或干预）
 *
 * payload: { recordId, collection:'symptom'|'intervention' }
 * 删除后重算 day_status；不回收积分（积分按每日参与计一次，防止删了再记刷分）。
 */
async function deleteRecord(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid
  const recordId = String(payload.recordId || '')
  const collection = payload.collection === 'intervention' ? 'intervention_record' : 'symptom_record'
  if (!recordId) return fail('缺少记录 ID')

  const editableCutoff = daysAgo(7)
  const res = await db.collection(collection).doc(recordId).get().catch(() => null)
  const record = res && res.data
  if (!record) return fail('记录不存在')
  if (record._openid !== openid) return fail('无权删除该记录')

  const date = toDateStr(record.created_at)
  if (!date || date < editableCutoff) return fail('超过 7 天的记录不可删除')

  await db.collection(collection).doc(recordId).remove()

  const status = await resettleDayStatus(openid, date)
  return { recordId, date, status }
}


/**
 * 查询积分
 */
async function getPoints(event) {
  const actor = await requirePatient(event)
  const balance = await points.getBalance(actor.openid)
  const logs = await points.listLogs(actor.openid, 'patient', { limit: 50 })
  return { ...balance, logs }
}

/**
 * 生成/轮换绑定码
 */
async function getBindCode(event) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)
  return {
    userCode: profile.user_code,
    doctorId: profile.doctor_id || null,
  }
}

/**
 * 患者确认结算 → 积分真正划拨给 DED
 *
 * 结算权在患者：只有患者点「已解决」，服务费才从患者余额扣除并进入医生账户。
 *
 * 幂等：同一会话只能结算一次。重复点直接返回既有结果，不会重复扣款。
 */
async function confirmSettlement(event, payload) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)
  const threadId = String(payload.threadId || '')
  if (!threadId) return fail('缺少会话标识')

  const threadRes = await db.collection('message_thread').doc(threadId).get().catch(() => null)
  const thread = threadRes && threadRes.data
  if (!thread) return fail('会话不存在')
  if (thread.patient_id !== profile._id) {
    const err = new Error('无权操作该会话')
    err.statusCode = 403
    throw err
  }
  if (thread.resolved === true) {
    return fail('该咨询已结算')
  }

  const amount = thread.pending_amount || 0
  if (amount <= 0) {
    return fail('暂无可结算的金额')
  }

  // 收款方：DED 必须已绑定小程序 openid
  const doctorRes = thread.doctor_id
    ? await db.collection('staff_account').doc(thread.doctor_id).get().catch(() => null)
    : null
  const doctor = doctorRes && doctorRes.data
  if (!doctor || !doctor.openid) {
    return fail('医生尚未绑定小程序，暂无法结算积分')
  }

  // 划拨（原子 + 幂等）
  const transferRes = await points.transfer({
    fromOpenid: actor.openid,
    toOpenid: doctor.openid,
    points: amount,
    refId: threadId,
    note: '咨询已确认，积分划拨',
  })

  const now = Date.now()
  await db.collection('message_thread').doc(threadId).update({
    data: {
      resolved: true,
      resolved_at: now,
      resolved_amount: transferRes.amount,
      pending_amount: 0,
      settlement_status: 'settled',
      settlement_settled_at: now,
      awaiting_settlement: false,
      needs_human: false,
    },
  })

  return {
    threadId,
    amount: transferRes.amount,
    balance: transferRes.patientBalance,
    resolved: true,
  }
}

/**
 * 患者拒绝结算（暂不确认）
 *
 * 只标记状态，不动钱。医生后续可继续回复或再次提交结算。
 */
async function declineSettlement(event, payload) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)
  const threadId = String(payload.threadId || '')
  if (!threadId) return fail('缺少会话标识')

  const threadRes = await db.collection('message_thread').doc(threadId).get().catch(() => null)
  const thread = threadRes && threadRes.data
  if (!thread) return fail('会话不存在')
  if (thread.patient_id !== profile._id) {
    const err = new Error('无权操作该会话')
    err.statusCode = 403
    throw err
  }

  await db.collection('message_thread').doc(threadId).update({
    data: {
      settlement_status: 'declined',
      settlement_declined_at: Date.now(),
      awaiting_settlement: false,
    },
  })

  return { threadId, settlementStatus: 'declined' }
}

/**
 * 患者主动绑定医生（输入 6 位绑定码的反向通道）
 *
 * 正常路径是「医生输入患者绑定码」；这里提供患者自助入口，
 * 适用于患者在线下拿到医生的绑定码 / 邀请码的场景。
 */
async function bindDoctor(event, payload) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)
  const staffId = String(payload.staffId || '').trim()
  if (!staffId) return fail('缺少医生标识')

  const staffRes = await db.collection('staff_account').doc(staffId).get().catch(() => null)
  const staff = staffRes && staffRes.data
  if (!staff) return fail('医生不存在')
  if (staff.status !== 'active') return fail('该医生账号已停用')
  if (staff.role !== ROLES.DOCTOR) return fail('该账号不是医生')

  // 幂等：已绑定则直接返回
  const existRes = await db.collection('doctor_patient_binding')
    .where({ doctor_id: staffId, patient_id: profile._id, status: 'active' })
    .limit(1)
    .get()
  if (existRes.data && existRes.data.length > 0) {
    return { bindingId: existRes.data[0]._id, doctorName: staff.name || '医生', created: false }
  }

  const now = Date.now()
  const addRes = await db.collection('doctor_patient_binding').add({
    data: {
      doctor_id: staffId,
      patient_id: profile._id,
      patient_openid: actor.openid,
      org_id: staff.org_id || null,
      status: 'active',
      channel: 'patient_self',
      bound_at: now,
      created_at: now,
      updated_at: now,
    },
  })

  return { bindingId: addRes._id, doctorName: staff.name || '医生', created: true }
}

/**
 * 我的 DED 列表
 */
async function listDoctors(event) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)

  const bindingRes = await db.collection('doctor_patient_binding')
    .where({ patient_id: profile._id, status: 'active' })
    .limit(10)
    .get()

  const bindings = bindingRes.data || []
  if (bindings.length === 0) return { doctors: [] }

  const doctorIds = bindings.map((b) => b.doctor_id)
  const staffRes = await db.collection('staff_account')
    .where({ _id: _.in(doctorIds) })
    .limit(20)
    .get()

  const staffMap = new Map((staffRes.data || []).map((s) => [s._id, s]))
  const doctors = bindings
    .map((b) => {
      const s = staffMap.get(b.doctor_id)
      if (!s) return null
      return {
        id: s._id,
        name: s.name || '医生',
        title: s.title || '',
        hospital: s.hospital || '',
        boundAt: b.bound_at,
        channel: b.channel,
      }
    })
    .filter(Boolean)

  return { doctors }
}

/**
 * 我的护理方案
 */
async function getCarePlan(event) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)

  const res = await db.collection('care_plan')
    .where({ patient_id: profile._id, status: 'active' })
    .orderBy('start_date', 'desc')
    .limit(5)
    .get()

  return { plans: res.data || [] }
}

/**
 * 我的产品使用与复购时点
 *
 * 字段口径同 src/utils/types.ts PatientProductUsage：
 *   brand / purchase_qty / last_purchase_date / source 由打卡链路写入。
 */
async function getProductUsage(event) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)

  const res = await db.collection('patient_product_usage')
    .where({ patient_id: profile._id })
    .limit(50)
    .get()

  const todayStr = today()
  const usages = (res.data || []).map((u) => {
    const next = u.next_purchase_date || null
    const overdueDays = next ? Math.max(0, Math.round((Date.parse(todayStr) - Date.parse(next)) / 86400000)) : 0
    return { ...u, overdue_days: overdueDays }
  })

  return { usages }
}

/**
 * 我的产品使用与复购计划（listMyProductUsage）
 *
 * 在 getProductUsage 基础上补上展示层需要的派生字段：
 *   - days_until_next_purchase：距下次复购还有几天（负数=已逾期）
 *   - is_overdue：是否已过复购时点
 *   - usage_source：来源（checkin 打卡自动写入 / manual 人工录入）
 *
 * 按 next_purchase_date 排序（无复购计划的排在最后）。
 */
async function listMyProductUsage(event) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)

  const res = await db.collection('patient_product_usage')
    .where({ patient_id: profile._id })
    .limit(100)
    .get()

  const todayStr = today()
  const todayTs = Date.parse(todayStr)

  const usages = (res.data || []).map((u) => {
    const next = u.next_purchase_date || null
    const nextTs = next ? Date.parse(next) : null
    const overdueDays = nextTs
      ? Math.max(0, Math.round((todayTs - nextTs) / 86400000))
      : 0
    return {
      ...u,
      overdue_days: overdueDays,
      days_until_next_purchase: nextTs
        ? Math.round((nextTs - todayTs) / 86400000)
        : null,
      is_overdue: nextTs ? nextTs < todayTs : false,
      usage_source: u.source || 'manual',
    }
  })

  usages.sort((a, b) => {
    const ta = a.next_purchase_date || null
    const tb = b.next_purchase_date || null
    if (!ta && !tb) return 0
    if (!ta) return 1
    if (!tb) return -1
    return ta < tb ? -1 : 1
  })

  const dueCount = usages.filter((u) => u.is_overdue).length
  const soonCount = usages.filter(
    (u) => !u.is_overdue && u.days_until_next_purchase !== null && u.days_until_next_purchase <= 7
  ).length

  return { usages, total: usages.length, dueCount, soonCount }
}

/**
 * 会话列表
 */
async function listThreads(event) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)

  const res = await db.collection('message_thread')
    .where({ patient_id: profile._id })
    .orderBy('last_message_at', 'desc')
    .limit(50)
    .get()

  const threads = res.data || []
  if (threads.length === 0) return { threads: [] }

  // 服务方名称：医生型取员工姓名，终端型取网点名称
  const doctorIds = threads.map((t) => t.doctor_id).filter(Boolean)
  const staffMap = new Map()
  if (doctorIds.length > 0) {
    const staffRes = await db.collection('staff_account')
      .where({ _id: _.in(doctorIds) })
      .limit(50)
      .get()
    ;(staffRes.data || []).forEach((s) => staffMap.set(s._id, s))
  }

  const terminalIds = threads.map((t) => t.terminal_id).filter(Boolean)
  const terminalMap = new Map()
  if (terminalIds.length > 0) {
    const termRes = await db.collection('terminal')
      .where({ _id: _.in(terminalIds) })
      .limit(50)
      .get()
      .catch(() => ({ data: [] }))
    ;(termRes.data || []).forEach((t) => terminalMap.set(t._id, t))
  }

  return {
    threads: threads.map((t) => {
      const threadType = tp.normalizeThreadType(t)
      const counterpartyName =
        threadType === tp.THREAD_TYPES.TERMINAL
          ? (terminalMap.get(t.terminal_id) || {}).name || '终端'
          : (staffMap.get(t.doctor_id) || {}).name || '医生'

      return {
        id: t._id,
        // doctorId / doctorName 保留老字段（小程序端在用）
        doctorId: t.doctor_id,
        doctorName: counterpartyName,
        threadType,
        counterpartyRole: threadType,
        counterpartyName,
        lastPreview: t.last_preview || '',
        lastMessageAt: t.last_message_at,
        unread: t.patient_unread || 0,
        needsHuman: !!t.needs_human,
        // 结算状态：待患者确认 / 已结算 / 已拒绝
        settlementStatus: t.settlement_status || (t.resolved ? 'settled' : 'none'),
        pendingAmount: t.pending_amount || 0,
        resolved: t.resolved === true,
      }
    }),
  }
}

/**
 * 会话详情（读消息 + 标记已读）
 */
async function getMessages(event, payload) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)
  const threadId = String(payload.threadId || '')
  if (!threadId) return fail('缺少会话标识')

  // 越权校验：会话必须属于当前患者
  const threadRes = await db.collection('message_thread').doc(threadId).get().catch(() => null)
  const thread = threadRes && threadRes.data
  if (!thread || thread.patient_id !== profile._id) {
    const err = new Error('无权访问该会话')
    err.statusCode = 403
    throw err
  }

  const res = await db.collection('message')
    .where({ thread_id: threadId })
    .orderBy('created_at', 'asc')
    .limit(200)
    .get()

  // 标记已读
  if ((thread.patient_unread || 0) > 0) {
    await db.collection('message_thread').doc(threadId).update({
      data: { patient_unread: 0 },
    })
  }

  const threadType = tp.normalizeThreadType(thread)
  let doctorName = '医生'
  if (threadType === tp.THREAD_TYPES.TERMINAL && thread.terminal_id) {
    const termRes = await db.collection('terminal').doc(thread.terminal_id).get().catch(() => null)
    doctorName = (termRes && termRes.data && termRes.data.name) || '终端'
  } else if (thread.doctor_id) {
    const staffRes = await db.collection('staff_account').doc(thread.doctor_id).get().catch(() => null)
    doctorName = (staffRes && staffRes.data && staffRes.data.name) || '医生'
  }

  return {
    threadId,
    doctorName,
    threadType,
    counterpartyRole: threadType,
    counterpartyName: doctorName,
    // 结算状态：待患者确认 / 已结算 / 已拒绝 / 无
    settlementStatus: thread.settlement_status || (thread.resolved ? 'settled' : 'none'),
    pendingAmount: thread.pending_amount || 0,
    resolvedAmount: thread.resolved_amount || 0,
    resolved: thread.resolved === true,
    messages: (res.data || []).map((m) => ({
      id: m._id,
      fromRole: m.from_role,
      content: m.content,
      costPoints: m.cost_points || 0,
      createdAt: m.created_at,
    })),
  }
}

/**
 * 扫码绑定终端（患者侧）
 *
 * 需求 2 / 3：终端自己在 mp 后台生成小程序码（scene = tb_<qr_token>）贴在店里，
 * 患者微信扫一扫进小程序 → 这里校验 scene → 自动把患者挂到该终端名下。
 *
 * payload: { scene }
 * 幂等：同一 (patient, terminal) 只写一条 patient_terminal。
 * 不自动建会话：患者绑定后可在「专业咨询」里主动发起与终端的会话。
 */
async function bindTerminalByScan(event, payload) {
  const actor = await requirePatient(event)
  const scene = String((payload && payload.scene) || '').trim()
  if (!tqr.isValidScene(scene)) return fail('二维码无效，请重新扫描')

  const qrToken = tqr.parseScene(scene)
  const terminalRes = await db
    .collection('terminal')
    .where({ qr_token: qrToken })
    .limit(1)
    .get()
    .catch(() => ({ data: [] }))
  const terminal = terminalRes.data && terminalRes.data[0]
  if (!terminal) return fail('二维码无效，请重新扫描')
  if (terminal.status && terminal.status !== 'active') return fail('该网点已停用')

  const profile = await ensureProfile(actor.openid)

  // 幂等：已绑定则直接返回终端信息
  const existRes = await db.collection('patient_terminal')
    .where({ patient_id: profile._id, terminal_id: terminal._id })
    .limit(1)
    .get()
    .catch(() => ({ data: [] }))

  let created = false
  if (!existRes.data || existRes.data.length === 0) {
    await db.collection('patient_terminal').add({
      data: {
        patient_id: profile._id,
        terminal_id: terminal._id,
        // 绑定来源：扫码自动绑定（终端手动关联走 doctor-actions 的 bindPatientTerminal，写 manual）
        source: 'scan',
        created_at: Date.now(),
      },
    })
    created = true
  }

  const orgName = await resolveTerminalOrgName(terminal.org_id)

  return {
    created,
    terminalId: terminal._id,
    terminalName: terminal.name || '',
    orgId: terminal.org_id || null,
    orgName,
    province: terminal.province || '',
    city: terminal.city || '',
    message: created ? '绑定成功' : '您已绑定该网点',
  }
}

/** 取终端所属机构名（失败降级为空串） */
async function resolveTerminalOrgName(orgId) {
  if (!orgId) return ''
  const res = await db.collection('organization').doc(orgId).get().catch(() => null)
  return (res && res.data && res.data.name) || ''
}

/**
 * 患者与终端（药店）建立会话
 *
 * 需求 3：终端（单店）应能在后台与本终端患者沟通。
 * 患者侧入口：指定 terminalId → 找到该终端的员工 → 建会话。
 * 幂等：同一 (terminal, patient) 只有一条会话。
 */
async function startTerminalThread(event, payload) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)
  const terminalId = String((payload && payload.terminalId) || '').trim()
  if (!terminalId) return fail('缺少终端标识')

  const terminalRes = await db.collection('terminal').doc(terminalId).get().catch(() => null)
  const terminal = terminalRes && terminalRes.data
  if (!terminal) return fail('终端不存在')
  if (terminal.status && terminal.status !== 'active') return fail('该终端已停用')

  // 患者必须已挂在该终端名下（patient_terminal）
  const linkRes = await db.collection('patient_terminal')
    .where({ patient_id: profile._id, terminal_id: terminalId })
    .limit(1)
    .get()
    .catch(() => ({ data: [] }))
  if (!linkRes.data || linkRes.data.length === 0) {
    return fail('您尚未关联该终端')
  }

  // 取该终端的员工账号作为服务方参与方
  const staffRes = await db.collection('staff_account')
    .where({ role: ROLES.TERMINAL, terminal_id: terminalId, status: 'active' })
    .limit(1)
    .get()
    .catch(() => ({ data: [] }))
  const staff = (staffRes.data && staffRes.data[0]) || null
  if (!staff) return fail('该终端暂无可用服务人员')

  const result = await tp.createOrReuseThread({
    threadType: tp.THREAD_TYPES.TERMINAL,
    serviceId: staff._id,
    serviceName: staff.name || terminal.name || '',
    terminalId,
    orgId: terminal.org_id || null,
    patientId: profile._id,
    patientOpenid: actor.openid,
    patientName: profile.nickname || '',
  })

  return {
    threadId: result.threadId,
    created: result.created,
    terminalId,
    terminalName: terminal.name || '',
    counterpartyName: staff.name || terminal.name || '',
  }
}

/**
 * 发送消息（消耗积分）
 *
 * 两种入口：
 *   1. doctorId —— 医生型会话（原有路径，需先有医患绑定）
 *   2. threadId —— 终端型会话（已在 startTerminalThread 建好会话，
 *      患者直接在既有终端会话里发言，不重复建会话）
 */
async function sendMessage(event, payload) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)
  const doctorId = String(payload.doctorId || '')
  const threadIdInput = String(payload.threadId || '').trim()
  const content = String(payload.content || '').trim().slice(0, 500)

  if (!doctorId && !threadIdInput) return fail('缺少会话标识')
  if (!content) return fail('消息内容不能为空')

  let threadType = tp.THREAD_TYPES.DOCTOR
  let existingThread = null

  if (threadIdInput) {
    // 终端型会话：校验归属后直接复用
    const threadRes = await db.collection('message_thread').doc(threadIdInput).get().catch(() => null)
    existingThread = threadRes && threadRes.data
    if (!existingThread) return fail('会话不存在')
    if (existingThread.patient_id !== profile._id) {
      const err = new Error('无权访问该会话')
      err.statusCode = 403
      throw err
    }
    threadType = tp.normalizeThreadType(existingThread)
  } else {
    // 医生型会话：确认该医生确实与患者绑定
    const bindingRes = await db.collection('doctor_patient_binding')
      .where({ doctor_id: doctorId, patient_id: profile._id, status: 'active' })
      .limit(1)
      .get()
    if (!bindingRes.data || bindingRes.data.length === 0) {
      return fail('尚未与该医生建立关联')
    }
  }

  // 内容安全审核（必须在扣积分之前 —— 否则违规消息会先扣费再被拒）
  //   status='reject'      → 内容违规，拦截（且不扣积分）
  //   status='unavailable' → 审核服务不可用（权限没开通 / 配额耗尽）。
  //     不是内容有问题，放行但记审计 —— 否则审核服务一挂，患者就发不出消息。
  const sec = await security.checkText(content, {
    scene: security.SCENES.CHAT,
    openid: actor.openid,
  })
  if (!sec.ok && sec.status === security.STATUS.REJECT) {
    return fail(sec.message)
  }
  if (!sec.ok) {
    await recordModerationUnavailable(actor, 'patient_message', content)
  }

  // 消耗积分（余额不足直接失败）
  const cost = POINTS.MESSAGE
  const balanceRes = await points.consume({
    openid: actor.openid,
    type: points.POINT_TYPES.MESSAGE,
    points: cost,
    note: '发起咨询',
  })

  const now = Date.now()

  // 找到或创建会话（participants 模型：服务方 + 患者）
  let threadId
  let thread = existingThread
  if (threadIdInput) {
    threadId = threadIdInput
  } else {
    const staffRes = await db.collection('staff_account').doc(doctorId).get().catch(() => null)
    const staff = (staffRes && staffRes.data) || {}
    const created = await tp.createOrReuseThread({
      threadType: tp.THREAD_TYPES.DOCTOR,
      serviceId: doctorId,
      serviceName: staff.name || '医生',
      terminalId: staff.terminal_id || null,
      orgId: staff.org_id || null,
      patientId: profile._id,
      patientOpenid: actor.openid,
      patientName: profile.nickname || '',
    })
    threadId = created.threadId
    thread = created.thread
  }

  await db.collection('message_thread').doc(threadId).update({
    data: {
      last_message_at: now,
      last_preview: content.slice(0, 50),
      doctor_unread: ((thread && thread.doctor_unread) || 0) + 1,
    },
  })

  await tp.appendMessage({
    threadId,
    fromRole: 'patient',
    fromId: actor.openid,
    fromIdType: 'openid',
    content,
    costPoints: cost,
    createdAt: now,
  })

  // Agent 自动回复（异步，不阻塞患者发送）
  // Agent 免费回复；无法处理时置 needs_human=true，医生端收到待办
  // 仅医生型会话触发 —— Agent 是「眼科助手」，终端会话由药店人员自己接待
  let agentReply = null
  /** Agent 判定诊断信息（排查用） */
  let agentDebug = null
  if (threadType === tp.THREAD_TYPES.DOCTOR) {
    try {
      const agentRes = await cloud.callFunction({
        name: 'agent',
        data: {
          action: 'handlePatientMessage',
          // 内部调用鉴权：agent 只接受「内部密钥 + 可信来源」的调用
          internalKey: getSecret('INTERNAL_KEY'),
          payload: {
            threadId,
            patientOpenid: actor.openid,
            doctorId,
            patientMessage: content,
          },
        },
      })
      if (agentRes?.result?.ok && agentRes.result.data?.reply) {
        agentReply = agentRes.result.data.reply
      }
      // Agent 的判定结果透传给调用方，便于排查「为什么没自动回复」
      agentDebug = agentRes?.result?.data?.debug || null
      // 失败原因也带出来 —— 只看 agentDebug 会漏掉「调用被拒」这一类
      if (!agentRes?.result?.ok) {
        agentDebug = {
          ...(agentDebug || {}),
          callFailed: true,
          agentMessage: (agentRes && agentRes.result && agentRes.result.message) || '',
        }
      }
    } catch (err) {
      // Agent 失败不影响消息发送，但必须留痕 ——
      // 完全吞掉会让「Agent 调不通」和「Agent 正常不回复」表现一模一样，
      // 排查时只能靠猜（这次就是这么漏掉一个鉴权回归）。
      console.error('[patient] agent 调用失败:', err && err.message ? err.message : err)
    }
  }

  return {
    threadId,
    costPoints: cost,
    balance: balanceRes.balance,
    agentReply,
    agentDebug,
  }
}

/**
 * 标记会话已读（患者侧）
 */
async function readThread(event, payload) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)
  const threadId = String(payload.threadId || '')
  if (!threadId) return fail('缺少会话标识')

  const threadRes = await db.collection('message_thread').doc(threadId).get().catch(() => null)
  const thread = threadRes && threadRes.data
  if (!thread || thread.patient_id !== profile._id) {
    const err = new Error('无权访问该会话')
    err.statusCode = 403
    throw err
  }

  await db.collection('message_thread').doc(threadId).update({ data: { patient_unread: 0 } })
  return { ok: true }
}

/**
 * 读取设置（服务端按 _openid）
 */
async function getSettings(event) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const res = await db.collection('user_settings').where({ _openid: openid }).limit(1).get()
  const settings = res.data && res.data[0]

  if (!settings) {
    return {
      settings: {
        wake_time: null,
        font_scale: 'standard',
        reminder_time: '21:00',
        consent_at: null,
        onboarding_done: false,
      },
    }
  }

  return { settings }
}

/**
 * 注销账号（30 天冷静期）
 *
 * 逻辑：user_settings.account_status = 'deactivated' + deactivated_at。
 * 冷静期内的数据仍可恢复；永久删除由定时任务在冷静期结束后处理。
 */
async function deactivateAccount(event) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const res = await db.collection('user_settings').where({ _openid: openid }).limit(1).get()
  const data = { account_status: 'deactivated', deactivated_at: Date.now() }

  if (res.data && res.data.length > 0) {
    await db.collection('user_settings').doc(res.data[0]._id).update({ data })
  } else {
    await db.collection('user_settings').add({
      data: {
        _openid: openid,
        wake_time: null,
        font_scale: 'standard',
        reminder_time: '21:00',
        consent_at: null,
        onboarding_done: false,
        ...data,
      },
    })
  }

  // 审计留痕
  await db.collection('audit_log').add({
    data: {
      actor_id: openid,
      actor_role: 'patient',
      action: 'deactivate',
      target_type: 'user_settings',
      target_id: openid,
      detail: '用户提交注销申请',
      created_at: Date.now(),
    },
  })

  return { deactivated: true, deactivatedAt: data.deactivated_at }
}

/**
 * 导出个人数据（服务端聚合，避免客户端 limit 截断）
 */
async function exportData(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const limit = Math.min(2000, Math.max(1, Number(payload.limit) || 1000))

  const [symRes, intRes] = await Promise.all([
    db.collection('symptom_record')
      .where({ _openid: openid })
      .orderBy('created_at', 'desc')
      .limit(limit)
      .get(),
    db.collection('intervention_record')
      .where({ _openid: openid })
      .orderBy('created_at', 'desc')
      .limit(limit)
      .get(),
  ])

  return {
    exported_at: new Date().toISOString(),
    symptom_records: symRes.data || [],
    intervention_records: intRes.data || [],
  }
}

/**
 * 上传检查报告（元数据登记）
 *
 * 文件本体由小程序直传云存储（medical-reports/<openid>/ 目录），
 * 这里只写 medical_report 元数据，_openid 以服务端解析为准。
 */
async function uploadReport(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const fileId = String(payload.file_id || '').trim()
  const name = String(payload.name || '').trim().slice(0, 100) || '检查报告'
  const type = String(payload.type || 'image').trim().slice(0, 20) || 'image'
  if (!fileId) return fail('缺少文件标识')

  const addRes = await db.collection('medical_report').add({
    data: {
      _openid: openid,
      file_id: fileId,
      name,
      type,
      created_at: Date.now(),
    },
  })

  return { reportId: addRes._id, file_id: fileId, name, type }
}

/**
 * 我的报告列表（按上传时间倒序）
 */
async function listReports(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const limit = Math.min(100, Math.max(1, Number(payload && payload.limit) || 20))

  const res = await db.collection('medical_report')
    .where({ _openid: openid })
    .orderBy('created_at', 'desc')
    .limit(limit)
    .get()

  return { reports: res.data || [] }
}

/* ------------------------------------------------------------------ */
/* 患者数据授权（需求 13）                                              */
/*                                                                     */
/* 口径：patient_access_grant 的 patient_id 是 patient_profile._id，    */
/* 不是 openid —— 每个入口都先 ensureProfile 翻译一次再调共享层。        */
/* ------------------------------------------------------------------ */

/**
 * 我收到的数据授权申请 / 授权记录列表
 *
 * 覆盖全状态（pending / approved / rejected / expired / revoked），
 * 已到期的 approved 记录读时惰性置 expired（见 access-grants.expireIfNeeded）。
 */
async function listMyAccessRequests(event, payload) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)
  return accessGrants.listForPatient(event, { ...payload, patient_id: profile._id })
}

/**
 * 审批授权申请（批准 / 拒绝）
 *
 * 批准时可改期限（不得长于申请期限，共享层强制取 min）；
 * 拒绝可填原因（会回传给申请人）。
 *
 * payload: { grant_id, approve:boolean, ranges?:[], duration_days?:number, reason?:string }
 */
async function decideAccessRequest(event, payload) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)
  return accessGrants.decide(event, { ...payload, patient_id: profile._id })
}

/**
 * 撤销授权（患者随时可撤销已批准的授权）
 *
 * payload: { grant_id, reason?:string }
 */
async function revokeAccessGrant(event, payload) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)
  return accessGrants.revoke(event, { ...payload, patient_id: profile._id })
}

/**
 * 上传处方（元数据登记）
 *
 * 文件本体由小程序直传云存储（prescriptions/<openid>/ 目录），
 * 也支持纯录入（只填名称 / 有效期，不传 file_id）。
 *
 * payload: { file_id?, name, valid_until? }（valid_until: YYYY-MM-DD）
 */
async function uploadPrescription(event, payload) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)

  const fileId = String((payload && payload.file_id) || '').trim()
  const name = String((payload && payload.name) || '').trim().slice(0, 100)
  const validUntil = String((payload && payload.valid_until) || '').trim().slice(0, 10)

  if (!fileId && !name) return fail('请上传处方图片或填写处方名称')
  if (validUntil && !/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) return fail('有效期格式不正确')

  const addRes = await db.collection('patient_prescription').add({
    data: {
      _openid: actor.openid,
      patient_id: profile._id,
      file_id: fileId,
      name: name || '处方',
      valid_until: validUntil || null,
      created_at: Date.now(),
    },
  })

  return {
    prescriptionId: addRes._id,
    file_id: fileId,
    name: name || '处方',
    valid_until: validUntil || null,
  }
}

/**
 * 我的处方列表（按上传时间倒序）
 */
async function listMyPrescriptions(event, payload) {
  const actor = await requirePatient(event)
  const profile = await ensureProfile(actor.openid)

  const limit = Math.min(100, Math.max(1, Number(payload && payload.limit) || 20))

  const res = await db.collection('patient_prescription')
    .where({ patient_id: profile._id })
    .orderBy('created_at', 'desc')
    .limit(limit)
    .get()
    .catch(() => ({ data: [] }))

  return { prescriptions: res.data || [] }
}

/**
 * 保存设置（服务端 upsert by _openid）
 */
async function saveSettings(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const allowed = ['wake_time', 'font_scale', 'reminder_time', 'consent_at', 'onboarding_done']
  const data = {}
  allowed.forEach((key) => {
    if (payload[key] !== undefined) data[key] = payload[key]
  })

  const res = await db.collection('user_settings').where({ _openid: openid }).limit(1).get()
  if (res.data && res.data.length > 0) {
    await db.collection('user_settings').doc(res.data[0]._id).update({ data })
  } else {
    await db.collection('user_settings').add({ data: { _openid: openid, ...data } })
  }

  return { saved: true }
}

/**
 * 热力图数据（7 / 30 / 90 天）
 *
 * 聚合在服务端做，客户端只渲染：
 *   - 避免客户端 UTC 时区算错日期（toISOString 是 UTC，东八区会偏一天）
 *   - 一次调用返回全部，减少网络往返
 */
async function getHeatmap(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const range = [7, 30, 90].includes(Number(payload.range)) ? Number(payload.range) : 30
  const todayStr = today()
  const startDate = daysAgo(range - 1)

  const startTs = new Date(`${startDate}T00:00:00`).getTime()
  const endTs = new Date(`${todayStr}T23:59:59`).getTime()

  const [symRes, intRes, statusRes] = await Promise.all([
    db.collection('symptom_record')
      .where({ _openid: openid, created_at: _.gte(startTs).and(_.lte(endTs)) })
      .limit(1000)
      .get(),
    db.collection('intervention_record')
      .where({ _openid: openid, created_at: _.gte(startTs).and(_.lte(endTs)) })
      .limit(1000)
      .get(),
    db.collection('day_status')
      .where({ _openid: openid, date: _.gte(startDate).and(_.lte(todayStr)) })
      .limit(200)
      .get(),
  ])

  const dates = []
  for (let i = range - 1; i >= 0; i--) {
    dates.push(formatDate(new Date(Date.now() - i * 86400000)))
  }

  const cells = aggregateCells({
    dates,
    symptoms: symRes.data || [],
    interventions: intRes.data || [],
    dayStatuses: statusRes.data || [],
  })
  const stats = computeStats(cells, dates)

  return { range, dates, cells, stats }
}

/**
 * 趋势数据：日聚合 + 每日记录明细
 *
 * 聚合在服务端做，客户端只渲染。
 * 客户端自己算日期会踩 UTC 时区坑（东八区凌晨 8 点前的记录归到前一天）。
 */
async function getTrend(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const range = [7, 14, 30].includes(Number(payload.range)) ? Number(payload.range) : 7
  const todayStr = today()
  const startDate = daysAgo(range)

  const startTs = new Date(`${startDate}T00:00:00`).getTime()
  const endTs = new Date(`${todayStr}T23:59:59`).getTime()

  const [symRes, intRes, statusRes] = await Promise.all([
    db.collection('symptom_record')
      .where({ _openid: openid, created_at: _.gte(startTs).and(_.lte(endTs)) })
      .orderBy('created_at', 'desc')
      .limit(500)
      .get(),
    db.collection('intervention_record')
      .where({ _openid: openid, created_at: _.gte(startTs).and(_.lte(endTs)) })
      .orderBy('created_at', 'desc')
      .limit(500)
      .get(),
    db.collection('day_status')
      .where({ _openid: openid, date: _.gte(startDate).and(_.lte(todayStr)) })
      .limit(100)
      .get(),
  ])

  const symptoms = symRes.data || []
  const interventions = intRes.data || []

  const statusMap = new Map()
  ;(statusRes.data || []).forEach((r) => statusMap.set(r.date, r.status || 'missing'))

  // 按日期分组（本地时区归日）
  const dateMap = new Map()
  symptoms.forEach((r) => {
    const date = toDateStr(r.created_at)
    if (!date || !dateMap.has(date)) dateMap.set(date, [])
    dateMap.get(date).push(r)
  })

  const intDateMap = new Map()
  interventions.forEach((r) => {
    const date = toDateStr(r.created_at)
    if (!date || !intDateMap.has(date)) intDateMap.set(date, [])
    intDateMap.get(date).push(r)
  })

  const dates = []
  for (let i = range - 1; i >= 0; i--) {
    dates.push(formatDate(new Date(Date.now() - i * 86400000)))
  }

  // 日聚合
  const aggregates = dates.map((date) => {
    const daySymptoms = dateMap.get(date) || []
    const status = statusMap.get(date) || 'missing'
    const hasBackfill = daySymptoms.some((r) => r.source === 'backfill')

    if (daySymptoms.length === 0) {
      return {
        date,
        avgSeverity: 0,
        peakSeverity: 0,
        slotBreakdown: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
        recordCount: 0,
        hasBackfill,
        status,
      }
    }

    const slotTotals = {
      1: { sum: 0, count: 0 },
      2: { sum: 0, count: 0 },
      3: { sum: 0, count: 0 },
      4: { sum: 0, count: 0 },
      5: { sum: 0, count: 0 },
    }
    let overallPeak = 0

    daySymptoms.forEach((r) => {
      ;(r.symptoms || []).forEach((s) => {
        const bucket = slotTotals[r.slot]
        bucket.sum += s.severity
        bucket.count += 1
        overallPeak = Math.max(overallPeak, s.severity)
      })
    })

    let totalCount = 0
    let totalSum = 0
    Object.values(slotTotals).forEach((v) => {
      totalCount += v.count
      totalSum += v.sum
    })

    const slotBreakdown = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
    ;[1, 2, 3, 4, 5].forEach((slot) => {
      const v = slotTotals[slot]
      slotBreakdown[slot] = v.count > 0 ? v.sum / v.count : 0
    })

    return {
      date,
      avgSeverity: totalCount > 0 ? Math.round((totalSum / totalCount) * 10) / 10 : 0,
      peakSeverity: overallPeak,
      slotBreakdown,
      recordCount: totalCount,
      hasBackfill,
      status: 'has_record',
    }
  })

  // 每日记录明细（展开用）
  const records = {}
  dates.forEach((date) => {
    const list = []
    const daySymptoms = dateMap.get(date) || []
    const dayInterventions = intDateMap.get(date) || []

    daySymptoms.forEach((r) => {
      list.push({
        time: formatTimeOfDay(r.created_at),
        slot: r.slot,
        symptoms: (r.symptoms || []).map((s) => `${s.label} ${s.severity}`).join('、'),
        symptomsDetail: (r.symptoms || []).map((s) => ({
          code: s.code,
          label: s.label,
          severity: s.severity,
        })),
        interventions: '',
        source: r.source,
        recordId: r._id || '',
        collection: 'symptom',
      })
    })

    dayInterventions.forEach((r) => {
      list.push({
        time: formatTimeOfDay(r.created_at),
        slot: r.slot,
        symptoms: '',
        symptomsDetail: [],
        interventions: `${r.item_name}${r.count > 1 ? ` ×${r.count}` : ''}`,
        interventionDetail: {
          category: r.category,
          item_name: r.item_name,
          count: r.count,
          duration_min: r.duration_min,
          custom: !!r.custom,
        },
        source: r.source,
        recordId: r._id || '',
        collection: 'intervention',
      })
    })

    const editableCutoff = daysAgo(7)
    list.forEach((item) => {
      item.editable = date >= editableCutoff
    })

    records[date] = list
  })

  return { range, dates, aggregates, records }
}

/**
 * 需求墙列表
 *
 * 安全：voted_users 数组包含所有投票者 openid，不能下发到客户端。
 * 只返回当前用户是否投过票 + 票数。
 */
async function listFeatureRequests(event) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const res = await db.collection('feature_request')
    .orderBy('vote_count', 'desc')
    .limit(50)
    .get()

  const features = (res.data || []).map((f) => ({
    _id: f._id,
    feature_id: f.feature_id,
    title: f.title,
    desc: f.desc,
    status: f.status,
    vote_count: f.vote_count || 0,
    hasVoted: Array.isArray(f.voted_users) && f.voted_users.includes(openid),
  }))

  return { features }
}

/**
 * 投票 / 取消投票
 *
 * 服务端维护 voted_users，客户端只传 feature_id。
 */
async function voteFeature(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid
  const featureId = String(payload.featureId || '')
  if (!featureId) return fail('缺少需求标识')

  const res = await db.collection('feature_request').doc(featureId).get().catch(() => null)
  const feature = res && res.data
  if (!feature) return fail('需求不存在')

  const votedUsers = Array.isArray(feature.voted_users) ? feature.voted_users : []
  const hasVoted = votedUsers.includes(openid)
  const nextUsers = hasVoted
    ? votedUsers.filter((u) => u !== openid)
    : [...votedUsers, openid]
  const nextCount = Math.max(0, (feature.vote_count || 0) + (hasVoted ? -1 : 1))

  await db.collection('feature_request').doc(featureId).update({
    data: { voted_users: nextUsers, vote_count: nextCount },
  })

  return { featureId, vote_count: nextCount, hasVoted: !hasVoted }
}

/**
 * 开屏 Hero 图文（患者端公开读）
 *
 * 委托给共享层 slides.js —— admin 后台与患者端共用同一份字段口径。
 * 不做鉴权：图文是全局公开内容，开屏在进入业务前展示。
 */
async function getOnboardingSlides(event) {
  return slides.getPublicSlides(event)
}

/**
 * 单条开屏图文正文（患者端阅读页用）
 */
async function getSlide(event, payload) {
  return slides.getPublicSlide(event, payload)
}

/**
 * 收藏 / 取消收藏图文（toggle）
 *
 * 收藏是内驱动作：把有用的干眼护理知识沉淀到「我的收藏」，不挂积分。
 */
async function toggleSlideFavorite(event, payload) {
  return slides.toggleSlideFavorite(event, payload)
}

/**
 * 我的收藏（收藏的图文卡片，按收藏时间倒序）
 */
async function listMySlideFavorites(event, payload) {
  return slides.listMySlideFavorites(event, payload)
}

/**
 * 我收到的门店上报（患者端）
 *
 * 委托给共享层 terminal-reports.js —— 与终端端上报走同一份数据与归属校验。
 */
async function listMyTerminalReports(event, payload) {
  return terminalReports.listMyTerminalReports(event, payload)
}

/**
 * 确认收到门店上报（患者端）
 */
async function confirmTerminalReport(event, payload) {
  return terminalReports.confirmTerminalReport(event, payload)
}

/**
 * 提交反馈
 */
async function submitFeedback(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const type = ['suggestion', 'issue', 'praise'].includes(payload.type) ? payload.type : 'suggestion'
  const content = String(payload.content || '').trim().slice(0, 500)
  const contact = String(payload.contact || '').trim().slice(0, 100)

  if (!content) return fail('请输入反馈内容')

  // 内容安全审核（用户自由输入，必须过审）
  const sec = await security.checkText(content, {
    scene: security.SCENES.COMMENT,
    openid,
  })
  if (!sec.ok && sec.status === security.STATUS.REJECT) {
    return fail(sec.message)
  }
  if (!sec.ok) {
    await recordModerationUnavailable({ openid }, 'patient_feedback', content)
  }

  await db.collection('feedback').add({
    data: {
      _openid: openid,
      type,
      content,
      contact,
      status: 'pending',
      created_at: Date.now(),
    },
  })

  return { submitted: true }
}

/**
 * 周报数据：上周 vs 上上周对比
 * 聚合在服务端做（客户端 UTC 归日会算错东八区凌晨的记录）。
 */
async function getWeekly(event) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const SYMPTOM_LABELS = {
    dry: '干', gritty: '涩', foreign: '异物感', itchy: '痒',
    burning: '灼烧', stinging: '刺痛', pain: '疼痛', red: '红', swollen: '肿',
  }
  const SLOT_LABELS = { 1: '晨起段', 2: '上午段', 3: '下午段', 4: '傍晚段', 5: '夜间段' }

  // 上周一 ~ 上周日
  const now = new Date()
  const dayOfWeek = now.getDay() || 7
  const thisMonday = new Date(now)
  thisMonday.setDate(now.getDate() - dayOfWeek + 1)
  thisMonday.setHours(0, 0, 0, 0)

  const lastMonday = new Date(thisMonday)
  lastMonday.setDate(thisMonday.getDate() - 7)
  const lastSunday = new Date(thisMonday)
  lastSunday.setDate(thisMonday.getDate() - 1)
  lastSunday.setHours(23, 59, 59, 999)

  const prevMonday = new Date(lastMonday)
  prevMonday.setDate(lastMonday.getDate() - 7)
  const prevSunday = new Date(lastMonday)
  prevSunday.setDate(lastMonday.getDate() - 1)
  prevSunday.setHours(23, 59, 59, 999)

  const [symRes, intRes, statusRes] = await Promise.all([
    db.collection('symptom_record')
      .where({
        _openid: openid,
        created_at: _.gte(prevMonday.getTime()).and(_.lte(lastSunday.getTime())),
      })
      .limit(1000)
      .get(),
    db.collection('intervention_record')
      .where({
        _openid: openid,
        created_at: _.gte(lastMonday.getTime()).and(_.lte(lastSunday.getTime())),
      })
      .limit(1000)
      .get(),
    db.collection('day_status')
      .where({
        _openid: openid,
        date: _.gte(formatDate(prevMonday)).and(_.lte(formatDate(lastSunday))),
      })
      .limit(100)
      .get(),
  ])

  const symptoms = symRes.data || []
  const interventions = intRes.data || []

  const lastStart = lastMonday.getTime()
  const lastEnd = lastSunday.getTime()
  const lastSymptoms = symptoms.filter((r) => r.created_at >= lastStart && r.created_at <= lastEnd)
  const prevSymptoms = symptoms.filter((r) => r.created_at < lastStart)

  // 有效记录天数
  const lastDates = new Set(lastSymptoms.map((r) => toDateStr(r.created_at)).filter(Boolean))
  const intDates = new Set(interventions.map((r) => toDateStr(r.created_at)).filter(Boolean))
  const recordDays = new Set([...lastDates, ...intDates]).size

  if (recordDays < 3) {
    return {
      weekStart: formatDate(lastMonday),
      weekEnd: formatDate(lastSunday),
      recordDays,
      symptomChanges: [],
      completionItems: [],
      peakSlot: '',
      summary: '',
    }
  }

  // 1. 各症状日均值
  const calcSymptomAvg = (records) => {
    const dateSet = new Set(records.map((r) => toDateStr(r.created_at)).filter(Boolean))
    const dayCount = dateSet.size || 1
    const totals = {}
    records.forEach((r) => {
      ;(r.symptoms || []).forEach((s) => {
        const prev = totals[s.code] || { sum: 0, count: 0 }
        prev.sum += s.severity
        prev.count += 1
        totals[s.code] = prev
      })
    })
    const avgs = {}
    Object.keys(totals).forEach((k) => {
      avgs[k] = Math.round((totals[k].sum / dayCount) * 10) / 10
    })
    return avgs
  }

  const lastAvg = calcSymptomAvg(lastSymptoms)
  const prevAvg = calcSymptomAvg(prevSymptoms)

  const symptomChanges = []
  Object.keys(SYMPTOM_LABELS).forEach((code) => {
    const cur = lastAvg[code] || 0
    const prev = prevAvg[code] || 0
    if (cur > 0 || prev > 0) {
      symptomChanges.push({ label: SYMPTOM_LABELS[code], current: cur, previous: prev })
    }
  })

  // 2. 干预完成天数
  const interventionDays = new Map()
  interventions.forEach((r) => {
    const date = toDateStr(r.created_at)
    if (!date) return
    const prev = interventionDays.get(r.item_name) || new Set()
    prev.add(date)
    interventionDays.set(r.item_name, prev)
  })

  const completionItems = []
  interventionDays.forEach((dateSet, item) => {
    completionItems.push({ item, days: dateSet.size, total: 7 })
  })
  completionItems.sort((a, b) => b.days - a.days)

  // 3. 高发时段
  const slotCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  lastSymptoms.forEach((r) => {
    slotCounts[r.slot] += (r.symptoms || []).length
  })
  let peakSlot = ''
  let maxCount = 0
  Object.keys(slotCounts).forEach((s) => {
    if (slotCounts[s] > maxCount) {
      maxCount = slotCounts[s]
      peakSlot = SLOT_LABELS[s] || ''
    }
  })

  // 4. 中性数据陈述
  const topChange = symptomChanges.length > 0 ? symptomChanges[0] : null
  const topCompletion = completionItems.length > 0 ? completionItems[0] : null
  const parts = []
  if (topCompletion) {
    parts.push(`本周${topCompletion.item} ${topCompletion.days}/7 天`)
  }
  if (topChange && topChange.current > 0) {
    const arrow = topChange.previous > 0 ? ` → ${topChange.current}` : ` ${topChange.current}`
    parts.push(
      `${topChange.label}${topChange.previous > 0 ? `均分 ${topChange.previous}` : '首次记录'}${arrow}`,
    )
  }
  const summary = parts.length > 0 ? `${parts.join('，')}。` : '本周记录数据汇总如下。'

  return {
    weekStart: formatDate(lastMonday),
    weekEnd: formatDate(lastSunday),
    recordDays,
    symptomChanges,
    completionItems,
    peakSlot,
    summary,
  }
}

/**
 * 进步数据（内在驱动的核心接口）
 *
 * 给患者看的「我这段时间的变化」：
 *   - severity   近 14 天 vs 前 14 天的症状改善（双窗口，数据不足不下结论）
 *   - adherence  近 30 天护理依从性
 *   - streak     连续记录天数 + 里程碑进度
 *   - insight    一句话总结（只陈述事实，不夸大）
 *
 * 计算口径与医生端完全一致（共用 _shared/progress.js）——
 * 医生看到的「症状改善」和患者看到的必须是同一个数字。
 */
async function getProgress(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const SYMPTOM_LABELS = {
    dry: '干', gritty: '涩', foreign: '异物感', itchy: '痒',
    burning: '灼烧', stinging: '刺痛', pain: '疼痛', red: '红', swollen: '肿',
  }

  const windowDays = 14
  // 双窗口 = 前 28 天（后 14 天为「近」，前 14 天为「之前」）
  const fromTs = new Date(`${progress.daysAgo(windowDays * 2 - 1)}T00:00:00`).getTime()
  const toTs = new Date(`${progress.daysAgo(0)}T23:59:59`).getTime()

  const [symRes, intRes, planRes] = await Promise.all([
    db.collection('symptom_record')
      .where({ _openid: openid, created_at: _.gte(fromTs).and(_.lte(toTs)) })
      .limit(1000)
      .get(),
    db.collection('intervention_record')
      .where({ _openid: openid, created_at: _.gte(fromTs).and(_.lte(toTs)) })
      .limit(1000)
      .get(),
    db.collection('care_plan')
      .where({ patient_id: (await ensureProfile(openid))._id, status: 'active' })
      .limit(5)
      .get(),
  ])

  const symptoms = symRes.data || []
  const interventions = intRes.data || []

  // 症状改善
  const severity = progress.computeSeverityProgress(symptoms, SYMPTOM_LABELS, windowDays)

  // 依从性（近 30 天，与医生端同口径）
  const intByDate = new Map()
  interventions.forEach((r) => {
    const date = progress.toYmd(r.created_at)
    if (!date) return
    if (!intByDate.has(date)) intByDate.set(date, [])
    intByDate.get(date).push(r)
  })
  const adherence = progress.buildInterventionAdherence(intByDate, planRes.data || [])

  // 连续天数与里程碑
  const streak = await calcStreak(openid)
  const milestones = progress.computeMilestones(streak)
  const milestone = progress.milestoneProgress(streak)

  // 星球防护护盾（游戏化可视化）：干预 → 属性归类 + 能力值，注入 5 段护盾
  const attrLookup = new Map()
  ;(await loadMergedItems(null, {})).forEach(({ row }) => {
    const attr = { key: row.attribute_key || '', power: Number(row.attribute_power) || 0 }
    if (!attr.key) return
    if (row._id) attrLookup.set(`id:${row._id}`, attr)
    if (row.name) attrLookup.set(`name:${row.name}`, attr)
  })
  const shield = progress.buildShield({
    severity,
    interventionRows: interventions,
    attrLookup,
    windowDays: 7,
  })

  // 一句话总结
  const insight = progress.buildProgressInsight({ severity, adherence, streak })

  return {
    windowDays,
    severity: {
      sufficient: severity.sufficient,
      prevAvg: severity.prevAvg,
      recentAvg: severity.recentAvg,
      change: severity.change,
      improved: severity.improved,
      prevCount: severity.prevCount,
      recentCount: severity.recentCount,
      items: severity.items.slice(0, 5),
    },
    adherence: {
      actual: adherence.actual,
      planned: adherence.planned,
      rate: Math.round(adherence.rate * 100) / 100,
    },
    streak,
    milestones,
    milestone: {
      next: milestone.next,
      progress: Math.round(milestone.progress * 100) / 100,
      remaining: milestone.remaining,
    },
    insight,
    // 星球防护护盾（与「我的进步」同源的症状口径 + 属性火力）
    shield,
  }
}

/**
 * 时间戳 → HH:mm
 */
function formatTimeOfDay(ts) {
  const d = new Date(ts)
  const h = String(d.getHours()).padStart(2, '0')
  const m = String(d.getMinutes()).padStart(2, '0')
  return `${h}:${m}`
}

/**
 * 首页数据聚合（一次调用返回所有需要的数据，减少往返）
 */
async function getHomeData(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid
  const profile = await ensureProfile(openid)

  const balance = await points.getBalance(openid)
  const streak = await calcStreak(openid)

  const dateStr = today()
  const startDate = formatDate(new Date(Date.now() - 6 * 86400000))

  const [symRes, intRes, statusRes, missingRes] = await Promise.all([
    db.collection('symptom_record')
      .where({ _openid: openid, created_at: _.gte(new Date(startDate + 'T00:00:00').getTime()) })
      .limit(200)
      .get(),
    db.collection('intervention_record')
      .where({ _openid: openid, created_at: _.gte(new Date(startDate + 'T00:00:00').getTime()) })
      .limit(200)
      .get(),
    db.collection('day_status')
      .where({ _openid: openid, date: _.gte(startDate).and(_.lte(dateStr)) })
      .limit(50)
      .get(),
    db.collection('day_status')
      .where({ _openid: openid, date: _.gte(formatDate(new Date(Date.now() - 7 * 86400000))).and(_.lt(dateStr)) })
      .limit(50)
      .get(),
  ])

  const dates = []
  for (let i = 6; i >= 0; i--) {
    dates.push(formatDate(new Date(Date.now() - i * 86400000)))
  }

  const cells = aggregateCells({
    dates,
    symptoms: symRes.data || [],
    interventions: intRes.data || [],
    dayStatuses: statusRes.data || [],
  })
  const stats = computeStats(cells, dates)

  // 最近一次记录（用于「和上次一样」）
  const lastSymRes = await db.collection('symptom_record')
    .where({ _openid: openid })
    .orderBy('created_at', 'desc')
    .limit(1)
    .get()
  const lastIntRes = await db.collection('intervention_record')
    .where({ _openid: openid })
    .orderBy('created_at', 'desc')
    .limit(1)
    .get()

  const lastSymptom = (lastSymRes.data || [])[0] || null
  const lastIntervention = (lastIntRes.data || [])[0] || null

  // 缺失日（近 7 天，有记录的天数之外）
  const recordedDates = new Set(
    (statusRes.data || [])
      .filter((r) => r.status === 'has_record' || r.status === 'no_symptom')
      .map((r) => r.date),
  )
  // 兜底：记录表里有实际记录的日期也算已记录。
  // day_status 由 settleDayStatus 预生成，存在同步滞后，只看它会误报「N 天未记录」。
  const toYmd = (ts) => formatDate(new Date(ts))
  ;(symRes.data || []).forEach((r) => recordedDates.add(toYmd(r.created_at)))
  ;(intRes.data || []).forEach((r) => recordedDates.add(toYmd(r.created_at)))

  // 注册当天之前的日期不算缺失，避免新用户一进来就看到「N 天未记录」
  const registeredDay = profile && profile.created_at ? toYmd(profile.created_at) : null

  const missingDays = []
  for (let i = 1; i <= 7; i++) {
    const d = formatDate(new Date(Date.now() - i * 86400000))
    if (registeredDay && d < registeredDay) continue
    if (!recordedDates.has(d)) missingDays.push(d)
  }

  return {
    balance: balance.balance,
    todayPoints: balance.todayPoints,
    streak,
    stats,
    cells,
    dates,
    missingDays,
    lastRecord: lastSymptom
      ? {
          slot: lastSymptom.slot,
          symptoms: lastSymptom.symptoms || [],
          note: lastSymptom.note || '',
          intervention: lastIntervention
            ? {
                category: lastIntervention.category,
                item_name: lastIntervention.item_name,
                count: lastIntervention.count,
              }
            : null,
        }
      : null,
  }
}

/**
 * 语音记录转文字：扣积分（需求 8）
 *
 * 录音前调用。余额不足抛 INSUFFICIENT_POINTS，前端据此拦截录音。
 * 转写失败时前端调 refundVoicePoints 原路退还。
 */
async function consumeVoicePoints(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const cost = POINTS.VOICE
  const refId = String((payload && payload.refId) || `voice_${Date.now()}`)

  try {
    await points.consume({
      openid,
      role: ROLES.PATIENT,
      type: POINT_TYPES.VOICE,
      points: cost,
      date: today(),
      refId,
      note: '语音记录转文字',
    })
  } catch (err) {
    // 余额不足改抛带 errorCode 的错误，前端不再做字符串匹配
    if (String(err && err.message).includes('积分不足')) {
      const e = new Error('积分不足，每日打卡可积累积分')
      e.statusCode = 400
      e.code = 'INSUFFICIENT_POINTS'
      throw e
    }
    throw err
  }

  return { consumed: cost, refId }
}

/**
 * 语音转写失败：原路退还积分（需求 8）
 */
async function refundVoicePoints(event, payload) {
  const actor = await requirePatient(event)
  const openid = actor.openid

  const refId = String((payload && payload.refId) || '')
  if (!refId) return fail('缺少语音任务标识')

  // 幂等：同一 refId 只退还一次，避免重复加分（照搬 transfer 的去重模式）
  const existRes = await db.collection('points_log')
    .where({ _openid: openid, type: POINT_TYPES.VOICE_REFUND, ref_id: refId })
    .limit(1)
    .get()
    .catch(() => ({ data: [] }))
  if (existRes.data && existRes.data.length > 0) {
    return { refunded: 0, refId, duplicated: true }
  }

  await points.award({
    openid,
    role: ROLES.PATIENT,
    type: POINT_TYPES.VOICE_REFUND,
    points: POINTS.VOICE,
    date: today(),
    refId,
    note: '语音转写失败退还',
  })

  return { refunded: POINTS.VOICE, refId }
}

/** action 路由表 */
const ACTIONS = {
  submitRecord,
  submitBackfill,
  listMissingDays,
  markNoSymptom,
  updateRecord,
  deleteRecord,
  getPoints,
  getBindCode,
  bindDoctor,
  confirmSettlement,
  declineSettlement,
  listDoctors,
  getCarePlan,
  getProductUsage,
  listMyProductUsage,
  listThreads,
  getMessages,
  sendMessage,
  startTerminalThread,
  bindTerminalByScan,
  readThread,
  getSettings,
  saveSettings,
  deactivateAccount,
  exportData,
  // 检查报告（需求 10）
  uploadReport,
  listReports,
  // 患者数据授权与处方（需求 13）：审批/撤销授权 + 上传处方
  listMyAccessRequests,
  decideAccessRequest,
  revokeAccessGrant,
  uploadPrescription,
  listMyPrescriptions,
  getHeatmap,
  getTrend,
  getWeekly,
  // 进步可见（内在驱动）
  getProgress,
  listFeatureRequests,
  voteFeature,
  submitFeedback,
  // 开屏图文引导页（需求 13）
  getOnboardingSlides,
  // 单条图文正文（阅读页）
  getSlide,
  // 图文收藏（我的收藏，内驱沉淀不挂积分）
  toggleSlideFavorite,
  listMySlideFavorites,
  // 终端上报（门店服务留痕）：患者端读 + 确认
  listMyTerminalReports,
  confirmTerminalReport,
  getHomeData,
  // 语音记录转文字（需求 8）
  consumeVoicePoints,
  refundVoicePoints,
  // 干预项目字典（分类 + 自定义项目），实现见 _shared/catalog-actions.js
  ...PATIENT_ACTIONS,
}

exports.main = respond(async (event) => {
  const action = event.action
  const payload = event.payload || {}

  const handler = ACTIONS[action]
  if (!handler) {
    return fail(`未知操作：${action}`)
  }

  return handler(event, payload)
})
