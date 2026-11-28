#!/usr/bin/env node
/**
 * CSS 变量一致性检查
 *
 * 为什么要查：CSS 变量未定义时不会报错，只会静默失效（颜色变透明/继承）。
 * 本项目改过一轮主题色，这类问题很容易被漏掉。
 *
 * 检查两件事：
 *   1. 所有 var(--x) 引用的变量，必须在 app.scss 的 :root 里有定义
 *   2. app.scss 里定义但从未被引用的变量（提示可能拼错或已废弃）
 *
 * 用法：node scripts/test-css-vars.js
 */
const fs = require('fs')
const path = require('path')

const SRC = path.resolve(__dirname, '..', 'src')

let passed = 0
let failed = 0
const failures = []

function check(name, condition, detail) {
  if (condition) {
    passed += 1
  } else {
    failed += 1
    failures.push(`${name}${detail ? ' — ' + detail : ''}`)
  }
}

/** 递归收集 scss/tsx 文件 */
function collect(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) collect(p, exts, out)
    else if (exts.some((e) => entry.name.endsWith(e))) out.push(p)
  }
  return out
}

const appScss = fs.readFileSync(path.join(SRC, 'app.scss'), 'utf8')

/* --- 1. 收集已定义变量 --- */
const rootBlock = appScss.match(/:root\s*\{([\s\S]*?)\n\}/)
if (!rootBlock) {
  console.error('FAIL: app.scss 里找不到 :root 块')
  process.exit(1)
}
const defined = new Set(
  [...rootBlock[1].matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1])
)

/* --- 2. 收集所有引用 --- */
const files = collect(SRC, ['.scss', '.tsx'])
const used = new Map() // varName -> [files]

for (const file of files) {
  const content = fs.readFileSync(file, 'utf8')
  for (const m of content.matchAll(/var\(\s*(--[a-z0-9-]+)/g)) {
    const name = m[1]
    if (!used.has(name)) used.set(name, [])
    used.get(name).push(path.relative(SRC, file))
  }
}

/* --- 3. 校验未定义变量 --- */
console.log(`\n=== CSS 变量一致性检查 ===\n`)
console.log(`  app.scss 定义: ${defined.size} 个`)
console.log(`  代码引用: ${used.size} 个\n`)

console.log('[1] 引用的变量必须已定义')
const undefinedVars = []
for (const [name, list] of used) {
  if (defined.has(name)) continue
  undefinedVars.push(`${name}（${[...new Set(list)].slice(0, 4).join(', ')}）`)
}
check(
  `所有引用的变量已定义（${used.size} 个引用）`,
  undefinedVars.length === 0,
  undefinedVars.join(' | ')
)
if (undefinedVars.length) {
  console.log('  未定义：')
  undefinedVars.forEach((v) => console.log(`    ✗ ${v}`))
} else {
  console.log('  ✓ 全部已定义')
}

/* --- 4. 检查定义的变量是否都被用到（仅提示，不判失败）---
   闲置 ≠ 错误：设计系统预留语义 token（soft 变体、--intv-* 干预色别名、
   motion 变量）本来就有不被当前代码引用的。这里只用来抓拼写错误，
   所以降级为警告，不计入 failed。 */
console.log('\n[2] 定义的变量应被使用（拼错检测 · 仅提示）')
const unused = [...defined].filter((n) => !used.has(n))
if (unused.length) {
  console.log(`  闲置 ${unused.length} 个（预留 token 或疑似拼错）：`)
  unused.forEach((v) => console.log(`    · ${v}`))
} else {
  console.log('  ✓ 全部被使用')
}

console.log('\n========================================')
console.log(`通过 ${passed} / 失败 ${failed}`)
if (failures.length) {
  console.log('\n失败项：')
  failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
}
console.log('========================================\n')
process.exit(failed ? 1 : 0)
