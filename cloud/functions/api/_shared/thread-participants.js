/**
 * 共享层：会话参与方（participants）模型
 *
 * 为什么从「医生 + 患者两个位置」改成参与方数组：
 *   会话的服务方不再只有医生 —— 终端（药店）、经销商同样要与患者对话。
 *   固定两个位置的模型没法表达「药店与患者聊天」，
 *   硬塞进 doctor_id 只会让归属判定、结算语义、列表展示三处一起变脏。
 *
 * 兼容策略：
 *   - doctor_id / patient_id / patient_openid 全部保留（老查询与老索引不破）
 *   - thread_type 区分会话类型（doctor / terminal / distributor），
 *     唯一键随之切换：医生型 (doctor_id, patient_id)、
 *     终端型 (terminal_id, patient_id)、经销商型 (distributor_id, patient_id)
 *   - 老会话（没有 participants）由 normalizeParticipants 按旧字段推导，
 *     迁移脚本把存量数据补齐为 schema_version=2
 */

/**
 * 惰性取数据库
 *
 * db.js 依赖 wx-server-sdk —— 本地单测环境没有这个依赖。
 * 改成惰性 require：纯函数（构造 / 归一化 / 唯一键）不碰数据库，
 * 本地也能直接 require 本模块做单测。
 */
function getDB() {
  return require('./db').getDB()
}

/** 会话数据结构版本 */
const THREAD_SCHEMA_VERSION = 2

/** 会话类型（= 服务方角色） */
const THREAD_TYPES = {
  DOCTOR: 'doctor',
  TERMINAL: 'terminal',
  DISTRIBUTOR: 'distributor',
}

/** 员工角色 → 会话类型 */
function threadTypeOfRole(role) {
  if (role === 'terminal') return THREAD_TYPES.TERMINAL
  if (role === 'distributor') return THREAD_TYPES.DISTRIBUTOR
  return THREAD_TYPES.DOCTOR
}

/**
 * 构造参与方数组
 *
 * 服务方永远排第一，患者排第二 —— 前端按角色渲染，不需要再猜谁是「对方」。
 */
function buildParticipants({
  serviceRole,
  serviceId,
  serviceName = '',
  terminalId = null,
  orgId = null,
  patientId,
  patientName = '',
}) {
  const staff = {
    role: serviceRole,
    id: serviceId,
    type: 'staff',
    name: serviceName || '',
  }
  if (terminalId) staff.terminal_id = terminalId
  if (orgId) staff.org_id = orgId

  const patient = {
    role: 'patient',
    id: patientId,
    type: 'patient',
    name: patientName || '',
  }

  return [staff, patient]
}

/**
 * 归一化参与方（老会话兜底）
 *
 * 迁移前的会话只有 doctor_id / patient_id，这里按旧字段推导一份，
 * 保证迁移脚本没跑完时线上也能正常读写。
 */
function normalizeParticipants(thread) {
  if (!thread) return []

  const list = Array.isArray(thread.participants) ? thread.participants : []
  if (list.length > 0) return list

  const legacy = []
  if (thread.doctor_id) {
    legacy.push({ role: THREAD_TYPES.DOCTOR, id: thread.doctor_id, type: 'staff', name: '' })
  }
  if (thread.patient_id) {
    legacy.push({ role: 'patient', id: thread.patient_id, type: 'patient', name: '' })
  }
  return legacy
}

/** 会话类型（老会话按医生型处理） */
function normalizeThreadType(thread) {
  if (!thread) return THREAD_TYPES.DOCTOR
  return thread.thread_type || THREAD_TYPES.DOCTOR
}

/** 找员工参与方 */
function findStaffParticipant(participants, staffId) {
  if (!Array.isArray(participants)) return null
  return participants.find((p) => p && p.type === 'staff' && p.id === staffId) || null
}

/** 找患者参与方 */
function findPatientParticipant(participants) {
  if (!Array.isArray(participants)) return null
  return participants.find((p) => p && p.type === 'patient') || null
}

/**
 * 冗余标量字段（唯一键 + 老索引兼容）
 *
 * doctor_id 只在医生型会话有值，其他类型置空串 ——
 * 老查询 where({doctor_id: actor.sid}) 不会误命中终端型会话。
 */
function buildRedundantFields(threadType, { serviceId, terminalId = null, patientId, patientOpenid = '' }) {
  const fields = {
    doctor_id: threadType === THREAD_TYPES.DOCTOR ? serviceId : '',
    patient_id: patientId,
    patient_openid: patientOpenid || '',
    thread_type: threadType,
    schema_version: THREAD_SCHEMA_VERSION,
  }
  if (threadType === THREAD_TYPES.TERMINAL) fields.terminal_id = terminalId || ''
  if (threadType === THREAD_TYPES.DISTRIBUTOR) fields.distributor_id = serviceId
  return fields
}

/** 唯一键查询条件 */
function buildUniquenessWhere(threadType, { serviceId, terminalId = null, patientId }) {
  if (threadType === THREAD_TYPES.TERMINAL) {
    return { thread_type: THREAD_TYPES.TERMINAL, terminal_id: terminalId || '', patient_id: patientId }
  }
  if (threadType === THREAD_TYPES.DISTRIBUTOR) {
    return { thread_type: THREAD_TYPES.DISTRIBUTOR, distributor_id: serviceId, patient_id: patientId }
  }
  return { doctor_id: serviceId, patient_id: patientId }
}

/**
 * 创建或复用会话
 *
 * 复用时把当前员工补进 participants ——
 * 同一终端有多名店员时，他们共享同一条会话，各自都能看到与回复。
 *
 * @returns {Promise<{threadId: string, created: boolean}>}
 */
async function createOrReuseThread({
  threadType,
  serviceId,
  serviceName = '',
  terminalId = null,
  orgId = null,
  patientId,
  patientOpenid = '',
  patientName = '',
}) {
  const db = getDB()
  const now = Date.now()

  const where = buildUniquenessWhere(threadType, { serviceId, terminalId, patientId })
  const existRes = await db.collection('message_thread').where(where).limit(1).get()
  const exist = existRes.data && existRes.data[0]

  const staffParticipant = buildParticipants({
    serviceRole: threadType,
    serviceId,
    serviceName,
    terminalId,
    orgId,
    patientId,
    patientName,
  })[0]

  if (exist) {
    const participants = normalizeParticipants(exist)
    if (!findStaffParticipant(participants, serviceId)) {
      participants.push(staffParticipant)
      await db.collection('message_thread').doc(exist._id).update({
        data: { participants },
      })
    }
    return { threadId: exist._id, created: false, thread: exist }
  }

  const participants = buildParticipants({
    serviceRole: threadType,
    serviceId,
    serviceName,
    terminalId,
    orgId,
    patientId,
    patientName,
  })

  const addRes = await db.collection('message_thread').add({
    data: {
      ...buildRedundantFields(threadType, { serviceId, terminalId, patientId, patientOpenid }),
      participants,
      last_message_at: now,
      last_preview: '',
      patient_unread: 0,
      doctor_unread: 0,
      agent_used: false,
      needs_human: false,
      created_at: now,
    },
  })

  return { threadId: addRes._id, created: true, thread: null }
}

/**
 * 写一条消息
 *
 * from_id 语义随 from_role 变化（患者侧写 openid，员工侧写 staff 账号 id），
 * from_id_type 显式标注，避免下游猜。
 */
async function appendMessage({
  threadId,
  fromRole,
  fromId,
  fromIdType,
  content,
  costPoints = 0,
  createdAt = Date.now(),
}) {
  const db = getDB()
  await db.collection('message').add({
    data: {
      thread_id: threadId,
      from_role: fromRole,
      from_id: fromId,
      from_id_type: fromIdType,
      content,
      cost_points: costPoints,
      created_at: createdAt,
    },
  })
}

module.exports = {
  THREAD_SCHEMA_VERSION,
  THREAD_TYPES,
  threadTypeOfRole,
  buildParticipants,
  normalizeParticipants,
  normalizeThreadType,
  findStaffParticipant,
  findPatientParticipant,
  buildRedundantFields,
  buildUniquenessWhere,
  createOrReuseThread,
  appendMessage,
}
