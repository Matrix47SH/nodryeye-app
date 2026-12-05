#!/usr/bin/env node
/**
 * 会话参与者鉴权集成测试（stub wx-server-sdk，不连云）
 *
 * 目的：
 *   verify participants 模型下的越权防护真的生效 ——
 *   终端能访问自己终端的会话，但访问不到同连锁其他网点 / 别人的会话。
 *
 * 做法：
 *   stub 掉 wx-server-sdk 的数据库，构造几个假会话与假员工，
 *   调 _shared/doctor-actions 的 action，验证返回码。
 *
 * 用法：node scripts/test-thread-access.js
 */

const assert = require('assert')
const path = require('path')
const Module = require('module')

/* ---------- stub wx-server-sdk ---------- */

const DB = {
  message_thread: [],
  message: [],
  patient_profile: [],
  staff_account: [],
  terminal: [],
  patient_terminal: [],
  points_account: [],
  points_log: [],
  patient_access_grant: [],
}

const COLLECTIONS = {
  message_thread: 'message_thread',
  message: 'message',
  patient_profile: 'patient_profile',
  staff_account: 'staff_account',
  terminal: 'terminal',
  patient_terminal: 'patient_terminal',
  points_account: 'points_account',
  points_log: 'points_log',
  patient_access_grant: 'patient_access_grant',
}

/**
 * 极简 where 匹配
 *
 * 支持：
 *   - {field: value}            标量字段
 *   - {'a.b': value}            嵌套字段（数组元素也支持 —— MongoDB 语义）
 *   - {field: _.in([...])}      集合包含
 */
function matchWhere(doc, where) {
  return Object.keys(where || {}).every((key) => {
    const expected = where[key]
    return matchPath(doc, key.split('.'), expected)
  })
}

/** 按路径取值并比对 */
function matchPath(node, parts, expected) {
  if (!node) return false
  const head = parts[0]

  // 数组：任一元素命中即命中（MongoDB 语义）
  if (Array.isArray(node)) {
    return node.some((item) => matchPath(item, parts, expected))
  }
  if (typeof node !== 'object') return false

  const value = node[head]
  if (parts.length === 1) {
    if (expected && expected.__in) return expected.__in.includes(value)
    return value === expected
  }
  return matchPath(value, parts.slice(1), expected)
}

function makeCollection(name) {
  return {
    where: (w) => ({
      orderBy: () => ({
        limit: (n) => ({ get: async () => ({ data: DB[name].filter((d) => matchWhere(d, w)).slice(0, n) }) }),
      }),
      limit: (n) => ({ get: async () => ({ data: DB[name].filter((d) => matchWhere(d, w)).slice(0, n) }) }),
    }),
    doc: (id) => ({
      get: async () => {
        const found = DB[name].find((d) => d._id === id)
        return found ? { data: found } : null
      },
      update: async ({ data }) => {
        const found = DB[name].find((d) => d._id === id)
        if (found) Object.assign(found, data)
        return {}
      },
    }),
    // 无 where 的全表查询：orderBy + limit（Admin 监管视图用）
    orderBy: (field) => ({
      limit: (n) => ({
        get: async () => ({
          data: [...DB[name]].sort((a, b) => (b[field] || 0) - (a[field] || 0)).slice(0, n),
        }),
      }),
    }),
    limit: (n) => ({ get: async () => ({ data: DB[name].slice(0, n) }) }),
    add: async ({ data }) => {
      const id = `new_${DB[name].length + 1}`
      DB[name].push({ _id: id, ...data })
      return { _id: id }
    },
  }
}

const stub = {
  init: () => {},
  DYNAMIC_CURRENT_ENV: 'env',
  database: () => ({
    collection: (name) => makeCollection(COLLECTIONS[name] || name),
    command: {
      in: (arr) => ({ __in: arr }),
    },
    runTransaction: async (fn) => fn({ collection: (name) => makeCollection(COLLECTIONS[name] || name) }),
  }),
  getWXContext: () => ({ OPENID: '' }),
  openapi: {
    security: {
      msgSecCheck: async () => ({ riskful: false, result: 0 }),
    },
  },
}

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'wx-server-sdk') return 'wx-server-sdk-stub'
  return origResolve.call(this, request, ...args)
}
require.cache['wx-server-sdk-stub'] = {
  id: 'wx-server-sdk-stub',
  filename: 'wx-server-sdk-stub',
  loaded: true,
  exports: stub,
}

const SHARED = path.resolve(__dirname, '..', 'cloud', 'functions', '_shared')
const { ACTIONS } = require(path.join(SHARED, 'doctor-actions.js'))
const { signToken } = require(path.join(SHARED, 'auth.js'))

let passed = 0
let failed = 0
const failures = []

function check(name, condition, detail) {
  if (condition) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    failures.push(`${name}${detail ? ' — ' + detail : ''}`)
    console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`)
  }
}

/* ---------- 构造测试数据 ---------- */

const STAFF = {
  docA: { _id: 'doc_a', role: 'doctor', status: 'active', openid: 'o_doc_a', name: '林医生', terminal_id: null, org_id: 'org_1' },
  termX: { _id: 'term_x_staff', role: 'terminal', status: 'active', openid: 'o_term_x', name: '何药师', terminal_id: 'term_x', org_id: 'org_9' },
  termY: { _id: 'term_y_staff', role: 'terminal', status: 'active', openid: 'o_term_y', name: '钱药师', terminal_id: 'term_y', org_id: 'org_9' },
  deo: { _id: 'deo_a', role: 'distributor', status: 'active', openid: 'o_deo', name: '周经理', terminal_id: null, org_id: 'org_2' },
  adm: { _id: 'admin_1', role: 'admin', status: 'active', openid: 'o_admin', name: '平台运营', terminal_id: null, org_id: 'org_1' },
}
DB.staff_account = Object.values(STAFF)

DB.patient_profile = [
  { _id: 'pat_1', openid: 'o_p1', user_code: 'A1B2C3', nickname: '张女士' },
  { _id: 'pat_2', openid: 'o_p2', user_code: 'D4E5F6', nickname: '李先生' },
]

DB.terminal = [
  { _id: 'term_x', org_id: 'org_9', name: '康明（中山路店）', status: 'active' },
  { _id: 'term_y', org_id: 'org_9', name: '康明（钱江店）', status: 'active' },
]

DB.patient_terminal = [
  { _id: 'pt_1', patient_id: 'pat_1', terminal_id: 'term_x' },
  { _id: 'pt_2', patient_id: 'pat_2', terminal_id: 'term_x' },
]

DB.message_thread = [
  {
    _id: 'th_doc',
    doctor_id: 'doc_a',
    patient_id: 'pat_1',
    patient_openid: 'o_p1',
    thread_type: 'doctor',
    schema_version: 2,
    participants: [
      { role: 'doctor', id: 'doc_a', type: 'staff', name: '林医生' },
      { role: 'patient', id: 'pat_1', type: 'patient', name: '张女士' },
    ],
    last_message_at: 300,
    last_preview: '医生在吗',
    doctor_unread: 1,
    patient_unread: 0,
  },
  {
    _id: 'th_term_x',
    doctor_id: '',
    terminal_id: 'term_x',
    patient_id: 'pat_2',
    patient_openid: 'o_p2',
    thread_type: 'terminal',
    schema_version: 2,
    participants: [
      { role: 'terminal', id: 'term_x_staff', type: 'staff', name: '何药师', terminal_id: 'term_x', org_id: 'org_9' },
      { role: 'patient', id: 'pat_2', type: 'patient', name: '李先生' },
    ],
    last_message_at: 200,
    last_preview: '有货吗',
    doctor_unread: 1,
    patient_unread: 0,
  },
  {
    _id: 'th_term_y',
    doctor_id: '',
    terminal_id: 'term_y',
    patient_id: 'pat_1',
    patient_openid: 'o_p1',
    thread_type: 'terminal',
    schema_version: 2,
    participants: [
      { role: 'terminal', id: 'term_y_staff', type: 'staff', name: '钱药师', terminal_id: 'term_y', org_id: 'org_9' },
      { role: 'patient', id: 'pat_1', type: 'patient', name: '张女士' },
    ],
    last_message_at: 100,
    last_preview: '另一家店',
    doctor_unread: 1,
    patient_unread: 0,
  },
  {
    _id: 'th_deo',
    doctor_id: '',
    distributor_id: 'deo_a',
    patient_id: 'pat_1',
    patient_openid: 'o_p1',
    thread_type: 'distributor',
    schema_version: 2,
    participants: [
      { role: 'distributor', id: 'deo_a', type: 'staff', name: '周经理', org_id: 'org_2' },
      { role: 'patient', id: 'pat_1', type: 'patient', name: '张女士' },
    ],
    last_message_at: 50,
    last_preview: '您用得怎么样',
    doctor_unread: 0,
    patient_unread: 0,
  },
]

DB.message = [
  { _id: 'm1', thread_id: 'th_doc', from_role: 'patient', from_id: 'o_p1', from_id_type: 'openid', content: '医生在吗', cost_points: 10, created_at: 300 },
]

DB.points_account = [{ _id: 'pa_1', _openid: 'o_p1', role: 'patient', balance: 100, today_points: 0, today_date: '', version: 1 }]

// 沟通授权：默认一条已批准的 communication 授权（有效期远未到期）
// 测试 [5] 会先验证「有授权可读可回」，再撤销验证「撤销后立即失效」。
DB.patient_access_grant = [
  {
    _id: 'grant_1',
    patient_id: 'pat_1',
    applicant_id: 'deo_a',
    applicant_role: 'distributor',
    status: 'approved',
    granted_ranges: ['communication'],
    duration_days: 365,
    requested_at: Date.now() - 1000,
    expires_at: Date.now() + 365 * 24 * 3600 * 1000,
  },
]

/* ---------- token 辅助 ---------- */

/**
 * 造一个登录 token
 *
 * @param {string} key STAFF 里的键（如 'docA'）
 */
function tokenFor(key) {
  const staff = STAFF[key]
  return `Bearer ${signToken({ sid: staff._id, role: staff.role, pv: 1 })}`
}

/* ------------------------------------------------------------------ */

async function main() {
  console.log('\n=== 会话参与者鉴权集成测试 ===\n')

  console.log('[1] 医生视角')
  {
    const res = await ACTIONS.listThreads({ headers: { Authorization: tokenFor('docA') } }, {})
    const ids = (res.threads || []).map((t) => t.id).sort()
    check('医生只看到自己参与的会话', JSON.stringify(ids) === '["th_doc"]', JSON.stringify(ids))
    const t = res.threads[0]
    check('返回 counterpartyRole', t.counterpartyRole === 'patient', t.counterpartyRole)
    check('返回 counterpartyName', t.counterpartyName === '张女士', t.counterpartyName)
    check('返回 threadType', t.threadType === 'doctor', t.threadType)
  }

  {
    const res = await ACTIONS.getMessages({ headers: { Authorization: tokenFor('docA') } }, { threadId: 'th_doc' })
    check('医生能读自己的会话', Array.isArray(res.messages) && res.messages.length === 1)
    check('返回 myRole=doctor', res.myRole === 'doctor', res.myRole)
  }

  {
    let status = 0
    try {
      await ACTIONS.getMessages({ headers: { Authorization: tokenFor('docA') } }, { threadId: 'th_term_x' })
    } catch (err) {
      status = err.statusCode
    }
    check('医生读终端会话 → 403', status === 403, `实际 ${status}`)
  }

  console.log('\n[2] 终端视角（需求 3）')
  {
    const res = await ACTIONS.listThreads({ headers: { Authorization: tokenFor('termX') } }, {})
    const ids = (res.threads || []).map((t) => t.id)
    check('终端只看到本终端会话', JSON.stringify(ids) === '["th_term_x"]', JSON.stringify(ids))
    check('终端会话返回 threadType=terminal', res.threads[0].threadType === 'terminal', res.threads[0].threadType)
  }

  {
    const res = await ACTIONS.getMessages({ headers: { Authorization: tokenFor('termX') } }, { threadId: 'th_term_x' })
    check('终端能读本终端会话', Array.isArray(res.messages))
    check('返回 myRole=terminal', res.myRole === 'terminal', res.myRole)
  }

  {
    let status = 0
    try {
      await ACTIONS.getMessages({ headers: { Authorization: tokenFor('termX') } }, { threadId: 'th_term_y' })
    } catch (err) {
      status = err.statusCode
    }
    check('终端读同连锁其他网点会话 → 403', status === 403, `实际 ${status}`)
  }

  {
    let status = 0
    try {
      await ACTIONS.getMessages({ headers: { Authorization: tokenFor('termX') } }, { threadId: 'th_doc' })
    } catch (err) {
      status = err.statusCode
    }
    check('终端读医生会话 → 403', status === 403, `实际 ${status}`)
  }

  console.log('\n[3] 终端回复不计费')
  {
    const before = DB.message_thread.find((t) => t._id === 'th_term_x')
    const pendingBefore = before.pending_amount || 0
    const res = await ACTIONS.replyMessage(
      { headers: { Authorization: tokenFor('termX') } },
      { threadId: 'th_term_x', content: '有货，明天给您留两盒' }
    )
    check('终端回复 costPoints=0', res.costPoints === 0, String(res.costPoints))
    check('终端回复不累加 pending_amount', res.pendingAmount === pendingBefore, `${pendingBefore} → ${res.pendingAmount}`)
    const msg = DB.message.find((m) => m.thread_id === 'th_term_x' && m.content.includes('有货'))
    check('终端消息 from_role=terminal', msg && msg.from_role === 'terminal', msg && msg.from_role)
    check('终端消息 from_id_type=staff', msg && msg.from_id_type === 'staff', msg && msg.from_id_type)
  }

  console.log('\n[4] 医生回复计费')
  {
    const res = await ACTIONS.replyMessage(
      { headers: { Authorization: tokenFor('docA') } },
      { threadId: 'th_doc', content: '在的，请描述症状' }
    )
    check('医生回复 costPoints=5', res.costPoints === 5, String(res.costPoints))
    check('医生回复累加 pending_amount', res.pendingAmount === 5, String(res.pendingAmount))
    const msg = DB.message.find((m) => m.thread_id === 'th_doc' && m.content.includes('在的'))
    check('医生消息 from_id_type=staff', msg && msg.from_id_type === 'staff', msg && msg.from_id_type)
  }

  console.log('\n[5] 经销商视角')
  {
    const res = await ACTIONS.listThreads({ headers: { Authorization: tokenFor('deo') } }, {})
    check('经销商看不到医生 / 终端会话', (res.threads || []).every((t) => t.id === 'th_deo'), JSON.stringify((res.threads || []).map((t) => t.id)))

    let status = 0
    try {
      await ACTIONS.getMessages({ headers: { Authorization: tokenFor('deo') } }, { threadId: 'th_doc' })
    } catch (err) {
      status = err.statusCode
    }
    check('经销商读医生会话 → 403', status === 403, `实际 ${status}`)
  }

  console.log('\n[6] 经销商沟通授权（需求 11）')
  {
    const res = await ACTIONS.getMessages({ headers: { Authorization: tokenFor('deo') } }, { threadId: 'th_deo' })
    check('有 communication 授权时可读经销商会话', Array.isArray(res.messages), JSON.stringify(res.messages))
  }

  {
    const res = await ACTIONS.replyMessage(
      { headers: { Authorization: tokenFor('deo') } },
      { threadId: 'th_deo', content: '本周用得怎么样' }
    )
    check('有 communication 授权时可回复', !!res.threadId, res.threadId)
    check('经销商回复 costPoints=0', res.costPoints === 0, String(res.costPoints))
  }

  {
    // 患者撤销沟通授权
    const grant = DB.patient_access_grant.find((g) => g._id === 'grant_1')
    grant.status = 'revoked'

    // fail() 是返回值不是抛错，这里直接看返回体的 message
    const res = await ACTIONS.getMessages({ headers: { Authorization: tokenFor('deo') } }, { threadId: 'th_deo' })
    check('撤销授权后经销商不可读会话', res.ok === false && /撤销/.test(res.message || ''), JSON.stringify(res))

    const rep = await ACTIONS.replyMessage({ headers: { Authorization: tokenFor('deo') } }, { threadId: 'th_deo', content: '还能回复吗' })
    check('撤销授权后经销商不可回复', rep.ok === false && /撤销/.test(rep.message || ''), JSON.stringify(rep))

    // 恢复授权，避免影响后续用例
    grant.status = 'approved'
  }

  {
    // 授权到期（expires_at 已过）→ 读时惰性过期 → 同样不可用
    const grant = DB.patient_access_grant.find((g) => g._id === 'grant_1')
    grant.expires_at = Date.now() - 1000

    const res = await ACTIONS.getMessages({ headers: { Authorization: tokenFor('deo') } }, { threadId: 'th_deo' })
    check('授权到期后经销商不可读会话', res.ok === false && /撤销/.test(res.message || ''), JSON.stringify(res))
    check('到期后授权状态置为 expired', grant.status === 'expired', grant.status)

    grant.status = 'approved'
    grant.expires_at = Date.now() + 365 * 24 * 3600 * 1000
  }

  console.log('\n[7] 未登录')
  {
    let status = 0
    try {
      await ACTIONS.listThreads({}, {})
    } catch (err) {
      status = err.statusCode
    }
    check('无 token → 401', status === 401, `实际 ${status}`)
  }

  console.log('\n[8] 终端会话创建（startTerminalThread）')
  {
    const res = await ACTIONS.startTerminalThread(
      { headers: { Authorization: tokenFor('termX') } },
      { patientId: 'pat_1' }
    )
    check('终端建会话成功', !!res.threadId, res.threadId)
    check('返回 terminalId', res.terminalId === 'term_x', res.terminalId)

    const created = DB.message_thread.find((t) => t._id === res.threadId)
    check('新会话 thread_type=terminal', created.thread_type === 'terminal', created.thread_type)
    check('新会话 participants 含终端员工', created.participants[0].id === 'term_x_staff', created.participants[0].id)
    check('新会话 participants 含患者', created.participants[1].id === 'pat_1', created.participants[1].id)
    check('新会话 schema_version=2', created.schema_version === 2, String(created.schema_version))
    check('新会话 doctor_id 为空串', created.doctor_id === '', created.doctor_id)

    const res2 = await ACTIONS.startTerminalThread(
      { headers: { Authorization: tokenFor('termX') } },
      { patientId: 'pat_1' }
    )
    check('重复调用幂等（复用同一条会话）', res2.threadId === res.threadId && res2.created === false, `${res2.threadId} / created=${res2.created}`)
  }

  console.log('\n[9] Admin 监管视角（全量会话监管）')
  {
    const res = await ACTIONS.listThreads({ headers: { Authorization: tokenFor('adm') } }, {})
    const ids = (res.threads || []).map((t) => t.id)
    check('admin 看到全量会话', ids.length === DB.message_thread.length, `${ids.length} / ${DB.message_thread.length}`)
    const types = new Set((res.threads || []).map((t) => t.threadType))
    check(
      'admin 会话覆盖三种类型',
      ['doctor', 'terminal', 'distributor'].every((ty) => types.has(ty)),
      JSON.stringify([...types])
    )
    const times = (res.threads || []).map((t) => t.lastMessageAt || 0)
    check(
      'admin 会话按时间倒序',
      times.every((v, i) => i === 0 || times[i - 1] >= v),
      JSON.stringify(times)
    )
  }

  {
    const res = await ACTIONS.getMessages({ headers: { Authorization: tokenFor('adm') } }, { threadId: 'th_term_y' })
    check('admin 能读任意终端会话', Array.isArray(res.messages), JSON.stringify(res))
    check('监管视图 myRole=doctor（代回复记为 doctor）', res.myRole === 'doctor', res.myRole)
    const t = DB.message_thread.find((x) => x._id === 'th_term_y')
    check('admin 浏览不清服务方未读', t.doctor_unread === 1, String(t.doctor_unread))
  }

  {
    const res = await ACTIONS.replyMessage(
      { headers: { Authorization: tokenFor('adm') } },
      { threadId: 'th_term_y', content: '平台客服已跟进处理' }
    )
    check('admin 代回复成功', !!res.threadId, JSON.stringify(res))
    const msg = DB.message.find((m) => m.thread_id === 'th_term_y' && m.content.includes('平台客服'))
    check('admin 代回复 from_role=doctor', msg && msg.from_role === 'doctor', msg && msg.from_role)
    const t = DB.message_thread.find((x) => x._id === 'th_term_y')
    check('admin 回复后清服务方未读', t.doctor_unread === 0, String(t.doctor_unread))
  }

  console.log('\n========================================')
  console.log(`通过 ${passed} / 失败 ${failed}`)
  if (failures.length) {
    console.log('\n失败项：')
    failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
  }
  console.log('========================================\n')
  process.exit(failed ? 1 : 0)
}

main().catch((err) => {
  console.error('测试异常:', err && err.stack ? err.stack : err)
  process.exit(1)
})
