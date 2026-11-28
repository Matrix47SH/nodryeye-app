#!/usr/bin/env node
/**
 * B1 种子数据：DED 账号 + 患者绑定关系
 *
 * 用 tcb CLI 直写（ops 云函数发布前会删除，不再往里加逻辑）。
 * 幂等：按 phone / openid 判断。
 */

const { execFileSync } = require('child_process')
const crypto = require('crypto')

// 测试凭据：仅供测试云环境使用，可用环境变量覆盖（非生产密钥）
const TEST_PASSWORD = process.env.DRYEYE_TEST_PASSWORD || 'DryEye@2026'


const ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

/** pbkdf2 参数（与 _shared/auth.js 一致） */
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

function findOne(collection, filter) {
  const res = nosql(collection, 'COMMAND', { find: collection, filter, limit: 1 })
  const groups = res?.data?.results
  if (!Array.isArray(groups)) return null
  for (const group of groups) {
    if (Array.isArray(group) && group.length > 0) return group[0]
  }
  return null
}

/** 删除所有匹配文档（清理脏数据用） */
function deleteMany(collection, filter) {
  return nosql(collection, 'DELETE', {
    delete: collection,
    deletes: [{ q: filter, limit: 0 }],
  })
}

function insertOne(collection, doc) {
  const res = nosql(collection, 'INSERT', { insert: collection, documents: [doc] })
  return res
}

function updateOne(collection, filter, set) {
  const res = nosql(collection, 'UPDATE', {
    update: collection,
    updates: [{ q: filter, u: { $set: set }, multi: false }],
  })
  return res
}

/**
 * 取 id 并统一为字符串
 *
 * tcb CLI 读回的 _id 是 MongoDB ObjectId 对象（{$oid: "..."}），
 * 而云开发 SDK 写入时用的是字符串 id。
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

// ---------------------------------------------------------------- DED 账号

const DED = {
  role: 'doctor',
  phone: '13900000001',
  password: TEST_PASSWORD,
  name: '林医生',
  title: '主治医师',
  hospital: '恩颂眼科',
}

/** 确保 DED 账号存在，返回 staffId */
function ensureDoctor(orgId) {
  const existing = findOne('staff_account', { phone: DED.phone })
  const { hash, salt } = hashPassword(DED.password)

  if (existing) {
    updateOne(
      'staff_account',
      { phone: DED.phone },
      {
        role: DED.role,
        name: DED.name,
        title: DED.title,
        hospital: DED.hospital,
        org_id: orgId,
        status: 'active',
        password_hash: hash,
        password_salt: salt,
        updated_at: Date.now(),
      }
    )
    console.log(`  = DED 已存在：${DED.name}（${getId(existing)}）`)
    return getId(existing)
  }

  const doc = {
    role: DED.role,
    phone: DED.phone,
    password_hash: hash,
    password_salt: salt,
    password_version: 1,
    name: DED.name,
    title: DED.title,
    hospital: DED.hospital,
    org_id: orgId,
    invite_code: null,
    status: 'active',
    last_login_at: null,
    openid: null,
    created_at: Date.now(),
    updated_at: Date.now(),
  }
  insertOne('staff_account', doc)
  const created = findOne('staff_account', { phone: DED.phone })
  console.log(`  ✓ DED 已创建：${DED.name}（${getId(created)}）`)
  return getId(created)
}

// ---------------------------------------------------- 邀请码 + 患者绑定

function ensureInviteCode(orgId) {
  const code = 'DEMO26'
  const existing = findOne('invite_code', { code })
  if (existing) {
    updateOne('invite_code', { code }, { status: 'active', org_id: orgId, updated_at: Date.now() })
    console.log(`  = 邀请码已存在：${code}`)
    return getId(existing)
  }
  insertOne('invite_code', {
    code,
    org_id: orgId,
    role: 'doctor',
    max_uses: 100,
    used_count: 0,
    status: 'active',
    created_at: Date.now(),
    updated_at: Date.now(),
  })
  const created = findOne('invite_code', { code })
  console.log(`  ✓ 邀请码已创建：${code}`)
  return getId(created)
}

/** 确保某患者与 DED 建立绑定 */
function ensureBinding(doctorId, orgId, openid, patientCode) {
  const existing = findOne('doctor_patient_binding', {
    doctor_id: doctorId,
    patient_openid: openid,
  })
  if (existing) {
    updateOne(
      'doctor_patient_binding',
      { doctor_id: doctorId, patient_openid: openid },
      { status: 'active', channel: 'seed', updated_at: Date.now() }
    )
    console.log(`  = 绑定已存在：${patientCode}`)
    return getId(existing)
  }

  // patient_profile 需要 patient_id（业务主键）
  const profile = findOne('patient_profile', { openid })
  if (!profile) {
    console.log(`  ! 患者档案不存在（openid=${openid}），跳过绑定`)
    return null
  }

  insertOne('doctor_patient_binding', {
    doctor_id: doctorId,
    patient_id: getId(profile),
    patient_openid: openid,
    org_id: orgId,
    status: 'active',
    channel: 'seed',
    bound_at: Date.now(),
    created_at: Date.now(),
    updated_at: Date.now(),
  })
  const created = findOne('doctor_patient_binding', {
    doctor_id: doctorId,
    patient_openid: openid,
  })
  console.log(`  ✓ 绑定已创建：${patientCode} → ${DED.name}`)
  return getId(created)
}

// ---------------------------------------------------------------- 主流程

function main() {
  const org = findOne('organization', { name: '恩颂平台' })
  if (!org) {
    console.error('FAIL：平台机构不存在，先跑 ops seed')
    process.exit(1)
  }
  const orgId = getId(org)
  console.log(`\n平台机构：恩颂平台（${orgId}）`)

  console.log('\nDED 账号')
  const doctorId = ensureDoctor(orgId)

  console.log('\n邀请码')
  ensureInviteCode(orgId)

  console.log('\n患者绑定')
  // 清理历史脏数据（doctor_id 曾被写成 ObjectId 对象）
  const dirty = findOne('doctor_patient_binding', { channel: 'seed' })
  if (dirty && getId(dirty) && typeof dirty.doctor_id === 'object') {
    deleteMany('doctor_patient_binding', { channel: 'seed' })
    console.log('  · 已清理旧绑定（doctor_id 格式错误）')
  }

  const patientOpenids = process.argv.slice(2)
  if (patientOpenids.length === 0) {
    // 未指定则绑定全部已有患者档案
    const res = nosql('patient_profile', 'COMMAND', {
      find: 'patient_profile',
      projection: { openid: 1, user_code: 1 },
      limit: 20,
    })
    const groups = res?.data?.results || []
    groups.forEach((group) => {
      if (!Array.isArray(group)) return
      group.forEach((p) => {
        if (p && p.openid) {
          ensureBinding(doctorId, orgId, p.openid, p.user_code || p.openid.slice(0, 8))
        }
      })
    })
  } else {
    patientOpenids.forEach((openid) => {
      ensureBinding(doctorId, orgId, openid, openid.slice(0, 8))
    })
  }

  console.log('\n完成')
}

main()
