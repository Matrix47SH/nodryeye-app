/**
 * 共享层：进步可见（内在驱动的计算核心）
 *
 * 为什么单独抽一层：
 *   「让患者看到自己坚持带来的改变」需要一套计算口径 ——
 *   症状改善（双窗口对比）、护理依从性、里程碑判定。
 *   医生端（web/js/views/patient-detail.js）已经在用这套口径给医生看，
 *   患者端要看到同一份结论，就必须共用同一份实现，
 *   否则两边算出不同结果 —— 那是「同一个患者详情在两端算出不同结果」这类最难查的 bug。
 *
 * 设计取向（内在驱动，不是外部激励）：
 *   所有指标都回答同一个问题 ——「我这段时间的变化是什么」。
 *   不做积分排行、不做与他人比较、不做物质奖励暗示。
 *   改善就是改善，跟别人比没有意义（干眼护理是个人旅程）。
 */

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

/** 保留 1 位小数 */
function round1(n) {
  return Math.round(Number(n || 0) * 10) / 10
}

/** 取日期字符串 YYYY-MM-DD（本地时区） */
function toYmd(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** daysAgo(n) → YYYY-MM-DD */
function daysAgo(n) {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return toYmd(d.getTime())
}

/**
 * 窗口起止时间戳（含端点）
 *
 * @param {number} daysBackStart 起点：几天前（含）
 * @param {number} daysBackEnd   终点：几天前（含）
 * @returns {{start: number, end: number}}
 */
function windowRange(daysBackStart, daysBackEnd) {
  const start = new Date(`${daysAgo(daysBackStart)}T00:00:00`).getTime()
  const end = new Date(`${daysAgo(daysBackEnd)}T23:59:59`).getTime()
  return { start, end }
}

/* ------------------------------------------------------------------ */
/* 症状改善（双窗口对比）                                               */
/* ------------------------------------------------------------------ */

/**
 * 按症状 code 聚合双窗口平均严重度
 *
 * @param {Array} rows symptom_record 行
 * @param {number} windowDays 每窗口天数（默认 14）
 * @returns {Map<string, {prevSum, prevN, recSum, recN}>}
 */
function groupSeverityWindows(rows, windowDays = 14) {
  // 近窗口：最近 windowDays 天（含今天）；前窗口：紧邻的再前 windowDays 天
  // 两个窗口不能重叠 —— 医生端原实现里 prev 窗口的 end 也是今天，会让数据重复计入
  const recent = windowRange(windowDays - 1, 0)
  const prev = windowRange(windowDays * 2 - 1, windowDays)

  const map = new Map()
  ;(rows || []).forEach((r) => {
    if (!r || !r.created_at) return
    const inPrev = r.created_at >= prev.start && r.created_at <= prev.end
    const inRecent = r.created_at >= recent.start && r.created_at <= recent.end
    if (!inPrev && !inRecent) return

    ;(r.symptoms || []).forEach((s) => {
      const code = s.code
      if (!code) return
      const sev = Number(s.severity) || 0
      const entry = map.get(code) || { prevSum: 0, prevN: 0, recSum: 0, recN: 0 }
      if (inPrev) {
        entry.prevSum += sev
        entry.prevN += 1
      } else {
        entry.recSum += sev
        entry.recN += 1
      }
      map.set(code, entry)
    })
  })
  return map
}

/**
 * 双窗口汇总 → 改善判定
 *
 * 数据不足（任一窗口 0 条症状）不参与判定 —— 数据不够时不下结论，
 * 这是「让患者看到真实进步」的前提：宁可不说，也不能说错。
 */
function toSeverityTrend(entry) {
  const prevCount = entry ? entry.prevN : 0
  const recentCount = entry ? entry.recN : 0
  if (!entry || entry.prevN === 0 || entry.recN === 0) {
    return {
      sufficient: false,
      prevAvg: 0,
      recentAvg: 0,
      change: 0,
      prevCount,
      recentCount,
      improved: false,
    }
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
 * 全部症状的改善汇总（患者级）
 *
 * @param {Array} symptomRows symptom_record 行
 * @param {object} labels 症状 code → 中文名
 * @param {number} windowDays 每窗口天数
 * @returns {object} { sufficient, prevAvg, recentAvg, change, improved, items }
 */
function computeSeverityProgress(symptomRows, labels = {}, windowDays = 14) {
  const map = groupSeverityWindows(symptomRows, windowDays)

  // 全症状汇总（把所有症状的严重度混在一起平均）
  let prevSum = 0
  let prevN = 0
  let recSum = 0
  let recN = 0
  const items = []

  map.forEach((entry, code) => {
    prevSum += entry.prevSum
    prevN += entry.prevN
    recSum += entry.recSum
    recN += entry.recN

    const trend = toSeverityTrend(entry)
    items.push({
      code,
      label: labels[code] || code,
      ...trend,
    })
  })

  const overall =
    prevN === 0 || recN === 0
      ? {
          sufficient: false,
          prevAvg: 0,
          recentAvg: 0,
          change: 0,
          improved: false,
          prevCount: prevN,
          recentCount: recN,
        }
      : {
          sufficient: true,
          prevAvg: round1(prevSum / prevN),
          recentAvg: round1(recSum / recN),
          change: round1(recSum / recN - prevSum / prevN),
          improved: recSum / recN < prevSum / prevN,
          prevCount: prevN,
          recentCount: recN,
        }

  // 逐症状按改善幅度排序（改善最明显的排前面，供前端取 top）
  const sorted = items
    .filter((i) => i.sufficient)
    .sort((a, b) => a.change - b.change)

  return { ...overall, items: sorted, allItems: items }
}

/* ------------------------------------------------------------------ */
/* 护理依从性                                                          */
/* ------------------------------------------------------------------ */

/**
 * 依从性（近 30 天）
 *
 * 口径（与医生端一致）：
 *   - actual 实际 = 近 30 天里有任一 intervention_record 的天数
 *   - planned 计划 = 生效护理方案（status=active）的最长周期天数，上限 30；
 *     无生效方案按 30 天算
 *
 * @param {Map<string, Array>} intByDate 日期 → 干预记录数组
 * @param {Array} plans care_plan 行
 */
function buildInterventionAdherence(intByDate, plans) {
  const windowDates = []
  for (let i = 29; i >= 0; i--) windowDates.push(daysAgo(i))

  const days = windowDates.map((date) => {
    const count = (intByDate || new Map()).get(date)?.length || 0
    return { date, done: count > 0, count }
  })
  const actual = days.filter((d) => d.done).length

  let planned = 0
  ;(plans || []).forEach((p) => {
    if (p.status !== 'active') return
    const maxDuration = (p.items || []).reduce(
      (m, i) => Math.max(m, Number(i.duration_days) || 0),
      0,
    )
    if (maxDuration > planned) planned = maxDuration
  })
  planned = planned > 0 ? Math.min(planned, 30) : 30

  return { actual, planned, rate: planned > 0 ? actual / planned : 0, days }
}

/* ------------------------------------------------------------------ */
/* 里程碑                                                              */
/* ------------------------------------------------------------------ */

/**
 * 里程碑定义
 *
 * 只用「连续天数」与「累计记录天数」两个维度 —— 都是患者自己能完全掌控的，
 * 不引入排名、不引入与他人比较。这是内在驱动的前提：
 * 「我能做到」比「别人做到了」更能支撑长期行为。
 */
const MILESTONES = [
  { key: 'first_day', days: 1, title: '第一天', desc: '开始记录' },
  { key: 'streak_3', days: 3, title: '3 天', desc: '连续记录 3 天' },
  { key: 'streak_7', days: 7, title: '一周', desc: '连续记录 7 天' },
  { key: 'streak_14', days: 14, title: '两周', desc: '连续记录 14 天' },
  { key: 'streak_30', days: 30, title: '一个月', desc: '连续记录 30 天' },
  { key: 'streak_60', days: 60, title: '两个月', desc: '连续记录 60 天' },
  { key: 'streak_100', days: 100, title: '100 天', desc: '连续记录 100 天' },
]

/**
 * 判定已达成的里程碑
 *
 * @param {number} streak 当前连续天数
 * @returns {Array} 已达成的里程碑（按阈值升序）
 */
function computeMilestones(streak) {
  const s = Number(streak) || 0
  return MILESTONES.filter((m) => s >= m.days)
}

/**
 * 下一个里程碑（还没达成的最近一个）
 *
 * @param {number} streak 当前连续天数
 * @returns {object|null}
 */
function nextMilestone(streak) {
  const s = Number(streak) || 0
  return MILESTONES.find((m) => s < m.days) || null
}

/**
 * 检测本次打卡新达成的里程碑
 *
 * 打卡前后的连续天数差值就是「这次打卡推进了多少」——
 * 只在跨过阈值的那一次返回里程碑，避免天天重复庆祝同一个 7 天。
 *
 * @param {number} prevStreak 打卡前的连续天数
 * @param {number} newStreak 打卡后的连续天数
 * @returns {object|null} 新达成的里程碑（阈值最大的那个），没跨过则 null
 */
function detectAchievedMilestone(prevStreak, newStreak) {
  const prev = Number(prevStreak) || 0
  const now = Number(newStreak) || 0
  if (now <= prev) return null
  const newly = MILESTONES.filter((m) => m.days > prev && m.days <= now)
  if (newly.length === 0) return null
  return newly[newly.length - 1]
}

/**
 * 里程碑进度（当前连续天数在下一个里程碑里的占比）
 *
 * @param {number} streak
 * @returns {object} { next, progress, remaining }
 */
function milestoneProgress(streak) {
  const s = Number(streak) || 0
  const next = nextMilestone(s)
  if (!next) {
    return { next: null, progress: 1, remaining: 0 }
  }
  const prev = MILESTONES.filter((m) => m.days <= s).pop()
  const from = prev ? prev.days : 0
  const span = next.days - from
  const done = s - from
  return {
    next,
    progress: span > 0 ? Math.min(1, done / span) : 1,
    remaining: next.days - s,
  }
}

/* ------------------------------------------------------------------ */
/* 内驱文案                                                            */
/* ------------------------------------------------------------------ */

/**
 * 生成「变化总结」文案
 *
 * 原则：
 *   - 只陈述事实（数字来自计算，不夸大）
 *   - 有改善说改善，有下滑也说下滑 —— 骗用户的数据会毁掉信任
 *   - 数据不足时明说「还需要更多记录」，不假装有结论
 *
 * @param {object} input { severity, adherence, streak }
 * @returns {object} { headline, detail, tone }
 *   tone: 'up' | 'down' | 'flat' | 'pending'
 */
function buildProgressInsight({ severity, adherence, streak } = {}) {
  const s = severity || {}
  const a = adherence || {}
  const streakDays = Number(streak) || 0

  // 1. 症状改善是主信号
  if (s.sufficient && s.improved) {
    const drop = Math.abs(s.change)
    return {
      tone: 'up',
      headline: '你的症状在变轻',
      detail:
        drop >= 1
          ? `近两周的平均严重度比之前降了 ${drop.toFixed(1)} 分（${s.prevAvg} → ${s.recentAvg}）`
          : `近两周的平均严重度比之前略有下降（${s.prevAvg} → ${s.recentAvg}）`,
    }
  }

  if (s.sufficient && !s.improved && s.change > 0) {
    return {
      tone: 'down',
      headline: '最近症状略有反复',
      detail: `近两周的平均严重度 ${s.prevAvg} → ${s.recentAvg}。反复是常见现象，记录下来医生能帮你判断趋势。`,
    }
  }

  if (s.sufficient) {
    return {
      tone: 'flat',
      headline: '症状保持平稳',
      detail: `近两周平均严重度 ${s.recentAvg}，与之前持平。稳定本身也是一种好结果。`,
    }
  }

  // 2. 症状数据不够 → 退到依从性 / 连续性
  if (a.planned > 0 && a.rate >= 0.7) {
    return {
      tone: 'up',
      headline: '你把护理坚持下来了',
      detail: `近 30 天有 ${a.actual} 天完成了护理（计划 ${a.planned} 天）。坚持本身就在改善眼睛。`,
    }
  }

  if (streakDays >= 3) {
    return {
      tone: 'up',
      headline: `已经连续记录 ${streakDays} 天`,
      detail: '再记录几天，就能看到你自己的症状变化对比。',
    }
  }

  return {
    tone: 'pending',
    headline: '开始积累你的变化',
    detail: '连续记录 14 天后，这里会显示你自己的症状前后对比 —— 数字只给你自己看。',
  }
}

/* ------------------------------------------------------------------ */
/* 星球防护状态（游戏化护盾可视化，P1）                                  */
/* ------------------------------------------------------------------ */

/**
 * 症状严重度上限
 *
 * 严重度滑块是 0-10 档（src/utils/heatmap.ts SEVERITY_PRESETS = 0/2/4/7/9），
 * 护盾值按这个满量程换算。
 *
 * 踩过的坑：早期按「1-3 档」设计、除数写了 3，
 * 于是任何近窗平均严重度 ≥3 的患者护盾值恒为 0（标题却写「护盾增厚」），
 * delta 也被放大了 3.33 倍。2026-12-10 按实际档位改为 10。
 */
const SEVERITY_MAX = 10

/**
 * 星球护盾结算（纯函数，给首页「星球防护」卡片）
 *
 * 隐喻：泪膜 = 星球防护护盾；症状 = 损伤；干预/产品 = 已部署的武器。
 * 口径（不发明医学评分，全部来自真实记录）：
 *   - 护盾值 = (1 - 近窗口症状平均严重度 / 10) × 100，取整 0-100；
 *     严重度 0-10 档；近窗口 0 条症状 → 值为 null（不下结论）
 *   - delta = (前窗口均值 - 近窗口均值) / 10 × 100，正数 = 护盾增厚
 *     双窗口判定与「我的进步」同源（severity trend），保证两处数字一致
 *   - state：thickening / stable / damaged / unknown（数据不足）
 *   - 5 段完整度 = 近 N 天该属性「每日火力」均值 ÷ 5 × 100；
 *     每日火力 = min(5, 当日该属性干预的能力值之和)；
 *     能力值未评（0）不计火力 —— 归类是逐步补全的，未评不冒充
 *
 * @param {object} args
 * @param {object} args.severity computeSeverityProgress 的结果
 * @param {Array} args.interventionRows intervention_record 行（近 28 天窗口内即可）
 * @param {Map} args.attrLookup 'id:<itemId>' / 'name:<itemName>' → { key, power }
 * @param {number} [args.windowDays] 火力窗口天数（默认 7）
 */
function buildShield({ severity, interventionRows, attrLookup, windowDays = 7 } = {}) {
  const s = severity || {}

  // 护盾值与状态（症状双窗口）
  const hasRecent = (s.recentCount || 0) > 0
  const value = hasRecent
    ? Math.max(0, Math.min(100, Math.round((1 - s.recentAvg / SEVERITY_MAX) * 100)))
    : null
  const delta = s.sufficient ? Math.round(((s.prevAvg - s.recentAvg) / SEVERITY_MAX) * 100) : 0
  let state = 'unknown'
  if (s.sufficient) {
    if (s.change < 0) state = 'thickening'
    else if (s.change > 0) state = 'damaged'
    else state = 'stable'
  }

  // 属性段完整度（近 N 天每日火力）
  const dates = []
  for (let i = windowDays - 1; i >= 0; i--) dates.push(daysAgo(i))
  const dateSet = new Set(dates)

  const dayPower = new Map() // date → { attrKey → 当日火力累计 }
  ;(interventionRows || []).forEach((r) => {
    const date = toYmd(r.created_at)
    if (!date || !dateSet.has(date)) return
    const hit =
      (r.item_id && attrLookup && attrLookup.get(`id:${r.item_id}`)) ||
      (r.item_name && attrLookup && attrLookup.get(`name:${r.item_name}`)) ||
      null
    if (!hit || !hit.key) return
    const power = Math.max(0, Math.min(5, Number(hit.power) || 0))
    if (power === 0) return // 未评星不计火力
    if (!dayPower.has(date)) dayPower.set(date, {})
    const bucket = dayPower.get(date)
    bucket[hit.key] = Math.min(5, (bucket[hit.key] || 0) + power)
  })

  const { ATTRIBUTES } = require('./attributes')
  const segments = ATTRIBUTES.map((a) => {
    let total = 0
    dates.forEach((d) => {
      total += (dayPower.get(d) || {})[a.key] || 0
    })
    return {
      key: a.key,
      label: a.label,
      game_tag: a.game_tag,
      pct: Math.round((total / (windowDays * 5)) * 100),
    }
  })

  return { value, delta, state, segments, windowDays }
}

module.exports = {
  MILESTONES,
  SEVERITY_MAX,
  round1,
  toYmd,
  daysAgo,
  groupSeverityWindows,
  toSeverityTrend,
  computeSeverityProgress,
  buildInterventionAdherence,
  computeMilestones,
  nextMilestone,
  detectAchievedMilestone,
  milestoneProgress,
  buildProgressInsight,
  buildShield,
}
