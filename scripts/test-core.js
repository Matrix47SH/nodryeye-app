#!/usr/bin/env node
/**
 * 热力图聚合逻辑自测（纯函数，不依赖云环境）
 *
 * 用法：node scripts/test-core.js
 */

const assert = require('assert')
const path = require('path')

const SHARED = path.resolve(__dirname, '..', 'cloud', 'functions', '_shared')
const hm = require(path.join(SHARED, 'heatmap.js'))

let passed = 0
let failed = 0

function test(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    failed++
    console.error(`  ✗ ${name}`)
    console.error(`    ${err.message}`)
  }
}

const DATES = ['2026-01-01', '2026-01-02', '2026-01-03']

console.log('\n热力图聚合自测\n')

console.log('单元格创建')
test('创建空白单元格', () => {
  const cell = hm.createCell('2026-01-01', 1, 'has_record')
  assert.strictEqual(cell.date, '2026-01-01')
  assert.strictEqual(cell.slot, 1)
  assert.strictEqual(cell.peakSev, 0)
  assert.strictEqual(cell.hasSymptom, false)
  assert.strictEqual(cell.dayStatus, 'has_record')
})

console.log('\n症状聚合')
test('同日期同时段取最大严重度', () => {
  const cells = hm.aggregateCells({
    dates: DATES,
    symptoms: [
      { created_at: Date.parse('2026-01-01T10:00:00'), slot: 2, symptoms: [{ code: 'dry', severity: 3 }] },
      { created_at: Date.parse('2026-01-01T11:00:00'), slot: 2, symptoms: [{ code: 'dry', severity: 7 }] },
    ],
  })
  const cell = cells.find((c) => c.date === '2026-01-01' && c.slot === 2)
  assert.strictEqual(cell.peakSev, 7)
  assert.strictEqual(cell.hasSymptom, true)
})

test('平均值按症状条目数计算', () => {
  const cells = hm.aggregateCells({
    dates: DATES,
    symptoms: [
      { created_at: Date.parse('2026-01-01T10:00:00'), slot: 2, symptoms: [{ code: 'dry', severity: 2 }, { code: 'itchy', severity: 4 }] },
    ],
  })
  const cell = cells.find((c) => c.date === '2026-01-01' && c.slot === 2)
  assert.strictEqual(cell.avgSev, 3)
  assert.strictEqual(cell.symptomCount, 2)
})

test('不同日期互不干扰', () => {
  const cells = hm.aggregateCells({
    dates: DATES,
    symptoms: [
      { created_at: Date.parse('2026-01-01T10:00:00'), slot: 2, symptoms: [{ code: 'dry', severity: 3 }] },
      { created_at: Date.parse('2026-01-02T10:00:00'), slot: 2, symptoms: [{ code: 'dry', severity: 9 }] },
    ],
  })
  const c1 = cells.find((c) => c.date === '2026-01-01' && c.slot === 2)
  const c2 = cells.find((c) => c.date === '2026-01-02' && c.slot === 2)
  assert.strictEqual(c1.peakSev, 3)
  assert.strictEqual(c2.peakSev, 9)
})

test('范围外的日期被忽略', () => {
  const cells = hm.aggregateCells({
    dates: DATES,
    symptoms: [
      { created_at: Date.parse('2025-12-01T10:00:00'), slot: 2, symptoms: [{ code: 'dry', severity: 10 }] },
    ],
  })
  assert.strictEqual(cells.length, 15) // 3 天 × 5 时段
  assert.ok(cells.every((c) => c.peakSev === 0))
})

console.log('\n干预聚合')
test('干预按分类标记到对应时段', () => {
  const cells = hm.aggregateCells({
    dates: DATES,
    interventions: [
      { created_at: Date.parse('2026-01-01T10:00:00'), slot: 3, category: 'drug' },
      { created_at: Date.parse('2026-01-01T14:00:00'), slot: 3, category: 'home' },
    ],
  })
  const cell = cells.find((c) => c.date === '2026-01-01' && c.slot === 3)
  assert.strictEqual(cell.hasIntervention.drug, true)
  assert.strictEqual(cell.hasIntervention.home, true)
  assert.strictEqual(cell.hasIntervention.device, false)
})

test('未知干预分类被忽略', () => {
  const cells = hm.aggregateCells({
    dates: DATES,
    interventions: [
      { created_at: Date.parse('2026-01-01T10:00:00'), slot: 3, category: 'unknown' },
    ],
  })
  const cell = cells.find((c) => c.date === '2026-01-01' && c.slot === 3)
  assert.ok(!Object.values(cell.hasIntervention).some(Boolean))
})

console.log('\n配色规则')
test('重度 8-10 → 深红', () => {
  assert.strictEqual(hm.getSeverityColor(10), '#B85C5C')
  assert.strictEqual(hm.getSeverityColor(8), '#B85C5C')
})

test('中度 5-7 → 红', () => {
  assert.strictEqual(hm.getSeverityColor(7), '#D88B6B')
  assert.strictEqual(hm.getSeverityColor(5), '#D88B6B')
})

test('轻度 3-4 → 黄', () => {
  assert.strictEqual(hm.getSeverityColor(4), '#E5C77B')
  assert.strictEqual(hm.getSeverityColor(3), '#E5C77B')
})

test('轻微 1-2 → 浅绿', () => {
  assert.strictEqual(hm.getSeverityColor(2), '#C9D9A1')
  assert.strictEqual(hm.getSeverityColor(1), '#C9D9A1')
})

test('有症状时按峰值取色', () => {
  const cell = { hasSymptom: true, peakSev: 9, dayStatus: 'has_record', hasIntervention: {} }
  assert.strictEqual(hm.getCellColor(cell), '#B85C5C')
})

test('无症状且当天有记录 → 绿', () => {
  const cell = { hasSymptom: false, peakSev: 0, dayStatus: 'has_record', hasIntervention: {} }
  assert.strictEqual(hm.getCellColor(cell), '#9CBE8E')
})

test('无症状且标记 no_symptom → 绿', () => {
  const cell = { hasSymptom: false, peakSev: 0, dayStatus: 'no_symptom', hasIntervention: {} }
  assert.strictEqual(hm.getCellColor(cell), '#9CBE8E')
})

test('无记录 → 浅灰', () => {
  const cell = { hasSymptom: false, peakSev: 0, dayStatus: 'missing', hasIntervention: {} }
  assert.strictEqual(hm.getCellColor(cell), '#E8E8E3')
})

test('严重度文案分级正确', () => {
  assert.strictEqual(hm.getSeverityLabel(9), '重度')
  assert.strictEqual(hm.getSeverityLabel(6), '中度')
  assert.strictEqual(hm.getSeverityLabel(3), '轻度')
  assert.strictEqual(hm.getSeverityLabel(1), '轻微')
  assert.strictEqual(hm.getSeverityLabel(0), '无症状')
})

console.log('\n干预横条')
test('横条按固定顺序输出', () => {
  const cell = {
    hasIntervention: { drug: true, device: false, home: true, self: false },
  }
  const bars = hm.getInterventionBars(cell)
  assert.deepStrictEqual(bars.map((b) => b.key), ['drug', 'home'])
})

test('无干预时返回空数组', () => {
  const cell = { hasIntervention: { drug: false, device: false, home: false, self: false } }
  assert.strictEqual(hm.getInterventionBars(cell).length, 0)
})

console.log('\n统计')
test('统计记录天数与重度天数', () => {
  const cells = hm.aggregateCells({
    dates: DATES,
    symptoms: [
      { created_at: Date.parse('2026-01-01T10:00:00'), slot: 2, symptoms: [{ code: 'dry', severity: 9 }] },
      { created_at: Date.parse('2026-01-02T10:00:00'), slot: 2, symptoms: [{ code: 'dry', severity: 2 }] },
    ],
    dayStatuses: [
      { date: '2026-01-01', status: 'has_record' },
      { date: '2026-01-02', status: 'has_record' },
      { date: '2026-01-03', status: 'missing' },
    ],
  })
  const stats = hm.computeStats(cells, DATES)
  assert.strictEqual(stats.recordedDays, 2)
  assert.strictEqual(stats.severeDays, 1)
  assert.strictEqual(stats.symptomCells, 2)
  assert.strictEqual(stats.totalCells, 15)
})

test('平均峰值为各症状格峰值均值', () => {
  const cells = hm.aggregateCells({
    dates: DATES,
    symptoms: [
      { created_at: Date.parse('2026-01-01T10:00:00'), slot: 2, symptoms: [{ code: 'dry', severity: 8 }] },
      { created_at: Date.parse('2026-01-02T10:00:00'), slot: 2, symptoms: [{ code: 'dry', severity: 4 }] },
    ],
  })
  const stats = hm.computeStats(cells, DATES)
  assert.strictEqual(stats.avgPeak, 6)
})

console.log('\n日期分组')
test('按日期分组且时段升序', () => {
  const cells = hm.aggregateCells({ dates: DATES })
  const grouped = hm.groupByDate(cells)
  assert.strictEqual(grouped.size, 3)
  const list = grouped.get('2026-01-01')
  assert.deepStrictEqual(list.map((c) => c.slot), [1, 2, 3, 4, 5])
})

console.log(`\n结果：${passed} 通过 / ${failed} 失败\n`)
process.exit(failed > 0 ? 1 : 0)
