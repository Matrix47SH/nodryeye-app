/**
 * 共享层：数据范围（越权防护）
 *
 * 铁律：医生身份与归属只从服务端解析出的 actor 读取，
 * 绝不接受客户端传入的 doctor_id / org_id 作为过滤条件。
 */

const { ROLES } = require('./auth')
const { getDB } = require('./db')

/**
 * 断言医生有权访问该患者
 * @throws 403
 */
async function assertPatientInScope(actor, patientId) {
  if (!actor) {
    const err = new Error('未登录或登录已过期')
    err.statusCode = 401
    throw err
  }
  if (!patientId) {
    const err = new Error('缺少患者标识')
    err.statusCode = 400
    throw err
  }

  const db = getDB()

  // Admin 不受患者范围限制
  if (actor.role === ROLES.ADMIN) return true

  if (actor.role === ROLES.DOCTOR) {
    // 医生必须通过 doctor_patient_binding 关联该患者
    const bindingRes = await db.collection('doctor_patient_binding')
      .where({
        doctor_id: actor.sid,
        patient_id: patientId,
        status: 'active',
      })
      .limit(1)
      .get()

    if (bindingRes.data && bindingRes.data.length > 0) return true

    const err = new Error('无权访问该患者数据')
    err.statusCode = 403
    throw err
  }

  if (actor.role === ROLES.DISTRIBUTOR) {
    // 经销商永远不能访问患者健康数据
    const err = new Error('经销商无权访问患者健康数据')
    err.statusCode = 403
    throw err
  }

  const err = new Error('无权访问该资源')
  err.statusCode = 403
  throw err
}

/**
 * 断言员工属于该组织（经销商场景）
 */
async function assertOrgScope(actor, orgId) {
  if (!actor) {
    const err = new Error('未登录或登录已过期')
    err.statusCode = 401
    throw err
  }
  if (actor.role === ROLES.ADMIN) return true
  if (actor.role === ROLES.DISTRIBUTOR && actor.orgId === orgId) return true

  const err = new Error('无权访问该组织数据')
  err.statusCode = 403
  throw err
}

/**
 * 取医生名下的患者 ID 列表
 */
async function listDoctorPatientIds(doctorId, { limit = 500 } = {}) {
  const db = getDB()
  const res = await db.collection('doctor_patient_binding')
    .where({ doctor_id: doctorId, status: 'active' })
    .limit(limit)
    .get()
  return (res.data || []).map((b) => b.patient_id)
}

/**
 * 取某组织的医生 ID 列表
 */
async function listOrgDoctorIds(orgId, { limit = 500 } = {}) {
  const db = getDB()
  const res = await db.collection('staff_account')
    .where({ role: ROLES.DOCTOR, org_id: orgId, status: 'active' })
    .limit(limit)
    .get()
  return (res.data || []).map((s) => s._id)
}

module.exports = {
  assertPatientInScope,
  assertOrgScope,
  listDoctorPatientIds,
  listOrgDoctorIds,
}
