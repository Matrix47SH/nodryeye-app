/**
 * 共享层：医生端业务 action 实现
 *
 * 为什么要抽到共享层：
 *   doctor 云函数（小程序 callFunction）与 api 云函数（网页 HTTP）共用同一份实现，
 *   避免两条链路逻辑漂移 —— 同一个「患者详情」在两端算出不同结果是最难查的 bug。
 *
 * 约定：
 *   - action 全部是 (event, payload) => Promise<{ok, data} | {ok:false, message}>
 *   - 身份只从 event 解析（resolveActor 读 Bearer token），绝不接受客户端传入的 doctor_id
 *   - 越权防护走 assertPatientInScope
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const _ = db.command

const { fail, today, formatDate, daysAgo } = require('./db')
const { resolveActor, signToken, verifyToken, hashPassword, verifyPassword, requireStaff, requireAdmin, requireRole, ROLES, TTL } = require('./auth')
const { assertPatientInScope, listDoctorPatientIds } = require('./scope')
const security = require('./security')
const points = require('./points')
const { aggregateCells, computeStats, toDateStr } = require('./heatmap')

/** 积分规则（与 patient 云函数、src/utils/constants.ts 三处同步） */
const POINTS = {
  MESSAGE_REPLY: 5,
}

/** 9 项症状标签 */
const SYMPTOM_LABELS = {
  dry: '干', gritty: '涩', foreign: '异物感', itchy: '痒',
  burning: '灼烧', stinging: '刺痛', pain: '疼痛', red: '红', swollen: '肿',
}

/**
 * 取得当前医生身份
 *
 * 员工走 Bearer token，患者身份（OPENID）不允许进入医生端。
 */
async function requireDoctor(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  if (!actor || actor.type !== 'staff') {
    const err = new Error('未登录或登录已过期')
    err.statusCode = 401
    throw err
  }
  if (actor.role !== ROLES.DOCTOR && actor.role !== ROLES.ADMIN) {
    const err = new Error('无权访问医生端功能')
    err.statusCode = 403
    throw err
  }
  return actor
}

/**
 * 连锁总部判定（terminal 角色的层级分流）
 *
 * terminal 角色两层：
 *   - terminal_id 有值 = 单个网点账号，只看本店
 *   - terminal_id 为空、org_id 有值 = 连锁总部，看旗下全部网点（terminal.org_id = actor.orgId）
 */
function isChainHQ(actor) {
  return !!actor && !actor.terminalId && !!actor.orgId
}

/**
 * 把患者 ID 批量解析为 openid
 *
 * 关键约定：
 *   - 医生侧的关联关系（doctor_patient_binding / care_plan / message_thread）用 patient_id，
 *     也就是 patient_profile._id。
 *   - 患者侧的记录集合（symptom_record / intervention_record / day_status）用 _openid。
 *   两者是不同标识，查记录前必须先做一次转换，否则医生端永远查不到患者数据。
 *
 * @param {string[]} patientIds
 * @returns {Promise<Map<string, string>>} patientId → openid
 */
async function resolvePatientOpenids(patientIds) {
  const map = new Map()
  if (!patientIds || patientIds.length === 0) return map

  const res = await db.collection('patient_profile')
    .where({ _id: _.in(patientIds) })
    .limit(500)
    .get()

  ;(res.data || []).forEach((p) => {
    if (p.openid) map.set(p._id, p.openid)
  })
  return map
}

/**
 * 登录：手机号 + 密码
 */
async function login(event, payload) {
  const phone = String(payload.phone || '').trim()
  const password = String(payload.password || '')

  if (!phone) return fail('请输入手机号')
  if (!password) return fail('请输入密码')

  const res = await db.collection('staff_account').where({ phone }).limit(1).get()
  const staff = res.data && res.data[0]

  // 手机号不存在与密码错误返回同一提示，避免账号枚举
  if (!staff || !verifyPassword(password, staff.password_hash, staff.password_salt)) {
    return fail('手机号或密码不正确')
  }
  if (staff.status !== 'active') {
    return fail('账号已停用，请联系管理员')
  }

  const token = signToken({
    sid: staff._id,
    role: staff.role,
    pv: staff.password_version || 1,
    ttl: TTL.mini,
  })

  // 记录登录时间
  await db.collection('staff_account').doc(staff._id).update({
    data: { last_login_at: Date.now() },
  })

  return {
    token,
    role: staff.role,
    name: staff.name,
    title: staff.title || '',
    hospital: staff.hospital || '',
    orgId: staff.org_id || null,
  }
}

/**
 * 注册：手机号 + 密码 + 邀请码
 *
 * 邀请码决定 org_id 与 role（doctor / distributor）。
 */
async function register(event, payload) {
  const phone = String(payload.phone || '').trim()
  const password = String(payload.password || '')
  const name = String(payload.name || '').trim()
  const inviteCode = String(payload.inviteCode || '').trim().toUpperCase()

  if (!/^1\d{10}$/.test(phone)) return fail('手机号格式不正确')
  if (password.length < 8) return fail('密码至少 8 位')
  if (!name) return fail('请填写姓名')
  if (!inviteCode) return fail('请输入邀请码')

  // 邀请码校验
  const inviteRes = await db.collection('invite_code').where({ code: inviteCode }).limit(1).get()
  const invite = inviteRes.data && inviteRes.data[0]
  if (!invite) return fail('邀请码无效')
  if (invite.status !== 'active') return fail('邀请码已失效')
  if (invite.expires_at && invite.expires_at < Date.now()) return fail('邀请码已过期')
  if ((invite.used_count || 0) >= (invite.max_uses || 1)) return fail('邀请码使用次数已达上限')

  // 手机号唯一
  const existRes = await db.collection('staff_account').where({ phone }).limit(1).get()
  if (existRes.data && existRes.data.length > 0) {
    return fail('该手机号已注册')
  }

  const { hash, salt } = hashPassword(password)
  const now = Date.now()

  // 负责区域（经销商场景；未设置则视为不限区域）
  const province = String(payload.province || '').trim().slice(0, 20) || null
  const city = String(payload.city || '').trim().slice(0, 20) || null

  const addRes = await db.collection('staff_account').add({
    data: {
      role: invite.role || ROLES.DOCTOR,
      phone,
      password_hash: hash,
      password_salt: salt,
      password_version: 1,
      name,
      title: '',
      hospital: '',
      org_id: invite.org_id || null,
      // 所属终端（role=terminal 时由邀请码指定，客户端不可自报）
      terminal_id: invite.terminal_id || null,
      province,
      city,
      invite_code: inviteCode,
      status: 'active',
      last_login_at: null,
      openid: null,
      created_at: now,
      updated_at: now,
    },
  })

  // 消费邀请码
  await db.collection('invite_code').doc(invite._id).update({
    data: {
      used_count: (invite.used_count || 0) + 1,
      used_by: addRes._id,
      used_at: now,
      updated_at: now,
    },
  })

  const token = signToken({
    sid: addRes._id,
    role: invite.role || ROLES.DOCTOR,
    pv: 1,
    ttl: TTL.mini,
  })

  return {
    token,
    role: invite.role || ROLES.DOCTOR,
    name,
    title: '',
    hospital: '',
    orgId: invite.org_id || null,
  }
}

/**
 * 我的信息
 *
 * 全体员工（医生/经销商/终端/Admin）共用 —— 网页端登录后每个角色都要拉到自己的资料，
 * 不能走 requireDoctor（那会把经销商/终端 403 掉，登录后页面全挂）。
 */
async function getMe(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireStaff(actor)
  // 注意：doc() 之后不能再接 limit()，否则服务端报错
  const res = await db.collection('staff_account').doc(actor.sid).get().catch(() => null)
  const staff = res && res.data
  if (!staff) return fail('账号不存在')

  return {
    id: staff._id,
    name: staff.name || '',
    title: staff.title || '',
    hospital: staff.hospital || '',
    phone: staff.phone || '',
    role: staff.role,
    orgId: staff.org_id || null,
    // 所属终端（终端角色）与负责区域（经销商按区域过滤数据）
    terminalId: staff.terminal_id || null,
    province: staff.province || '',
    city: staff.city || '',
    // 是否已绑定收款账户（绑定后才能接收结算积分）
    openidBound: !!staff.openid,
  }
}

/**
 * 看板指标
 *
 * DED 看板：待回复消息数 · 我的患者数/近7天活跃数 ·
 * 依从性分布（近7天记录天数 0/1-3/4-7 天人数）· 患者群高发时段 · 消息响应时长中位数
 */
async function getDashboard(event) {
  const actor = await requireDoctor(event)
  const patientIds = await listDoctorPatientIds(actor.sid)

  if (patientIds.length === 0) {
    return {
      pendingMessages: 0,
      patientCount: 0,
      activeCount7d: 0,
      adherence: { zero: 0, low: 0, high: 0 },
      peakSlots: [],
      medianResponseMinutes: 0,
      planCount: 0,
    }
  }

  const todayStr = today()
  const start7 = daysAgo(6)

  // 待回复消息（doctor_unread > 0 的会话）
  const threadRes = await db.collection('message_thread')
    .where({ doctor_id: actor.sid })
    .orderBy('last_message_at', 'desc')
    .limit(200)
    .get()
  const threads = threadRes.data || []
  const pendingMessages = threads.filter((t) => (t.doctor_unread || 0) > 0).length

  // patient_id → openid：记录集合用 _openid 存，必须先转换
  const openidByPatient = await resolvePatientOpenids(patientIds)
  const patientOpenids = Array.from(openidByPatient.values())

  // 近 7 天各患者的记录天数
  const startTs = new Date(`${start7}T00:00:00`).getTime()
  const endTs = new Date(`${todayStr}T23:59:59`).getTime()
  const statusRes = patientOpenids.length
    ? await db.collection('day_status')
        .where({
          _openid: _.in(patientOpenids),
          date: _.gte(start7).and(_.lte(todayStr)),
        })
        .limit(2000)
        .get()
    : { data: [] }

  const daysByOpenid = new Map()
  ;(statusRes.data || []).forEach((r) => {
    if (r.status !== 'has_record' && r.status !== 'no_symptom') return
    if (!daysByOpenid.has(r._openid)) daysByOpenid.set(r._openid, new Set())
    daysByOpenid.get(r._openid).add(r.date)
  })

  let activeCount7d = 0
  let zero = 0
  let low = 0
  let high = 0
  patientIds.forEach((pid) => {
    const openid = openidByPatient.get(pid)
    const days = openid ? daysByOpenid.get(openid) : null
    const n = days ? days.size : 0
    if (n > 0) activeCount7d++
    if (n === 0) zero++
    else if (n <= 3) low++
    else high++
  })

  // 患者群高发时段（近 30 天症状记录）
  const start30 = daysAgo(29)
  const start30Ts = new Date(`${start30}T00:00:00`).getTime()
  const symRes = patientOpenids.length
    ? await db.collection('symptom_record')
        .where({
          _openid: _.in(patientOpenids),
          created_at: _.gte(start30Ts).and(_.lte(endTs)),
        })
        .limit(3000)
        .get()
    : { data: [] }

  const slotCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  ;(symRes.data || []).forEach((r) => {
    if (r.slot && slotCounts[r.slot] !== undefined) slotCounts[r.slot]++
  })
  const peakSlots = Object.keys(slotCounts)
    .map((k) => ({ slot: Number(k), count: slotCounts[k] }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)

  // 消息响应时长中位数（医生回复时间 - 患者最后一条消息时间）
  const responseMinutes = []
  for (const t of threads.slice(0, 50)) {
    const msgRes = await db.collection('message')
      .where({ thread_id: t._id })
      .orderBy('created_at', 'asc')
      .limit(100)
      .get()
    const list = msgRes.data || []
    for (let i = 0; i < list.length - 1; i++) {
      if (list[i].from_role === 'patient' && list[i + 1].from_role === 'doctor') {
        const diff = (list[i + 1].created_at - list[i].created_at) / 60000
        if (diff >= 0 && diff < 60 * 24 * 7) responseMinutes.push(diff)
        break
      }
    }
  }
  responseMinutes.sort((a, b) => a - b)
  const medianResponseMinutes = responseMinutes.length
    ? Math.round(responseMinutes[Math.floor(responseMinutes.length / 2)])
    : 0

  // 生效中的方案数
  const planRes = await db.collection('care_plan')
    .where({ doctor_id: actor.sid, status: 'active' })
    .limit(200)
    .get()

  return {
    pendingMessages,
    patientCount: patientIds.length,
    activeCount7d,
    adherence: { zero, low, high },
    peakSlots,
    medianResponseMinutes,
    planCount: (planRes.data || []).length,
  }
}

/**
 * 我的患者列表
 *
 * 每项：绑定码 + 近 7 天记录天数 + 未读消息数 + 是否有生效方案
 */
async function listPatients(event, payload) {
  const actor = await requireDoctor(event)

  const bindingRes = await db.collection('doctor_patient_binding')
    .where({ doctor_id: actor.sid, status: 'active' })
    .limit(500)
    .get()
  const bindings = bindingRes.data || []
  if (bindings.length === 0) return { patients: [] }

  const patientIds = bindings.map((b) => b.patient_id)

  const [profileRes, threadRes, planRes] = await Promise.all([
    db.collection('patient_profile').where({ _id: _.in(patientIds) }).limit(500).get(),
    db.collection('message_thread').where({ doctor_id: actor.sid }).limit(300).get(),
    db.collection('care_plan')
      .where({ doctor_id: actor.sid, patient_id: _.in(patientIds), status: 'active' })
      .limit(500)
      .get(),
  ])

  const profileMap = new Map((profileRes.data || []).map((p) => [p._id, p]))

  // 记录集合用 _openid 存，先把 patient_id 翻译成 openid
  const openidByPatient = new Map()
  profileMap.forEach((p, id) => {
    if (p.openid) openidByPatient.set(id, p.openid)
  })
  const patientOpenids = Array.from(openidByPatient.values())

  const statusRes = patientOpenids.length
    ? await db.collection('day_status')
        .where({
          _openid: _.in(patientOpenids),
          date: _.gte(daysAgo(6)).and(_.lte(today())),
        })
        .limit(3000)
        .get()
    : { data: [] }

  const daysByOpenid = new Map()
  ;(statusRes.data || []).forEach((r) => {
    if (r.status !== 'has_record' && r.status !== 'no_symptom') return
    if (!daysByOpenid.has(r._openid)) daysByOpenid.set(r._openid, new Set())
    daysByOpenid.get(r._openid).add(r.date)
  })

  const unreadByPatient = new Map()
  ;(threadRes.data || []).forEach((t) => {
    if ((t.doctor_unread || 0) > 0) {
      unreadByPatient.set(t.patient_id, (unreadByPatient.get(t.patient_id) || 0) + t.doctor_unread)
    }
  })

  const planPatients = new Set((planRes.data || []).map((p) => p.patient_id))

  return {
    patients: bindings.map((b) => {
      const profile = profileMap.get(b.patient_id) || {}
      const openid = openidByPatient.get(b.patient_id)
      const days = openid ? daysByOpenid.get(openid) : null
      return {
        patientId: b.patient_id,
        userCode: profile.user_code || '',
        nickname: profile.nickname || '',
        boundAt: b.bound_at,
        channel: b.channel,
        recordDays7d: days ? days.size : 0,
        unread: unreadByPatient.get(b.patient_id) || 0,
        hasPlan: planPatients.has(b.patient_id),
      }
    }),
  }
}

/**
 * 患者详情：档案 + 近 N 天热力图 + 记录明细
 */
async function getPatientDetail(event, payload) {
  const actor = await requireDoctor(event)
  const patientId = String(payload.patientId || '')
  if (!patientId) return fail('缺少患者标识')

  // 越权防护：必须与该医生有 active 绑定
  await assertPatientInScope(actor, patientId)

  const range = [7, 30, 90].includes(Number(payload.range)) ? Number(payload.range) : 30
  const todayStr = today()
  const startDate = daysAgo(range)
  const startTs = new Date(`${startDate}T00:00:00`).getTime()
  const endTs = new Date(`${todayStr}T23:59:59`).getTime()

  const [profileRes, planRes] = await Promise.all([
    db.collection('patient_profile').doc(patientId).get().catch(() => null),
    db.collection('care_plan')
      .where({ patient_id: patientId })
      .orderBy('start_date', 'desc')
      .limit(20)
      .get(),
  ])

  // 记录集合用 _openid 存，患者档案用 _id —— 必须先翻译
  const profile = (profileRes && profileRes.data) || {}
  const openid = profile.openid || ''
  if (!openid) {
    return {
      patientId,
      userCode: profile.user_code || '',
      nickname: profile.nickname || '',
      dates: [],
      cells: [],
      stats: { totalCells: 0, symptomCells: 0, interventionCells: 0, avgPeak: 0, severeDays: 0, recordedDays: 0, totalDays: range },
      records: {},
      plans: planRes.data || [],
    }
  }

  const [symRes, intRes, statusRes] = await Promise.all([
    db.collection('symptom_record')
      .where({ _openid: openid, created_at: _.gte(startTs).and(_.lte(endTs)) })
      .orderBy('created_at', 'desc')
      .limit(500)
      .get(),
    db.collection('intervention_record')
      .where({ _openid: openid, created_at: _.gte(startTs).and(_.lte(endTs)) })
      .orderBy('created_at', 'desc')
      .limit(500)
      .get(),
    db.collection('day_status')
      .where({ _openid: openid, date: _.gte(startDate).and(_.lte(todayStr)) })
      .limit(200)
      .get(),
  ])

  const dates = []
  for (let i = range - 1; i >= 0; i--) {
    dates.push(formatDate(new Date(Date.now() - i * 86400000)))
  }

  const cells = aggregateCells({
    dates,
    symptoms: symRes.data || [],
    interventions: intRes.data || [],
    dayStatuses: statusRes.data || [],
  })
  const stats = computeStats(cells, dates)

  // 每日记录明细
  const symByDate = new Map()
  ;(symRes.data || []).forEach((r) => {
    const d = toDateStr(r.created_at)
    if (!d) return
    if (!symByDate.has(d)) symByDate.set(d, [])
    symByDate.get(d).push(r)
  })
  const intByDate = new Map()
  ;(intRes.data || []).forEach((r) => {
    const d = toDateStr(r.created_at)
    if (!d) return
    if (!intByDate.has(d)) intByDate.set(d, [])
    intByDate.get(d).push(r)
  })

  const records = {}
  dates.forEach((date) => {
    const list = []
    ;(symByDate.get(date) || []).forEach((r) => {
      list.push({
        time: formatTimeOfDay(r.created_at),
        slot: r.slot,
        symptoms: (r.symptoms || []).map((s) => `${s.label} ${s.severity}`).join('、'),
        source: r.source,
        recordId: r._id || '',
        collection: 'symptom',
      })
    })
    ;(intByDate.get(date) || []).forEach((r) => {
      list.push({
        time: formatTimeOfDay(r.created_at),
        slot: r.slot,
        interventions: `${r.item_name}${r.count > 1 ? ` ×${r.count}` : ''}`,
        source: r.source,
        recordId: r._id || '',
        collection: 'intervention',
      })
    })
    records[date] = list
  })

  return {
    patientId,
    userCode: profile.user_code || '',
    nickname: profile.nickname || '',
    dates,
    cells,
    stats,
    records,
    plans: planRes.data || [],
  }
}

/**
 * 格式化时间戳为 HH:mm
 */
function formatTimeOfDay(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  const h = String(d.getHours()).padStart(2, '0')
  const m = String(d.getMinutes()).padStart(2, '0')
  return `${h}:${m}`
}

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
        // 结算状态：待患者确认 / 已结算 / 已拒绝
        settlementStatus: t.settlement_status || (t.resolved ? 'settled' : 'none'),
        pendingAmount: t.pending_amount || 0,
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
    // 结算状态：待患者确认 / 已结算 / 已拒绝 / 无
    settlementStatus: thread.settlement_status || (thread.resolved ? 'settled' : 'none'),
    pendingAmount: thread.pending_amount || 0,
    resolvedAmount: thread.resolved_amount || 0,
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
 * 医生回复（产生一笔待结算的护理服务费）
 *
 * 资金模型（两段式结算，避免患者被重复扣费）：
 *   1. DED 回复 → 记入「托管款」pendingAmount，暂不动患者余额
 *   2. 患者点「已解决」→ 从患者余额真正扣款，划入 DED 账户
 *
 * 早期实现是「回复时直接扣患者 5 分 + 划拨时再扣 5 分」，
 * 患者实际付了两遍，且「已解决」由医生点 —— 等于医生给自己发钱。
 * 现在回归方案文档的约定：结算权在患者。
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

  // 内容安全审核（医生回复也是 UGC，必须过审）
  const sec = await security.checkText(content, {
    scene: security.SCENES.CHAT,
    openid: thread.patient_openid,
  })
  if (!sec.ok) {
    return fail(sec.message)
  }

  const cost = POINTS.MESSAGE_REPLY
  const now = Date.now()

  // 校验患者余额：余额不足时不允许 DED 继续回复（避免做完服务收不到钱）
  const patientBalance = await points.getBalance(thread.patient_openid, 'patient')
  if (patientBalance.balance < cost) {
    return fail('患者积分余额不足，无法回复')
  }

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

  // 累计待结算金额
  const pendingAmount = (thread.pending_amount || 0) + cost

  await db.collection('message_thread').doc(threadId).update({
    data: {
      last_message_at: now,
      last_preview: content.slice(0, 50),
      patient_unread: (thread.patient_unread || 0) + 1,
      // DED 已回复，不再需要人工
      needs_human: false,
      // 医生已回复 → Agent 不再自动回复该会话
      doctor_replied: true,
      // 待结算金额（患者确认后才会真正扣款）
      pending_amount: pendingAmount,
      // 提示患者确认结算
      awaiting_settlement: true,
    },
  })

  return {
    threadId,
    costPoints: cost,
    pendingAmount,
    patientBalance: patientBalance.balance,
  }
}

/**
 * 医生提交结算（等患者确认）
 *
 * 医生不能自己划拨 —— 结算必须由患者确认。
 * 这里只做「标记待确认」，真正的扣款与划拨在 patient.confirmSettlement。
 */
async function requestSettlement(event, payload) {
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
    return fail('该咨询已结算')
  }

  const amount = thread.pending_amount || 0
  if (amount <= 0) {
    return fail('暂无可结算的金额')
  }

  // 收款账户前提：DED 必须已绑定小程序 openid，否则无处入账
  const doctorRes = await db.collection('staff_account').doc(actor.sid).get().catch(() => null)
  const doctor = doctorRes && doctorRes.data
  if (!doctor || !doctor.openid) {
    return fail('账号尚未绑定小程序，暂无法结算积分')
  }

  await db.collection('message_thread').doc(threadId).update({
    data: {
      settlement_status: 'awaiting_patient',
      settlement_requested_at: Date.now(),
      settlement_amount: amount,
    },
  })

  return { threadId, amount, settlementStatus: 'awaiting_patient' }
}

/**
 * 查询会话结算状态（患者与医生通用）
 */
async function getSettlementStatus(event, payload) {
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

  return {
    threadId,
    pendingAmount: thread.pending_amount || 0,
    settlementStatus: thread.settlement_status || (thread.resolved ? 'settled' : 'none'),
    settlementAmount: thread.resolved_amount || 0,
    resolved: thread.resolved === true,
  }
}

/**
 * DED 输入患者绑定码 → 建立医患关系
 *
 * 绑定码是患者在小程序「我的」页出示的 6 位业务码。
 * 这是双向绑定的主通道：线下/电话沟通后，医生手工录入即可。
 */
async function bindPatient(event, payload) {
  const actor = await requireDoctor(event)
  const userCode = String(payload.userCode || '').trim().toUpperCase()
  if (!userCode) return fail('请输入患者绑定码')
  if (!/^[A-Z0-9]{6}$/.test(userCode)) return fail('绑定码格式不正确')

  const profileRes = await db.collection('patient_profile')
    .where({ user_code: userCode })
    .limit(1)
    .get()
  const profile = profileRes.data && profileRes.data[0]
  if (!profile) return fail('绑定码不存在，请核对后重试')

  // 幂等：已绑定则直接返回
  const existRes = await db.collection('doctor_patient_binding')
    .where({ doctor_id: actor.sid, patient_id: profile._id, status: 'active' })
    .limit(1)
    .get()
  if (existRes.data && existRes.data.length > 0) {
    return {
      bindingId: existRes.data[0]._id,
      userCode,
      created: false,
      message: '该患者已在你的名下',
    }
  }

  const now = Date.now()
  const addRes = await db.collection('doctor_patient_binding').add({
    data: {
      doctor_id: actor.sid,
      patient_id: profile._id,
      patient_openid: profile.openid,
      org_id: actor.orgId || null,
      status: 'active',
      channel: 'doctor_code',
      bound_at: now,
      created_at: now,
      updated_at: now,
    },
  })

  return {
    bindingId: addRes._id,
    userCode,
    created: true,
    message: '绑定成功',
  }
}

/**
 * DED 绑定自己的小程序 openid（收款账户前提）
 *
 * 医生在自己的小程序里登录后调用一次，把 staff_account.openid 与
 * 当前登录用户绑定，之后积分才能划入他的账户。
 */
async function bindOpenid(event) {
  const actor = await requireDoctor(event)
  const cloud = require('wx-server-sdk')
  const { OPENID } = cloud.getWXContext()

  if (!OPENID) return fail('无法获取当前用户标识')

  await db.collection('staff_account').doc(actor.sid).update({
    data: { openid: OPENID, updated_at: Date.now() },
  })

  // 绑定后立刻建立积分账户，划拨时不必临时创建
  await points.ensureAccount(OPENID, 'doctor')

  return { bound: true }
}

/**
 * 我的积分收入（医生端）
 *
 * 未绑定收款账户时返回 0，客户端据此提示去绑定。
 */
async function getMyPoints(event) {
  const actor = await requireDoctor(event)
  if (!actor.openid) {
    return { balance: 0, todayPoints: 0, logs: [], openidBound: false }
  }

  const balance = await points.getBalance(actor.openid, 'doctor')
  const logs = await points.listLogs(actor.openid, 'doctor', { limit: 50 })

  return {
    balance: balance.balance,
    todayPoints: balance.todayPoints,
    logs,
    openidBound: true,
  }
}

/**
 * 开具护理方案
 *
 * items: [{ category, item_name, instruction, freq_per_day, duration_days }]
 * 开方案后写入 care_plan，患者端 getCarePlan 立即可见。
 */
async function createCarePlan(event, payload) {
  const actor = await requireDoctor(event)
  const patientId = String(payload.patientId || '')
  const title = String(payload.title || '').trim().slice(0, 50)
  const items = Array.isArray(payload.items) ? payload.items : []

  if (!patientId) return fail('缺少患者标识')
  if (!title) return fail('请填写方案名称')

  await assertPatientInScope(actor, patientId)

  const normalized = items
    .filter((i) => i && i.item_name)
    .map((i) => ({
      category: ['drug', 'device', 'home', 'self'].includes(i.category) ? i.category : 'self',
      item_name: String(i.item_name).slice(0, 30),
      instruction: String(i.instruction || '').slice(0, 100),
      freq_per_day: Math.max(1, Math.min(10, Number(i.freq_per_day) || 1)),
      duration_days: Math.max(1, Math.min(365, Number(i.duration_days) || 30)),
    }))

  if (normalized.length === 0) return fail('请至少添加一项护理内容')

  const now = Date.now()
  const startDate = today()
  const maxDuration = normalized.reduce((m, i) => Math.max(m, i.duration_days), 30)
  const endDate = formatDate(new Date(Date.now() + maxDuration * 86400000))

  // 同一患者的旧方案置为 ended
  const oldRes = await db.collection('care_plan')
    .where({ patient_id: patientId, status: 'active' })
    .limit(20)
    .get()
  for (const old of oldRes.data || []) {
    await db.collection('care_plan').doc(old._id).update({
      data: { status: 'ended', ended_at: now, updated_at: now },
    })
  }

  const addRes = await db.collection('care_plan').add({
    data: {
      doctor_id: actor.sid,
      patient_id: patientId,
      doctor_name: actor.name || '',
      title,
      items: normalized,
      start_date: startDate,
      end_date: endDate,
      status: 'active',
      created_at: now,
      updated_at: now,
    },
  })

  return { planId: addRes._id, title, items: normalized, startDate, endDate }
}

/**
 * 方案列表（医生视角，可按患者过滤）
 */
async function listCarePlans(event, payload) {
  const actor = await requireDoctor(event)
  const patientId = String(payload.patientId || '')

  const where = { doctor_id: actor.sid }
  if (patientId) where.patient_id = patientId

  const res = await db.collection('care_plan')
    .where(where)
    .orderBy('start_date', 'desc')
    .limit(100)
    .get()

  return { plans: res.data || [] }
}

/**
 * 启用 / 停用方案
 */
async function updateCarePlanStatus(event, payload) {
  const actor = await requireDoctor(event)
  const planId = String(payload.planId || '')
  const status = payload.status === 'active' ? 'active' : 'ended'
  if (!planId) return fail('缺少方案标识')

  const res = await db.collection('care_plan').doc(planId).get().catch(() => null)
  const plan = res && res.data
  if (!plan) return fail('方案不存在')
  if (plan.doctor_id !== actor.sid) {
    const err = new Error('无权操作该方案')
    err.statusCode = 403
    throw err
  }

  await db.collection('care_plan').doc(planId).update({
    data: {
      status,
      updated_at: Date.now(),
      ...(status === 'ended' ? { ended_at: Date.now() } : {}),
    },
  })

  return { planId, status }
}

/* ------------------------------------------------------------------ */
/* Admin 运营管理（概览 / 员工 / 机构）                                    */
/* ------------------------------------------------------------------ */

/** 机构类型字典（pharmacy = 连锁药房总部，枚举值保留不改名） */
const ORG_TYPES = new Set(['platform', 'hospital', 'distributor', 'pharmacy'])

/** 取 Admin 身份，否则抛 401/403 */
async function requireAdminActor(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  return requireAdmin(actor)
}

/**
 * 运营数据概览：各 collection 计数聚合
 */
async function getAdminStats(event) {
  await requireAdminActor(event)

  const start7 = Date.now() - 7 * 24 * 60 * 60 * 1000

  const [patients, staff, orgs, pendingCats, pendingItems, newPatients, newStaff] =
    await Promise.all([
      db.collection('patient_profile').count().catch(() => ({ total: 0 })),
      db.collection('staff_account').count().catch(() => ({ total: 0 })),
      db.collection('organization').count().catch(() => ({ total: 0 })),
      db.collection('categories')
        .where({ source: 'user', status: 'pending' })
        .count()
        .catch(() => ({ total: 0 })),
      db.collection('custom_items')
        .where({ status: 'pending' })
        .count()
        .catch(() => ({ total: 0 })),
      db.collection('patient_profile')
        .where({ created_at: _.gte(start7) })
        .count()
        .catch(() => ({ total: 0 })),
      db.collection('staff_account')
        .where({ created_at: _.gte(start7) })
        .count()
        .catch(() => ({ total: 0 })),
    ])

  return {
    patientCount: patients.total,
    staffCount: staff.total,
    orgCount: orgs.total,
    pendingApprovals: pendingCats.total + pendingItems.total,
    newPatients7d: newPatients.total,
    newStaff7d: newStaff.total,
  }
}

/**
 * 员工列表（分页 + 按角色筛选）
 *
 * payload.role: 'all'（默认）| doctor | distributor | terminal | admin
 */
async function listStaff(event, payload) {
  await requireAdminActor(event)

  const role = String((payload && payload.role) || 'all')
  const page = Math.max(1, parseInt(String((payload && payload.page) || '1'), 10) || 1)
  const pageSize = 50
  const where = role === 'all' ? {} : { role }

  const [listRes, countRes] = await Promise.all([
    db.collection('staff_account')
      .where(where)
      .orderBy('created_at', 'desc')
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .get()
      .catch(() => ({ data: [] })),
    db.collection('staff_account').where(where).count().catch(() => ({ total: 0 })),
  ])

  const rows = listRes.data || []

  // 机构名称批量解析
  const orgIds = [...new Set(rows.map((r) => r.org_id).filter(Boolean))]
  const orgMap = new Map()
  if (orgIds.length > 0) {
    const orgRes = await db.collection('organization')
      .where({ _id: _.in(orgIds) })
      .limit(100)
      .get()
      .catch(() => ({ data: [] }))
    ;(orgRes.data || []).forEach((o) => orgMap.set(o._id, o.name))
  }

  // 所属终端名称批量解析（staff_account.terminal_id → terminal.name）
  const terminalIds = [...new Set(rows.map((r) => r.terminal_id).filter(Boolean))]
  const terminalMap = new Map()
  if (terminalIds.length > 0) {
    const terminalRes = await db.collection('terminal')
      .where({ _id: _.in(terminalIds) })
      .limit(100)
      .get()
      .catch(() => ({ data: [] }))
    ;(terminalRes.data || []).forEach((t) => terminalMap.set(t._id, t.name))
  }

  return {
    staff: rows.map((r) => ({
      id: r._id,
      name: r.name || '',
      phone: r.phone || '',
      role: r.role,
      orgId: r.org_id || null,
      orgName: r.org_id ? orgMap.get(r.org_id) || '' : '',
      // 所属终端（role=terminal）与负责区域（经销商按区域过滤数据）
      terminalId: r.terminal_id || null,
      terminalName: r.terminal_id ? terminalMap.get(r.terminal_id) || '' : '',
      province: r.province || '',
      city: r.city || '',
      status: r.status,
      lastLoginAt: r.last_login_at || null,
      createdAt: r.created_at || null,
    })),
    total: countRes.total,
    page,
    pageSize,
  }
}

/**
 * 启用 / 停用员工账号
 *
 * 停用即刻生效：resolveActor 每次都回查 status，旧 token 立即失效。
 */
async function updateStaffStatus(event, payload) {
  const admin = await requireAdminActor(event)

  const id = String((payload && payload.id) || '')
  const status = String((payload && payload.status) || '')
  if (!id) return fail('缺少账号标识')
  if (status !== 'active' && status !== 'disabled') return fail('状态取值无效')
  if (id === admin.sid && status === 'disabled') return fail('不能停用自己的账号')

  const docRes = await db.collection('staff_account').doc(id).get().catch(() => null)
  if (!(docRes && docRes.data)) return fail('账号不存在')

  await db.collection('staff_account').doc(id).update({
    data: { status, updated_at: Date.now() },
  })

  return { id, status }
}

/**
 * 维护员工的所属终端与负责区域（admin）
 *
 * payload: { id, terminalId, province, city }
 * 字段约定：undefined = 不修改；空字符串 = 清空（终端置 null / 区域置空）。
 * 影响面：terminal_id 供 getTerminalPatients / bindPatientTerminal（终端账号）使用；
 * province/city 是 getMatchingGraph 的经销商区域过滤口径（空 = 不限区域）。
 */
async function updateStaffScope(event, payload) {
  await requireAdminActor(event)

  const id = String((payload && payload.id) || '').trim()
  if (!id) return fail('缺少账号标识')

  const docRes = await db.collection('staff_account').doc(id).get().catch(() => null)
  const doc = docRes && docRes.data
  if (!doc) return fail('账号不存在')

  const data = { updated_at: Date.now() }

  if (payload && payload.terminalId !== undefined) {
    const terminalId = String(payload.terminalId || '').trim()
    if (terminalId) {
      const terminalRes = await db.collection('terminal').doc(terminalId).get().catch(() => null)
      if (!(terminalRes && terminalRes.data)) return fail('所属终端不存在')
    }
    data.terminal_id = terminalId || null
  }
  if (payload && payload.province !== undefined) {
    data.province = String(payload.province || '').trim().slice(0, 20) || null
  }
  if (payload && payload.city !== undefined) {
    data.city = String(payload.city || '').trim().slice(0, 20) || null
  }

  await db.collection('staff_account').doc(id).update({ data })

  return {
    id,
    terminalId: data.terminal_id !== undefined ? data.terminal_id : doc.terminal_id || null,
    province: (data.province !== undefined ? data.province : doc.province) || '',
    city: (data.city !== undefined ? data.city : doc.city) || '',
  }
}

/**
 * 机构列表
 */
async function listOrgs(event) {
  await requireAdminActor(event)

  const res = await db.collection('organization')
    .orderBy('created_at', 'desc')
    .limit(200)
    .get()
    .catch(() => ({ data: [] }))

  return {
    orgs: (res.data || []).map((o) => ({
      id: o._id,
      name: o.name || '',
      type: o.type || '',
      status: o.status || 'active',
      contactPhone: o.contact_phone || '',
      createdAt: o.created_at || null,
    })),
  }
}

/**
 * 新建机构
 */
async function createOrg(event, payload) {
  await requireAdminActor(event)

  const name = String((payload && payload.name) || '').trim()
  const type = String((payload && payload.type) || '')
  const contactPhone = String((payload && payload.contactPhone) || '').trim()

  if (!name) return fail('请填写机构名称')
  if (!ORG_TYPES.has(type)) return fail('机构类型无效')

  const existRes = await db.collection('organization')
    .where({ name })
    .limit(1)
    .get()
    .catch(() => ({ data: [] }))
  if (existRes.data && existRes.data.length > 0) return fail('同名机构已存在')

  const now = Date.now()
  const addRes = await db.collection('organization').add({
    data: {
      name,
      type,
      contact_phone: contactPhone,
      status: 'active',
      created_at: now,
      updated_at: now,
    },
  })

  return { id: addRes._id, name, type, status: 'active', contactPhone, createdAt: now }
}

/* ------------------------------------------------------------------ */
/* 产品管理（admin）                                                     */
/* ------------------------------------------------------------------ */

/**
 * 产品入参归一：兼容 duration_days / durationDays、org_id / orgId 两种写法
 * （字段口径以 src/utils/types.ts Product 为准，HTTP 层两种写法都收）。
 */
function normalizeProductPayload(payload) {
  const p = payload || {}
  return {
    id: p.id,
    name: p.name,
    brand: p.brand,
    category: p.category,
    spec: p.spec,
    durationDays: p.duration_days !== undefined ? p.duration_days : p.durationDays,
    price: p.price,
    orgId: p.org_id !== undefined ? p.org_id : p.orgId,
    status: p.status,
  }
}

/** 数值解析：空 / 缺 → null（必填报错由调用方判断）；非数字或负数 → NaN */
function toNonNegativeNumber(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : NaN
}

/** 产品行 → 返回结构（字段名与 Product 接口一致，另附机构名） */
function formatProductRow(p, orgMap) {
  return {
    id: p._id,
    name: p.name || '',
    brand: p.brand || '',
    category: p.category || '',
    spec: p.spec || '',
    duration_days: p.duration_days === undefined ? null : p.duration_days,
    price: p.price === undefined ? null : p.price,
    org_id: p.org_id || null,
    org_name: p.org_id ? orgMap.get(p.org_id) || '' : '',
    status: p.status || 'active',
    // 存量数据可能没有该字段，返回 null 由前端降级显示
    created_at: p.created_at === undefined ? null : p.created_at,
  }
}

/**
 * 产品列表（admin）
 *
 * payload.status / org_id / category 均为可选精确匹配（org_id 兼容 orgId）。
 * 返回完整 Product 字段 + 机构名（organization 批量解析）。
 */
async function listProducts(event, payload) {
  await requireAdminActor(event)

  const status = String((payload && payload.status) || '').trim()
  const orgId = String((payload && (payload.org_id || payload.orgId)) || '').trim()
  const category = String((payload && payload.category) || '').trim()

  if (status && status !== 'active' && status !== 'disabled') return fail('状态取值无效')

  const where = {}
  if (status) where.status = status
  if (orgId) where.org_id = orgId
  if (category) where.category = category

  const [listRes, countRes] = await Promise.all([
    db.collection('product')
      .where(where)
      .limit(200)
      .get()
      .catch(() => ({ data: [] })),
    db.collection('product').where(where).count().catch(() => ({ total: 0 })),
  ])

  const rows = listRes.data || []

  // 按录入时间倒序（内存排序）。
  // 为什么不用 orderBy：CloudBase 的 orderBy 需要配套索引，而 wx-server-sdk
  // 未暴露 createIndex，索引缺失会让整条查询报错。列表本身有 limit 200，
  // 内存排序成本可忽略。存量记录无 created_at，排在最后。
  rows.sort((a, b) => {
    const ta = typeof a.created_at === 'number' ? a.created_at : null
    const tb = typeof b.created_at === 'number' ? b.created_at : null
    if (ta === null && tb === null) return 0
    if (ta === null) return 1
    if (tb === null) return -1
    return tb - ta
  })

  // 机构名称批量解析（org_id → organization.name）
  const orgIds = [...new Set(rows.map((r) => r.org_id).filter(Boolean))]
  const orgMap = new Map()
  if (orgIds.length > 0) {
    const orgRes = await db.collection('organization')
      .where({ _id: _.in(orgIds) })
      .limit(100)
      .get()
      .catch(() => ({ data: [] }))
    ;(orgRes.data || []).forEach((o) => orgMap.set(o._id, o.name))
  }

  return {
    products: rows.map((r) => formatProductRow(r, orgMap)),
    total: countRes.total,
  }
}

/**
 * 新建产品（admin）
 *
 * payload: { name, brand, category, spec, duration_days, price, org_id }
 * 必填：name / duration_days / price；duration_days、price 必须非负；org_id 可选。
 */
async function createProduct(event, payload) {
  await requireAdminActor(event)

  const p = normalizeProductPayload(payload)
  const name = String(p.name || '').trim().slice(0, 50)
  const brand = String(p.brand || '').trim().slice(0, 50)
  const category = String(p.category || '').trim().slice(0, 30)
  const spec = String(p.spec || '').trim().slice(0, 100)

  if (!name) return fail('请填写产品名称')

  const durationDays = toNonNegativeNumber(p.durationDays)
  if (durationDays === null) return fail('请填写疗程天数')
  if (Number.isNaN(durationDays)) return fail('疗程天数必须是非负数字')

  const price = toNonNegativeNumber(p.price)
  if (price === null) return fail('请填写产品价格')
  if (Number.isNaN(price)) return fail('产品价格必须是非负数字')

  const orgId = String(p.orgId || '').trim()
  let orgName = ''
  if (orgId) {
    const orgRes = await db.collection('organization').doc(orgId).get().catch(() => null)
    if (!(orgRes && orgRes.data)) return fail('所属机构不存在')
    orgName = orgRes.data.name || ''
  }

  const now = Date.now()
  const addRes = await db.collection('product').add({
    data: {
      name,
      brand,
      category,
      spec,
      duration_days: durationDays,
      price,
      org_id: orgId || null,
      status: 'active',
      // 录入时间：用于列表按录入顺序稳定排序
      created_at: now,
    },
  })

  return {
    id: addRes._id,
    name,
    brand,
    category,
    spec,
    duration_days: durationDays,
    price,
    org_id: orgId || null,
    org_name: orgName,
    status: 'active',
    created_at: now,
  }
}

/**
 * 编辑产品（admin）
 *
 * payload: { id, name, brand, category, spec, duration_days, price, org_id }
 * 字段约定：undefined = 不修改；空字符串 = 清空（org_id 置 null）。
 */
async function updateProduct(event, payload) {
  await requireAdminActor(event)

  const p = normalizeProductPayload(payload)
  const id = String(p.id || '').trim()
  if (!id) return fail('缺少产品标识')

  const docRes = await db.collection('product').doc(id).get().catch(() => null)
  const doc = docRes && docRes.data
  if (!doc) return fail('产品不存在')

  const data = {}

  if (p.name !== undefined) {
    const name = String(p.name || '').trim().slice(0, 50)
    if (!name) return fail('请填写产品名称')
    data.name = name
  }
  if (p.brand !== undefined) data.brand = String(p.brand || '').trim().slice(0, 50)
  if (p.category !== undefined) data.category = String(p.category || '').trim().slice(0, 30)
  if (p.spec !== undefined) data.spec = String(p.spec || '').trim().slice(0, 100)

  if (p.durationDays !== undefined) {
    const n = toNonNegativeNumber(p.durationDays)
    if (n === null || Number.isNaN(n)) return fail('疗程天数必须是非负数字')
    data.duration_days = n
  }
  if (p.price !== undefined) {
    const n = toNonNegativeNumber(p.price)
    if (n === null || Number.isNaN(n)) return fail('产品价格必须是非负数字')
    data.price = n
  }

  if (p.orgId !== undefined) {
    const orgId = String(p.orgId || '').trim()
    if (orgId) {
      const orgRes = await db.collection('organization').doc(orgId).get().catch(() => null)
      if (!(orgRes && orgRes.data)) return fail('所属机构不存在')
    }
    data.org_id = orgId || null
  }

  await db.collection('product').doc(id).update({ data })

  return {
    id,
    name: data.name !== undefined ? data.name : doc.name || '',
    brand: data.brand !== undefined ? data.brand : doc.brand || '',
    category: data.category !== undefined ? data.category : doc.category || '',
    spec: data.spec !== undefined ? data.spec : doc.spec || '',
    duration_days:
      data.duration_days !== undefined ? data.duration_days
        : doc.duration_days === undefined ? null : doc.duration_days,
    price:
      data.price !== undefined ? data.price
        : doc.price === undefined ? null : doc.price,
    org_id: data.org_id !== undefined ? data.org_id : doc.org_id || null,
    status: doc.status || 'active',
    created_at: doc.created_at === undefined ? null : doc.created_at,
  }
}

/**
 * 启用 / 停用产品（admin）
 */
async function updateProductStatus(event, payload) {
  await requireAdminActor(event)

  const id = String((payload && payload.id) || '').trim()
  const status = String((payload && payload.status) || '')
  if (!id) return fail('缺少产品标识')
  if (status !== 'active' && status !== 'disabled') return fail('状态取值无效')

  const docRes = await db.collection('product').doc(id).get().catch(() => null)
  if (!(docRes && docRes.data)) return fail('产品不存在')

  await db.collection('product').doc(id).update({ data: { status } })

  return { id, status }
}

/* ------------------------------------------------------------------ */
/* 经销商 / 终端统计（DEO / Terminal）                                    */
/* ------------------------------------------------------------------ */

/** 计数查询降级：查询失败（如集合尚未建表）返回 null，前端显示「—」，不编造 0 */
function toCount(res) {
  return res ? res.total : null
}

/**
 * 复购临期指标（经销商 / 终端共用口径）
 *
 * 字段口径（来自 src/utils/types.ts PatientProductUsage）：
 *   - next_purchase_date：'YYYY-MM-DD' 字符串，可为 null（无复购计划）
 *   - product_name / repurchase_count / status：明细展示
 *
 * 指标定义：
 *   - 临期复购：今天 ≤ next_purchase_date ≤ 未来 7 天
 *   - 已逾期：1970-01-01 ≤ next_purchase_date < 今天
 *
 * 下界 _.gte('1970-01-01') 不能省：云开发数据库按 MongoDB 序比较，
 * null 排在所有字符串之前，直接 _.lt(todayStr) 会把无复购计划（null）
 * 的记录误判成逾期。
 *
 * extraWhere：可选收窄条件（如单店按 patient_id 归属收窄到本终端名下患者）。
 */
async function getRepurchaseStats(orgId, extraWhere = {}) {
  const todayStr = today()
  const dueStr = daysAgo(-7) // daysAgo(-7) 即 7 天后
  const base = { org_id: orgId, ...extraWhere }
  const dueWhere = { ...base, next_purchase_date: _.gte(todayStr).and(_.lte(dueStr)) }

  const [dueCountRes, overdueCountRes, dueListRes] = await Promise.all([
    db.collection('patient_product_usage').where(dueWhere).count().catch(() => null),
    db.collection('patient_product_usage')
      .where({ ...base, next_purchase_date: _.gte('1970-01-01').and(_.lt(todayStr)) })
      .count()
      .catch(() => null),
    db.collection('patient_product_usage')
      .where(dueWhere)
      .orderBy('next_purchase_date', 'asc')
      .limit(10)
      .get()
      .catch(() => ({ data: [] })),
  ])

  return {
    repurchaseDue7d: toCount(dueCountRes),
    repurchaseOverdue: toCount(overdueCountRes),
    dueRepurchases: (dueListRes.data || []).map((u) => ({
      productName: u.product_name || '',
      nextPurchaseDate: u.next_purchase_date || '',
      repurchaseCount: u.repurchase_count || 0,
      status: u.status || '',
    })),
  }
}

/**
 * 经销商统计（DEO）
 *
 * 数据范围：仅统计当前账号所属机构（actor.orgId）名下数据，跨机构一律不可见。
 * 口径：
 *   - 医生数：staff_account role=doctor + org_id（含停用账号，与 getAdminStats 口径一致）
 *   - 患者数 / 近 7 天新增：patient_profile org_id / org_id + created_at
 *   - 产品使用与复购：patient_product_usage org_id，临期口径见 getRepurchaseStats
 */
async function getDeoStats(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireRole(actor, ROLES.DISTRIBUTOR)
  if (!actor.orgId) return fail('当前账号未归属机构，无法查看统计数据')

  const start7 = Date.now() - 7 * 24 * 60 * 60 * 1000

  const [orgRes, doctorRes, patientRes, newPatientRes, usageRes] = await Promise.all([
    db.collection('organization').doc(actor.orgId).get().catch(() => null),
    db.collection('staff_account')
      .where({ role: ROLES.DOCTOR, org_id: actor.orgId })
      .count()
      .catch(() => null),
    db.collection('patient_profile')
      .where({ org_id: actor.orgId })
      .count()
      .catch(() => null),
    db.collection('patient_profile')
      .where({ org_id: actor.orgId, created_at: _.gte(start7) })
      .count()
      .catch(() => null),
    db.collection('patient_product_usage')
      .where({ org_id: actor.orgId })
      .count()
      .catch(() => null),
  ])

  const repurchase = await getRepurchaseStats(actor.orgId)

  return {
    orgId: actor.orgId,
    orgName: (orgRes && orgRes.data && orgRes.data.name) || '',
    doctorCount: toCount(doctorRes),
    patientCount: toCount(patientRes),
    newPatients7d: toCount(newPatientRes),
    usageCount: toCount(usageRes),
    ...repurchase,
  }
}

/**
 * 网点名下患者 ID（patient_terminal 归属，去重）
 *
 * 取数上限 500：与 getTerminalPatients 同口径，超出部分不参与单店归属统计。
 */
async function listTerminalPatientIds(terminalId) {
  const linkRes = await db.collection('patient_terminal')
    .where({ terminal_id: terminalId })
    .limit(500)
    .get()
    .catch(() => ({ data: [] }))
  return [...new Set((linkRes.data || []).map((l) => l.patient_id))]
}

/**
 * 终端统计（terminal）
 *
 * 数据范围按层级分流（isChainHQ）：
 *   - 连锁总部（terminal_id 空 + org_id 有值）：聚合旗下全部网点 —— org_id 维度即全连锁口径
 *   - 单店：用药 / 复购只统计本终端名下患者（patient_terminal 归属），不看其他网点
 * 口径：
 *   - 产品数：product org_id（产品目录无 terminal_id，只能按机构维；product 集合暂无管理界面
 *     写入口，可能为空/未建表，查询失败降级为 null，前端显示「—」）
 *   - 用药记录数 / 近 7 天新增：patient_product_usage org_id / org_id + created_at
 *     （单店再按名下患者 patient_id 收窄）
 *   - 临期复购口径见 getRepurchaseStats
 */
async function getTerminalStats(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireRole(actor, ROLES.TERMINAL)
  if (!actor.orgId) return fail('当前账号未归属机构，无法查看统计数据')

  const start7 = Date.now() - 7 * 24 * 60 * 60 * 1000
  const chainHQ = isChainHQ(actor)
  const patientIds = chainHQ ? [] : await listTerminalPatientIds(actor.terminalId)
  const emptyScope = !chainHQ && patientIds.length === 0
  const usageWhere = chainHQ
    ? { org_id: actor.orgId }
    : { org_id: actor.orgId, patient_id: _.in(patientIds) }

  const [orgRes, productRes] = await Promise.all([
    db.collection('organization').doc(actor.orgId).get().catch(() => null),
    db.collection('product')
      .where({ org_id: actor.orgId })
      .count()
      .catch(() => null),
  ])

  // 名下暂无关联患者 → 归属口径下用药指标精确为 0（不是「取不到」）
  const [usageRes, newUsageRes] = emptyScope
    ? [{ total: 0 }, { total: 0 }]
    : await Promise.all([
        db.collection('patient_product_usage').where(usageWhere).count().catch(() => null),
        db.collection('patient_product_usage')
          .where({ ...usageWhere, created_at: _.gte(start7) })
          .count()
          .catch(() => null),
      ])

  const repurchase = emptyScope
    ? { repurchaseDue7d: 0, repurchaseOverdue: 0, dueRepurchases: [] }
    : await getRepurchaseStats(actor.orgId, chainHQ ? {} : { patient_id: _.in(patientIds) })

  return {
    orgId: actor.orgId,
    orgName: (orgRes && orgRes.data && orgRes.data.name) || '',
    productCount: toCount(productRes),
    usageCount: toCount(usageRes),
    newUsage7d: toCount(newUsageRes),
    ...repurchase,
  }
}

/**
 * 连锁总部总览（terminal · 仅连锁总部）
 *
 * 层级口径：actor.terminal_id 为空、org_id 有值 = 连锁总部；单店账号调用直接报错。
 *   - 汇总：网点数（terminal org_id）· 患者数（旗下网点 patient_terminal 归属去重）
 *     · 用药记录 / 临期复购（patient_product_usage org_id，口径同 getTerminalStats / getRepurchaseStats）
 *   - 明细：每网点 患者数（patient_terminal）· 用药数 / 临期复购数（按名下患者归属）
 * 明细归属与汇总口径的差：患者挂多网点时明细逐网点各计一次；未挂任何网点的用药记录只进汇总不进明细。
 */
async function getChainOverview(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireRole(actor, ROLES.TERMINAL)
  if (!actor.orgId) return fail('当前账号未归属机构，无法查看连锁数据')
  if (!isChainHQ(actor)) return fail('仅连锁总部可查看连锁总览')

  const [orgRes, terminalCountRes, usageCountRes] = await Promise.all([
    db.collection('organization').doc(actor.orgId).get().catch(() => null),
    db.collection('terminal').where({ org_id: actor.orgId }).count().catch(() => null),
    db.collection('patient_product_usage').where({ org_id: actor.orgId }).count().catch(() => null),
  ])
  const repurchase = await getRepurchaseStats(actor.orgId)

  const terminalRes = await db.collection('terminal')
    .where({ org_id: actor.orgId })
    .orderBy('created_at', 'desc')
    .limit(500)
    .get()
    .catch(() => ({ data: [] }))
  const breakdown = await getTerminalBreakdown(terminalRes.data || [], actor.orgId)

  return {
    orgId: actor.orgId,
    orgName: (orgRes && orgRes.data && orgRes.data.name) || '',
    summary: {
      terminalCount: toCount(terminalCountRes),
      patientCount: breakdown.patientCount,
      usageCount: toCount(usageCountRes),
      repurchaseDue7d: repurchase.repurchaseDue7d,
      repurchaseOverdue: repurchase.repurchaseOverdue,
    },
    terminals: breakdown.rows,
  }
}

/**
 * 各网点数据明细（连锁总部）
 *
 * 每网点 4 次轻量查询（关联患者 count / list + 用药 count + 临期 count），分批并发 20 个网点，
 * 200+ 网点也不会一次打爆云数据库。
 * 归属口径：用药 / 复购按 patient_terminal 名下患者归属；患者挂多网点时逐网点各计一次。
 */
async function getTerminalBreakdown(terminals, orgId) {
  const rows = []
  const linkedPatientIds = new Set()

  for (let i = 0; i < terminals.length; i += 20) {
    const chunk = terminals.slice(i, i + 20)
    const results = await Promise.all(chunk.map((t) => getTerminalBreakdownRow(t, orgId)))
    results.forEach(({ row, patientIds }) => {
      rows.push(row)
      patientIds.forEach((id) => linkedPatientIds.add(id))
    })
  }

  return { rows, patientCount: linkedPatientIds.size }
}

/** 单网点明细行 + 名下患者 ID（患者 ID 供汇总去重用，不进返回行） */
async function getTerminalBreakdownRow(terminal, orgId) {
  const [linkCountRes, linkRes] = await Promise.all([
    db.collection('patient_terminal').where({ terminal_id: terminal._id }).count().catch(() => null),
    db.collection('patient_terminal')
      .where({ terminal_id: terminal._id })
      .limit(500)
      .get()
      .catch(() => ({ data: [] })),
  ])
  const patientIds = [...new Set((linkRes.data || []).map((l) => l.patient_id))]

  let usageCount = 0
  let dueRepurchaseCount = 0
  if (patientIds.length > 0) {
    const base = { org_id: orgId, patient_id: _.in(patientIds) }
    const todayStr = today()
    const dueStr = daysAgo(-7)
    const [usageRes, dueRes] = await Promise.all([
      db.collection('patient_product_usage').where(base).count().catch(() => null),
      db.collection('patient_product_usage')
        .where({ ...base, next_purchase_date: _.gte(todayStr).and(_.lte(dueStr)) })
        .count()
        .catch(() => null),
    ])
    usageCount = toCount(usageRes)
    dueRepurchaseCount = toCount(dueRes)
  }

  return {
    row: {
      terminalId: terminal._id,
      name: terminal.name || '',
      province: terminal.province || '',
      city: terminal.city || '',
      patientCount: toCount(linkCountRes),
      usageCount,
      dueRepurchaseCount,
    },
    patientIds,
  }
}

/* ------------------------------------------------------------------ */
/* 终端 / 匹配关系（连锁-终端-患者-医生-经销商）                          */
/* ------------------------------------------------------------------ */

/**
 * 终端列表（admin / distributor / terminal）
 *
 * 终端 = 连锁 organization 下属的药店/商业网点（terminal 集合）。
 * 支持按 org_id / province / city 筛选，参数均为可选精确匹配。
 * terminal 角色（单店 / 连锁总部）只看本连锁网点（跨机构不可见），忽略客户端 orgId。
 */
async function listTerminals(event, payload) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireRole(actor, ROLES.ADMIN, ROLES.DISTRIBUTOR, ROLES.TERMINAL)

  const orgId = String((payload && (payload.orgId || payload.org_id)) || '').trim()
  const province = String((payload && payload.province) || '').trim()
  const city = String((payload && payload.city) || '').trim()

  const where = {}
  if (actor.role === ROLES.TERMINAL) {
    if (!actor.orgId) return fail('当前账号未归属机构，无法查看网点列表')
    where.org_id = actor.orgId
  } else if (orgId) {
    where.org_id = orgId
  }
  if (province) where.province = province
  if (city) where.city = city

  const res = await db.collection('terminal')
    .where(where)
    .orderBy('created_at', 'desc')
    .limit(200)
    .get()
    .catch(() => ({ data: [] }))

  const rows = res.data || []

  // 机构名称批量解析（org_id → 连锁名称）
  const orgIds = [...new Set(rows.map((r) => r.org_id).filter(Boolean))]
  const orgMap = new Map()
  if (orgIds.length > 0) {
    const orgRes = await db.collection('organization')
      .where({ _id: _.in(orgIds) })
      .limit(100)
      .get()
      .catch(() => ({ data: [] }))
    ;(orgRes.data || []).forEach((o) => orgMap.set(o._id, o.name))
  }

  return {
    terminals: rows.map((t) => ({
      id: t._id,
      orgId: t.org_id || null,
      orgName: t.org_id ? orgMap.get(t.org_id) || '' : '',
      name: t.name || '',
      province: t.province || '',
      city: t.city || '',
      status: t.status || 'active',
      createdAt: t.created_at || null,
    })),
  }
}

/**
 * 新建终端（admin / 连锁总部）
 *
 * payload: { orgId, name, province, city }
 * 同一连锁下终端名称去重（与 createOrg 的同名校验口径一致）。
 * 连锁总部（terminal + isChainHQ）只能为本连锁新建，orgId 强制取 actor.orgId。
 */
async function createTerminal(event, payload) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })

  let orgId = String((payload && (payload.orgId || payload.org_id)) || '').trim()
  if (actor && actor.role === ROLES.TERMINAL) {
    if (!isChainHQ(actor)) return fail('仅连锁总部可新建网点')
    if (orgId && orgId !== actor.orgId) return fail('只能为本连锁新建网点')
    orgId = actor.orgId
  } else {
    requireAdmin(actor)
  }

  const name = String((payload && payload.name) || '').trim().slice(0, 50)
  const province = String((payload && payload.province) || '').trim().slice(0, 20)
  const city = String((payload && payload.city) || '').trim().slice(0, 20)

  if (!orgId) return fail('缺少所属连锁机构标识')
  if (!name) return fail('请填写终端名称')

  const orgRes = await db.collection('organization').doc(orgId).get().catch(() => null)
  if (!(orgRes && orgRes.data)) return fail('所属机构不存在')

  const existRes = await db.collection('terminal')
    .where({ org_id: orgId, name })
    .limit(1)
    .get()
    .catch(() => ({ data: [] }))
  if (existRes.data && existRes.data.length > 0) return fail('该连锁下已存在同名终端')

  const now = Date.now()
  const addRes = await db.collection('terminal').add({
    data: {
      org_id: orgId,
      name,
      province: province || null,
      city: city || null,
      status: 'active',
      created_at: now,
      updated_at: now,
    },
  })

  return {
    id: addRes._id,
    orgId,
    name,
    province,
    city,
    status: 'active',
    createdAt: now,
  }
}

/**
 * 患者关联终端（admin / terminal）
 *
 * 写 patient_terminal 多对多关联（幂等：已关联直接返回）。
 * 越权防护：
 *   - 单店账号只能关联到自己的终端（staff_account.terminal_id），不接受客户端传入的 terminalId
 *   - 连锁总部（isChainHQ）可选旗下任意网点，但 terminalId 必填且必须归属本连锁
 */
async function bindPatientTerminal(event, payload) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireRole(actor, ROLES.ADMIN, ROLES.TERMINAL)

  let patientId = String((payload && payload.patientId) || '').trim()
  if (!patientId) {
    // 兼容按患者绑定码（user_code）关联：终端操作员线下拿到的是 6 位绑定码
    const userCode = String((payload && (payload.userCode || payload.user_code)) || '')
      .trim()
      .toUpperCase()
    if (!userCode) return fail('缺少患者标识')
    if (!/^[A-Z0-9]{6}$/.test(userCode)) return fail('绑定码格式不正确')

    const codeRes = await db.collection('patient_profile')
      .where({ user_code: userCode })
      .limit(1)
      .get()
      .catch(() => ({ data: [] }))
    const profile = codeRes.data && codeRes.data[0]
    if (!profile) return fail('未找到该绑定码对应的患者')
    patientId = profile._id
  }

  let terminalId = String((payload && payload.terminalId) || '').trim()
  if (actor.role === ROLES.TERMINAL) {
    if (isChainHQ(actor)) {
      // 连锁总部：可关联到旗下任意网点，terminalId 必填（归属校验见下方）
      if (!terminalId) return fail('请选择所属网点')
    } else {
      if (!actor.terminalId) return fail('当前账号未关联终端，无法关联患者')
      // 只能绑到本终端
      terminalId = actor.terminalId
    }
  }
  if (!terminalId) return fail('缺少终端标识')

  const profileRes = await db.collection('patient_profile').doc(patientId).get().catch(() => null)
  if (!(profileRes && profileRes.data)) return fail('患者不存在')

  const terminalRes = await db.collection('terminal').doc(terminalId).get().catch(() => null)
  if (!(terminalRes && terminalRes.data)) return fail('终端不存在')
  // 连锁总部只能操作本连锁网点
  if (actor.role === ROLES.TERMINAL && isChainHQ(actor) && terminalRes.data.org_id !== actor.orgId) {
    return fail('网点不属于本连锁，无法关联')
  }

  // 幂等：已关联则直接返回
  const existRes = await db.collection('patient_terminal')
    .where({ patient_id: patientId, terminal_id: terminalId })
    .limit(1)
    .get()
    .catch(() => ({ data: [] }))
  if (existRes.data && existRes.data.length > 0) {
    return {
      bindingId: existRes.data[0]._id,
      patientId,
      terminalId,
      created: false,
      message: '该患者已在该终端名下',
    }
  }

  const now = Date.now()
  const addRes = await db.collection('patient_terminal').add({
    data: {
      patient_id: patientId,
      terminal_id: terminalId,
      created_at: now,
    },
  })

  return {
    bindingId: addRes._id,
    patientId,
    terminalId,
    created: true,
    message: '关联成功',
  }
}

/**
 * 网点名下患者（terminal）
 *
 * 范围铁律：患者范围只从 actor（服务端解析）推导，杜绝越权查其他连锁的患者：
 *   - 单店账号：只看本终端（actor.terminalId），忽略客户端传参
 *   - 连锁总部（isChainHQ）：默认聚合旗下全部网点；传 terminalId 时下钻单个网点，
 *     且必须校验该网点归属本连锁（terminal.org_id = actor.orgId）
 * 关联链路：patient_terminal（terminal_id）→ patient_profile。
 */
async function getTerminalPatients(event, payload) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireRole(actor, ROLES.TERMINAL)

  let scopeTerminalId = null
  let linkWhere
  if (isChainHQ(actor)) {
    const requested = String((payload && payload.terminalId) || '').trim()
    if (requested) {
      const tRes = await db.collection('terminal').doc(requested).get().catch(() => null)
      const terminal = tRes && tRes.data
      if (!terminal || terminal.org_id !== actor.orgId) return fail('网点不存在或不属于本连锁')
      scopeTerminalId = requested
      linkWhere = { terminal_id: requested }
    } else {
      // 全连锁聚合（患者上限 500，大连锁按网点下钻看全量）
      const allRes = await db.collection('terminal')
        .where({ org_id: actor.orgId })
        .limit(500)
        .get()
        .catch(() => ({ data: [] }))
      const terminalIds = (allRes.data || []).map((t) => t._id)
      if (terminalIds.length === 0) return { terminalId: null, patients: [] }
      linkWhere = { terminal_id: _.in(terminalIds) }
    }
  } else {
    if (!actor.terminalId) return fail('当前账号未关联终端，无法查看患者列表')
    scopeTerminalId = actor.terminalId
    linkWhere = { terminal_id: actor.terminalId }
  }

  const linkRes = await db.collection('patient_terminal')
    .where(linkWhere)
    .limit(500)
    .get()
    .catch(() => ({ data: [] }))
  const links = linkRes.data || []
  if (links.length === 0) return { terminalId: scopeTerminalId, patients: [] }

  // 患者归属网点名称（总部聚合视图要展示患者挂在哪个网点）
  const linkTerminalIds = [...new Set(links.map((l) => l.terminal_id))]
  const linkTermRes = await db.collection('terminal')
    .where({ _id: _.in(linkTerminalIds) })
    .limit(500)
    .get()
    .catch(() => ({ data: [] }))
  const terminalNameMap = new Map((linkTermRes.data || []).map((t) => [t._id, t.name || '']))

  const patientIds = links.map((l) => l.patient_id)
  const profileRes = await db.collection('patient_profile')
    .where({ _id: _.in(patientIds) })
    .limit(500)
    .get()
    .catch(() => ({ data: [] }))
  const profileMap = new Map((profileRes.data || []).map((p) => [p._id, p]))

  // 主医生（doctor_patient_binding 多对多 active → 医生姓名；无「主医生」字段，返回绑定医生名单）
  const bindingRes = await db.collection('doctor_patient_binding')
    .where({ patient_id: _.in(patientIds), status: 'active' })
    .limit(500)
    .get()
    .catch(() => ({ data: [] }))
  const doctorIds = [...new Set((bindingRes.data || []).map((b) => b.doctor_id))]
  const doctorMap = new Map()
  if (doctorIds.length > 0) {
    const doctorRes = await db.collection('staff_account')
      .where({ _id: _.in(doctorIds) })
      .limit(100)
      .get()
      .catch(() => ({ data: [] }))
    ;(doctorRes.data || []).forEach((d) => doctorMap.set(d._id, d.name || ''))
  }
  const doctorNamesByPatient = new Map()
  ;(bindingRes.data || []).forEach((b) => {
    const name = doctorMap.get(b.doctor_id)
    if (!name) return
    if (!doctorNamesByPatient.has(b.patient_id)) doctorNamesByPatient.set(b.patient_id, [])
    const names = doctorNamesByPatient.get(b.patient_id)
    if (!names.includes(name)) names.push(name)
  })

  return {
    terminalId: scopeTerminalId,
    patients: links.map((l) => {
      const profile = profileMap.get(l.patient_id) || {}
      return {
        patientId: l.patient_id,
        userCode: profile.user_code || '',
        nickname: profile.nickname || '',
        province: profile.province || '',
        city: profile.city || '',
        // 主医生 = patient_profile.doctor_id；多对多绑定医生另存 doctorNames
        primaryDoctorName: doctorMap.get(profile.doctor_id) || '',
        doctorNames: doctorNamesByPatient.get(l.patient_id) || [],
        boundAt: l.created_at || null,
        // 归属网点（总部聚合 / 下钻展示用；单店即本店）
        terminalId: l.terminal_id || '',
        terminalName: terminalNameMap.get(l.terminal_id) || '',
      }
    }),
  }
}

/**
 * 匹配关系图数据（distributor）：医生 ↔ 终端 ↔ 患者
 *
 * 区域过滤：按经销商负责区域（staff_account.province/city）过滤终端与患者；
 * 未设置区域 = 可看全部（与 staff_account 区域字段约定一致）。
 * 患者入图口径：区域字段命中，或挂在区域内任一终端下（patient_terminal）。
 * 只返回关系与基础标识，不含任何症状/健康数据（经销商不可访问患者健康数据）。
 */
async function getMatchingGraph(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireRole(actor, ROLES.DISTRIBUTOR)

  const province = actor.province || ''
  const city = actor.city || ''

  // 1. 区域内终端
  const terminalWhere = {}
  if (province) terminalWhere.province = province
  if (city) terminalWhere.city = city
  const terminalRes = await db.collection('terminal')
    .where(terminalWhere)
    .limit(500)
    .get()
    .catch(() => ({ data: [] }))
  const terminals = terminalRes.data || []
  const terminalIds = terminals.map((t) => t._id)

  // 2. 区域内患者（区域字段命中）
  const patientWhere = {}
  if (province) patientWhere.province = province
  if (city) patientWhere.city = city
  const patientRes = await db.collection('patient_profile')
    .where(patientWhere)
    .limit(500)
    .get()
    .catch(() => ({ data: [] }))
  const patientMap = new Map((patientRes.data || []).map((p) => [p._id, p]))

  // 3. 终端-患者关联：区域内终端名下的患者也入图（含区域字段为空的患者）
  let linkQuery = null
  if (terminalIds.length > 0 && patientMap.size > 0) {
    linkQuery = _.or([
      { terminal_id: _.in(terminalIds) },
      { patient_id: _.in([...patientMap.keys()]) },
    ])
  } else if (terminalIds.length > 0) {
    linkQuery = { terminal_id: _.in(terminalIds) }
  } else if (patientMap.size > 0) {
    linkQuery = { patient_id: _.in([...patientMap.keys()]) }
  }
  const linkRes = linkQuery
    ? await db.collection('patient_terminal')
        .where(linkQuery)
        .limit(1000)
        .get()
        .catch(() => ({ data: [] }))
    : { data: [] }
  // 只保留两端都在图里的关联（患者在区域内，或挂在区域内终端下）
  const links = (linkRes.data || []).filter(
    (l) => terminalIds.includes(l.terminal_id) || patientMap.has(l.patient_id)
  )

  // 关联带出的补充患者（挂在区域内终端下、但区域字段为空/区域外）
  const extraPatientIds = [
    ...new Set(
      links
        .filter((l) => terminalIds.includes(l.terminal_id) && !patientMap.has(l.patient_id))
        .map((l) => l.patient_id)
    ),
  ]
  if (extraPatientIds.length > 0) {
    const extraRes = await db.collection('patient_profile')
      .where({ _id: _.in(extraPatientIds) })
      .limit(500)
      .get()
      .catch(() => ({ data: [] }))
    ;(extraRes.data || []).forEach((p) => patientMap.set(p._id, p))
  }

  // 4. 医生-患者绑定（多对多，active）
  const patientIds = [...patientMap.keys()]
  const bindingRes = patientIds.length
    ? await db.collection('doctor_patient_binding')
        .where({ patient_id: _.in(patientIds), status: 'active' })
        .limit(1000)
        .get()
        .catch(() => ({ data: [] }))
    : { data: [] }
  const bindings = bindingRes.data || []

  // 5. 医生信息
  const doctorIds = [...new Set(bindings.map((b) => b.doctor_id))]
  const doctorRes = doctorIds.length
    ? await db.collection('staff_account')
        .where({ _id: _.in(doctorIds) })
        .limit(500)
        .get()
        .catch(() => ({ data: [] }))
    : { data: [] }

  return {
    region: { province, city },
    // true = 该经销商未设置负责区域，当前返回全量
    scopeAll: !province && !city,
    terminals: terminals.map((t) => ({
      id: t._id,
      orgId: t.org_id || null,
      name: t.name || '',
      province: t.province || '',
      city: t.city || '',
      status: t.status || 'active',
    })),
    patients: [...patientMap.values()].map((p) => ({
      id: p._id,
      userCode: p.user_code || '',
      nickname: p.nickname || '',
      province: p.province || '',
      city: p.city || '',
    })),
    doctors: (doctorRes.data || []).map((d) => ({
      id: d._id,
      name: d.name || '',
      title: d.title || '',
      hospital: d.hospital || '',
    })),
    edges: {
      doctorPatient: bindings.map((b) => ({ doctorId: b.doctor_id, patientId: b.patient_id })),
      // 只输出两端都在节点集合里的边，避免悬空引用
      patientTerminal: links
        .filter((l) => patientMap.has(l.patient_id) && terminalIds.includes(l.terminal_id))
        .map((l) => ({ patientId: l.patient_id, terminalId: l.terminal_id })),
    },
  }
}

/** action 路由表 */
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
  requestSettlement,
  getSettlementStatus,
  bindPatient,
  bindOpenid,
  getMyPoints,
  createCarePlan,
  listCarePlans,
  updateCarePlanStatus,
  getAdminStats,
  listStaff,
  updateStaffStatus,
  updateStaffScope,
  listOrgs,
  createOrg,
  listProducts,
  createProduct,
  updateProduct,
  updateProductStatus,
  getDeoStats,
  getTerminalStats,
  getChainOverview,
  listTerminals,
  createTerminal,
  bindPatientTerminal,
  getTerminalPatients,
  getMatchingGraph,
}

module.exports = { ACTIONS }
