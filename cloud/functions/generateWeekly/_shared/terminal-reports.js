/**
 * 共享层：终端上报通道（terminal_report）
 *
 * 背景（2026-12-05 上线前检测发现）：
 *   全系统只有患者端能上传文件（检查报告 / 用药记录），
 *   终端（药店/网点）完全没有任何上传入口 ——
 *   而「药店给患者做了一份检查结果 / 护理指导单」恰恰是终端最刚性的场景。
 *
 * 数据模型（terminal_report）：
 *   terminal_id  终端 ID（连锁总部可为空 = 总部上报）
 *   patient_id   患者 ID（可空：还没建档的患者先登记，事后关联）
 *   file_id      云存储文件 ID
 *   name         文件名 / 标题
 *   type         image | pdf
 *   note         备注（终端给患者的说明）
 *   status       pending（待患者确认）| confirmed（患者已确认）| archived
 *   created_by   上报人（员工 ID）
 *
 * 安全边界（重要）：
 *   终端能看到的是「本终端（或本连锁）自己上报的文件」，
 *   **不是**患者的健康档案 —— 终端无权读患者症状 / 干预 / 检查报告，
 *   那部分仍走 patient_access_grant 授权机制（见 access-grants.js）。
 *   所以 terminal_report 只承载「门店服务留痕」，不承载诊疗数据。
 *
 * 患者端可见性：只有被关联到该患者的报告，患者才能看到并确认。
 * 这是「终端上报 → 患者知情」闭环的关键一环。
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const _ = db.command

const { fail } = require('./db')
const { resolveActor, requireRole, ROLES } = require('./auth')

/** 上报类型 */
const REPORT_TYPES = new Set(['image', 'pdf'])

/** 报告状态 */
const REPORT_STATUSES = new Set(['pending', 'confirmed', 'archived'])

/**
 * 取终端身份
 *
 * terminal 角色（单店 / 连锁总部）才允许上报。
 * 管理员也允许（代运营补录）。
 */
async function requireTerminalActor(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireRole(actor, ROLES.TERMINAL, ROLES.ADMIN)
  return actor
}

/**
 * 连锁总部判定（与 doctor-actions.isChainHQ 同口径，但**限定 terminal 角色**）
 *
 * ⚠️ 必须限定角色：admin 账号也是 terminal_id 空 + org_id 有值，
 *    如果不判角色，admin 会被当成连锁总部 → 只能看到本机构名下网点的上报，
 *    而 admin 代运营登记的上报（没挂网点）就永远查不到。
 *
 * @returns {boolean}
 */
function isChainHQ(actor) {
  return !!actor && actor.role === ROLES.TERMINAL && !actor.terminalId && !!actor.orgId
}

/**
 * admin 是否可以看全量上报
 *
 * admin 是平台运营方 —— 看不到自己刚登记的上报是不能接受的。
 */
function isPlatformAdmin(actor) {
  return !!actor && actor.role === ROLES.ADMIN
}

/**
 * 取终端可上报的归属范围
 *
 * 单店：只能挂自己的终端
 * 连锁总部：挂本连锁（terminal_id 必填，指定具体网点）
 * admin：不强制（可挂任意终端；不传 terminalId 表示「平台级上报」）
 *
 * @returns {Promise<{terminalId: string, orgId: string, platformLevel: boolean}>}
 */
async function resolveScope(actor, payload) {
  const requested = String((payload && (payload.terminalId || payload.terminal_id)) || '').trim()

  if (isPlatformAdmin(actor)) {
    if (requested) {
      const termRes = await db.collection('terminal').doc(requested).get().catch(() => null)
      if (!(termRes && termRes.data)) return { error: '终端不存在' }
      return { terminalId: requested, orgId: termRes.data.org_id || '', platformLevel: false }
    }
    // 不指定网点 = 平台级上报（terminal_id 为空，列表里 admin 可见）
    return { terminalId: '', orgId: '', platformLevel: true }
  }

  // terminal 角色
  if (isChainHQ(actor)) {
    if (!requested) return { error: '请选择所属网点' }
    const termRes = await db.collection('terminal').doc(requested).get().catch(() => null)
    if (!(termRes && termRes.data)) return { error: '终端不存在' }
    if (termRes.data.org_id !== actor.orgId) return { error: '只能为本连锁网点上报' }
    return { terminalId: requested, orgId: actor.orgId, platformLevel: false }
  }

  if (!actor.terminalId) return { error: '当前账号未关联终端，无法上报' }
  return { terminalId: actor.terminalId, orgId: actor.orgId || '', platformLevel: false }
}

/**
 * 取本终端（单店）或本连锁（总部）名下的终端 ID 列表
 *
 * @returns {Promise<string[] | null>} null = 不限（admin 看全量）
 */
async function listScopeTerminalIds(actor, terminalId) {
  // admin 不限范围
  if (isPlatformAdmin(actor)) return null

  if (!isChainHQ(actor)) return terminalId ? [terminalId] : []

  const termRes = await db
    .collection('terminal')
    .where({ org_id: actor.orgId })
    .limit(500)
    .get()
    .catch(() => ({ data: [] }))
  return (termRes.data || []).map((t) => t._id)
}

/**
 * 终端上报（新建）
 *
 * payload: { terminalId?, patientId?, file_id, name, type?, note? }
 */
async function createTerminalReport(event, payload) {
  const actor = await requireTerminalActor(event)

  const fileId = String((payload && payload.file_id) || '').trim()
  if (!fileId) return fail('缺少文件标识')

  const name = String((payload && payload.name) || '').trim().slice(0, 100) || '门店服务记录'
  const type = REPORT_TYPES.has(String(payload && payload.type)) ? String(payload.type) : 'image'
  const note = String((payload && payload.note) || '').trim().slice(0, 300)
  const patientId = String((payload && (payload.patientId || payload.patient_id)) || '').trim()

  const scope = await resolveScope(actor, payload)
  if (scope.error) return fail(scope.error)

  // 患者必须属于本终端范围（防越权：把别人的患者挂到本终端名下）
  if (patientId) {
    const scopeIds = await listScopeTerminalIds(actor, scope.terminalId)
    // scopeIds 为 null = admin 不限范围，跳过归属校验
    if (scopeIds !== null) {
      const linkRes = await db
        .collection('patient_terminal')
        .where({ patient_id: patientId })
        .limit(500)
        .get()
        .catch(() => ({ data: [] }))
      const linked = (linkRes.data || []).some((l) => scopeIds.includes(l.terminal_id))
      if (!linked) return fail('该患者不属于本终端')
    }
  }

  const now = Date.now()
  const addRes = await db.collection('terminal_report').add({
    data: {
      terminal_id: scope.terminalId || null,
      org_id: scope.orgId || null,
      patient_id: patientId || null,
      file_id: fileId,
      name,
      type,
      note,
      status: 'pending',
      created_by: actor.sid,
      created_at: now,
      updated_at: now,
    },
  })

  return {
    id: addRes._id,
    terminal_id: scope.terminalId || null,
    patient_id: patientId || null,
    name,
    type,
    status: 'pending',
    created_at: now,
  }
}

/**
 * 终端上报列表（terminal / admin）
 *
 * 只能看到自己范围内的上报。
 * patient_id 可空（未建档患者的登记）。
 */
async function listTerminalReports(event, payload) {
  const actor = await requireTerminalActor(event)

  const scope = await resolveScope(actor, payload)
  if (scope.error) return fail(scope.error)

  const scopeIds = await listScopeTerminalIds(actor, scope.terminalId)

  // scopeIds 为 null = admin 看全量（不限 terminal_id）
  const where = scopeIds === null ? {} : { terminal_id: _.in(scopeIds) }
  if (scopeIds !== null && scopeIds.length === 0) return { reports: [], total: 0 }

  const status = String((payload && payload.status) || '')
  if (REPORT_STATUSES.has(status)) where.status = status
  const patientId = String((payload && (payload.patientId || payload.patient_id)) || '').trim()
  if (patientId) where.patient_id = patientId

  const res = await db
    .collection('terminal_report')
    .where(where)
    .orderBy('created_at', 'desc')
    .limit(200)
    .get()
    .catch(() => ({ data: [] }))

  const rows = res.data || []
  return {
    reports: rows.map((r) => ({
      id: r._id,
      terminal_id: r.terminal_id || null,
      patient_id: r.patient_id || null,
      file_id: r.file_id || '',
      name: r.name || '',
      type: r.type || 'image',
      note: r.note || '',
      status: r.status || 'pending',
      created_at: r.created_at || null,
    })),
    total: rows.length,
  }
}

/**
 * 更新上报状态（terminal / admin）
 *
 * payload: { id, status }
 * terminal 只能改自己范围内的。
 */
async function updateTerminalReportStatus(event, payload) {
  const actor = await requireTerminalActor(event)

  const id = String((payload && payload.id) || '').trim()
  if (!id) return fail('缺少上报标识')

  const status = String((payload && payload.status) || '')
  if (!REPORT_STATUSES.has(status)) return fail('上报状态取值无效')

  const docRes = await db.collection('terminal_report').doc(id).get().catch(() => null)
  const doc = docRes && docRes.data
  if (!doc) return fail('上报记录不存在')

  if (!isPlatformAdmin(actor)) {
    const scopeIds = await listScopeTerminalIds(actor, actor.terminalId)
    // scopeIds 为 null = admin（已在上方跳过），这里只处理 terminal 角色
    if (scopeIds !== null && !scopeIds.includes(doc.terminal_id)) {
      return fail('无权修改该上报记录')
    }
  }

  await db.collection('terminal_report').doc(id).update({
    data: { status, updated_at: Date.now() },
  })

  return { id, status }
}

/**
 * 患者端：我收到的门店上报
 *
 * 只返回关联到自己的上报，且不含 terminal_id / created_by 等门店内部信息 ——
 * 患者只需要知道「门店给了我一份什么」。
 */
async function listMyTerminalReports(event, payload) {
  const actor = await resolveActor(event, { allowPatient: true, allowStaff: false })
  if (!actor || !actor.openid) {
    const err = new Error('未登录或登录已过期')
    err.statusCode = 401
    throw err
  }

  const profileRes = await db
    .collection('patient_profile')
    .where({ openid: actor.openid })
    .limit(1)
    .get()
    .catch(() => ({ data: [] }))
  const profile = (profileRes.data || [])[0]
  if (!profile) return { reports: [] }

  const res = await db
    .collection('terminal_report')
    .where({ patient_id: profile._id })
    .orderBy('created_at', 'desc')
    .limit(100)
    .get()
    .catch(() => ({ data: [] }))

  return {
    reports: (res.data || []).map((r) => ({
      id: r._id,
      file_id: r.file_id || '',
      name: r.name || '',
      type: r.type || 'image',
      note: r.note || '',
      status: r.status || 'pending',
      created_at: r.created_at || null,
    })),
  }
}

/**
 * 患者端：确认收到门店上报
 *
 * 患者确认后门店才知道这份东西真的送达了 —— 这是双向沟通的闭环。
 */
async function confirmTerminalReport(event, payload) {
  const actor = await resolveActor(event, { allowPatient: true, allowStaff: false })
  if (!actor || !actor.openid) {
    const err = new Error('未登录或登录已过期')
    err.statusCode = 401
    throw err
  }

  const id = String((payload && payload.id) || '').trim()
  if (!id) return fail('缺少上报标识')

  const profileRes = await db
    .collection('patient_profile')
    .where({ openid: actor.openid })
    .limit(1)
    .get()
    .catch(() => ({ data: [] }))
  const profile = (profileRes.data || [])[0]
  if (!profile) return fail('患者档案不存在')

  const docRes = await db.collection('terminal_report').doc(id).get().catch(() => null)
  const doc = docRes && docRes.data
  if (!doc) return fail('上报记录不存在')
  if (doc.patient_id !== profile._id) {
    const err = new Error('无权操作该上报记录')
    err.statusCode = 403
    throw err
  }

  await db.collection('terminal_report').doc(id).update({
    data: { status: 'confirmed', confirmed_at: Date.now(), updated_at: Date.now() },
  })

  return { id, status: 'confirmed' }
}

module.exports = {
  createTerminalReport,
  listTerminalReports,
  updateTerminalReportStatus,
  listMyTerminalReports,
  confirmTerminalReport,
}
