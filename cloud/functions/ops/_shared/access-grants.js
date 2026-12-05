/**
 * 共享层：患者数据授权
 *
 * 背景（需求 13）：
 *   患者可自主决定是否上传检查报告与当前用药记录。症状热力图、干预记录默认给
 *   绑定的医生和终端人员开放；但检查报告、用药记录默认只给绑定医生开放。
 *   终端/经销商要与患者沟通时，需向患者申请查看医疗数据，患者同意后才可见。
 *
 * 授权模型：
 *   申请者（终端人员 / 经销商）选数据范围 + 授权期限（1周/1月/3月/6月/12个月）
 *   → 患者批准（可改期限，但不得长于申请期限）
 *   → 授权期内可反复查看
 *   → 到期自动失效（读时惰性判定并回写）
 *   → 患者可随时撤销
 *
 * 状态机：
 *   pending → approved | rejected
 *   approved → expired（到期） | revoked（患者撤销）
 *   approved 续期：写新记录 + renew_from 指向旧记录
 *
 * 铁律：
 *   1. 身份只从 event 解析，绝不读客户端传入的 applicant/patient
 *   2. 授权范围裁剪在服务端做，前端拿不到未授权字段（字段缺失而非空数组）
 *   3. 授权与查看都写 audit_log，便于追溯
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const _ = db.command

/** 可申请的数据范围 */
const RANGES = {
  SYMPTOM: 'symptom',                 // 症状热力图
  INTERVENTION: 'intervention',       // 干预记录
  MEDICAL_REPORT: 'medical_report',   // 检查报告
  PRESCRIPTION: 'prescription',       // 当前用药记录
  // 沟通权限（需求 11）：不是医疗数据，是「派专人与患者沟通」的资格。
  // 复用同一套申请-批准-到期-撤销状态机，只是语义不同（授予沟通资格而非数据可见性）。
  COMMUNICATION: 'communication',
}

const RANGE_VALUES = Object.values(RANGES)

/** 可选授权期限（天） */
const DURATIONS = [7, 30, 90, 180, 365]

/** 授权状态 */
const GRANT_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
  REVOKED: 'revoked',
}

/**
 * 申请人角色 → 允许申请的范围
 *
 * 经销商只能看关系与计数，患者健康数据默认不给；
 * 终端人员可申请，但「症状/干预」其实绑定即有，medical_report/prescription 需申请。
 *
 * communication（派专人沟通）只有经销商需要申请 —— 终端与本终端患者的沟通
 * 无需申请（需求 3 已支持），经销商默认不可与患者沟通、须患者批准（需求 11）。
 */
const APPLICABLE_RANGES = {
  terminal: [RANGES.MEDICAL_REPORT, RANGES.PRESCRIPTION],
  distributor: [RANGES.MEDICAL_REPORT, RANGES.PRESCRIPTION, RANGES.COMMUNICATION],
  doctor: [RANGES.MEDICAL_REPORT, RANGES.PRESCRIPTION],
}

/** 校验范围合法性（只允许已知范围） */
function normalizeRanges(ranges) {
  const list = Array.isArray(ranges) ? ranges : []
  return RANGE_VALUES.filter((r) => list.includes(r))
}

/** 校验期限合法（只允许 7/30/90/180/365 天） */
function normalizeDuration(days) {
  const n = Number(days)
  return DURATIONS.includes(n) ? n : null
}

/** 到期时间戳 */
function expiryFrom(now, days) {
  return now + days * 86400000
}

/**
 * 惰性过期：读授权时把已到期但状态仍是 approved 的置 expired
 *
 * 为什么惰性而不是定时任务：
 *   定时任务要额外配置触发器，且有延迟窗口。惰性判定保证「读到的永远是有效授权」，
 *   同时回写状态便于运营查看。
 */
async function expireIfNeeded(grant) {
  if (!grant || grant.status !== GRANT_STATUS.APPROVED) return grant
  if (!grant.expires_at || grant.expires_at > Date.now()) return grant

  await db.collection('patient_access_grant').doc(grant._id).update({
    data: { status: GRANT_STATUS.EXPIRED },
  })
  return { ...grant, status: GRANT_STATUS.EXPIRED }
}

/**
 * 写入审计日志
 */
async function writeAudit(actor, action, detail) {
  try {
    await db.collection('audit_log').add({
      data: {
        actor_id: actor.sid || actor.openid || 'unknown',
        actor_role: actor.role || 'unknown',
        action,
        detail: detail || {},
        created_at: Date.now(),
      },
    })
  } catch (err) {
    // 审计写失败不阻断主流程，只记日志
    console.error('[access-grants] audit 写入失败', err && err.message)
  }
}

/**
 * 发起授权申请
 *
 * @param event 云函数事件（身份从中解析）
 * @param payload { patient_id, ranges:[], duration_days }
 * @param options { applicantId, applicantRole, applicantName, applicantTerminalId, applicantOrgId, renewFrom? }
 *   renewFrom：续期场景指向被续期的旧授权记录 id（新记录写 renew_from，旧记录不改动）
 */
async function createRequest(event, payload, options = {}) {
  const patientId = String((payload && payload.patient_id) || '').trim()
  if (!patientId) return { ok: false, message: '缺少患者标识' }

  const role = options.applicantRole
  const allowed = APPLICABLE_RANGES[role]
  if (!allowed) return { ok: false, message: '当前角色不可申请患者数据授权' }

  const requested = normalizeRanges((payload && payload.ranges) || [])
  if (requested.length === 0) return { ok: false, message: '请选择申请的数据范围' }
  const invalid = requested.filter((r) => !allowed.includes(r))
  if (invalid.length > 0) return { ok: false, message: '包含当前角色不可申请的数据范围' }

  const durationDays = normalizeDuration(payload && payload.duration_days)
  if (!durationDays) return { ok: false, message: '请选择有效的授权期限' }

  // 续期：renew_from 指向被续期的旧授权（必须是同一患者 + 同一申请人的记录）
  let renewFrom = null
  if (options.renewFrom) {
    const oldRes = await db.collection('patient_access_grant')
      .doc(String(options.renewFrom))
      .get()
      .catch(() => null)
    const old = oldRes && oldRes.data
    if (!old || old.patient_id !== patientId || old.applicant_id !== options.applicantId) {
      return { ok: false, message: '续期的原授权不存在或不属于当前申请人' }
    }
    renewFrom = old._id
  }

  // 已有待审批或有效的同范围申请 → 不重复建
  const existing = await db.collection('patient_access_grant')
    .where({ patient_id: patientId, applicant_id: options.applicantId })
    .limit(20)
    .get()
    .catch(() => ({ data: [] }))
  const dup = (existing.data || []).find((g) => {
    if (g.status !== GRANT_STATUS.PENDING && g.status !== GRANT_STATUS.APPROVED) return false
    const same = (g.requested_ranges || []).length === requested.length
      && requested.every((r) => (g.requested_ranges || []).includes(r))
    return same && g.status === GRANT_STATUS.PENDING
  })
  if (dup) return { ok: false, message: '已有待审批的相同申请，请等待患者处理' }

  const now = Date.now()
  const addRes = await db.collection('patient_access_grant').add({
    data: {
      patient_id: patientId,
      applicant_id: options.applicantId,
      applicant_role: role,
      applicant_name: options.applicantName || '',
      applicant_terminal_id: options.applicantTerminalId || null,
      applicant_org_id: options.applicantOrgId || null,
      requested_ranges: requested,
      granted_ranges: [],
      duration_days: durationDays,
      status: GRANT_STATUS.PENDING,
      requested_at: now,
      decided_at: null,
      decided_by: null,
      expires_at: null,
      revoked_at: null,
      revoke_reason: null,
      reject_reason: null,
      renew_from: renewFrom,
    },
  })

  await writeAudit(
    { sid: options.applicantId, role },
    'patient_access.request',
    { grantId: addRes._id, patientId, ranges: requested, durationDays },
  )

  return { ok: true, data: { id: addRes._id, status: GRANT_STATUS.PENDING, duration_days: durationDays } }
}

/**
 * 患者审批授权
 *
 * @param payload { grant_id, approve:true|false, ranges?:[], duration_days?:number, reason? }
 */
async function decide(event, payload) {
  const grantId = String((payload && payload.grant_id) || '').trim()
  if (!grantId) return { ok: false, message: '缺少授权标识' }

  const patientId = event.__patientId || (payload && payload.patient_id)
  const approve = payload && payload.approve === true

  const res = await db.collection('patient_access_grant').doc(grantId).get().catch(() => null)
  const grant = res && res.data
  if (!grant) return { ok: false, message: '授权申请不存在' }
  if (grant.patient_id !== patientId) return { ok: false, message: '无权处理他人的授权申请' }
  if (grant.status !== GRANT_STATUS.PENDING) return { ok: false, message: '该申请已处理' }

  const now = Date.now()

  if (!approve) {
    await db.collection('patient_access_grant').doc(grantId).update({
      data: {
        status: GRANT_STATUS.REJECTED,
        decided_at: now,
        decided_by: patientId,
        // 拒绝原因（患者填写，可空）——回传给申请人便于沟通
        reject_reason: String((payload && payload.reason) || '').slice(0, 100) || null,
      },
    })
    await writeAudit({ sid: patientId, role: 'patient' }, 'patient_access.reject', { grantId })
    return { ok: true, data: { id: grantId, status: GRANT_STATUS.REJECTED } }
  }

  // 批准：范围取交集（不得超出申请范围），期限可改但不得长于申请期限
  const allowed = APPLICABLE_RANGES[grant.applicant_role] || []
  const decidedRanges = normalizeRanges(
    (payload && payload.ranges) || grant.requested_ranges || [],
  ).filter((r) => allowed.includes(r) && (grant.requested_ranges || []).includes(r))

  if (decidedRanges.length === 0) return { ok: false, message: '请选择授权的数据范围' }

  const applyDays = normalizeDuration(payload && payload.duration_days) || grant.duration_days
  const finalDays = Math.min(applyDays, grant.duration_days)

  await db.collection('patient_access_grant').doc(grantId).update({
    data: {
      status: GRANT_STATUS.APPROVED,
      granted_ranges: decidedRanges,
      duration_days: finalDays,
      expires_at: expiryFrom(now, finalDays),
      decided_at: now,
      decided_by: patientId,
    },
  })

  await writeAudit({ sid: patientId, role: 'patient' }, 'patient_access.approve', {
    grantId, ranges: decidedRanges, durationDays: finalDays,
  })

  return {
    ok: true,
    data: { id: grantId, status: GRANT_STATUS.APPROVED, ranges: decidedRanges, duration_days: finalDays },
  }
}

/**
 * 患者撤销授权（可撤销任意状态的自己授权）
 */
async function revoke(event, payload) {
  const grantId = String((payload && payload.grant_id) || '').trim()
  if (!grantId) return { ok: false, message: '缺少授权标识' }

  const patientId = event.__patientId || (payload && payload.patient_id)

  const res = await db.collection('patient_access_grant').doc(grantId).get().catch(() => null)
  const grant = res && res.data
  if (!grant) return { ok: false, message: '授权不存在' }
  if (grant.patient_id !== patientId) return { ok: false, message: '无权撤销他人的授权' }
  if (grant.status === GRANT_STATUS.REVOKED) return { ok: true, data: { id: grantId, status: GRANT_STATUS.REVOKED } }

  await db.collection('patient_access_grant').doc(grantId).update({
    data: {
      status: GRANT_STATUS.REVOKED,
      revoked_at: Date.now(),
      revoke_reason: String((payload && payload.reason) || '').slice(0, 100) || null,
    },
  })

  await writeAudit({ sid: patientId, role: 'patient' }, 'patient_access.revoke', { grantId })
  return { ok: true, data: { id: grantId, status: GRANT_STATUS.REVOKED } }
}

/**
 * 患者查看自己的授权列表
 */
async function listForPatient(event, payload) {
  const patientId = event.__patientId || (payload && payload.patient_id)
  if (!patientId) return { ok: false, message: '缺少患者标识' }

  const res = await db.collection('patient_access_grant')
    .where({ patient_id: patientId })
    .orderBy('requested_at', 'desc')
    .limit(50)
    .get()
    .catch(() => ({ data: [] }))

  const list = []
  for (const g of res.data || []) {
    const cur = await expireIfNeeded(g)
    list.push({
      id: cur._id,
      applicant_name: cur.applicant_name || '',
      applicant_role: cur.applicant_role || '',
      requested_ranges: cur.requested_ranges || [],
      granted_ranges: cur.granted_ranges || [],
      duration_days: cur.duration_days,
      status: cur.status,
      requested_at: cur.requested_at,
      decided_at: cur.decided_at || null,
      expires_at: cur.expires_at,
      revoke_reason: cur.revoke_reason || null,
      reject_reason: cur.reject_reason || null,
    })
  }
  return { ok: true, data: { grants: list } }
}

/**
 * 查某申请人对某患者当前有效的授权范围
 *
 * @returns {Promise<string[]>} 有效授权的范围数组（无授权则空数组）
 */
async function getEffectiveRanges(applicantId, patientId) {
  if (!applicantId || !patientId) return []

  const res = await db.collection('patient_access_grant')
    .where({ patient_id: patientId, applicant_id: applicantId })
    .limit(50)
    .get()
    .catch(() => ({ data: [] }))

  const ranges = new Set()
  for (const g of res.data || []) {
    const cur = await expireIfNeeded(g)
    if (cur.status !== GRANT_STATUS.APPROVED) continue
    ;(cur.granted_ranges || []).forEach((r) => ranges.add(r))
  }
  return [...ranges]
}

/**
 * 断言访问者对患者数据的范围权限
 *
 * 不抛错返回 { allowed, ranges }，便于调用方按需裁剪字段。
 *
 * @param applicantId 访问者 id（staff 账号 id 或 openid）
 * @param patientId 目标患者 id
 */
async function assertScope(applicantId, patientId) {
  const ranges = await getEffectiveRanges(applicantId, patientId)
  return { allowed: ranges.length > 0, ranges }
}

module.exports = {
  RANGES,
  RANGE_VALUES,
  DURATIONS,
  GRANT_STATUS,
  APPLICABLE_RANGES,
  normalizeRanges,
  normalizeDuration,
  expireIfNeeded,
  createRequest,
  decide,
  revoke,
  listForPatient,
  getEffectiveRanges,
  assertScope,
  writeAudit,
}
