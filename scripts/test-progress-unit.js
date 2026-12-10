#!/usr/bin/env node
/**
 * 进步可见（progress.js）本地单元测试
 *
 * 验证「让患者看到坚持的改变」的计算逻辑：
 *   1. 双窗口症状改善判定（数据充分 / 不足两种情况）
 *   2. 逐症状排序（改善最明显的排前面）
 *   3. 护理依从性（实际 / 计划 / 比率）
 *   4. 里程碑判定与进度
 *   5. 内驱文案生成（不夸大、下滑也如实说）
 *
 * 用法：node scripts/test-progress-unit.js
 */
const path = require('path')

const PROGRESS_PATH = path.join(
  path.resolve(__dirname, '..'),
  'cloud',
  'functions',
  '_shared',
  'progress.js',
)

const progress = require(PROGRESS_PATH)

let pass = 0
let fail = 0
const failures = []

function check(label, cond, extra = '') {
  if (cond) {
    pass++
    console.log(`  ✓ ${label}${extra ? ' — ' + extra : ''}`)
  } else {
    fail++
    failures.push(`${label}${extra ? ' — ' + extra : ''}`)
    console.log(`  ✗ ${label}${extra ? ' — ' + extra : ''}`)
  }
}

/** 造一条症状记录 */
function symRow(daysBack, symptoms) {
  const d = new Date()
  d.setDate(d.getDate() - daysBack)
  d.setHours(10, 0, 0, 0)
  return {
    created_at: d.getTime(),
    slot: 2,
    symptoms: symptoms.map((s) => ({ code: s.code, label: s.label, severity: s.severity })),
  }
}

console.log('\n=== 进步可见 · 计算逻辑单元测试 ===\n')

/* ---------- 1. 双窗口改善判定 ---------- */
console.log('[1] 症状改善判定')

const LABELS = { dry: '干', gritty: '涩' }

// 前 14 天严重（3 分），近 14 天轻（1 分）→ 改善
const improving = [
  symRow(20, [{ code: 'dry', label: '干', severity: 3 }]),
  symRow(18, [{ code: 'dry', label: '干', severity: 3 }]),
  symRow(5, [{ code: 'dry', label: '干', severity: 1 }]),
  symRow(3, [{ code: 'dry', label: '干', severity: 1 }]),
]
const pUp = progress.computeSeverityProgress(improving, LABELS, 14)
check('数据充分时 sufficient=true', pUp.sufficient === true, `sufficient=${pUp.sufficient}`)
check('改善被识别', pUp.improved === true, `improved=${pUp.improved}`)
check('之前均值=3', pUp.prevAvg === 3, `prevAvg=${pUp.prevAvg}`)
check('近两周均值=1', pUp.recentAvg === 1, `recentAvg=${pUp.recentAvg}`)
check('变化量=-2', pUp.change === -2, `change=${pUp.change}`)

// 前 14 天轻（1 分），近 14 天重（3 分）→ 下滑
const worsening = [
  symRow(20, [{ code: 'dry', label: '干', severity: 1 }]),
  symRow(18, [{ code: 'dry', label: '干', severity: 1 }]),
  symRow(5, [{ code: 'dry', label: '干', severity: 3 }]),
  symRow(3, [{ code: 'dry', label: '干', severity: 3 }]),
]
const pDown = progress.computeSeverityProgress(worsening, LABELS, 14)
check('下滑被识别', pDown.improved === false, `improved=${pDown.improved}`)
check('变化量=+2', pDown.change === 2, `change=${pDown.change}`)

// 只有前窗口数据 → 数据不足，不下结论
const onlyPrev = [
  symRow(20, [{ code: 'dry', label: '干', severity: 3 }]),
  symRow(18, [{ code: 'dry', label: '干', severity: 3 }]),
]
const pInsufficient = progress.computeSeverityProgress(onlyPrev, LABELS, 14)
check('数据不足时 sufficient=false', pInsufficient.sufficient === false)
check('数据不足时不判改善', pInsufficient.improved === false)
check('数据不足时计数保留', pInsufficient.prevCount === 2, `prevCount=${pInsufficient.prevCount}`)

console.log('\n[2] 逐症状排序（改善最明显在前）')
const multi = [
  symRow(20, [{ code: 'dry', label: '干', severity: 4 }]),
  symRow(18, [{ code: 'dry', label: '干', severity: 4 }]),
  symRow(5, [{ code: 'dry', label: '干', severity: 2 }]),
  symRow(3, [{ code: 'dry', label: '干', severity: 2 }]),
  symRow(20, [{ code: 'gritty', label: '涩', severity: 2 }]),
  symRow(18, [{ code: 'gritty', label: '涩', severity: 2 }]),
  symRow(5, [{ code: 'gritty', label: '涩', severity: 2 }]),
  symRow(3, [{ code: 'gritty', label: '涩', severity: 2 }]),
]
const pMulti = progress.computeSeverityProgress(multi, LABELS, 14)
check('逐症状只保留数据充分的', pMulti.items.every((i) => i.sufficient), `items=${pMulti.items.length}`)
check('改善最明显的排第一', pMulti.items[0] && pMulti.items[0].code === 'dry', `first=${pMulti.items[0] && pMulti.items[0].code}`)

/* ---------- 3. 依从性 ---------- */
console.log('\n[3] 护理依从性')
const intMap = new Map()
;['1', '2', '3', '10', '11'].forEach((d) => {
  intMap.set(progress.daysAgo(Number(d)), [{ item_name: '热敷' }])
})
const adh = progress.buildInterventionAdherence(intMap, [])
check('实际天数=5', adh.actual === 5, `actual=${adh.actual}`)
check('无方案时计划=30', adh.planned === 30, `planned=${adh.planned}`)
check('比率正确', Math.abs(adh.rate - 5 / 30) < 0.001, `rate=${adh.rate}`)

const adhWithPlan = progress.buildInterventionAdherence(intMap, [
  { status: 'active', items: [{ duration_days: 14 }] },
])
check('有方案时按方案周期', adhWithPlan.planned === 14, `planned=${adhWithPlan.planned}`)

const adhExpired = progress.buildInterventionAdherence(intMap, [
  { status: 'expired', items: [{ duration_days: 7 }] },
])
check('非生效方案不计入计划', adhExpired.planned === 30, `planned=${adhExpired.planned}`)

/* ---------- 4. 里程碑 ---------- */
console.log('\n[4] 里程碑')
check('0 天 → 无达成', progress.computeMilestones(0).length === 0)
check('1 天 → 达成 first_day', progress.computeMilestones(1).some((m) => m.key === 'first_day'))
check('3 天 → 达成 3 天里程碑', progress.computeMilestones(3).some((m) => m.key === 'streak_3'))
check(
  '100 天 → 达成 7 个里程碑',
  progress.computeMilestones(100).length === 7,
  `count=${progress.computeMilestones(100).length}`,
)
check('下一个里程碑 = 7 天', progress.nextMilestone(4).key === 'streak_7', `next=${progress.nextMilestone(4).key}`)
check('下一个里程碑 = 无（已全达成）', progress.nextMilestone(100) === null)

const mp4 = progress.milestoneProgress(4)
check('进度=0.25（3→7 之间过了 1 天）', mp4.progress === 0.25, `progress=${mp4.progress}`)
check('还差 3 天', mp4.remaining === 3, `remaining=${mp4.remaining}`)

/* ---------- 5. 内驱文案 ---------- */
console.log('\n[5] 内驱文案')
const insUp = progress.buildProgressInsight({
  severity: { sufficient: true, improved: true, prevAvg: 3, recentAvg: 1, change: -2 },
  adherence: { actual: 20, planned: 30, rate: 0.67 },
  streak: 10,
})
check('改善时 headline 说症状在变轻', insUp.headline.includes('变轻'), insUp.headline)
check('改善时 tone=up', insUp.tone === 'up', insUp.tone)
check('文案带具体数字', insUp.detail.includes('3') && insUp.detail.includes('1'), insUp.detail)

const insDown = progress.buildProgressInsight({
  severity: { sufficient: true, improved: false, prevAvg: 1, recentAvg: 3, change: 2 },
  adherence: { actual: 5, planned: 30, rate: 0.17 },
  streak: 2,
})
check('下滑时如实说反复', insDown.tone === 'down' && insDown.headline.includes('反复'), insDown.headline)

const insFlat = progress.buildProgressInsight({
  severity: { sufficient: true, improved: false, prevAvg: 2, recentAvg: 2, change: 0 },
  adherence: { actual: 15, planned: 30, rate: 0.5 },
  streak: 5,
})
check('平稳时肯定稳定本身', insFlat.tone === 'flat', insFlat.tone)

const insPending = progress.buildProgressInsight({
  severity: { sufficient: false, improved: false, prevAvg: 0, recentAvg: 0, change: 0 },
  adherence: { actual: 1, planned: 30, rate: 0.03 },
  streak: 1,
})
check('数据不足时明说需要更多记录', insPending.tone === 'pending', insPending.tone)
check('待积累文案不含夸大承诺', !/一定|必然|保证/.test(insPending.detail), insPending.detail)

/* ---------- 6. 本次达成的里程碑检测 ---------- */
console.log('\n[6] 里程碑达成检测（打卡反馈用）')

const m1 = progress.detectAchievedMilestone(0, 1)
check('第 1 天打卡达成 first_day', m1 && m1.key === 'first_day', m1 && m1.title)

const m3 = progress.detectAchievedMilestone(2, 3)
check('连续 3 天达成 streak_3', m3 && m3.key === 'streak_3', m3 && m3.title)

const m7 = progress.detectAchievedMilestone(6, 7)
check('连续 7 天达成 streak_7', m7 && m7.key === 'streak_7', m7 && m7.title)

check('未跨阈值时返回 null', progress.detectAchievedMilestone(5, 6) === null)
check('连续天数未增加时返回 null', progress.detectAchievedMilestone(7, 7) === null)
check('连续天数回退时返回 null', progress.detectAchievedMilestone(9, 3) === null)

const mJump = progress.detectAchievedMilestone(0, 10)
check('一次跨多个阈值时取最高的那个', mJump && mJump.key === 'streak_7', mJump && mJump.title)

const m100 = progress.detectAchievedMilestone(99, 100)
check('第 100 天达成 streak_100', m100 && m100.key === 'streak_100', m100 && m100.title)

console.log('\n[7] 星球护盾结算（buildShield）')
{
  const ts = (dateStr) => new Date(`${dateStr}T10:00:00`).getTime()
  const attrLookup = new Map([
    ['id:i1', { key: 'tear_film', power: 4 }],
    ['id:i2', { key: 'eyelid', power: 3 }],
    ['id:i3', { key: 'inflammation', power: 0 }], // 未评星 → 不计火力
    ['name:热敷', { key: 'eyelid', power: 2 }], // 无 item_id 时按名称回退
  ])
  const rows = [
    { created_at: ts(progress.daysAgo(0)), item_id: 'i1', item_name: '玻璃酸钠' },
    { created_at: ts(progress.daysAgo(0)), item_id: 'i2', item_name: '热敷眼罩' },
    { created_at: ts(progress.daysAgo(1)), item_name: '热敷' }, // 名称回退
    { created_at: ts(progress.daysAgo(1)), item_id: 'i3', item_name: '环孢素' }, // 未评星
    { created_at: ts(progress.daysAgo(3)), item_id: 'i1', item_name: '玻璃酸钠' },
    { created_at: ts(progress.daysAgo(9)), item_id: 'i1', item_name: '玻璃酸钠' }, // 窗口外
  ]
  const shield = progress.buildShield({
    severity: { sufficient: true, prevAvg: 2, recentAvg: 1.5, change: -0.5, improved: true, prevCount: 3, recentCount: 3 },
    interventionRows: rows,
    attrLookup,
    windowDays: 7,
  })

  check('护盾值 = (1 - 近窗口均值/10)×100', shield.value === 85, String(shield.value))
  check('delta = 双窗口差值换算点数（正 = 增厚）', shield.delta === 5, String(shield.delta))
  check('症状改善 → state=thickening', shield.state === 'thickening', shield.state)
  check('5 个属性段齐全', shield.segments.length === 5, String(shield.segments.length))

  const seg = (k) => shield.segments.find((s) => s.key === k)
  // tear_film：4（今天）+ 4（第 3 天）= 8 / (7×5) ≈ 23%
  check('段完整度 = 每日火力均值 ÷ 5', seg('tear_film').pct === 23, String(seg('tear_film').pct))
  // eyelid：3（今天，id 命中）+ 2（第 1 天，名称回退）= 5 / 35 ≈ 14%
  check('无 item_id 时按名称回退归类', seg('eyelid').pct === 14, String(seg('eyelid').pct))
  check('未评星干预不计火力', seg('inflammation').pct === 0, String(seg('inflammation').pct))
  check('窗口外记录不计火力', seg('tear_film').pct === 23, String(seg('tear_film').pct))

  // 每日火力封顶 5
  const capped = progress.buildShield({
    severity: { sufficient: false },
    interventionRows: [
      { created_at: ts(progress.daysAgo(0)), item_id: 'i1' },
      { created_at: ts(progress.daysAgo(0)), item_id: 'i1' },
      { created_at: ts(progress.daysAgo(0)), item_id: 'i1' },
    ],
    attrLookup,
    windowDays: 7,
  })
  // 3 次 4 星 = 12 → 封顶 5 → 5/35 ≈ 14%
  check('每日火力封顶 5', capped.segments.find((s) => s.key === 'tear_film').pct === 14, String(capped.segments.find((s) => s.key === 'tear_film').pct))
  check('双窗口不足 → state=unknown', capped.state === 'unknown', capped.state)

  const damaged = progress.buildShield({
    severity: { sufficient: true, prevAvg: 1, recentAvg: 2, change: 1, improved: false, prevCount: 3, recentCount: 3 },
    interventionRows: [],
    attrLookup: new Map(),
    windowDays: 7,
  })
  check('症状上升 → state=damaged 且 delta 为负', damaged.state === 'damaged' && damaged.delta < 0, `${damaged.state}/${damaged.delta}`)

  const stable = progress.buildShield({
    severity: { sufficient: true, prevAvg: 1.5, recentAvg: 1.5, change: 0, improved: false, prevCount: 3, recentCount: 3 },
    interventionRows: [],
    attrLookup: new Map(),
    windowDays: 7,
  })
  check('症状持平 → state=stable', stable.state === 'stable', stable.state)

  const empty = progress.buildShield({})
  check('空数据 → 护盾值 null、全段 0', empty.value === null && empty.segments.every((s) => s.pct === 0), JSON.stringify(empty))

  // 防回归：严重度是 0-10 档，除数不是 3（2026-12-10 修复）
  // 旧口径（÷3）会让任何近窗均值 ≥3 的患者护盾值恒为 0，而标题却写「护盾增厚」
  const midSeverity = progress.buildShield({
    severity: { sufficient: true, prevAvg: 4.9, recentAvg: 4, change: -0.9, improved: true, prevCount: 10, recentCount: 10 },
    interventionRows: [],
    attrLookup: new Map(),
    windowDays: 7,
  })
  check('中度症状（均值 4）护盾值不为 0', midSeverity.value === 60, String(midSeverity.value))
  check('中度症状 delta 不被放大（÷10）', midSeverity.delta === 9, String(midSeverity.delta))
  check('严重度上限导出为 10', progress.SEVERITY_MAX === 10, String(progress.SEVERITY_MAX))

  const maxSeverity = progress.buildShield({
    severity: { sufficient: true, prevAvg: 10, recentAvg: 10, change: 0, improved: false, prevCount: 5, recentCount: 5 },
    interventionRows: [],
    attrLookup: new Map(),
    windowDays: 7,
  })
  check('满档严重度 → 护盾值 0', maxSeverity.value === 0, String(maxSeverity.value))
}

console.log('\n========================================')
console.log(`通过 ${pass} / 失败 ${fail}`)
console.log(`结果：${pass} 通过 / ${fail} 失败`)
if (failures.length) {
  console.log('\n失败项：')
  failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
}
console.log('========================================\n')
process.exit(fail > 0 ? 1 : 0)
