/**
 * 一次性脚本：给 doctor 云函数插入消息相关 action
 *
 * 新增：listThreads / getMessages / replyMessage / resolveThread
 * 规则：
 *   - DED 回复扣患者 5 分（type=message_reply），从患者额度扣
 *   - 患者点「已解决」→ 5 分从患者账户划入 DED 账户（type=doctor_income）
 */

const fs = require('fs')
const path = require('path')

const FILE = path.join(__dirname, '..', 'cloud', 'functions', 'doctor', 'index.js')
let src = fs.readFileSync(FILE, 'utf-8')

if (src.includes('async function replyMessage')) {
  console.log('skip：已存在 replyMessage')
  process.exit(0)
}

const NEW_FUNCTIONS = `
/**
 * 会话列表（医生视角）
 */
async function listThreads(event, payload) {
  const actor = await requireDoctor(event)

  const res = await db.collection('message_thread')
    .where({ doctor_id: actor.sid })
    .orderBy('last_message_at', 'desc')
    .limit(100)
    .get()

  const threads = res.data || []
  if (threads.length === 0) return { threads: [] }

  // 关联患者信息
  const patientIds = threads.map((t) => t.patient_id)
  const profileRes = await db.collection('patient_profile')
    .where({ _id: _.in(patientIds) })
    .limit(200)
    .get()
  const profileMap = new Map((profileRes.data || []).map((p) => [p._id, p]))

  return {
    threads: threads.map((t) => {
      const profile = profileMap.get(t.patient_id) || {}
      return {
        id: t._id,
        patientId: t.patient_id,
        userCode: profile.user_code || '',
        nickname: profile.nickname || '',
        lastPreview: t.last_preview || '',
        lastMessageAt: t.last_message_at,
        unread: t.doctor_unread || 0,
        needsHuman: !!t.needs_human,
        agentUsed: !!t.agent_used,
        resolved: t.resolved === true,
      }
    }),
  }
}

/**
 * 会话详情（医生视角）
 *
 * 越权：会话的 doctor_id 必须等于当前医生。
 */
async function getMessages(event, payload) {
  const actor = await requireDoctor(event)
  const threadId = String(payload.threadId || '')
  if (!threadId) return fail('缺少会话标识')

  const threadRes = await db.collection('message_thread').doc(threadId).get().catch(() => null)
  const thread = threadRes && threadRes.data
  if (!thread) return fail('会话不存在')
  if (thread.doctor_id !== actor.sid) {
    const err = new Error('无权访问该会话')
    err.statusCode = 403
    throw err
  }

  const res = await db.collection('message')
    .where({ thread_id: threadId })
    .orderBy('created_at', 'asc')
    .limit(200)
    .get()

  // 标记医生侧已读
  if ((thread.doctor_unread || 0) > 0) {
    await db.collection('message_thread').doc(threadId).update({
      data: { doctor_unread: 0 },
    })
  }

  const profileRes = await db.collection('patient_profile')
    .doc(thread.patient_id)
    .get()
    .catch(() => null)
  const profile = (profileRes && profileRes.data) || {}

  return {
    threadId,
    patientId: thread.patient_id,
    userCode: profile.user_code || '',
    nickname: profile.nickname || '',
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
 * 医生回复（扣患者 5 分）
 *
 * 积分从患者额度扣：患者账户余额不足时回复失败。
 * 这是产品的商业闭环设计：DED 回复是有偿服务。
 */
async function replyMessage(event, payload) {
  const actor = await requireDoctor(event)
  const threadId = String(payload.threadId || '')
  const content = String(payload.content || '').trim().slice(0, 500)

  if (!threadId) return fail('缺少会话标识')
  if (!content) return fail('回复内容不能为空')

  const threadRes = await db.collection('message_thread').doc(threadId).get().catch(() => null)
  const thread = threadRes && threadRes.data
  if (!thread) return fail('会话不存在')
  if (thread.doctor_id !== actor.sid) {
    const err = new Error('无权回复该会话')
    err.statusCode = 403
    throw err
  }
  if (thread.resolved === true) {
    return fail('该咨询已标记为已解决，无法继续回复')
  }

  // 扣患者 5 分（患者账户）
  const cost = POINTS.MESSAGE_REPLY
  const consumeRes = await points.consume({
    openid: thread.patient_openid,
    type: points.POINT_TYPES.MESSAGE_REPLY,
    points: cost,
    refId: threadId,
    note: 'DED 回复咨询',
  })

  const now = Date.now()

  await db.collection('message').add({
    data: {
      thread_id: threadId,
      from_role: 'doctor',
      from_id: actor.sid,
      content,
      cost_points: cost,
      created_at: now,
    },
  })

  await db.collection('message_thread').doc(threadId).update({
    data: {
      last_message_at: now,
      last_preview: content.slice(0, 50),
      patient_unread: (thread.patient_unread || 0) + 1,
      // DED 已回复，不再需要人工
      needs_human: false,
    },
  })

  return { threadId, costPoints: cost, patientBalance: consumeRes.balance }
}

/**
 * 患者标记「已解决」→ 积分划拨给医生
 *
 * 划拨金额 = 该会话中 DED 回复累计消耗（cost_points 之和）。
 * 从患者账户转到医生账户，双方各写一条流水。
 */
async function resolveThread(event, payload) {
  const actor = await requireDoctor(event)
  const threadId = String(payload.threadId || '')
  if (!threadId) return fail('缺少会话标识')

  const threadRes = await db.collection('message_thread').doc(threadId).get().catch(() => null)
  const thread = threadRes && threadRes.data
  if (!thread) return fail('会话不存在')
  if (thread.doctor_id !== actor.sid) {
    const err = new Error('无权操作该会话')
    err.statusCode = 403
    throw err
  }
  if (thread.resolved === true) {
    return fail('该咨询已标记为已解决')
  }

  // 统计 DED 回复累计消耗
  const msgRes = await db.collection('message')
    .where({ thread_id: threadId, from_role: 'doctor' })
    .limit(200)
    .get()
  const amount = (msgRes.data || []).reduce((sum, m) => sum + (m.cost_points || 0), 0)

  if (amount <= 0) {
    // 没有需要划拨的积分，但会话仍标记为已解决
    await db.collection('message_thread').doc(threadId).update({
      data: { resolved: true, resolved_at: Date.now() },
    })
    return { threadId, amount: 0, resolved: true }
  }

  // 划拨：患者账户 → 医生账户
  const doctorRes = await db.collection('staff_account').doc(actor.sid).get().catch(() => null)
  const doctor = doctorRes && doctorRes.data
  if (!doctor || !doctor.openid) {
    // 医生尚未绑定小程序 openid → 无积分账户可入账
    return fail('账号尚未绑定小程序，暂无法划拨积分')
  }

  await points.transfer({
    fromOpenid: thread.patient_openid,
    toOpenid: doctor.openid,
    points: amount,
    refId: threadId,
    note: '咨询已解决，积分划拨',
  })

  await db.collection('message_thread').doc(threadId).update({
    data: { resolved: true, resolved_at: Date.now(), resolved_amount: amount },
  })

  const doctorBalance = await points.getBalance(doctor.openid, 'doctor')

  return { threadId, amount, resolved: true, doctorBalance: doctorBalance.balance }
}
`

const ANCHOR = `/** action 路由表 */
const ACTIONS = {
  login,
  register,
  getMe,
  getDashboard,
  listPatients,
  getPatientDetail,
}`

const NEW_ROUTE = `/** action 路由表 */
const ACTIONS = {
  login,
  register,
  getMe,
  getDashboard,
  listPatients,
  getPatientDetail,
  listThreads,
  getMessages,
  replyMessage,
  resolveThread,
}`

if (!src.includes(ANCHOR)) {
  console.error('FAIL：找不到 ACTIONS 锚点')
  process.exit(1)
}

src = src.replace(ANCHOR, NEW_FUNCTIONS.trimStart() + '\n' + NEW_ROUTE)

fs.writeFileSync(FILE, src, 'utf-8')
console.log('ok：已插入 listThreads / getMessages / replyMessage / resolveThread')
