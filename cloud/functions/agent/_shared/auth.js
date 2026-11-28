/**
 * 共享层：身份解析与鉴权
 *
 * 核心约束：调用者身份只从服务端可信来源解析，绝不读客户端入参。
 * - 员工（医生/经销商/Admin）：HTTP 头 Authorization: Bearer <token>
 * - 患者：微信 OPENID（小程序 callFunction 场景）
 *
 * token 结构：base64url(JSON{sid,role,pv,exp}) + '.' + hmacSHA256(payload, SECRET)
 * 无状态但可即时吊销：每次校验都回查 staff_account 拿实时 role/org_id/status。
 */

const crypto = require('crypto')
const { getSecret } = require('./secrets')

/**
 * token 签名密钥
 * 来源：环境变量（云控制台）→ 函数目录 secret.json（本地密钥文件）
 * 未配置时用开发兜底值 —— 生产环境必须配置，否则任何人可伪造 token。
 */
const TOKEN_SECRET = getSecret('TOKEN_SECRET') || 'dryeye-dev-secret-change-me'

/** token 有效期（秒） */
const TTL = {
  web: 24 * 60 * 60,        // 网页 1 天
  mini: 7 * 24 * 60 * 60,   // 小程序 7 天
}

/** 密码哈希参数 */
const PBKDF2_ITER = 100000
const PBKDF2_KEYLEN = 32
const PBKDF2_DIGEST = 'sha256'

/** 角色定义 */
const ROLES = {
  PATIENT: 'patient',
  DOCTOR: 'doctor',
  DISTRIBUTOR: 'distributor',
  /** 终端（连锁下属药店/商业网点的工作人员） */
  TERMINAL: 'terminal',
  ADMIN: 'admin',
}

function base64urlEncode(buf) {
  return Buffer.from(buf).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64urlDecode(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4))
  return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64')
}

function hmac(payload) {
  return crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('hex')
}

/** 恒定时间比较，避免时序攻击 */
function safeEqual(a, b) {
  const bufA = Buffer.from(String(a))
  const bufB = Buffer.from(String(b))
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

/** 签发 token */
function signToken({ sid, role, pv, ttl }) {
  const payload = {
    sid: String(sid),
    role,
    pv: pv || 1,
    exp: Math.floor(Date.now() / 1000) + (ttl || TTL.web),
  }
  const encoded = base64urlEncode(JSON.stringify(payload))
  return `${encoded}.${hmac(encoded)}`
}

/**
 * 校验 token 签名与有效期
 * @returns { null | { sid, role, pv, exp } }
 */
function verifyToken(token) {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2) return null

  const [encoded, signature] = parts
  if (!safeEqual(hmac(encoded), signature)) return null

  let payload
  try {
    payload = JSON.parse(base64urlDecode(encoded).toString('utf8'))
  } catch {
    return null
  }
  if (!payload || !payload.sid || !payload.role) return null
  if (typeof payload.exp !== 'number' || payload.exp * 1000 < Date.now()) return null

  return payload
}

/** 密码哈希（pbkdf2，无外部依赖） */
function hashPassword(password, salt) {
  const useSalt = salt || crypto.randomBytes(16).toString('hex')
  const hash = crypto
    .pbkdf2Sync(String(password), useSalt, PBKDF2_ITER, PBKDF2_KEYLEN, PBKDF2_DIGEST)
    .toString('hex')
  return { hash, salt: useSalt }
}

/** 校验密码 */
function verifyPassword(password, hash, salt) {
  if (!hash || !salt) return false
  const candidate = crypto
    .pbkdf2Sync(String(password), salt, PBKDF2_ITER, PBKDF2_KEYLEN, PBKDF2_DIGEST)
    .toString('hex')
  return safeEqual(candidate, hash)
}

/**
 * 提取 Bearer token
 *
 * 来源（任一命中即可）：
 *   - HTTP 头 Authorization: Bearer <token>（网页端 api 云函数）
 *   - event.token（小程序 callFunction 场景，data 顶层字段）
 */
function extractToken(event) {
  const headers = (event && event.headers) || {}
  const raw = headers.Authorization || headers.authorization || ''
  const match = String(raw).match(/^Bearer\s+(.+)$/i)
  if (match) return match[1].trim()

  // 小程序场景：callFunction 的 data 顶层字段
  const direct = (event && event.token) || ''
  if (direct) {
    const directMatch = String(direct).match(/^Bearer\s+(.+)$/i)
    return directMatch ? directMatch[1].trim() : String(direct)
  }

  return null
}

/**
 * 解析调用者身份
 *
 * 顺序很重要：token 优先于 OPENID。
 * 医生在小程序端同时拥有 OPENID，若先判 OPENID 会把医生误判为患者。
 *
 * @param {object} event 云函数事件
 * @param {object} options { allowPatient, allowStaff }
 * @returns {Promise<null | { type, role, sid, orgId, terminalId, province, city, openid, name, phone, status }>}
 */
async function resolveActor(event, options = {}) {
  const { allowPatient = true, allowStaff = true } = options
  const cloud = require('wx-server-sdk')
  const db = cloud.database()

  // 1. 员工：Bearer token
  const token = extractToken(event)
  if (token) {
    const payload = verifyToken(token)
    if (!payload) return null

    const staffRes = await db.collection('staff_account').doc(payload.sid).get().catch(() => null)
    const staff = staffRes && staffRes.data
    if (!staff) return null
    if (staff.status !== 'active') return null
    // password_version 变更 → 旧 token 立即失效
    if ((staff.password_version || 1) !== (payload.pv || 1)) return null

    return {
      type: 'staff',
      role: staff.role,
      sid: staff._id,
      orgId: staff.org_id || null,
      // 所属终端（终端角色）与负责区域（经销商按区域过滤数据，空 = 不限区域）
      terminalId: staff.terminal_id || null,
      province: staff.province || '',
      city: staff.city || '',
      openid: staff.openid || null,
      name: staff.name || '',
      phone: staff.phone || '',
      status: staff.status,
    }
  }

  // 2. 患者：微信 OPENID
  if (allowPatient) {
    const { OPENID } = cloud.getWXContext()
    if (OPENID) {
      return {
        type: 'patient',
        role: ROLES.PATIENT,
        sid: OPENID,
        orgId: null,
        terminalId: null,
        province: '',
        city: '',
        openid: OPENID,
        name: '',
        phone: '',
        status: 'active',
      }
    }
  }

  if (!allowStaff) return null
  return null
}

/**
 * 要求指定角色，否则抛 403
 */
function requireRole(actor, ...roles) {
  if (!actor) {
    const err = new Error('未登录或登录已过期')
    err.statusCode = 401
    throw err
  }
  if (actor.type !== 'staff' || !roles.includes(actor.role)) {
    const err = new Error('无权访问该资源')
    err.statusCode = 403
    throw err
  }
  return actor
}

/**
 * 要求任意员工角色（全员接口用，如「我的信息」）
 *
 * 患者（OPENID 身份）不允许调用。
 */
function requireStaff(actor) {
  return requireRole(actor, ROLES.DOCTOR, ROLES.DISTRIBUTOR, ROLES.TERMINAL, ROLES.ADMIN)
}

/**
 * 要求 Admin
 */
function requireAdmin(actor) {
  return requireRole(actor, ROLES.ADMIN)
}

module.exports = {
  ROLES,
  TTL,
  signToken,
  verifyToken,
  hashPassword,
  verifyPassword,
  extractToken,
  resolveActor,
  requireRole,
  requireStaff,
  requireAdmin,
  base64urlEncode,
  base64urlDecode,
}
