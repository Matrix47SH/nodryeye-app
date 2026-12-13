/**
 * 云函数：generateWeekly
 * 每周一 08:00 由定时触发器执行，生成上周周报
 * 周报只做数据陈述，不做因果解读
 *
 * 修复记录：
 *   原实现用 cloud.getWXContext().OPENID 过滤，但定时触发器没有用户上下文，
 *   OPENID 为空 → 每次触发都插入一条 _openid:'' 的垃圾周报。
 *   现改为：按时间范围全库扫描 → 取 distinct _openid → 为每个用户幂等生成。
 *
 * 鉴权（2026-12-05 上线前检测）：
 *   此前无任何鉴权，小程序端任意用户可 callFunction 触发全库周报生成。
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

const SLOT_LABELS = { 1: '晨起段', 2: '上午段', 3: '下午段', 4: '傍晚段', 5: '夜间段' }

exports.main = async (event) => {
  // 内部调用鉴权：定时触发器 / 开发者工具才放行
  requireInternalCall(event, '周报生成')

  // 运行痕迹：落库而不是只打 console.log（环境未开通日志服务时查不到 console.log）。
  // 用来事后核对「周报到底有没有按时生成」。
  db.collection('audit_log').add({
    data: {
      actor_id: 'system',
      actor_role: 'admin',
      action: 'trigger_passed',
      target_type: 'generateWeekly',
      target_id: String((event && event.TriggerName) || 'unknown'),
      detail: '鉴权通过',
      created_at: Date.now(),
    },
  }).catch((err) => {
    console.error('[generateWeekly] 写运行痕迹失败:', err && err.message ? err.message : err)
  })

  const now = new Date()
  const dayOfWeek = now.getDay() || 7
  const thisMonday = new Date(now)
  thisMonday.setDate(now.getDate() - dayOfWeek + 1)
  thisMonday.setHours(0, 0, 0, 0)

  const lastMonday = new Date(thisMonday)
  lastMonday.setDate(thisMonday.getDate() - 7)
  const lastSunday = new Date(thisMonday)
  lastSunday.setDate(thisMonday.getDate() - 1)
  lastSunday.setHours(23, 59, 59, 999)

  const prevMonday = new Date(lastMonday)
  prevMonday.setDate(lastMonday.getDate() - 7)
  const prevSunday = new Date(lastMonday)
  prevSunday.setDate(lastMonday.getDate() - 1)
  prevSunday.setHours(23, 59, 59, 999)

  const weekStart = formatDate(lastMonday)
  const weekEnd = formatDate(lastSunday)

  try {
    // 1. 找出上周有记录的所有用户
    const [symRes, prevSymRes] = await Promise.all([
      db.collection('symptom_record')
        .where({ created_at: _.gte(lastMonday.getTime()).and(_.lte(lastSunday.getTime())) })
        .limit(1000)
        .get(),
      db.collection('symptom_record')
        .where({ created_at: _.gte(prevMonday.getTime()).and(_.lte(prevSunday.getTime())) })
        .limit(1000)
        .get(),
    ])

    const openidSet = new Set()
    ;(symRes.data || []).forEach((r) => {
      if (r._openid) openidSet.add(r._openid)
    })

    if (openidSet.size === 0) {
      return { success: true, processed: 0, created: 0, updated: 0, skipped: 0 }
    }

    // 2. 找出上周已有周报的用户（幂等判断）
    const existingRes = await db.collection('weekly_report')
      .where({ week_start: weekStart })
      .limit(1000)
      .get()
    const existingMap = new Map()
    ;(existingRes.data || []).forEach((r) => {
      if (r._openid) existingMap.set(r._openid, r)
    })

    const [intRes, dayRes] = await Promise.all([
      db.collection('intervention_record')
        .where({ created_at: _.gte(lastMonday.getTime()).and(_.lte(lastSunday.getTime())) })
        .limit(1000)
        .get(),
      db.collection('day_status')
        .where({ date: _.gte(weekStart).and(_.lte(weekEnd)) })
        .limit(1000)
        .get(),
    ])

    const allSymptoms = symRes.data || []
    const allPrevSymptoms = prevSymRes.data || []
    const allInterventions = intRes.data || []
    const allDays = dayRes.data || []

    let created = 0
    let updated = 0
    let skipped = 0

    for (const openid of openidSet) {
      const symptoms = allSymptoms.filter((r) => r._openid === openid)
      const prevSymptoms = allPrevSymptoms.filter((r) => r._openid === openid)
      const interventions = allInterventions.filter((r) => r._openid === openid)
      const days = allDays.filter((r) => r._openid === openid)

      const recordDays = new Set(
        days.filter((d) => d.status !== 'missing').map((d) => d.date),
      ).size

      // 记录不足 3 天不生成对照数据
      if (recordDays < 3) {
        skipped++
        continue
      }

      const symptomChanges = computeSymptomChanges(symptoms, prevSymptoms)
      const completionRates = computeCompletionRates(interventions)
      const peakSlot = computePeakSlot(symptoms)
      const summary = buildSummary(completionRates, symptomChanges)

      const data = {
        week_start: weekStart,
        week_end: weekEnd,
        symptom_changes: symptomChanges,
        completion_rates: completionRates,
        peak_slot: peakSlot,
        record_days: recordDays,
        summary,
        updated_at: Date.now(),
      }

      const existing = existingMap.get(openid)
      if (existing) {
        await db.collection('weekly_report').doc(existing._id).update({ data })
        updated++
      } else {
        await db.collection('weekly_report').add({
          data: { _openid: openid, ...data, created_at: Date.now() },
        })
        created++
      }
    }

    return {
      success: true,
      weekStart,
      weekEnd,
      processed: openidSet.size,
      created,
      updated,
      skipped,
    }
  } catch (err) {
    console.error('generateWeekly error:', err)
    return { success: false, error: err.message }
  }
}

function computeSymptomChanges(lastWeek, prevWeek) {
  const lastGrouped = groupBySymptom(lastWeek)
  const prevGrouped = groupBySymptom(prevWeek)
  const allCodes = new Set([...Object.keys(lastGrouped), ...Object.keys(prevGrouped)])

  const changes = []
  for (const code of allCodes) {
    const last = lastGrouped[code] || { total: 0, days: 0 }
    const prev = prevGrouped[code] || { total: 0, days: 0 }
    const lastAvg = last.days > 0 ? +(last.total / last.days).toFixed(1) : 0
    const prevAvg = prev.days > 0 ? +(prev.total / prev.days).toFixed(1) : 0
    if (lastAvg > 0 || prevAvg > 0) {
      changes.push({
        code,
        label: SYMPTOM_LABELS[code] || code,
        current: lastAvg,
        previous: prevAvg,
      })
    }
  }
  return changes
}

function groupBySymptom(records) {
  const grouped = {}
  for (const record of records) {
    const date = formatDate(new Date(record.created_at))
    for (const s of (record.symptoms || [])) {
      if (!grouped[s.code]) grouped[s.code] = { total: 0, days: new Set() }
      grouped[s.code].total += s.severity
      grouped[s.code].days.add(date)
    }
  }
  for (const key of Object.keys(grouped)) {
    grouped[key].days = grouped[key].days.size
  }
  return grouped
}

function computeCompletionRates(records) {
  const grouped = {}
  for (const record of records) {
    const date = formatDate(new Date(record.created_at))
    const key = record.item_name
    if (!grouped[key]) grouped[key] = new Set()
    grouped[key].add(date)
  }
  return Object.entries(grouped).map(([item, days]) => ({
    item,
    days: days.size,
    total: 7,
  }))
}

function computePeakSlot(records) {
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  for (const record of records) {
    if (record.slot >= 1 && record.slot <= 5) {
      counts[record.slot]++
    }
  }
  let maxSlot = 1
  let maxCount = 0
  for (const [slot, count] of Object.entries(counts)) {
    if (count > maxCount) {
      maxCount = count
      maxSlot = parseInt(slot)
    }
  }
  return SLOT_LABELS[maxSlot] || '未知'
}

function buildSummary(completionRates, symptomChanges) {
  const parts = []
  for (const rate of completionRates.slice(0, 2)) {
    parts.push(`${rate.item} ${rate.days}/${rate.total} 天`)
  }
  for (const change of symptomChanges.slice(0, 1)) {
    parts.push(`${change.label}均分 ${change.previous} → ${change.current}`)
  }
  return parts.length > 0 ? `本周${parts.join('，')}` : '本周有记录'
}

function formatDate(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
