#!/usr/bin/env node
/**
 * 种子数据：第二个 DED 账号（用于越权测试）
 *
 * DED B 不与任何患者绑定 → 访问 DED A 的患者应被 403。
 */

const { execFileSync } = require('child_process')
const crypto = require('crypto')

// 测试凭据：仅供测试云环境使用，可用环境变量覆盖（非生产密钥）
const TEST_PASSWORD = process.env.DRYEYE_TEST_PASSWORD || 'DryEye@2026'


const ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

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

function getId(obj) {
  if (!obj) return null
  const raw = obj._id
  if (!raw) return null
  if (typeof raw === 'string') return raw
  if (raw.$oid) return raw.$oid
  return String(raw)
}

const DOCTOR_B = {
  role: 'doctor',
  phone: '13900000002',
  password: TEST_PASSWORD,
  name: '周医生',
  title: '副主任医师',
  hospital: '恩颂眼科',
}

function main() {
  const org = findOne('organization', { name: '恩颂平台' })
  if (!org) {
    console.error('FAIL：平台机构不存在')
    process.exit(1)
  }
  const orgId = getId(org)

  const existing = findOne('staff_account', { phone: DOCTOR_B.phone })
  const { hash, salt } = hashPassword(DOCTOR_B.password)

  if (existing) {
    nosql('staff_account', 'UPDATE', {
      update: 'staff_account',
      updates: [
        {
          q: { phone: DOCTOR_B.phone },
          u: {
            $set: {
              role: DOCTOR_B.role,
              name: DOCTOR_B.name,
              title: DOCTOR_B.title,
              hospital: DOCTOR_B.hospital,
              org_id: orgId,
              status: 'active',
              password_hash: hash,
              password_salt: salt,
            },
          },
          multi: false,
        },
      ],
    })
    console.log(`  = DED B 已存在：${DOCTOR_B.name}（${getId(existing)}）`)
    return
  }

  nosql('staff_account', 'INSERT', {
    insert: 'staff_account',
    documents: [
      {
        role: DOCTOR_B.role,
        phone: DOCTOR_B.phone,
        password_hash: hash,
        password_salt: salt,
        password_version: 1,
        name: DOCTOR_B.name,
        title: DOCTOR_B.title,
        hospital: DOCTOR_B.hospital,
        org_id: orgId,
        invite_code: null,
        status: 'active',
        last_login_at: null,
        openid: null,
        created_at: Date.now(),
        updated_at: Date.now(),
      },
    ],
  })

  const created = findOne('staff_account', { phone: DOCTOR_B.phone })
  console.log(`  ✓ DED B 已创建：${DOCTOR_B.name}（${getId(created)}）`)
}

main()
