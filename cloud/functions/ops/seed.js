/**
 * 种子数据：平台机构 + admin 账号
 *
 * 幂等：按唯一键（name / phone）判断，已存在则更新，不重复插入。
 */

const crypto = require('crypto')

/** pbkdf2 参数（与 _shared/auth.js 保持一致） */
const PBKDF2_ITER = 100000
const PBKDF2_KEYLEN = 32
const PBKDF2_DIGEST = 'sha256'

function hashPassword(password, salt) {
  const useSalt = salt || crypto.randomBytes(16).toString('hex')
  const hash = crypto
    .pbkdf2Sync(String(password), useSalt, PBKDF2_ITER, PBKDF2_KEYLEN, PBKDF2_DIGEST)
    .toString('hex')
  return { hash, salt: useSalt }
}

/**
 * @param {object} db 云开发数据库实例
 * @param {object} options { adminPhone, adminPassword }
 */
async function seedStaff(db, options = {}) {
  const adminPhone = options.adminPhone || '13800000000'
  const adminPassword = options.adminPassword || 'DryEye@2026'

  const results = []

  // 1. 平台机构
  const orgRes = await db.collection('organization').where({ name: '恩颂平台' }).limit(1).get()
  let orgId
  if (orgRes.data && orgRes.data.length > 0) {
    orgId = orgRes.data[0]._id
    await db.collection('organization').doc(orgId).update({
      data: { type: 'platform', status: 'active', updated_at: Date.now() },
    })
    results.push({ target: 'organization', name: '恩颂平台', action: 'updated', id: orgId })
  } else {
    const addRes = await db.collection('organization').add({
      data: {
        name: '恩颂平台',
        type: 'platform',
        contact_phone: adminPhone,
        status: 'active',
        created_at: Date.now(),
        updated_at: Date.now(),
      },
    })
    orgId = addRes._id
    results.push({ target: 'organization', name: '恩颂平台', action: 'created', id: orgId })
  }

  // 2. admin 账号
  const staffRes = await db.collection('staff_account').where({ phone: adminPhone }).limit(1).get()
  const { hash, salt } = hashPassword(adminPassword)
  if (staffRes.data && staffRes.data.length > 0) {
    const staffId = staffRes.data[0]._id
    await db.collection('staff_account').doc(staffId).update({
      data: {
        role: 'admin',
        name: '平台管理员',
        title: '系统管理员',
        hospital: '恩颂',
        org_id: orgId,
        status: 'active',
        password_hash: hash,
        password_salt: salt,
        updated_at: Date.now(),
      },
    })
    results.push({ target: 'staff_account', phone: adminPhone, action: 'updated', id: staffId })
  } else {
    const addRes = await db.collection('staff_account').add({
      data: {
        role: 'admin',
        phone: adminPhone,
        password_hash: hash,
        password_salt: salt,
        password_version: 1,
        name: '平台管理员',
        title: '系统管理员',
        hospital: '恩颂',
        org_id: orgId,
        invite_code: null,
        status: 'active',
        last_login_at: null,
        openid: null,
        created_at: Date.now(),
        updated_at: Date.now(),
      },
    })
    results.push({ target: 'staff_account', phone: adminPhone, action: 'created', id: addRes._id })
  }

  return {
    results,
    orgId,
    adminPhone,
    // 密码仅首次返回，后续不再回显
    adminPasswordConfigured: true,
  }
}

module.exports = { seedStaff }
