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

console.log('\n========================================')
console.log(`通过 ${pass} / 失败 ${fail}`)
if (failures.length) {
  console.log('\n失败项：')
  failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
}
console.log('========================================\n')
process.exit(fail > 0 ? 1 : 0)
