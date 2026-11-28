#!/usr/bin/env node
/**
 * 共享层一致性检查
 *
 * 背景：cloud/functions/_shared/ 是共享代码的唯一源，
 * 各云函数目录下的 _shared/ 是副本（由 sync-shared.js 分发）。
 * 曾经出现过「只改了副本没改源目录」，同步后把修复冲掉，线上函数直接崩溃。
 *
 * 本脚本校验：
 *   1. 每个函数副本与源目录逐字节一致
 *   2. 共享模块能被 require（语法 + 导出完整性）
 *   3. doctor-actions 的 ACTIONS 表引用的函数都存在
 *
 * 用法：node scripts/test-shared-consistency.js
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const FUNCTIONS_DIR = path.join(ROOT, 'cloud', 'functions')
const SHARED_DIR = path.join(FUNCTIONS_DIR, '_shared')

const TARGETS = ['patient', 'doctor', 'settleDayStatus', 'generateWeekly', 'ops', 'agent', 'api']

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

function readDir(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter((f) => f.endsWith('.js'))
}

console.log('\n=== 共享层一致性检查 ===\n')

/* ---------- 1. 副本与源一致 ---------- */
console.log('[1] 副本与源目录一致性')
const sourceFiles = readDir(SHARED_DIR)
console.log(`  源目录模块: ${sourceFiles.join(', ')}\n`)

for (const fn of TARGETS) {
  const copyDir = path.join(FUNCTIONS_DIR, fn, '_shared')
  if (!fs.existsSync(copyDir)) {
    check(`${fn} 有 _shared 副本`, false, '目录不存在，请运行 sync-shared.js')
    continue
  }
  const copyFiles = readDir(copyDir)
  const missing = sourceFiles.filter((f) => !copyFiles.includes(f))
  const extra = copyFiles.filter((f) => !sourceFiles.includes(f))
  check(
    `${fn} 副本模块齐全`,
    missing.length === 0,
    missing.length ? `缺少 ${missing.join(', ')}` : ''
  )
  check(
    `${fn} 副本无多余模块`,
    extra.length === 0,
    extra.length ? `多出 ${extra.join(', ')}` : ''
  )

  const diffs = []
  for (const f of sourceFiles) {
    const a = path.join(SHARED_DIR, f)
    const b = path.join(copyDir, f)
    if (!fs.existsSync(b)) continue
    if (fs.readFileSync(a, 'utf8') !== fs.readFileSync(b, 'utf8')) diffs.push(f)
  }
  check(
    `${fn} 副本内容与源一致`,
    diffs.length === 0,
    diffs.length ? `内容不一致: ${diffs.join(', ')}` : ''
  )
}

/* ---------- 2. 语法检查 ---------- */
console.log('\n[2] 共享模块语法')
const { execFileSync } = require('child_process')
for (const f of sourceFiles) {
  const p = path.join(SHARED_DIR, f)
  try {
    execFileSync(process.execPath, ['--check', p], { stdio: 'pipe' })
    check(`${f} 语法通过`, true)
  } catch (err) {
    check(`${f} 语法通过`, false, String(err.stderr || err.message).slice(0, 200))
  }
}

/* ---------- 3. ACTIONS 表完整性 ---------- */
console.log('\n[3] doctor-actions ACTIONS 表')
const actionsPath = path.join(SHARED_DIR, 'doctor-actions.js')
if (!fs.existsSync(actionsPath)) {
  check('doctor-actions.js 存在', false)
} else {
  const src = fs.readFileSync(actionsPath, 'utf8')
  const m = src.match(/const ACTIONS = \{([\s\S]*?)\n\}/)
  check('ACTIONS 表存在', !!m)

  if (m) {
    const keys = m[1]
      .split('\n')
      .map((l) => l.trim().replace(/,$/, ''))
      .filter((l) => l && !l.startsWith('//') && /^\w+$/.test(l))
    const defined = new Set(
      [...src.matchAll(/(?:async function|function)\s+(\w+)/g)].map((x) => x[1])
    )
    const missing = keys.filter((k) => !defined.has(k))
    check(
      `ACTIONS 引用的 ${keys.length} 个函数全部已定义`,
      missing.length === 0,
      missing.join(', ')
    )
    check('ACTIONS 表非空', keys.length > 0)
  }

  check(
    'doctor-actions 导出 ACTIONS',
    /module\.exports\s*=\s*\{\s*ACTIONS\s*\}/.test(src)
  )
}

/* ---------- 4. 云函数入口引用 ---------- */
console.log('\n[4] 云函数入口引用共享层')
for (const fn of TARGETS) {
  const entry = path.join(FUNCTIONS_DIR, fn, 'index.js')
  if (!fs.existsSync(entry)) {
    check(`${fn}/index.js 存在`, false)
    continue
  }
  const src = fs.readFileSync(entry, 'utf8')
  // 自包含函数（不 require 共享层）是合法的，只校验 require 路径能解析
  const refs = [...src.matchAll(/require\('\.\/_shared\/([^']+)'\)/g)].map((m) => m[1])
  const missing = refs.filter((r) => !fs.existsSync(path.join(SHARED_DIR, `${r}.js`)))
  check(
    `${fn} 引用的共享模块存在${refs.length ? `（${refs.length} 个）` : '（自包含）'}`,
    missing.length === 0,
    missing.join(', ')
  )
}

console.log('\n========================================')
console.log(`通过 ${passed} / 失败 ${failed}`)
if (failures.length) {
  console.log('\n失败项：')
  failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
}
console.log('========================================\n')
process.exit(failed ? 1 : 0)
