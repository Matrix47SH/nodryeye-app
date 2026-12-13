/**
 * 云函数：settleDayStatus
 * 每日 00:05 由定时触发器执行，结算前一天的 day_status
 *
 * 修复记录：
 *   原实现用 cloud.getWXContext().OPENID 过滤，但定时触发器没有用户上下文，
 *   OPENID 为空 → 每次触发都插入一条 _openid:'' 的垃圾记录。
 *   现改为：按时间范围全库扫描 → 取 distinct _openid → 对每个用户幂等 upsert。
 *
 * 鉴权（2026-12-05 上线前检测）：
 *   此前无任何鉴权，小程序端任意用户可 callFunction 触发全库结算。
 *   现要求「内部调用密钥 + 可信来源（定时触发器 / 开发者工具）」同时满足。
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const { requireInternalCall } = require('./_shared/internal-auth')

const db = cloud.database()
const _ = db.command

const SYMPTOM_LABELS = {
  dry: '干', gritty: '涩', foreign: '异物感', itchy: '痒',
  burning: '灼烧', stinging: '刺痛', pain: '疼痛', red: '红', swollen: '肿',
}

exports.main = async (event) => {
  // 内部调用鉴权：定时触发器 / 开发者工具才放行
  requireInternalCall(event, '每日结算')

  // 运行痕迹：落库而不是只打 console.log ——
  // 环境未开通日志服务时 console.log 的内容查不到，
  // 只有落库才能事后核对「定时任务到底有没有按时跑」。
  //
  // 这条写在鉴权「之后」，只能证明「鉴权放行了、业务跑完了」。
  // 想区分「压根没触发」和「触发了但被拦」，需要在鉴权之前再记一条 ——
  // 调试期靠那条排查，稳态只留这一条即可（每天一条，噪音可控）。
  db.collection('audit_log').add({
    data: {
      actor_id: 'system',
      actor_role: 'admin',
      action: 'trigger_passed',
      target_type: 'settleDayStatus',
      target_id: String((event && event.TriggerName) || 'unknown'),
      detail: '鉴权通过',
      created_at: Date.now(),
    },
  }).catch((err) => {
    console.error('[settleDayStatus] 写运行痕迹失败:', err && err.message ? err.message : err)
  })

  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const dateStr = formatDate(yesterday)
  const startTs = getDayStart(yesterday)
  const endTs = getDayEnd(yesterday)

  try {
    // 1. 找出昨天有症状记录的所有用户
    const symptomRes = await db.collection('symptom_record')
      .where({
        created_at: _.gte(startTs).and(_.lt(endTs)),
      })
      .limit(1000)
      .get()

    const openidSet = new Set()
    ;(symptomRes.data || []).forEach((r) => {
      if (r._openid) openidSet.add(r._openid)
    })

    // 2. 找出昨天已有 day_status 的用户（用于保留 no_symptom 标记）
    const statusRes = await db.collection('day_status')
      .where({ date: dateStr })
      .limit(1000)
      .get()

    const existingMap = new Map()
    ;(statusRes.data || []).forEach((r) => {
      if (r._openid) existingMap.set(r._openid, r)
    })

    // 3. 合并待处理用户集合
    const allOpenids = new Set([...openidSet, ...existingMap.keys()])

    let created = 0
    let updated = 0
    let keptNoSymptom = 0

    for (const openid of allOpenids) {
      const existing = existingMap.get(openid)
      const hasRecord = openidSet.has(openid)

      let status = 'missing'
      let backfill = false

      if (hasRecord) {
        status = 'has_record'
      } else if (existing && existing.status === 'no_symptom') {
        // 用户主动标记过无症状，保持不变
        keptNoSymptom++
        continue
      } else if (existing && existing.backfill) {
        // 补录记录不算缺失
        backfill = true
        status = 'missing'
      }

      const data = { status, backfill, updated_at: Date.now() }

      if (existing) {
        await db.collection('day_status').doc(existing._id).update({ data })
        updated++
      } else {
        await db.collection('day_status').add({
          data: { _openid: openid, date: dateStr, ...data },
        })
        created++
      }
    }

    return {
      success: true,
      date: dateStr,
      processed: allOpenids.size,
      created,
      updated,
      keptNoSymptom,
    }
  } catch (err) {
    console.error('settleDayStatus error:', err)
    return { success: false, error: err.message }
  }
}

function formatDate(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function getDayStart(date) {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function getDayEnd(date) {
  const d = new Date(date)
  d.setHours(23, 59, 59, 999)
  return d.getTime()
}
