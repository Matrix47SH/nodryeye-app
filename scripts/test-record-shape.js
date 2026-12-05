#!/usr/bin/env node
/**
 * 打卡记录形状归一化单测（web/lib/record-shape.js，纯函数）
 *
 * 为什么需要：live 与 mock 的 records 形状不一致（对象 vs 数组），
 * 2026-12-05 线上实测「records.forEach is not a function」把患者详情页整体打崩。
 *
 * 用法：node scripts/test-record-shape.js
 */
const path = require('path')
const { pathToFileURL } = require('url')

let passed = 0
let failed = 0
const failures = []

function check(name, condition, detail) {
  if (condition) {
    passed += 1
    console.log(`  ✓ ${name}`)
  } else {
    failed += 1
    failures.push(`${name}${detail ? ' — ' + detail : ''}`)
    console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`)
  }
}

async function main() {
  const modPath = path.resolve(__dirname, '..', 'web', 'lib', 'record-shape.js')
  const { normalizeRecords } = await import(pathToFileURL(modPath).href)

  console.log('\n=== 打卡记录形状归一化单测 ===\n')

  console.log('[1] live 形状（对象：日期 → 行数组）')
  const live = {
    '2026-12-04': [
      { time: '14:30', slot: 4, symptoms: '干 3、涩 2', interventions: '热敷 ×2', recordId: 'r1', collection: 'symptom' },
    ],
    '2026-12-03': [
      { time: '08:10', slot: 1, symptoms: '', interventions: '有意识眨眼', recordId: 'r2', collection: 'intervention' },
      { time: '21:00', slot: 5, symptoms: '痒 1', interventions: '', recordId: 'r3', collection: 'symptom' },
    ],
  }
  const rows = normalizeRecords(live)
  check('对象展平成数组', Array.isArray(rows) && rows.length === 3, JSON.stringify(rows).slice(0, 120))
  check('行带日期（来自对象键）', rows[0].date === '2026-12-04' && rows[2].date === '2026-12-03')
  check('症状串解析成 {label, severity}', rows[0].symptoms.length === 2 && rows[0].symptoms[0].label === '干' && rows[0].symptoms[0].severity === 3, JSON.stringify(rows[0].symptoms))
  check('干预串解析成 {label, count}', rows[0].interventions[0].label === '热敷' && rows[0].interventions[0].count === 2, JSON.stringify(rows[0].interventions))
  check('不带次数的干预按 1 次', rows[1].interventions[0].label === '有意识眨眼' && rows[1].interventions[0].count === 1, JSON.stringify(rows[1].interventions))
  check('空串解析为空数组', rows[1].symptoms.length === 0 && rows[2].interventions.length === 0)
  check('无次数的症状段整段作标签', normalizeRecords({ '2026-12-01': [{ symptoms: '异物感', interventions: '' }] })[0].symptoms[0].label === '异物感')

  console.log('\n[2] mock / 渲染器形状（扁平数组）原样透传')
  const mockRows = [{ date: '2026-12-04', slot: 2, symptoms: [{ code: 'dry', severity: 3 }], interventions: [{ category: 'home' }], note: 'n' }]
  const out = normalizeRecords(mockRows)
  check('数组原样返回', out === mockRows, String(out.length))

  console.log('\n[3] 防御（不炸渲染）')
  check('null → []', Array.isArray(normalizeRecords(null)) && normalizeRecords(null).length === 0)
  check('undefined → []', normalizeRecords(undefined).length === 0)
  check('非对象垃圾值 → []', normalizeRecords('oops').length === 0 && normalizeRecords(42).length === 0)
  check('对象里非数组的行被跳过', normalizeRecords({ '2026-12-01': 'bad', '2026-12-02': [{ slot: 1 }] }).length === 1)

  console.log('\n========================================')
  console.log(`通过 ${passed} / 失败 ${failed}`)
  console.log(`结果：${passed} 通过 / ${failed} 失败`)
  if (failures.length) {
    console.log('\n失败项：')
    failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
  }
  console.log('========================================\n')
  process.exit(failed ? 1 : 0)
}

main().catch((err) => {
  console.error('测试异常:', err && err.stack ? err.stack : err)
  process.exit(1)
})
