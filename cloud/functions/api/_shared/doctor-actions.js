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
const tp = require('./thread-participants')
// 干预项目目录 action（两层拆分：干预项目 ↔ 产品）
const { ITEM_ACTIONS } = require('./catalog-actions')
// 终端扫码绑定（scene 协议与患者端共用，见 patient/index.js 的 bindTerminalByScan）
const tqr = require('./terminal-qrcode')
// 患者数据授权（需求 13）：申请-同意-期限-撤销 全流程
const accessGrants = require('./access-grants')
// 主要属性字典（产品/干预对干眼病因侧的归类，游戏化「武器」底座）
const attributes = require('./attributes')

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
 * 记录「内容审核服务不可用」
 *
 * 审核服务挂着的时候我们放行内容（否则 UGC 全瘫），但必须留痕 ——
 * 运营要能看出「审核一直没通」，审计也要有据可查。
 */
async function recordModerationUnavailable(actor, action, content) {
  try {
    await db.collection('audit_log').add({
      data: {
        actor_id: (actor && (actor.sid || actor.openid)) || 'unknown',
        actor_role: (actor && actor.role) || 'unknown',
        action: `moderation_unavailable:${action}`,
        detail: {
          reason: 'openapi unavailable (-604101 等)',
          preview: String(content || '').slice(0, 40),
        },
        created_at: Date.now(),
      },
    })
  } catch (err) {
    // 审计写失败不阻断主流程
    console.error('[audit] 记录审核不可用失败:', err && err.message ? err.message : err)
  }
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
 * 取得会话参与方身份（医生 / 终端 / 经销商 / Admin）
 *
 * 与 requireDoctor 的差别：
 *   - requireDoctor 只放行 doctor + admin（患者数据、护理方案等业务）
 *   - requireParticipant 额外放行 terminal 与 distributor，
 *     因为需求 3「终端（单店）应在后台和本终端患者对话」
 *
 * 注意：放行的是「身份」，能看哪些会话仍由 participants 精确匹配决定，
 * 经销商依然拿不到患者健康数据（见 assertPatientInScope）。
 */
async function requireParticipant(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  if (!actor || actor.type !== 'staff') {
    const err = new Error('未登录或登录已过期')
    err.statusCode = 401
    throw err
  }
  const allowed = [ROLES.DOCTOR, ROLES.TERMINAL, ROLES.DISTRIBUTOR, ROLES.ADMIN]
  if (!allowed.includes(actor.role)) {
    const err = new Error('无权访问会话功能')
    err.statusCode = 403
    throw err
  }
  return actor
}

/**
 * 断言 actor 是该会话的参与方
 *
 * 归属判定以 participants 为准（老会话回落到 doctor_id），
 * 终端额外校验「只能访问自己终端名下的会话」——
 * 单店账号不该看到同连锁其他网点的聊天记录。
 *
 * @throws 403
 */
function assertThreadParticipant(actor, thread) {
  // Admin 监管视图：平台运营者可查看任意会话（配合 loadParticipantThreads 的全量列表）
  if (actor.role === ROLES.ADMIN) return tp.normalizeParticipants(thread)

  const participants = tp.normalizeParticipants(thread)
  const staff = tp.findStaffParticipant(participants, actor.sid)

  if (staff) {
    // 单店终端：会话必须挂在 actor 自己的终端上
    if (actor.role === ROLES.TERMINAL && actor.terminalId) {
      const threadTerminalId = staff.terminal_id || thread.terminal_id || ''
      if (threadTerminalId && threadTerminalId !== actor.terminalId) {
        const err = new Error('无权访问该会话')
        err.statusCode = 403
        throw err
      }
    }
    return participants
  }

  const err = new Error('无权访问该会话')
  err.statusCode = 403
  throw err
}

/** 会话对方（患者）信息 */
async function resolveThreadPatient(thread) {
  const patientId = thread.patient_id || (tp.findPatientParticipant(tp.normalizeParticipants(thread)) || {}).id
  if (!patientId) return { patientId: '', profile: {} }

  const profileRes = await db.collection('patient_profile')
    .doc(patientId)
    .get()
    .catch(() => null)
  return { patientId, profile: (profileRes && profileRes.data) || {} }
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

/* ------------------------------------------------------------------ */
/* 打卡率 / 症状改善率 / 干预依从性（需求 12）                          */
/* ------------------------------------------------------------------ */

/** 保留 1 位小数 */
function round1(n) {
  return Math.round(n * 10) / 10
}

/**
 * 连续打卡天数（口径同 patient 端 calcStreak）
 *
 * day_status 里 has_record / no_symptom 都算「已打卡」；
 * 今天还没记录不算断签，从昨天继续往回数。
 *
 * @param {Set<string>} recordedDates 已打卡日期串集合（YYYY-MM-DD）
 */
function calcCheckinStreak(recordedDates) {
  let streak = 0
  const cursor = new Date()
  for (let i = 0; i < 400; i++) {
    const key = formatDate(cursor)
    if (recordedDates.has(key)) {
      streak++
    } else if (i > 0) {
      break
    }
    cursor.setDate(cursor.getDate() - 1)
  }
  return streak
}

/**
 * 症状严重度「近 14 天 vs 前 14 天」分窗汇总（症状改善率口径，需求 12）
 *
 *   近 14 天 = 含今天往前 14 天；前 14 天 = 再往前 14 天
 *   每条症状记录里的每个症状条目（severity）计入其所在窗口
 *
 * @param {Array} rows symptom_record 行（created_at + symptoms[].severity）
 * @param {Function} keyOf 分组键（工作台按 openid；患者详情固定一个 key）
 * @returns {Map<string, {prevSum, prevN, recSum, recN}>}
 */
function groupSeverityWindows(rows, keyOf) {
  const recentStart = new Date(`${daysAgo(13)}T00:00:00`).getTime()
  const recentEnd = new Date(`${daysAgo(0)}T23:59:59`).getTime()
  const prevStart = new Date(`${daysAgo(27)}T00:00:00`).getTime()
  const prevEnd = new Date(`${daysAgo(14)}T23:59:59`).getTime()

  const map = new Map()
  ;(rows || []).forEach((r) => {
    const key = keyOf(r)
    if (!key || !r.created_at) return
    const inPrev = r.created_at >= prevStart && r.created_at <= prevEnd
    const inRecent = r.created_at >= recentStart && r.created_at <= recentEnd
    if (!inPrev && !inRecent) return

    const entry = map.get(key) || { prevSum: 0, prevN: 0, recSum: 0, recN: 0 }
    ;(r.symptoms || []).forEach((s) => {
      const sev = Number(s.severity) || 0
      if (inPrev) {
        entry.prevSum += sev
        entry.prevN += 1
      } else {
        entry.recSum += sev
        entry.recN += 1
      }
    })
    map.set(key, entry)
  })
  return map
}

/**
 * 分窗汇总 → 症状改善判定
 *
 * 数据不足（任一窗口 0 条症状）不参与判定 —— 改善率分母只算数据足够的患者。
 */
function toSeverityTrend(entry) {
  const prevCount = entry ? entry.prevN : 0
  const recentCount = entry ? entry.recN : 0
  if (!entry || entry.prevN === 0 || entry.recN === 0) {
    return { sufficient: false, prevAvg: 0, recentAvg: 0, change: 0, prevCount, recentCount, improved: false }
  }
  const prevAvg = round1(entry.prevSum / entry.prevN)
  const recentAvg = round1(entry.recSum / entry.recN)
  return {
    sufficient: true,
    prevAvg,
    recentAvg,
    change: round1(recentAvg - prevAvg),
    prevCount,
    recentCount,
    improved: recentAvg < prevAvg,
  }
}

/**
 * 干预依从性（近 30 天，需求 12）
 *
 * 口径：
 *   - actual 实际 = 近 30 天里有任一 intervention_record 的天数
 *   - planned 计划 = 生效护理方案（status=active）的计划天数，
 *     取条目 duration_days 的最大值（方案周期），上限 30；无生效方案按 30 天算
 *   - days 近 30 天逐日明细，供前端画依从性格子
 *
 * @param {Map<string, Array>} intByDate 日期 → 干预记录数组
 * @param {Array} plans care_plan 行
 */
function buildInterventionAdherence(intByDate, plans) {
  const windowDates = []
  for (let i = 29; i >= 0; i--) windowDates.push(daysAgo(i))

  const days = windowDates.map((date) => {
    const count = (intByDate.get(date) || []).length
    return { date, done: count > 0, count }
  })
  const actual = days.filter((d) => d.done).length

  let planned = 0
  ;(plans || []).forEach((p) => {
    if (p.status !== 'active') return
    const maxDuration = (p.items || []).reduce((m, i) => Math.max(m, Number(i.duration_days) || 0), 0)
    if (maxDuration > planned) planned = maxDuration
  })
  // 无生效方案（或方案没有周期信息）按 30 天算；上限 30（窗口就是 30 天）
  planned = planned > 0 ? Math.min(planned, 30) : 30

  return { actual, planned, rate: planned > 0 ? actual / planned : 0, days }
}

/**
 * 看板指标
 *
 * DED 看板：待回复消息数 · 我的患者数/近7天活跃数 ·
 * 依从性分布（近7天记录天数 0/1-3/4-7 天人数）· 患者群高发时段 · 消息响应时长中位数 ·
 * 今日打卡率（需求 12）· 症状改善率（需求 12）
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
      todayCheckinRate: { checkedIn: 0, total: 0, rate: 0 },
      improvementRate: { improved: 0, evaluated: 0, rate: 0 },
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

  // 今日打卡率（需求 12）：绑定患者中今天有打卡记录（day_status=has_record）的占比
  const todayRecordedOpenids = new Set(
    (statusRes.data || [])
      .filter((r) => r.date === todayStr && r.status === 'has_record')
      .map((r) => r._openid)
  )
  const checkedIn = patientIds.filter((pid) => {
    const openid = openidByPatient.get(pid)
    return openid ? todayRecordedOpenids.has(openid) : false
  }).length
  const todayCheckinRate = {
    checkedIn,
    total: patientIds.length,
    rate: patientIds.length > 0 ? checkedIn / patientIds.length : 0,
  }

  // 症状改善率（需求 12）：近 14 天平均严重度低于前 14 天的患者占比
  // 数据不足（任一窗口没有症状记录）的患者不计入分母
  const sevByOpenid = groupSeverityWindows(symRes.data || [], (r) => r._openid)
  let improved = 0
  let evaluated = 0
  patientIds.forEach((pid) => {
    const trend = toSeverityTrend(sevByOpenid.get(openidByPatient.get(pid)))
    if (!trend.sufficient) return
    evaluated++
    if (trend.improved) improved++
  })
  const improvementRate = {
    improved,
    evaluated,
    rate: evaluated > 0 ? improved / evaluated : 0,
  }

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
    todayCheckinRate,
    improvementRate,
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

/* ------------------------------------------------------------------ */
/* 患者数据授权（需求 13）                                              */
/* ------------------------------------------------------------------ */

/**
 * 断言终端人员可查看该患者
 *
 * 归属口径与 getTerminalPatients 一致（patient_terminal）：
 *   - 单店账号：患者挂在本终端名下
 *   - 连锁总部（isChainHQ）：患者挂在本连锁任一网点
 *
 * @throws 403
 */
async function assertPatientLinkedToTerminal(actor, patientId) {
  const deny = () => {
    const err = new Error('无权访问该患者数据')
    err.statusCode = 403
    return err
  }

  const linkRes = await db.collection('patient_terminal')
    .where({ patient_id: patientId })
    .limit(50)
    .get()
    .catch(() => ({ data: [] }))
  const links = linkRes.data || []
  if (links.length === 0) throw deny()

  if (!isChainHQ(actor)) {
    if (!actor.terminalId) throw deny()
    if (!links.some((l) => l.terminal_id === actor.terminalId)) throw deny()
    return
  }

  const terminalIds = [...new Set(links.map((l) => l.terminal_id))]
  const termRes = await db.collection('terminal')
    .where({ _id: _.in(terminalIds) })
    .limit(50)
    .get()
    .catch(() => ({ data: [] }))
  if (!(termRes.data || []).some((t) => t.org_id === actor.orgId)) throw deny()
}

/**
 * 解析访问者对患者两类医疗数据（检查报告 / 用药记录）的可见性
 *
 * 规则（需求 13）：
 *   - 绑定医生：默认可见（检查报告、用药记录只对绑定医生默认开放）
 *   - 终端人员 / 未绑定医生（咨询场景）：需患者批准且未过期的授权覆盖对应范围
 *   - 经销商：永远不可见（scope.js 铁律「经销商永远不能访问患者健康数据」）
 *   - admin：平台管理角色，与绑定医生同权
 *
 * @returns {Promise<{ medical_report: boolean, prescription: boolean }>}
 */
async function resolveMedicalAccess(actor, patientId) {
  const denied = { medical_report: false, prescription: false }
  if (!actor || !patientId) return denied
  if (actor.role === ROLES.DISTRIBUTOR) return denied
  if (actor.role === ROLES.ADMIN) return { medical_report: true, prescription: true }

  if (actor.role === ROLES.DOCTOR) {
    const boundRes = await db.collection('doctor_patient_binding')
      .where({ doctor_id: actor.sid, patient_id: patientId, status: 'active' })
      .limit(1)
      .get()
      .catch(() => ({ data: [] }))
    if (boundRes.data && boundRes.data.length > 0) {
      return { medical_report: true, prescription: true }
    }
  }

  // 终端人员 / 未绑定医生：只认患者批准的有效授权（读时惰性过期）
  const scope = await accessGrants.assertScope(actor.sid, patientId)
  return {
    medical_report: scope.ranges.includes(accessGrants.RANGES.MEDICAL_REPORT),
    prescription: scope.ranges.includes(accessGrants.RANGES.PRESCRIPTION),
  }
}

/**
 * 检查报告行（medical_report 只存 _openid，先翻译成 patient_id 口径）
 */
async function loadMedicalReportRows(patientId, openid) {
  const targetOpenid = openid || ((await resolvePatientOpenids([patientId])).get(patientId) || '')
  if (!targetOpenid) return []

  const res = await db.collection('medical_report')
    .where({ _openid: targetOpenid })
    .orderBy('created_at', 'desc')
    .limit(50)
    .get()
    .catch(() => ({ data: [] }))
  return (res.data || []).map((r) => ({
    id: r._id,
    name: r.name || '检查报告',
    type: r.type || 'image',
    file_id: r.file_id || '',
    created_at: r.created_at || null,
  }))
}

/**
 * 用药记录行（patient_prescription 按 patient_id + created_at 索引）
 */
async function loadPrescriptionRows(patientId) {
  const res = await db.collection('patient_prescription')
    .where({ patient_id: patientId })
    .orderBy('created_at', 'desc')
    .limit(50)
    .get()
    .catch(() => ({ data: [] }))
  return (res.data || []).map((r) => ({
    id: r._id,
    name: r.name || '用药记录',
    file_id: r.file_id || '',
    valid_until: r.valid_until || null,
    created_at: r.created_at || null,
  }))
}

/**
 * 发起患者数据授权申请（医生 / 终端 / 经销商）
 *
 * 需求 13：终端人员（及经销商）要看患者的检查报告 / 用药记录，需先向患者申请，
 * 患者批准后在授权期限内可见。申请人信息只从 actor 解析，绝不读客户端入参。
 *
 * payload: { patientId, ranges:[], durationDays, renewFrom? }
 *   durationDays ∈ 7/30/90/180/365（1周/1月/3月/6月/12个月）
 *   renewFrom 续期时指向被续期的旧授权记录（新记录写 renew_from）
 */
async function requestPatientAccess(event, payload) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireRole(actor, ROLES.DOCTOR, ROLES.TERMINAL, ROLES.DISTRIBUTOR)

  return accessGrants.createRequest(
    event,
    {
      patient_id: String((payload && (payload.patientId || payload.patient_id)) || '').trim(),
      ranges: (payload && payload.ranges) || [],
      duration_days: (payload && (payload.durationDays || payload.duration_days)) || null,
    },
    {
      applicantId: actor.sid,
      applicantRole: actor.role,
      applicantName: actor.name,
      applicantTerminalId: actor.terminalId,
      applicantOrgId: actor.orgId,
      renewFrom: (payload && (payload.renewFrom || payload.renew_from)) || null,
    },
  )
}

/**
 * 申请「派专人与患者沟通」权限（经销商，需求 11）
 *
 * 这不是医疗数据授权，是「沟通资格」：经销商派专员与患者沟通、叮嘱使用方法，
 * 默认关闭，须患者批准后才能对该患者发起会话。审批方是患者 ——
 * 复用 patient_access_grant 的申请 / 批准 / 到期 / 撤销状态机
 * （范围 communication，见 access-grants.RANGES.COMMUNICATION）。
 *
 * payload: { patientId, durationDays, renewFrom? }
 *   durationDays ∈ 7/30/90/180/365（1周/1月/3月/6月/12个月）
 */
async function requestCommunicationAccess(event, payload) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireRole(actor, ROLES.DISTRIBUTOR)

  return accessGrants.createRequest(
    event,
    {
      patient_id: String((payload && (payload.patientId || payload.patient_id)) || '').trim(),
      ranges: [accessGrants.RANGES.COMMUNICATION],
      duration_days: (payload && (payload.durationDays || payload.duration_days)) || null,
    },
    {
      applicantId: actor.sid,
      applicantRole: actor.role,
      applicantName: actor.name,
      applicantTerminalId: actor.terminalId,
      applicantOrgId: actor.orgId,
      renewFrom: (payload && (payload.renewFrom || payload.renew_from)) || null,
    },
  )
}

/**
 * 患者用药记录列表（医生 / 终端查看）
 *
 * 可见性口径（需求 13，见 resolveMedicalAccess）：
 *   绑定医生直接可见；终端 / 未绑定医生需有效授权覆盖 prescription；经销商不可见。
 *
 * payload: { patientId }
 */
async function listPrescriptions(event, payload) {
  const actor = await requireParticipant(event)
  const patientId = String((payload && (payload.patientId || payload.patient_id)) || '').trim()
  if (!patientId) return fail('缺少患者标识')

  const access = await resolveMedicalAccess(actor, patientId)
  if (!access.prescription) return fail('无权查看该患者用药记录（需患者授权）', 403)

  return { prescriptions: await loadPrescriptionRows(patientId) }
}

/**
 * 患者检查报告列表（可见性口径同 listPrescriptions，范围 medical_report）
 *
 * payload: { patientId }
 */
async function listMedicalReports(event, payload) {
  const actor = await requireParticipant(event)
  const patientId = String((payload && (payload.patientId || payload.patient_id)) || '').trim()
  if (!patientId) return fail('缺少患者标识')

  const access = await resolveMedicalAccess(actor, patientId)
  if (!access.medical_report) return fail('无权查看该患者检查报告（需患者授权）', 403)

  return { reports: await loadMedicalReportRows(patientId) }
}

/**
 * 患者详情：档案 + 近 N 天热力图 + 记录明细
 *
 * 需求 12 追加：checkinStreak（连续打卡）· recentSymptoms（近 30 天症状频次）·
 * severityTrend（近 14 天 vs 前 14 天平均严重度，症状改善率的可解释性）·
 * interventionAdherence（近 30 天干预依从性）· productUsage（产品使用与复购）
 */
async function getPatientDetail(event, payload) {
  const actor = await requireParticipant(event)
  const patientId = String(payload.patientId || '')
  if (!patientId) return fail('缺少患者标识')

  // 越权防护（需求 13）：
  //   医生需与该患者有 active 绑定；终端需患者挂在本终端 / 本连锁
  //   （症状热力图、干预记录对绑定医生和终端人员默认开放）；
  //   经销商永远 403（scope.js 铁律「经销商永远不能访问患者健康数据」）
  if (actor.role === ROLES.TERMINAL) {
    await assertPatientLinkedToTerminal(actor, patientId)
  } else {
    await assertPatientInScope(actor, patientId)
  }

  // 医疗数据（检查报告 / 用药记录）按角色与患者授权裁剪：
  //   未获授权时字段缺失（不是空数组），前端据此显示「需患者授权」
  const medicalAccess = await resolveMedicalAccess(actor, patientId)

  const range = [7, 30, 90].includes(Number(payload.range)) ? Number(payload.range) : 30
  const todayStr = today()
  // 症状 / 干预记录至少取 30 天：症状改善率（28 天分窗）、干预依从性与近 30 天症状频次
  // 不随档案的 range 缩小，保证新增指标口径恒定
  const fetchStart = daysAgo(Math.max(range, 30))
  const startTs = new Date(`${fetchStart}T00:00:00`).getTime()
  const endTs = new Date(`${todayStr}T23:59:59`).getTime()

  const [profileRes, planRes] = await Promise.all([
    db.collection('patient_profile').doc(patientId).get().catch(() => null),
    db.collection('care_plan')
      .where({ patient_id: patientId })
      .orderBy('start_date', 'desc')
      .limit(20)
      .get(),
  ])

  // 产品使用明细（P1 复购链路）：产品 / 品牌 / 购买与复购信息，口径同 getPatientRepurchaseGroups
  const usageGroups = await getPatientRepurchaseGroups([patientId])
  const productUsage = usageGroups.length > 0 ? usageGroups[0].items : []

  // 记录集合用 _openid 存，患者档案用 _id —— 必须先翻译
  const profile = (profileRes && profileRes.data) || {}
  const openid = profile.openid || ''
  if (!openid) {
    const base = {
      patientId,
      userCode: profile.user_code || '',
      nickname: profile.nickname || '',
      dates: [],
      cells: [],
      stats: { totalCells: 0, symptomCells: 0, interventionCells: 0, avgPeak: 0, severeDays: 0, recordedDays: 0, totalDays: range },
      records: {},
      plans: planRes.data || [],
      checkinStreak: 0,
      recentSymptoms: {},
      severityTrend: toSeverityTrend(null),
      interventionAdherence: buildInterventionAdherence(new Map(), planRes.data || []),
      productUsage,
    }
    if (medicalAccess.medical_report) {
      base.medical_reports = await loadMedicalReportRows(patientId, openid)
    }
    if (medicalAccess.prescription) {
      base.prescriptions = await loadPrescriptionRows(patientId)
    }
    return base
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
    // day_status 多取一段：连续打卡最多回看 120 天（口径同 patient 端 calcStreak）
    db.collection('day_status')
      .where({ _openid: openid, date: _.gte(daysAgo(119)).and(_.lte(todayStr)) })
      .limit(400)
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

  // 连续打卡天数（需求 12）：has_record / no_symptom 都算打卡，今天没记不算断签
  const recordedDates = new Set(
    (statusRes.data || [])
      .filter((r) => r.status === 'has_record' || r.status === 'no_symptom')
      .map((r) => r.date)
  )
  const checkinStreak = calcCheckinStreak(recordedDates)

  // 近 30 天症状频次（需求 12）：症状 code → 次数
  const recent30Ts = new Date(`${daysAgo(29)}T00:00:00`).getTime()
  const recentSymptoms = {}
  ;(symRes.data || []).forEach((r) => {
    if (r.created_at < recent30Ts) return
    ;(r.symptoms || []).forEach((s) => {
      if (!s.code) return
      recentSymptoms[s.code] = (recentSymptoms[s.code] || 0) + 1
    })
  })

  // 症状改善（近 14 天 vs 前 14 天平均严重度）—— 症状改善率的患者级可解释性（需求 12）
  const severityTrend = toSeverityTrend(groupSeverityWindows(symRes.data || [], () => patientId).get(patientId))

  // 干预依从性（近 30 天，需求 12）
  const interventionAdherence = buildInterventionAdherence(intByDate, planRes.data || [])

  const result = {
    patientId,
    userCode: profile.user_code || '',
    nickname: profile.nickname || '',
    dates,
    cells,
    stats,
    records,
    plans: planRes.data || [],
    checkinStreak,
    recentSymptoms,
    severityTrend,
    interventionAdherence,
    productUsage,
  }
  if (medicalAccess.medical_report) {
    result.medical_reports = await loadMedicalReportRows(patientId, openid)
  }
  if (medicalAccess.prescription) {
    result.prescriptions = await loadPrescriptionRows(patientId)
  }
  return result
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
 * 取当前 actor 参与的全部会话
 *
 * 两路合并：
 *   1. participants.id 命中（新版会话，索引 participants_id_last）
 *   2. doctor_id 命中（老会话，迁移前兜底；迁移后与第 1 路重复，按 id 去重）
 *
 * 单店终端额外过滤：只看自己终端名下的会话，不看同连锁其他网点。
 */
async function loadParticipantThreads(actor) {
  // Admin 监管视图：平台运营者看全量会话（与 replyMessage 的 admin 代回复语义配套）
  if (actor.role === ROLES.ADMIN) {
    const allRes = await db.collection('message_thread')
      .orderBy('last_message_at', 'desc')
      .limit(100)
      .get()
      .catch(() => ({ data: [] }))
    return allRes.data || []
  }

  const byId = new Map()

  const participantsRes = await db.collection('message_thread')
    .where({ 'participants.id': actor.sid })
    .orderBy('last_message_at', 'desc')
    .limit(100)
    .get()
    .catch(() => ({ data: [] }))

  const legacyRes = await db.collection('message_thread')
    .where({ doctor_id: actor.sid })
    .orderBy('last_message_at', 'desc')
    .limit(100)
    .get()
    .catch(() => ({ data: [] }))

  const merged = [...(participantsRes.data || []), ...(legacyRes.data || [])]
  merged.forEach((t) => byId.set(t._id, t))

  const threads = [...byId.values()]

  // 单店终端：只保留本终端的会话
  if (actor.role === ROLES.TERMINAL && actor.terminalId) {
    return threads.filter((t) => {
      const participants = tp.normalizeParticipants(t)
      const staff = tp.findStaffParticipant(participants, actor.sid)
      const threadTerminalId = (staff && staff.terminal_id) || t.terminal_id || ''
      return !threadTerminalId || threadTerminalId === actor.terminalId
    })
  }

  threads.sort((a, b) => (b.last_message_at || 0) - (a.last_message_at || 0))
  return threads
}

/**
 * 会话列表（参与方视角：医生 / 终端 / 经销商 / Admin）
 *
 * 归属判定改用 participants：只要会话的参与方里有自己，就能看到。
 * 老会话（还没有 participants）回落到 doctor_id 查询，
 * 迁移脚本跑完后两者等价。
 */
async function listThreads(event, payload) {
  const actor = await requireParticipant(event)

  const threads = await loadParticipantThreads(actor)
  if (threads.length === 0) return { threads: [] }

  // 关联患者信息
  const patientIds = threads.map((t) => t.patient_id).filter(Boolean)
  const profileMap = new Map()
  if (patientIds.length > 0) {
    const profileRes = await db.collection('patient_profile')
      .where({ _id: _.in(patientIds) })
      .limit(200)
      .get()
    ;(profileRes.data || []).forEach((p) => profileMap.set(p._id, p))
  }

  return {
    threads: threads.map((t) => {
      const profile = profileMap.get(t.patient_id) || {}
      const threadType = tp.normalizeThreadType(t)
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
        // 会话类型 + 对方角色（医生视角对方是患者；终端视角对方也是患者）
        threadType,
        counterpartyRole: 'patient',
        counterpartyName: profile.nickname || profile.user_code || '患者',
        // 结算状态：待患者确认 / 已结算 / 已拒绝
        settlementStatus: t.settlement_status || (t.resolved ? 'settled' : 'none'),
        pendingAmount: t.pending_amount || 0,
      }
    }),
  }
}

/**
 * 会话详情（参与方视角）
 *
 * 越权：当前登录人必须在会话的 participants 里（老会话回落到 doctor_id）。
 */
async function getMessages(event, payload) {
  const actor = await requireParticipant(event)
  const threadId = String(payload.threadId || '')
  if (!threadId) return fail('缺少会话标识')

  const threadRes = await db.collection('message_thread').doc(threadId).get().catch(() => null)
  const thread = threadRes && threadRes.data
  if (!thread) return fail('会话不存在')
  assertThreadParticipant(actor, thread)

  // 经销商型会话：沟通授权撤销后不再可读。
  // 撤销是患者对「继续被联系」的控制手段，只禁回复不禁查看等于没撤。
  if (tp.normalizeThreadType(thread) === tp.THREAD_TYPES.DISTRIBUTOR && actor.role === ROLES.DISTRIBUTOR) {
    const patientId = thread.patient_id || (tp.findPatientParticipant(tp.normalizeParticipants(thread)) || {}).id
    const ranges = await accessGrants.getEffectiveRanges(actor.sid, patientId)
    if (!ranges.includes(accessGrants.RANGES.COMMUNICATION)) {
      return fail('患者已撤销沟通授权，无法查看该会话')
    }
  }

  const res = await db.collection('message')
    .where({ thread_id: threadId })
    .orderBy('created_at', 'asc')
    .limit(200)
    .get()

  // 标记服务方侧已读
  // Admin 监管浏览不算已读 —— 否则运营翻一眼就把医生的未读角标清了，医生会漏回患者
  if (actor.role !== ROLES.ADMIN && (thread.doctor_unread || 0) > 0) {
    await db.collection('message_thread').doc(threadId).update({
      data: { doctor_unread: 0 },
    })
  }

  const { profile } = await resolveThreadPatient(thread)

  // 当前登录人在本会话中的角色（前端据此判断气泡靠左还是靠右）
  // Admin 不是会话参与方，但代回复记为 doctor（见 replyMessage 的 fromRole 映射），
  // 所以监管视图统一按 doctor 归位，自己的发言才靠右
  const staffParticipant = tp.findStaffParticipant(
    tp.normalizeParticipants(thread),
    actor.sid
  )
  const myRole =
    actor.role === ROLES.ADMIN
      ? tp.THREAD_TYPES.DOCTOR
      : (staffParticipant && staffParticipant.role) || tp.normalizeThreadType(thread)

  return {
    threadId,
    patientId: thread.patient_id,
    userCode: profile.user_code || '',
    nickname: profile.nickname || '',
    threadType: tp.normalizeThreadType(thread),
    myRole,
    counterpartyRole: 'patient',
    counterpartyName: profile.nickname || profile.user_code || '患者',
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
 * 会话回复
 *
 * 资金模型（两段式结算，避免患者被重复扣费）：
 *   1. 服务方回复 → 记入「托管款」pendingAmount，暂不动患者余额
 *   2. 患者点「已解决」→ 从患者余额真正扣款，划入服务方账户
 *
 * 早期实现是「回复时直接扣患者 5 分 + 划拨时再扣 5 分」，
 * 患者实际付了两遍，且「已解决」由医生点 —— 等于医生给自己发钱。
 * 现在回归方案文档的约定：结算权在患者。
 *
 * 计费口径（2026-11-29 拍板）：
 *   - 医生型会话：回复计 5 分，计入待结算（沿用原口径）
 *   - 终端 / 经销商型会话：本轮统一 0 分 —— 经销商本就无结算概念，
 *     终端计费与否待产品定，先不扣分、不进结算，避免误扣患者积分
 */
async function replyMessage(event, payload) {
  const actor = await requireParticipant(event)
  const threadId = String(payload.threadId || '')
  const content = String(payload.content || '').trim().slice(0, 500)

  if (!threadId) return fail('缺少会话标识')
  if (!content) return fail('回复内容不能为空')

  const threadRes = await db.collection('message_thread').doc(threadId).get().catch(() => null)
  const thread = threadRes && threadRes.data
  if (!thread) return fail('会话不存在')
  assertThreadParticipant(actor, thread)
  if (thread.resolved === true) {
    return fail('该咨询已标记为已解决，无法继续回复')
  }

  // 内容安全审核（回复也是 UGC，必须过审）
  //   status='reject'      → 内容违规，拦截
  //   status='unavailable' → 审核服务不可用（权限没开通 / 配额耗尽）。
  //     这不是内容有问题，放行但打标 + 记审计 —— 否则审核服务一挂，
  //     医生和患者全都发不出消息。
  const sec = await security.checkText(content, {
    scene: security.SCENES.CHAT,
    openid: thread.patient_openid,
  })
  if (!sec.ok && sec.status === security.STATUS.REJECT) {
    return fail(sec.message)
  }
  if (!sec.ok) {
    await recordModerationUnavailable(actor, 'doctor_reply', content)
  }

  const now = Date.now()
  const threadType = tp.normalizeThreadType(thread)
  const isBillable = threadType === tp.THREAD_TYPES.DOCTOR
  const cost = isBillable ? POINTS.MESSAGE_REPLY : 0
  const fromRole = actor.role === ROLES.ADMIN ? tp.THREAD_TYPES.DOCTOR : actor.role

  // 经销商型会话：沟通授权到期 / 患者撤销后，不能再继续回复。
  // 患者随时可撤销沟通资格 —— 撤销后如果还能回，患者就失去了唯一的控制手段。
  // 医生型会话不受此限（医患关系由 doctor_patient_binding 管理）。
  if (threadType === tp.THREAD_TYPES.DISTRIBUTOR && actor.role === ROLES.DISTRIBUTOR) {
    const patientId = thread.patient_id || (tp.findPatientParticipant(tp.normalizeParticipants(thread)) || {}).id
    const ranges = await accessGrants.getEffectiveRanges(actor.sid, patientId)
    if (!ranges.includes(accessGrants.RANGES.COMMUNICATION)) {
      return fail('患者已撤销沟通授权，无法继续回复')
    }
  }

  // 校验患者余额：余额不足时不允许继续回复（避免做完服务收不到钱）
  let patientBalance = null
  if (isBillable) {
    patientBalance = await points.getBalance(thread.patient_openid, 'patient')
    if (patientBalance.balance < cost) {
      return fail('患者积分余额不足，无法回复')
    }
  }

  await tp.appendMessage({
    threadId,
    fromRole,
    fromId: actor.sid,
    fromIdType: 'staff',
    content,
    costPoints: cost,
    createdAt: now,
  })

  // 累计待结算金额（不计费的会话不动 pending_amount）
  const pendingAmount = isBillable ? (thread.pending_amount || 0) + cost : thread.pending_amount || 0

  const updateData = {
    last_message_at: now,
    last_preview: content.slice(0, 50),
    patient_unread: (thread.patient_unread || 0) + 1,
    // 服务方已回复，不再需要人工
    needs_human: false,
  }
  // 服务方已回复 → Agent 不再自动回复该会话
  updateData.doctor_replied = true
  // Admin 代回复：消息已由平台处理，顺手清掉服务方未读（浏览不清，回复才清）
  if (actor.role === ROLES.ADMIN) {
    updateData.doctor_unread = 0
  }
  if (isBillable) {
    // 待结算金额（患者确认后才会真正扣款）
    updateData.pending_amount = pendingAmount
    // 提示患者确认结算
    updateData.awaiting_settlement = true
  }

  await db.collection('message_thread').doc(threadId).update({ data: updateData })

  return {
    threadId,
    fromRole,
    costPoints: cost,
    pendingAmount,
    patientBalance: patientBalance ? patientBalance.balance : null,
  }
}

/**
 * 终端 / 患者建立会话
 *
 * 需求 3：终端（单店）应能与本终端患者沟通。
 * 两种发起方：
 *   - 患者侧（小程序）：patientId + terminalId → 找到该终端的员工并建会话
 *   - 终端侧（后台）：actor 自己就是终端员工，只需 patientId
 *
 * 幂等：同一 (terminal, patient) 只有一条会话。
 */
async function startTerminalThread(event, payload) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  if (!actor || actor.type !== 'staff') {
    const err = new Error('未登录或登录已过期')
    err.statusCode = 401
    throw err
  }
  if (actor.role !== ROLES.TERMINAL && actor.role !== ROLES.ADMIN) {
    const err = new Error('仅终端账号可发起终端会话')
    err.statusCode = 403
    throw err
  }

  const patientId = String((payload && payload.patientId) || '').trim()
  if (!patientId) return fail('缺少患者标识')

  // 终端 id：终端侧发起用自己；管理员可显式指定（供患者侧调用）
  let terminalId = actor.terminalId || ''
  const requested = String((payload && payload.terminalId) || '').trim()
  if (requested) {
    if (actor.role === ROLES.TERMINAL && actor.terminalId && requested !== actor.terminalId) {
      const err = new Error('无权访问该终端')
      err.statusCode = 403
      throw err
    }
    terminalId = requested
  }
  if (!terminalId) return fail('当前账号未关联终端')

  const terminalRes = await db.collection('terminal').doc(terminalId).get().catch(() => null)
  const terminal = terminalRes && terminalRes.data
  if (!terminal) return fail('终端不存在')

  const profileRes = await db.collection('patient_profile')
    .doc(patientId)
    .get()
    .catch(() => null)
  const profile = (profileRes && profileRes.data) || {}
  if (!profile.openid && !profile._id) return fail('患者不存在')

  const result = await tp.createOrReuseThread({
    threadType: tp.THREAD_TYPES.TERMINAL,
    serviceId: actor.sid,
    serviceName: actor.name || terminal.name || '',
    terminalId,
    orgId: terminal.org_id || actor.orgId || null,
    patientId,
    patientOpenid: profile.openid || '',
    patientName: profile.nickname || '',
  })

  return {
    threadId: result.threadId,
    created: result.created,
    terminalId,
    terminalName: terminal.name || '',
    patientId,
    userCode: profile.user_code || '',
    nickname: profile.nickname || '',
  }
}

/**
 * 经销商与患者建立会话（需求 11：派专人沟通，须患者批准）
 *
 * 与终端会话的差别：终端与本终端患者沟通默认可用（需求 3），
 * 经销商默认不可与患者沟通 —— 必须先有患者批准的 communication 授权
 * （requestCommunicationAccess → 患者批准），批准后才能发起会话。
 * admin 为平台角色，不受沟通授权限制。
 *
 * 幂等：同一 (distributor, patient) 只有一条会话。
 */
async function startDistributorThread(event, payload) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  if (!actor || actor.type !== 'staff') {
    const err = new Error('未登录或登录已过期')
    err.statusCode = 401
    throw err
  }
  if (actor.role !== ROLES.DISTRIBUTOR && actor.role !== ROLES.ADMIN) {
    const err = new Error('仅经销商账号可发起沟通会话')
    err.statusCode = 403
    throw err
  }

  const patientId = String((payload && payload.patientId) || '').trim()
  if (!patientId) return fail('缺少患者标识')

  // 沟通权限（需求 11）：经销商默认不可与患者沟通，须患者批准
  if (actor.role === ROLES.DISTRIBUTOR) {
    const ranges = await accessGrants.getEffectiveRanges(actor.sid, patientId)
    if (!ranges.includes(accessGrants.RANGES.COMMUNICATION)) {
      return fail('需患者批准「派专人沟通」后才能发起会话')
    }
  }

  const profileRes = await db.collection('patient_profile')
    .doc(patientId)
    .get()
    .catch(() => null)
  const profile = (profileRes && profileRes.data) || {}
  if (!profile.openid && !profile._id) return fail('患者不存在')

  const result = await tp.createOrReuseThread({
    threadType: tp.THREAD_TYPES.DISTRIBUTOR,
    serviceId: actor.sid,
    serviceName: actor.name || '',
    terminalId: null,
    orgId: actor.orgId || null,
    patientId,
    patientOpenid: profile.openid || '',
    patientName: profile.nickname || '',
  })

  return {
    threadId: result.threadId,
    created: result.created,
    patientId,
    userCode: profile.user_code || '',
    nickname: profile.nickname || '',
  }
}

/**
 * 医生主动发起与患者的会话（startDoctorThread）
 *
 * 为什么需要：患者端「发起咨询」必须先有医患绑定关系（doctor_patient_binding），
 * 绑定只能由 DED 输入患者绑定码建立。拿到绑定码后如果 DED 只能等患者先发消息，
 * 「患者付了积分却不知道医生有没有看」—— 主动发起的第一条消息（护理建议 / 复查提醒）
 * 能把这条链路闭合，也符合「患者对医生对话要便捷」的需求。
 *
 * 幂等：同一 (doctor, patient) 只有一条会话，复用已有会话不新建。
 */
async function startDoctorThread(event, payload) {
  const actor = await requireDoctor(event)
  const patientId = String((payload && payload.patientId) || '').trim()
  if (!patientId) return fail('缺少患者标识')

  // 患者必须已与该 DED 建立绑定关系 —— 不能凭 patientId 就能给任意患者建会话
  const bindingRes = await db.collection('doctor_patient_binding')
    .where({ doctor_id: actor.sid, patient_id: patientId, status: 'active' })
    .limit(1)
    .get()
  if (!bindingRes.data || bindingRes.data.length === 0) {
    return fail('尚未与该患者建立关系，请先用绑定码绑定')
  }

  const profileRes = await db.collection('patient_profile')
    .doc(patientId)
    .get()
    .catch(() => null)
  const profile = (profileRes && profileRes.data) || {}
  if (!profile.openid && !profile._id) return fail('患者不存在')

  const result = await tp.createOrReuseThread({
    threadType: tp.THREAD_TYPES.DOCTOR,
    serviceId: actor.sid,
    serviceName: actor.name || '医生',
    terminalId: null,
    orgId: actor.orgId || null,
    patientId,
    patientOpenid: profile.openid || '',
    patientName: profile.nickname || '',
  })

  return {
    threadId: result.threadId,
    created: result.created,
    patientId,
    userCode: profile.user_code || '',
    nickname: profile.nickname || '',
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
  assertThreadParticipant(actor, thread)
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
  const actor = await requireParticipant(event)
  const threadId = String(payload.threadId || '')
  if (!threadId) return fail('缺少会话标识')

  const threadRes = await db.collection('message_thread').doc(threadId).get().catch(() => null)
  const thread = threadRes && threadRes.data
  if (!thread) return fail('会话不存在')
  assertThreadParticipant(actor, thread)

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
      patientId: profile._id,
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
    patientId: profile._id,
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
 * 机构 CRM 字段（选填，字段名与 web 端表单 / src/utils/types.ts Organization 一致）
 *
 * 必填仅 name / type，其余字段「必填有限、信息必须全」，行内编辑可随时补录。
 */
const ORG_FIELD_SPECS = [
  { key: 'legal_name', max: 50 },
  { key: 'credit_code', max: 32 },
  { key: 'contact_name', max: 20 },
  { key: 'province', max: 20 },
  { key: 'city', max: 20 },
  { key: 'address', max: 100 },
  { key: 'license_no', max: 50 },
  { key: 'business_scope', max: 200 },
  { key: 'customer_level', max: 10 },
  { key: 'source', max: 20 },
  { key: 'notes', max: 200 },
]

/**
 * 机构 CRM 字段归一：text 字段 trim + 截断；contactPhone 兼容 contact_phone 写法。
 *
 * 返回值只含 payload 里出现过的字段 —— updateOrg 靠此区分「不修改 / 清空」。
 */
function pickOrgFields(payload) {
  const out = {}
  for (const spec of ORG_FIELD_SPECS) {
    if (payload && payload[spec.key] !== undefined) {
      out[spec.key] = String(payload[spec.key] || '').trim().slice(0, spec.max)
    }
  }
  if (payload && (payload.contactPhone !== undefined || payload.contact_phone !== undefined)) {
    const raw = payload.contactPhone !== undefined ? payload.contactPhone : payload.contact_phone
    out.contact_phone = String(raw || '').trim().slice(0, 20)
  }
  return out
}

/** 统一社会信用代码唯一性（空串不校验；excludeId 行内编辑时排除自己） */
async function isCreditCodeTaken(creditCode, excludeId) {
  if (!creditCode) return false
  const res = await db.collection('organization')
    .where({ credit_code: creditCode })
    .limit(5)
    .get()
    .catch(() => ({ data: [] }))
  return (res.data || []).some((o) => o._id !== excludeId)
}

/** 机构行 → 返回结构（字段名与 web 端表单一致） */
function formatOrgRow(o) {
  return {
    id: o._id,
    name: o.name || '',
    type: o.type || '',
    status: o.status || 'active',
    contactPhone: o.contact_phone || '',
    legal_name: o.legal_name || '',
    credit_code: o.credit_code || '',
    contact_name: o.contact_name || '',
    province: o.province || '',
    city: o.city || '',
    address: o.address || '',
    license_no: o.license_no || '',
    business_scope: o.business_scope || '',
    customer_level: o.customer_level || '',
    source: o.source || '',
    notes: o.notes || '',
    createdAt: o.created_at || null,
  }
}

/**
 * 机构列表（含 CRM 全字段）
 */
async function listOrgs(event) {
  await requireAdminActor(event)

  const res = await db.collection('organization')
    .orderBy('created_at', 'desc')
    .limit(200)
    .get()
    .catch(() => ({ data: [] }))

  return {
    orgs: (res.data || []).map(formatOrgRow),
  }
}

/**
 * 新建机构
 *
 * 必填仅 name / type；其余 CRM 字段全部选填（credit_code 非空时校验唯一）。
 */
async function createOrg(event, payload) {
  await requireAdminActor(event)

  const name = String((payload && payload.name) || '').trim().slice(0, 50)
  const type = String((payload && payload.type) || '')

  if (!name) return fail('请填写机构名称')
  if (!ORG_TYPES.has(type)) return fail('机构类型无效')

  const fields = pickOrgFields(payload)

  const existRes = await db.collection('organization')
    .where({ name })
    .limit(1)
    .get()
    .catch(() => ({ data: [] }))
  if (existRes.data && existRes.data.length > 0) return fail('同名机构已存在')

  if (await isCreditCodeTaken(fields.credit_code || '', null)) {
    return fail('该统一社会信用代码已登记')
  }

  const now = Date.now()
  const doc = {
    name,
    type,
    status: 'active',
    contact_phone: '',
    ...Object.fromEntries(ORG_FIELD_SPECS.map((s) => [s.key, ''])),
    ...fields,
    created_at: now,
    updated_at: now,
  }
  const addRes = await db.collection('organization').add({ data: doc })

  return formatOrgRow({ ...doc, _id: addRes._id })
}

/**
 * 编辑机构（admin）—— CRM 字段行内编辑
 *
 * payload: { id, name?, type?, contactPhone?, legal_name?, credit_code?, ... }
 * 字段约定：undefined = 不修改；空字符串 = 清空。
 */
async function updateOrg(event, payload) {
  await requireAdminActor(event)

  const id = String((payload && payload.id) || '').trim()
  if (!id) return fail('缺少机构标识')

  const docRes = await db.collection('organization').doc(id).get().catch(() => null)
  const doc = docRes && docRes.data
  if (!doc) return fail('机构不存在')

  const data = {}

  if (payload && payload.name !== undefined) {
    const name = String(payload.name || '').trim().slice(0, 50)
    if (!name) return fail('请填写机构名称')
    const existRes = await db.collection('organization')
      .where({ name })
      .limit(2)
      .get()
      .catch(() => ({ data: [] }))
    if ((existRes.data || []).some((o) => o._id !== id)) return fail('同名机构已存在')
    data.name = name
  }
  if (payload && payload.type !== undefined) {
    const type = String(payload.type || '')
    if (!ORG_TYPES.has(type)) return fail('机构类型无效')
    data.type = type
  }

  Object.assign(data, pickOrgFields(payload))

  if (Object.prototype.hasOwnProperty.call(data, 'credit_code') &&
      (await isCreditCodeTaken(data.credit_code, id))) {
    return fail('该统一社会信用代码已登记')
  }

  data.updated_at = Date.now()
  await db.collection('organization').doc(id).update({ data })

  return formatOrgRow({ ...doc, ...data, _id: id })
}

/* ------------------------------------------------------------------ */
/* 产品管理（admin）                                                     */
/* ------------------------------------------------------------------ */

/**
 * 产品入参归一：兼容 duration_days / durationDays、registration_no / registrationNo 两种写法
 * （字段口径以 src/utils/types.ts Product 为准，HTTP 层两种写法都收）。
 *
 * 注意：产品不再从属于机构 —— 机构与产品不是从属关系，任何机构都能用系统里的产品，
 * 因此这里不再收 org_id。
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
    registrationNo:
      p.registration_no !== undefined ? p.registration_no : p.registrationNo,
    status: p.status,
  }
}

/** 数值解析：空 / 缺 → null（必填报错由调用方判断）；非数字或负数 → NaN */
function toNonNegativeNumber(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : NaN
}

/**
 * 产品行 → 返回结构（字段名与 Product 接口一致）
 *
 * legacy_org_name：存量数据里已迁移到 legacy_org_id 的原机构名（兼容旧数据展示），
 * 不再作为可筛选 / 可录入字段。
 */
function formatProductRow(p, orgMap) {
  return {
    id: p._id,
    name: p.name || '',
    brand: p.brand || '',
    category: p.category || '',
    spec: p.spec || '',
    duration_days: p.duration_days === undefined ? null : p.duration_days,
    price: p.price === undefined ? null : p.price,
    registration_no: p.registration_no || '',
    // 存量兼容字段：产品不再归属机构，仅回显历史机构名
    legacy_org_name: p.legacy_org_id ? (orgMap.get(p.legacy_org_id) || '') : '',
    // 主要属性归类（存量未归类时给默认值）
    ...attributes.toAttributeOut(p),
    status: p.status || 'active',
    // 存量数据可能没有该字段，返回 null 由前端降级显示
    created_at: p.created_at === undefined ? null : p.created_at,
  }
}

/**
 * 产品列表（admin）
 *
 * payload.status / category 均为可选精确匹配。
 * 不再支持 org_id 筛选（产品与机构无从属关系）。
 * 返回完整 Product 字段。
 */
async function listProducts(event, payload) {
  await requireAdminActor(event)

  const status = String((payload && payload.status) || '').trim()
  const category = String((payload && payload.category) || '').trim()

  if (status && status !== 'active' && status !== 'disabled') return fail('状态取值无效')

  const where = {}
  if (status) where.status = status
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

  // 历史机构名批量解析（legacy_org_id → organization.name），仅兼容旧数据回显
  const legacyOrgIds = [...new Set(rows.map((r) => r.legacy_org_id).filter(Boolean))]
  const orgMap = new Map()
  if (legacyOrgIds.length > 0) {
    const orgRes = await db.collection('organization')
      .where({ _id: _.in(legacyOrgIds) })
      .limit(100)
      .get()
      .catch(() => ({ data: [] }))
    ;(orgRes.data || []).forEach((o) => orgMap.set(o._id, o.name))
  }

  return {
    products: rows.map((r) => formatProductRow(r, orgMap)),
    total: countRes.total,
    // 主要属性字典随列表下发（单一来源在 attributes.js，前端不自带副本）
    attributes: attributes.ATTRIBUTES,
  }
}

/**
 * 新建产品（admin）
 *
 * payload: { name, brand, category, spec, duration_days, price, registration_no,
 *            attribute_key, attribute_power, attribute_note }
 * 必填：name / duration_days / price；duration_days、price 必须非负；
 * registration_no（注册证号）与主要属性归类可选。
 */
async function createProduct(event, payload) {
  await requireAdminActor(event)

  const attr = attributes.parseAttributeFields(payload)
  if (attr.error) return attr.error

  const p = normalizeProductPayload(payload)
  const name = String(p.name || '').trim().slice(0, 50)
  const brand = String(p.brand || '').trim().slice(0, 50)
  const category = String(p.category || '').trim().slice(0, 30)
  const spec = String(p.spec || '').trim().slice(0, 100)
  const registrationNo = String(p.registrationNo || '').trim().slice(0, 50)

  if (!name) return fail('请填写产品名称')

  const durationDays = toNonNegativeNumber(p.durationDays)
  if (durationDays === null) return fail('请填写疗程天数')
  if (Number.isNaN(durationDays)) return fail('疗程天数必须是非负数字')

  const price = toNonNegativeNumber(p.price)
  if (price === null) return fail('请填写产品价格')
  if (Number.isNaN(price)) return fail('产品价格必须是非负数字')

  const now = Date.now()
  const addRes = await db.collection('product').add({
    data: {
      name,
      brand,
      category,
      spec,
      duration_days: durationDays,
      price,
      registration_no: registrationNo,
      ...attr.data,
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
    registration_no: registrationNo,
    ...attr.data,
    status: 'active',
    created_at: now,
  }
}

/**
 * 编辑产品（admin）
 *
 * payload: { id, name, brand, category, spec, duration_days, price, registration_no }
 * 字段约定：undefined = 不修改；空字符串 = 清空（registration_no 置空串）。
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
  if (p.registrationNo !== undefined) {
    data.registration_no = String(p.registrationNo || '').trim().slice(0, 50)
  }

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

  // 主要属性归类：三个字段任一给了就整组校验写回（其余取现值，不会误清）
  const attrProvided = ['attribute_key', 'attribute_power', 'attribute_note'].some(
    (k) => payload[k] !== undefined
  )
  if (attrProvided) {
    const attr = attributes.parseAttributeFields({
      attribute_key: payload.attribute_key !== undefined ? payload.attribute_key : doc.attribute_key,
      attribute_power:
        payload.attribute_power !== undefined ? payload.attribute_power : doc.attribute_power,
      attribute_note:
        payload.attribute_note !== undefined ? payload.attribute_note : doc.attribute_note,
    })
    if (attr.error) return attr.error
    Object.assign(data, attr.data)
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
    registration_no:
      data.registration_no !== undefined ? data.registration_no : doc.registration_no || '',
    ...attributes.toAttributeOut({ ...doc, ...data }),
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
/* Admin：反馈与需求墙（闭环患者侧的「黑洞」写入）                        */
/* ------------------------------------------------------------------ */

/** 反馈类型（与 patient 云函数 submitFeedback 一致） */
const FEEDBACK_TYPES = new Set(['suggestion', 'issue', 'praise'])

/** 反馈处理状态 */
const FEEDBACK_STATUSES = new Set(['pending', 'processing', 'resolved', 'closed'])

/** 需求墙状态（与患者端 STATUS_MAP 一致） */
const FEATURE_STATUSES = new Set(['candidate', 'developing', 'launched'])

/**
 * 反馈列表（admin）
 *
 * 背景：`feedback` 集合此前**只有患者端写入，没有任何读取入口** ——
 * 患者提了意见，运营在后台根本看不到，是典型的数据黑洞。
 *
 * payload.status：pending（默认）| processing | resolved | closed | all
 * payload.type  ：suggestion | issue | praise | all（缺省 all）
 */
async function listFeedbacks(event, payload) {
  await requireAdminActor(event)

  const status = String((payload && payload.status) || 'pending')
  const type = String((payload && payload.type) || 'all')

  const where = {}
  if (FEEDBACK_STATUSES.has(status)) where.status = status
  else if (status !== 'all') return fail('反馈状态取值无效')
  if (FEEDBACK_TYPES.has(type)) where.type = type
  else if (type !== 'all') return fail('反馈类型取值无效')

  const res = await db.collection('feedback')
    .where(where)
    .orderBy('created_at', 'desc')
    .limit(200)
    .get()
    .catch(() => ({ data: [] }))

  const rows = res.data || []

  // 患者昵称批量解析（反馈是匿名的，但运营要知道是谁提的才能跟进）
  const openids = [...new Set(rows.map((r) => r._openid).filter(Boolean))]
  const profileMap = new Map()
  if (openids.length > 0) {
    const profileRes = await db.collection('patient_profile')
      .where({ openid: _.in(openids) })
      .limit(200)
      .get()
      .catch(() => ({ data: [] }))
    ;(profileRes.data || []).forEach((p) => profileMap.set(p.openid, p))
  }

  return {
    feedbacks: rows.map((r) => {
      const profile = profileMap.get(r._openid) || {}
      return {
        id: r._id,
        type: r.type || 'suggestion',
        content: r.content || '',
        contact: r.contact || '',
        status: r.status || 'pending',
        created_at: r.created_at || null,
        handled_at: r.handled_at === undefined ? null : r.handled_at,
        handled_by: r.handled_by || null,
        reply: r.reply || '',
        patientId: profile._id || '',
        patientName: profile.nickname || profile.user_code || '患者',
      }
    }),
    total: rows.length,
  }
}

/**
 * 处理反馈（admin）
 *
 * payload: { id, status, reply? }
 * status 流转：pending → processing → resolved → closed。
 * reply 是给患者的回复文本（会随反馈一起返回给运营看，不下发给患者端）。
 */
async function updateFeedbackStatus(event, payload) {
  const admin = await requireAdminActor(event)

  const id = String((payload && payload.id) || '').trim()
  if (!id) return fail('缺少反馈标识')

  const status = String((payload && payload.status) || '')
  if (!FEEDBACK_STATUSES.has(status)) return fail('反馈状态取值无效')

  const docRes = await db.collection('feedback').doc(id).get().catch(() => null)
  if (!(docRes && docRes.data)) return fail('反馈不存在')

  const data = { status, updated_at: Date.now() }
  if (status === 'resolved' || status === 'closed') {
    data.handled_at = Date.now()
    data.handled_by = admin.sid
  }
  if (payload && payload.reply !== undefined) {
    data.reply = String(payload.reply || '').trim().slice(0, 300)
  }

  await db.collection('feedback').doc(id).update({ data })

  return { id, status }
}

/**
 * 需求墙列表（admin）
 *
 * 患者端能看能投，但运营侧没有管理入口 ——
 * 需求状态（候选 / 开发中 / 已上线）只能靠手改数据库。
 *
 * ⚠️ `voted_users` 含所有投票者 openid，不下发到客户端。
 */
async function listFeatures(event) {
  await requireAdminActor(event)

  const res = await db.collection('feature_request')
    .orderBy('vote_count', 'desc')
    .limit(200)
    .get()
    .catch(() => ({ data: [] }))

  return {
    features: (res.data || []).map((f) => ({
      id: f._id,
      feature_id: f.feature_id || '',
      title: f.title || '',
      desc: f.desc || '',
      status: f.status || 'candidate',
      vote_count: f.vote_count || 0,
      created_at: f.created_at === undefined ? null : f.created_at,
      updated_at: f.updated_at === undefined ? null : f.updated_at,
    })),
  }
}

/**
 * 更新需求状态（admin）
 *
 * payload: { id, status }
 */
async function updateFeatureStatus(event, payload) {
  await requireAdminActor(event)

  const id = String((payload && payload.id) || '').trim()
  if (!id) return fail('缺少需求标识')

  const status = String((payload && payload.status) || '')
  if (!FEATURE_STATUSES.has(status)) return fail('需求状态取值无效')

  const docRes = await db.collection('feature_request').doc(id).get().catch(() => null)
  if (!(docRes && docRes.data)) return fail('需求不存在')

  await db.collection('feature_request').doc(id).update({
    data: { status, updated_at: Date.now() },
  })

  return { id, status }
}

/**
 * 新建需求（admin）
 *
 * payload: { title, desc }
 * 需求由运营创建，患者在需求墙看到并投票。
 */
async function createFeature(event, payload) {
  await requireAdminActor(event)

  const title = String((payload && payload.title) || '').trim().slice(0, 50)
  if (!title) return fail('请填写需求标题')

  const desc = String((payload && payload.desc) || '').trim().slice(0, 300)

  const now = Date.now()
  const addRes = await db.collection('feature_request').add({
    data: {
      feature_id: `f_${now.toString(36)}`,
      title,
      desc,
      status: 'candidate',
      vote_count: 0,
      voted_users: [],
      created_at: now,
      updated_at: now,
    },
  })

  return { id: addRes._id, title, desc, status: 'candidate', vote_count: 0 }
}

/**
 * 编辑终端（admin）
 *
 * payload: { id, name?, province?, city?, orgId? }
 * 字段约定：undefined = 不修改；空字符串 = 清空。
 * 停用终端用 updateTerminalStatus（单独一个接口，见下）。
 */
async function updateTerminal(event, payload) {
  await requireAdminActor(event)

  const id = String((payload && payload.id) || '').trim()
  if (!id) return fail('缺少终端标识')

  const docRes = await db.collection('terminal').doc(id).get().catch(() => null)
  const doc = docRes && docRes.data
  if (!doc) return fail('终端不存在')

  const data = {}

  if (payload && payload.name !== undefined) {
    const name = String(payload.name || '').trim().slice(0, 50)
    if (!name) return fail('请填写终端名称')
    // 同连锁下同名去重（排除自己）
    const dupRes = await db.collection('terminal')
      .where({ org_id: doc.org_id, name })
      .limit(2)
      .get()
      .catch(() => ({ data: [] }))
    const dup = (dupRes.data || []).find((t) => t._id !== id)
    if (dup) return fail('该连锁下已存在同名终端')
    data.name = name
  }
  if (payload && payload.province !== undefined) {
    data.province = String(payload.province || '').trim().slice(0, 20)
  }
  if (payload && payload.city !== undefined) {
    data.city = String(payload.city || '').trim().slice(0, 20)
  }
  if (payload && payload.orgId !== undefined) {
    const orgId = String(payload.orgId || '').trim()
    if (!orgId) return fail('缺少所属连锁机构标识')
    const orgRes = await db.collection('organization').doc(orgId).get().catch(() => null)
    if (!(orgRes && orgRes.data)) return fail('所属机构不存在')
    data.org_id = orgId
  }

  data.updated_at = Date.now()
  await db.collection('terminal').doc(id).update({ data })

  return { id, ...data }
}

/**
 * 启用 / 停用终端（admin）
 *
 * 停用后终端账号仍能登录，但拿不到本店患者数据
 * （getTerminalPatients 靠 terminal.status 过滤）——
 * 实际效果是「网点暂停营业但账号不回收」。
 */
async function updateTerminalStatus(event, payload) {
  await requireAdminActor(event)

  const id = String((payload && payload.id) || '').trim()
  if (!id) return fail('缺少终端标识')

  const status = String((payload && payload.status) || '')
  if (status !== 'active' && status !== 'disabled') return fail('状态取值无效')

  const docRes = await db.collection('terminal').doc(id).get().catch(() => null)
  if (!(docRes && docRes.data)) return fail('终端不存在')

  await db.collection('terminal').doc(id).update({
    data: { status, updated_at: Date.now() },
  })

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
 * 范围口径（需求 4）：patient_product_usage.org_id 是患者档案归属机构
 * （patient_profile.org_id），不是终端所属连锁 —— 终端 / 连锁一律按
 * patient_terminal 归属患者（patient_id）收窄，不依赖 org_id。
 */
async function getRepurchaseCounts(base) {
  const todayStr = today()
  const dueStr = daysAgo(-7) // daysAgo(-7) 即 7 天后

  const [dueCountRes, overdueCountRes] = await Promise.all([
    db.collection('patient_product_usage')
      .where({ ...base, next_purchase_date: _.gte(todayStr).and(_.lte(dueStr)) })
      .count()
      .catch(() => null),
    db.collection('patient_product_usage')
      .where({ ...base, next_purchase_date: _.gte('1970-01-01').and(_.lt(todayStr)) })
      .count()
      .catch(() => null),
  ])

  return {
    repurchaseDue7d: toCount(dueCountRes),
    repurchaseOverdue: toCount(overdueCountRes),
  }
}

/**
 * 复购临期指标 + 临期平铺明细（经销商视角）
 *
 * @param {string} orgId 机构维度范围（patientScoped 为 true 时不参与过滤）
 * @param {object} extraWhere 可选收窄条件（如 { patient_id: _.in(ids) }）
 * @param {object} [options]
 * @param {boolean} [options.patientScoped] true 时按 extraWhere（patient_id 归属）
 *   收窄、不带 org_id（终端 / 连锁口径，见 getRepurchaseCounts 的范围口径说明）
 */
async function getRepurchaseStats(orgId, extraWhere = {}, options = {}) {
  const todayStr = today()
  const dueStr = daysAgo(-7)
  const base = options.patientScoped ? { ...extraWhere } : { org_id: orgId, ...extraWhere }

  const counts = await getRepurchaseCounts(base)
  const dueListRes = await db.collection('patient_product_usage')
    .where({ ...base, next_purchase_date: _.gte(todayStr).and(_.lte(dueStr)) })
    .orderBy('next_purchase_date', 'asc')
    .limit(10)
    .get()
    .catch(() => ({ data: [] }))

  return {
    ...counts,
    dueRepurchases: (dueListRes.data || []).map((u) => ({
      productName: u.product_name || '',
      nextPurchaseDate: u.next_purchase_date || '',
      repurchaseCount: u.repurchase_count || 0,
      status: u.status || '',
    })),
  }
}

/**
 * 患者维度的产品使用 / 复购明细（需求 4 核心）
 *
 * 按患者分组返回名下患者的 patient_product_usage 明细 —— 终端关心的是
 * 「某一个患者是否使用得当」，不是把全店患者混在一起看。
 *
 * 产品字段以 product 表（产品 master）为权威来源：
 * name / brand / spec / registration_no / duration_days / price，
 * product 表取不到时回落 patient_product_usage 的冗余快照（product_name / brand）。
 *
 * 每条明细带 repurchaseStatus（与 getRepurchaseCounts 同口径）：
 *   overdue 已逾期 · due 临期（未来 7 天）· normal 正常 · none 无复购计划
 *
 * 取数上限 200 条使用记录（按创建时间倒序），超出部分不进明细。
 *
 * @param {string[]} patientIds 范围内患者 ID（patient_terminal 归属）
 * @returns {Promise<Array>} 按患者分组的数组，组内按 逾期 → 临期 → 正常 → 无计划 排序
 */
async function getPatientRepurchaseGroups(patientIds) {
  if (!patientIds || patientIds.length === 0) return []

  const usageRes = await db.collection('patient_product_usage')
    .where({ patient_id: _.in(patientIds) })
    .orderBy('created_at', 'desc')
    .limit(200)
    .get()
    .catch(() => ({ data: [] }))
  const usages = usageRes.data || []
  if (usages.length === 0) return []

  // 产品 master 关联（product 表为权威；usage 快照只做兜底）
  const productIds = [...new Set(usages.map((u) => u.product_id).filter(Boolean))]
  const productMap = new Map()
  if (productIds.length > 0) {
    const prodRes = await db.collection('product')
      .where({ _id: _.in(productIds) })
      .limit(500)
      .get()
      .catch(() => ({ data: [] }))
    ;(prodRes.data || []).forEach((p) => productMap.set(p._id, p))
  }

  // 患者档案（昵称 / 绑定码）
  const usagePatientIds = [...new Set(usages.map((u) => u.patient_id))]
  const profileRes = await db.collection('patient_profile')
    .where({ _id: _.in(usagePatientIds) })
    .limit(500)
    .get()
    .catch(() => ({ data: [] }))
  const profileMap = new Map((profileRes.data || []).map((p) => [p._id, p]))

  const todayStr = today()
  const dueStr = daysAgo(-7)
  /** 复购状态：逾期 / 临期 / 正常 / 无复购计划（口径同 getRepurchaseCounts） */
  const repurchaseStatusOf = (next) => {
    if (!next) return 'none'
    if (next < todayStr) return 'overdue'
    if (next <= dueStr) return 'due'
    return 'normal'
  }
  const SEVERITY = { overdue: 0, due: 1, normal: 2, none: 3 }

  const groupMap = new Map()
  usages.forEach((u) => {
    const product = productMap.get(u.product_id) || {}
    const profile = profileMap.get(u.patient_id) || {}
    const repurchaseStatus = repurchaseStatusOf(u.next_purchase_date || '')

    const item = {
      patientId: u.patient_id,
      userCode: profile.user_code || '',
      nickname: profile.nickname || '',
      usageId: u._id || '',
      productId: u.product_id || '',
      productName: product.name || u.product_name || '',
      brand: product.brand || u.brand || '',
      category: product.category || '',
      spec: product.spec || '',
      registrationNo: product.registration_no || '',
      durationDays: typeof product.duration_days === 'number' ? product.duration_days : null,
      price: typeof product.price === 'number' ? product.price : null,
      startDate: u.start_date || '',
      purchaseQty: typeof u.purchase_qty === 'number' ? u.purchase_qty : null,
      lastPurchaseDate: u.last_purchase_date || '',
      expectedCycleDays: typeof u.expected_cycle_days === 'number' ? u.expected_cycle_days : null,
      nextPurchaseDate: u.next_purchase_date || '',
      repurchaseCount: u.repurchase_count || 0,
      status: u.status || 'active',
      repurchaseStatus,
    }

    if (!groupMap.has(u.patient_id)) {
      groupMap.set(u.patient_id, {
        patientId: u.patient_id,
        userCode: item.userCode,
        nickname: item.nickname,
        dueCount: 0,
        overdueCount: 0,
        items: [],
      })
    }
    const group = groupMap.get(u.patient_id)
    if (repurchaseStatus === 'overdue') group.overdueCount += 1
    if (repurchaseStatus === 'due') group.dueCount += 1
    group.items.push(item)
  })

  const groups = [...groupMap.values()]
  // 组内：逾期 → 临期 → 正常 → 无计划，同级按预计复购日期升序（无计划排最后）
  groups.forEach((g) => {
    g.items.sort((a, b) => {
      const bySeverity = SEVERITY[a.repurchaseStatus] - SEVERITY[b.repurchaseStatus]
      if (bySeverity !== 0) return bySeverity
      if (a.nextPurchaseDate && b.nextPurchaseDate) {
        return a.nextPurchaseDate < b.nextPurchaseDate ? -1 : a.nextPurchaseDate > b.nextPurchaseDate ? 1 : 0
      }
      return a.nextPurchaseDate ? -1 : b.nextPurchaseDate ? 1 : 0
    })
  })
  // 组间：先看最坏的一条状态，再按绑定码稳定排序
  const groupSeverity = (g) =>
    g.items.reduce((m, i) => Math.min(m, SEVERITY[i.repurchaseStatus]), 3)
  groups.sort((a, b) => {
    const bySeverity = groupSeverity(a) - groupSeverity(b)
    if (bySeverity !== 0) return bySeverity
    return a.userCode < b.userCode ? -1 : a.userCode > b.userCode ? 1 : 0
  })

  return groups
}

/**
 * 经销商统计（DEO）
 *
 * 数据范围：仅统计当前账号所属机构（actor.orgId）名下数据，跨机构一律不可见。
 * 口径：
 *   - 医生数：staff_account role=doctor + org_id（含停用账号，与 getAdminStats 口径一致）
 *   - 患者数 / 近 7 天新增：patient_profile org_id / org_id + created_at
 *   - 产品使用与复购：patient_product_usage org_id，临期口径见 getRepurchaseStats
 *   - doctorDashboard：医生表现（需求 11），按经销商负责区域（同 getMatchingGraph 口径）
 *     聚合，只出计数，不含任何患者健康数据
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
  const doctorDashboard = await buildDoctorDashboard(actor.province || '', actor.city || '')

  return {
    orgId: actor.orgId,
    orgName: (orgRes && orgRes.data && orgRes.data.name) || '',
    doctorCount: toCount(doctorRes),
    patientCount: toCount(patientRes),
    newPatients7d: toCount(newPatientRes),
    usageCount: toCount(usageRes),
    ...repurchase,
    doctorDashboard,
  }
}

/**
 * 医生表现（需求 11）：区域内每个医生的绑定与产品使用计数
 *
 * 口径（与 getMatchingGraph 同一患者宇宙，保证与下方匹配关系表对得上）：
 *   - 医生入表：有区域内患者绑定（doctor_patient_binding active）的医生
 *   - newBindings30d：近 30 天新增绑定患者数（binding created_at；历史数据无
 *     created_at 的绑定不计入新增）
 *   - patientCount：当前绑定患者数（区域内、去重）
 *   - productUsageCount：该医生名下患者的 patient_product_usage 条数（按 patient_id 关联，
 *     同一患者绑多医生时各计一次）
 *   - dueRepurchaseCount：临期复购数（今天 ≤ next_purchase_date ≤ 未来 7 天，同 getRepurchaseCounts）
 *
 * 只出计数，不含任何患者症状 / 诊断 / 用药记录字段（scope.js「经销商永远不能访问
 * 患者健康数据」铁律）。
 *
 * 绑定关系取数上限 1000 条（与 getMatchingGraph 边表同一批数据），超出部分不进计数。
 *
 * @returns {Promise<Array>} 按 newBindings30d 降序的行数组
 */
async function buildDoctorDashboard(province, city) {
  const { bindings, doctors } = await loadRegionMatchingData(province, city)
  if (bindings.length === 0) return []

  const nameById = new Map(doctors.map((d) => [d._id, d.name || '']))

  // 按医生聚合（同一患者绑多医生时逐医生各计一次）
  const bindingsByDoctor = new Map()
  bindings.forEach((b) => {
    if (!bindingsByDoctor.has(b.doctor_id)) bindingsByDoctor.set(b.doctor_id, [])
    bindingsByDoctor.get(b.doctor_id).push(b)
  })

  const start30 = Date.now() - 30 * 24 * 60 * 60 * 1000
  const rows = []
  const entries = [...bindingsByDoctor.entries()]
  for (let i = 0; i < entries.length; i += 20) {
    const chunk = entries.slice(i, i + 20)
    const results = await Promise.all(
      chunk.map(([doctorId, list]) => getDoctorDashboardRow(doctorId, nameById.get(doctorId) || '', list, start30))
    )
    rows.push(...results)
  }

  rows.sort((a, b) => b.newBindings30d - a.newBindings30d)
  return rows
}

/**
 * 单医生表现行（每医生 2 次轻量 count 查询，分批并发 20 个医生）
 *
 * 名下暂无产品使用记录时计数精确为 0（不是「取不到」）；
 * count 查询失败降级为 null，前端显示「—」。
 */
async function getDoctorDashboardRow(doctorId, doctorName, bindings, start30) {
  const patientIds = [...new Set(bindings.map((b) => b.patient_id))]
  const newBindings30d = bindings.filter((b) => (b.created_at || 0) >= start30).length

  let productUsageCount = 0
  let dueRepurchaseCount = 0
  if (patientIds.length > 0) {
    const base = { patient_id: _.in(patientIds) }
    const todayStr = today()
    const dueStr = daysAgo(-7)
    const [usageRes, dueRes] = await Promise.all([
      db.collection('patient_product_usage').where(base).count().catch(() => null),
      db.collection('patient_product_usage')
        .where({ ...base, next_purchase_date: _.gte(todayStr).and(_.lte(dueStr)) })
        .count()
        .catch(() => null),
    ])
    productUsageCount = toCount(usageRes)
    dueRepurchaseCount = toCount(dueRes)
  }

  return {
    doctorId,
    doctorName,
    newBindings30d,
    patientCount: patientIds.length,
    productUsageCount,
    dueRepurchaseCount,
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
 * 连锁名下患者 ID（旗下全部网点 patient_terminal 归属，去重）
 *
 * 取数上限 500：与 listTerminalPatientIds / getTerminalPatients 同口径。
 */
async function listChainPatientIds(orgId) {
  const termRes = await db.collection('terminal')
    .where({ org_id: orgId })
    .limit(500)
    .get()
    .catch(() => ({ data: [] }))
  const terminalIds = (termRes.data || []).map((t) => t._id)
  if (terminalIds.length === 0) return []

  const linkRes = await db.collection('patient_terminal')
    .where({ terminal_id: _.in(terminalIds) })
    .limit(500)
    .get()
    .catch(() => ({ data: [] }))
  return [...new Set((linkRes.data || []).map((l) => l.patient_id))]
}

/**
 * 终端统计（terminal）
 *
 * 数据范围按层级分流（isChainHQ）：
 *   - 连锁总部（terminal_id 空 + org_id 有值）：聚合旗下全部网点名下患者
 *   - 单店：用药 / 复购只统计本终端名下患者（patient_terminal 归属），不看其他网点
 * 口径：
 *   - 产品数：平台产品目录总数（产品不再归属机构，任何机构都能用系统里的产品；
 *     查询失败降级为 null，前端显示「—」）
 *   - 用药记录数 / 近 7 天新增 / 临期复购：一律按名下患者（patient_id）收窄，
 *     不依赖 patient_product_usage.org_id（那是患者档案归属机构，不是终端连锁，
 *     见 getRepurchaseCounts 的范围口径说明）
 *   - dueRepurchases：患者维度分组明细（需求 4），产品字段取 product 表 master，
 *     结构见 getPatientRepurchaseGroups；临期口径见 getRepurchaseCounts
 */
async function getTerminalStats(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireRole(actor, ROLES.TERMINAL)
  if (!actor.orgId) return fail('当前账号未归属机构，无法查看统计数据')

  const start7 = Date.now() - 7 * 24 * 60 * 60 * 1000
  const chainHQ = isChainHQ(actor)
  const patientIds = chainHQ
    ? await listChainPatientIds(actor.orgId)
    : await listTerminalPatientIds(actor.terminalId)
  const emptyScope = patientIds.length === 0
  const usageWhere = { patient_id: _.in(patientIds) }

  const [orgRes, productRes] = await Promise.all([
    db.collection('organization').doc(actor.orgId).get().catch(() => null),
    db.collection('product')
      .where({ status: 'active' })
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
    ? { repurchaseDue7d: 0, repurchaseOverdue: 0 }
    : await getRepurchaseCounts(usageWhere)
  const dueRepurchases = emptyScope ? [] : await getPatientRepurchaseGroups(patientIds)

  return {
    orgId: actor.orgId,
    orgName: (orgRes && orgRes.data && orgRes.data.name) || '',
    productCount: toCount(productRes),
    usageCount: toCount(usageRes),
    newUsage7d: toCount(newUsageRes),
    ...repurchase,
    dueRepurchases,
  }
}

/**
 * 连锁总部总览（terminal · 仅连锁总部）
 *
 * 层级口径：actor.terminal_id 为空、org_id 有值 = 连锁总部；单店账号调用直接报错。
 *   - 汇总：网点数（terminal org_id）· 患者数（旗下网点 patient_terminal 归属去重）
 *     · 用药记录 / 临期复购（按名下患者 patient_id 归属，口径同 getTerminalStats）
 *   - 明细：每网点 患者数（patient_terminal，含扫码 / 手动绑定来源拆分）
 *     · 用药数 / 临期复购数（按名下患者归属）
 * 明细归属与汇总口径的差：患者挂多网点时明细逐网点各计一次；汇总按患者去重。
 */
async function getChainOverview(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireRole(actor, ROLES.TERMINAL)
  if (!actor.orgId) return fail('当前账号未归属机构，无法查看连锁数据')
  if (!isChainHQ(actor)) return fail('仅连锁总部可查看连锁总览')

  const [orgRes, terminalCountRes] = await Promise.all([
    db.collection('organization').doc(actor.orgId).get().catch(() => null),
    db.collection('terminal').where({ org_id: actor.orgId }).count().catch(() => null),
  ])

  const terminalRes = await db.collection('terminal')
    .where({ org_id: actor.orgId })
    .orderBy('created_at', 'desc')
    .limit(500)
    .get()
    .catch(() => ({ data: [] }))
  const breakdown = await getTerminalBreakdown(terminalRes.data || [])

  // 汇总与明细同口径：按旗下网点名下患者（patient_id）归属，不依赖 org_id
  const scope = { patient_id: _.in(breakdown.patientIds) }
  const emptyScope = breakdown.patientIds.length === 0
  const [usageCountRes, repurchase] = emptyScope
    ? [{ total: 0 }, { repurchaseDue7d: 0, repurchaseOverdue: 0 }]
    : await Promise.all([
        db.collection('patient_product_usage').where(scope).count().catch(() => null),
        getRepurchaseCounts(scope),
      ])

  return {
    orgId: actor.orgId,
    orgName: (orgRes && orgRes.data && orgRes.data.name) || '',
    summary: {
      terminalCount: toCount(terminalCountRes),
      patientCount: breakdown.patientIds.length,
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
 *
 * @returns {Promise<{ rows: object[], patientIds: string[] }>} 明细行 + 全部名下患者 ID（汇总去重用）
 */
async function getTerminalBreakdown(terminals) {
  const rows = []
  const linkedPatientIds = new Set()

  for (let i = 0; i < terminals.length; i += 20) {
    const chunk = terminals.slice(i, i + 20)
    const results = await Promise.all(chunk.map((t) => getTerminalBreakdownRow(t)))
    results.forEach(({ row, patientIds }) => {
      rows.push(row)
      patientIds.forEach((id) => linkedPatientIds.add(id))
    })
  }

  return { rows, patientIds: [...linkedPatientIds] }
}

/**
 * 单网点明细行 + 名下患者 ID（患者 ID 供汇总去重用，不进返回行）
 *
 * 绑定来源拆分（需求 2）：patient_terminal.source = scan（患者扫码自动绑定）
 * / manual（终端手动关联）；历史数据无 source 的关联计入手动。
 */
async function getTerminalBreakdownRow(terminal) {
  const [linkCountRes, linkRes] = await Promise.all([
    db.collection('patient_terminal').where({ terminal_id: terminal._id }).count().catch(() => null),
    db.collection('patient_terminal')
      .where({ terminal_id: terminal._id })
      .limit(500)
      .get()
      .catch(() => ({ data: [] })),
  ])
  const links = linkRes.data || []
  const patientIds = [...new Set(links.map((l) => l.patient_id))]
  const scanBoundCount = links.filter((l) => l.source === 'scan').length

  let usageCount = 0
  let dueRepurchaseCount = 0
  if (patientIds.length > 0) {
    const base = { patient_id: _.in(patientIds) }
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
      scanBoundCount,
      manualBoundCount: links.length - scanBoundCount,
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
    if (!isChainHQ(actor)) return fail('仅连锁总部可新建终端')
    if (orgId && orgId !== actor.orgId) return fail('只能为本连锁新建终端')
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
      // 绑定来源：手动关联（扫码绑定走 patient 云函数 bindTerminalByScan，写 scan）
      source: 'manual',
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
 * 终端二维码信息（terminal / admin / 连锁总部）
 *
 * 需求 2 / 3：终端自己出码，患者扫码自动绑定到自己名下。
 * 云端只做三件事：生成 / 轮换 qr_token、给出 mp 后台出码指引、校验归属。
 * 小程序码本身由运营在 mp 后台「小程序码」图形化生成（云调用 getwxacodeunlimit 需要
 * 小程序 AppSecret，当前密钥不具备，故不走云调用）。
 *
 * 范围：
 *   - 单店账号：只能取自己的终端（actor.terminalId），忽略客户端传入的 terminalId
 *   - 连锁总部（isChainHQ）：可取旗下任意网点，terminalId 必填且必须归属本连锁
 *   - admin：可取任意网点
 *
 * payload: { terminalId?, rotate? }
 *   rotate=true 时重新生成 qr_token（旧码立即失效，需要重新打印）
 */
async function getTerminalQrcode(event, payload) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireRole(actor, ROLES.ADMIN, ROLES.TERMINAL)

  let terminalId = String((payload && (payload.terminalId || payload.terminal_id)) || '').trim()
  if (actor.role === ROLES.TERMINAL && !isChainHQ(actor)) {
    if (!actor.terminalId) return fail('当前账号未关联终端，无法生成二维码')
    // 单店只能取自己的码，忽略客户端传入的 terminalId
    terminalId = actor.terminalId
  }
  if (!terminalId) return fail('缺少终端标识')

  const terminalRes = await db.collection('terminal').doc(terminalId).get().catch(() => null)
  const terminal = terminalRes && terminalRes.data
  if (!terminal) return fail('终端不存在')
  // 连锁总部只能操作本连锁网点
  if (actor.role === ROLES.TERMINAL && isChainHQ(actor) && terminal.org_id !== actor.orgId) {
    return fail('网点不属于本连锁，无法生成二维码')
  }
  if (terminal.status && terminal.status !== 'active') return fail('该网点已停用')

  const rotate = !!(payload && (payload.rotate || payload.regenerate))
  let qrToken = terminal.qr_token || ''

  if (rotate || !qrToken) {
    qrToken = await tqr.pickUniqueQrToken(db)
    await db.collection('terminal').doc(terminalId).update({
      data: { qr_token: qrToken, qr_token_updated_at: Date.now() },
    })
    // 回读一次，以库里的值为准：
    // 并发取码时后写入的一方会覆盖前一方，回读保证返回的 scene 一定是当前有效的那个
    const freshRes = await db.collection('terminal').doc(terminalId).get().catch(() => null)
    if (freshRes && freshRes.data && freshRes.data.qr_token) {
      qrToken = freshRes.data.qr_token
    }
  }

  const scene = tqr.buildScene(qrToken)
  const orgName = await resolveOrgName(terminal.org_id)

  return {
    terminalId,
    terminalName: terminal.name || '',
    orgId: terminal.org_id || null,
    orgName,
    province: terminal.province || '',
    city: terminal.city || '',
    qrToken,
    scene,
    /** mp 后台「小程序码」的页面路径 */
    page: tqr.BIND_PAGE,
    /** 扫码后在小程序里的落地路径（附 scene，便于运营核对） */
    bindPath: `/${tqr.BIND_PAGE}?scene=${scene}`,
    /** mp 后台图形化出码的操作指引 */
    guide: tqr.buildQrGuide(scene),
    rotated: rotate,
  }
}

/** 取机构名（失败降级为空串） */
async function resolveOrgName(orgId) {
  if (!orgId) return ''
  const res = await db.collection('organization').doc(orgId).get().catch(() => null)
  return (res && res.data && res.data.name) || ''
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
        // 绑定来源：scan（患者扫码自动绑定）/ manual（终端手动关联）；历史数据可能缺失
        bindSource: l.source || '',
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
/**
 * 区域匹配关系原始数据（getMatchingGraph 与 buildDoctorDashboard 共用口径）
 *
 * 区域过滤：按经销商负责区域（province/city）过滤终端与患者；
 * 未设置区域 = 不限区域（返回全量）。患者入图口径：区域字段命中，
 * 或挂在区域内任一终端下（patient_terminal）。
 *
 * @returns {Promise<{
 *   terminals: object[],             // 区域内终端行
 *   patientMap: Map<string, object>, // 患者 id → patient_profile 行
 *   links: object[],                 // 两端都在图内的 patient_terminal 关联
 *   bindings: object[],              // 图内患者的 doctor_patient_binding（active）
 *   doctors: object[],               // 绑定涉及的 staff_account 行
 * }>}
 */
async function loadRegionMatchingData(province, city) {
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

  return { terminals, patientMap, links, bindings, doctors: doctorRes.data || [] }
}

/**
 * 申请人当前已获批「派专人沟通」的患者集合（需求 11）
 *
 * 复用 patient_access_grant 状态机：只认 approved 且未过期（读时惰性过期）、
 * granted_ranges 含 communication 的记录。
 *
 * @returns {Promise<Set<string>>} patientId 集合
 */
async function loadCommunicationGrantedPatients(applicantId, patientIds) {
  const granted = new Set()
  if (!applicantId || !patientIds || patientIds.length === 0) return granted

  const res = await db.collection('patient_access_grant')
    .where({
      applicant_id: applicantId,
      patient_id: _.in(patientIds),
      status: accessGrants.GRANT_STATUS.APPROVED,
    })
    .limit(200)
    .get()
    .catch(() => ({ data: [] }))

  for (const g of res.data || []) {
    const cur = await accessGrants.expireIfNeeded(g)
    if (cur.status !== accessGrants.GRANT_STATUS.APPROVED) continue
    if ((cur.granted_ranges || []).includes(accessGrants.RANGES.COMMUNICATION)) {
      granted.add(cur.patient_id)
    }
  }
  return granted
}

async function getMatchingGraph(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  requireRole(actor, ROLES.DISTRIBUTOR)

  const province = actor.province || ''
  const city = actor.city || ''
  const { terminals, patientMap, links, bindings, doctors } = await loadRegionMatchingData(province, city)
  const terminalIds = terminals.map((t) => t._id)

  // 沟通权限状态（需求 11）：当前经销商对各患者是否已获批「派专人沟通」——
  // 只回传授权状态布尔值，不涉及任何患者健康数据
  const communicationGranted = await loadCommunicationGrantedPatients(actor.sid, [...patientMap.keys()])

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
      communicationGranted: communicationGranted.has(p._id),
    })),
    doctors: doctors.map((d) => ({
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
  startTerminalThread,
  startDistributorThread,
  startDoctorThread,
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
  updateOrg,
  listProducts,
  createProduct,
  updateProduct,
  updateProductStatus,
  // Admin：反馈与需求墙（闭环患者端写入）
  listFeedbacks,
  updateFeedbackStatus,
  listFeatures,
  updateFeatureStatus,
  createFeature,
  // Admin：终端编辑 / 启停
  updateTerminal,
  updateTerminalStatus,
  getDeoStats,
  getTerminalStats,
  getChainOverview,
  listTerminals,
  createTerminal,
  bindPatientTerminal,
  getTerminalQrcode,
  getTerminalPatients,
  getMatchingGraph,
  // 患者数据授权（需求 13）：申请 + 按授权查看检查报告 / 用药记录
  requestPatientAccess,
  listPrescriptions,
  listMedicalReports,
  // 沟通权限（需求 11）：经销商派专人与患者沟通，须患者批准
  requestCommunicationAccess,
  // 干预项目目录（intervention_item）：与 product 的两层拆分
  ...ITEM_ACTIONS,
}

module.exports = { ACTIONS }
