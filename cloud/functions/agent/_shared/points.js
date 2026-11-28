/**
 * 共享层：积分账户
 *
 * 权威数据在 points_account（云端），本地 storage 只是缓存。
 * points_log 只追加不修改，balance_after 作为对账依据。
 *
 * 并发安全：db.runTransaction + version 乐观锁。
 * 余额永远不为负；消耗时校验余额不足直接抛 400。
 */

const { getDB, today } = require('./db')
const { POINT_TYPES } = require('./point-types')

/**
 * 读取账户（不存在则返回零值）
 */
async function getAccount(openid, role = 'patient') {
  const db = getDB()
  const res = await db.collection('points_account')
    .where({ _openid: openid, role })
    .limit(1)
    .get()

  if (res.data && res.data.length > 0) return res.data[0]

  return {
    _id: null,
    _openid: openid,
    role,
    balance: 0,
    today_points: 0,
    today_date: '',
    version: 0,
  }
}

/**
 * 确保账户存在
 */
async function ensureAccount(openid, role = 'patient') {
  const db = getDB()
  const account = await getAccount(openid, role)
  if (account._id) return account

  const addRes = await db.collection('points_account').add({
    data: {
      _openid: openid,
      role,
      balance: 0,
      today_points: 0,
      today_date: today(),
      version: 0,
      created_at: Date.now(),
    },
  })
  return { ...account, _id: addRes._id }
}

/**
 * 记账核心（事务内）：更新余额并追加流水
 *
 * 抽出这一层是为了让「积分变动 + 业务状态变更」能在同一个事务里完成，
 * 避免出现「钱已扣但状态没改」或反之的中间态。
 *
 * @param {object} transaction db.runTransaction 传入的事务对象
 * @param {object} options 见 record()
 * @returns {Promise<{ balance, todayPoints }>}
 */
async function recordInTransaction(transaction, {
  openid,
  role = 'patient',
  type,
  points,
  date = null,
  refId = null,
  counterpartyId = null,
  counterpartyRole = null,
  note = '',
  allowNegative = false,
}) {
  const todayStr = today()
  const dateStr = date || todayStr
  const delta = Number(points)

  if (!Number.isFinite(delta) || delta === 0) {
    throw new Error('积分变动值无效')
  }

  const accRes = await transaction.collection('points_account')
    .where({ _openid: openid, role })
    .limit(1)
    .get()

  let account = accRes.data && accRes.data[0]
  if (!account) {
    const addRes = await transaction.collection('points_account').add({
      data: {
        _openid: openid,
        role,
        balance: 0,
        today_points: 0,
        today_date: dateStr,
        version: 0,
        created_at: Date.now(),
      },
    })
    account = { _id: addRes._id, balance: 0, today_points: 0, version: 0 }
  }

  const nextBalance = (account.balance || 0) + delta
  if (nextBalance < 0 && !allowNegative) {
    const err = new Error('积分不足')
    err.statusCode = 400
    // 前端按 errorCode 判断，避免脆弱的字符串匹配
    err.code = 'INSUFFICIENT_POINTS'
    throw err
  }

  // today_points 只统计「今天」产生的流水：补录（date ≠ 今天）不影响今日额度
  const isToday = account.today_date === todayStr
  const baseTodayPoints = isToday ? account.today_points || 0 : 0
  const nextTodayPoints = dateStr === todayStr ? baseTodayPoints + delta : baseTodayPoints

  await transaction.collection('points_account').doc(account._id).update({
    data: {
      balance: nextBalance,
      today_points: Math.max(0, nextTodayPoints),
      today_date: todayStr,
      version: (account.version || 0) + 1,
    },
  })

  await transaction.collection('points_log').add({
    data: {
      _openid: openid,
      role,
      date: dateStr,
      type,
      points: delta,
      balance_after: nextBalance,
      ref_id: refId,
      counterparty_id: counterpartyId,
      counterparty_role: counterpartyRole,
      note,
      created_at: Date.now(),
    },
  })

  return { balance: nextBalance, todayPoints: Math.max(0, nextTodayPoints) }
}

/**
 * 记账核心：在事务内更新余额并追加流水
 *
 * @param {object} options
 *   openid      账户归属人
 *   role        账户角色
 *   type        流水类型
 *   points      变动值（正入负出）
 *   date        流水归属日期（YYYY-MM-DD），缺省为今天。
 *               补录场景传目标日期，保证「每天只计一次」的判定与记录一致。
 *   refId       业务引用 id
 *   counterpartyId 交易对方（划拨场景）
 *   allowNegative 是否允许扣成负数（划拨给医生时，医生账户可能为 0）
 * @returns {Promise<{ balance, todayPoints }>}
 */
async function record(options) {
  const db = getDB()
  return db.runTransaction((transaction) => recordInTransaction(transaction, options))
}

/**
 * 增加积分
 */
async function award({ openid, role = 'patient', type, points, date, refId, note }) {
  return record({ openid, role, type, points, date, refId, note })
}

/**
 * 消耗积分（余额不足抛 400）
 */
async function consume({ openid, role = 'patient', type, points, date, refId, counterpartyId, note }) {
  return record({ openid, role, type, points: -Math.abs(points), date, refId, counterpartyId, note })
}

/**
 * 查询余额与今日积分
 */
async function getBalance(openid, role = 'patient') {
  const account = await getAccount(openid, role)
  return {
    balance: account.balance || 0,
    todayPoints: account.today_date === today() ? account.today_points || 0 : 0,
    todayDate: today(),
  }
}

/**
 * 查询积分明细
 */
async function listLogs(openid, role = 'patient', { limit = 50 } = {}) {
  const db = getDB()
  const res = await db.collection('points_log')
    .where({ _openid: openid, role })
    .orderBy('created_at', 'desc')
    .limit(limit)
    .get()
  return res.data || []
}

/**
 * 一次性划拨：患者账户 → 医生账户
 *
 * 患者点「已解决」时触发。两侧各写一条流水，便于对账。
 *
 * 关键设计：
 *   1. 原子 —— 双账户余额与流水在同一个事务里完成，不会出现「扣了没到账」
 *   2. 幂等 —— 同一 refId 只能划拨一次，重复调用直接返回既有结果
 */
async function transfer({ fromOpenid, toOpenid, points, refId, note }) {
  const amount = Math.abs(Number(points))
  if (!amount) throw new Error('划拨积分值无效')

  const db = getDB()

  // 幂等检查：同一会话的划拨流水已存在则不再执行
  if (refId) {
    const existRes = await db.collection('points_log')
      .where({ role: 'doctor', type: POINT_TYPES.DOCTOR_INCOME, ref_id: refId })
      .limit(1)
      .get()
    if (existRes.data && existRes.data.length > 0) {
      const doctorAcc = await getAccount(toOpenid, 'doctor')
      return { amount: existRes.data[0].points, balance: doctorAcc.balance || 0, duplicated: true }
    }
  }

  const result = await db.runTransaction(async (transaction) => {
    // 患者侧扣减（余额不足直接抛错 → 整个事务回滚）
    const patientRes = await recordInTransaction(transaction, {
      openid: fromOpenid,
      role: 'patient',
      type: POINT_TYPES.DOCTOR_INCOME,
      points: -amount,
      refId,
      counterpartyId: toOpenid,
      counterpartyRole: 'doctor',
      note,
    })

    // 医生侧入账
    const doctorRes = await recordInTransaction(transaction, {
      openid: toOpenid,
      role: 'doctor',
      type: POINT_TYPES.DOCTOR_INCOME,
      points: amount,
      refId,
      counterpartyId: fromOpenid,
      counterpartyRole: 'patient',
      note,
    })

    return { patientBalance: patientRes.balance, doctorBalance: doctorRes.balance }
  })

  return {
    amount,
    balance: result.doctorBalance,
    patientBalance: result.patientBalance,
    duplicated: false,
  }
}

module.exports = {
  POINT_TYPES,
  getAccount,
  ensureAccount,
  record,
  recordInTransaction,
  award,
  consume,
  getBalance,
  listLogs,
  transfer,
}
