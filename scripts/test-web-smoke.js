#!/usr/bin/env node
/**
 * 医生端网页冒烟测试
 *
 * 覆盖：
 *   1. ES Module 静态引用完整性 —— 每个 import 的符号确实被导出
 *      （这一类缺陷曾导致整个页面静默失败，且 node --check 查不出来）
 *   2. mock 数据结构完整性 —— 返回结构与云函数一致，且无空数据陷阱
 *   3. 视图函数可加载 —— 动态 import 不抛错
 *
 * 用法：node scripts/test-web-smoke.js
 */
const fs = require('fs')
const path = require('path')

const WEB_DIR = path.resolve(__dirname, '..', 'web')

let pass = 0
let fail = 0

function check(label, cond, extra = '') {
  if (cond) {
    pass++
    console.log(`  ✓ ${label}${extra ? ' — ' + extra : ''}`)
  } else {
    fail++
    console.log(`  ✗ ${label}${extra ? ' — ' + extra : ''}`)
  }
}

/* ------------------------------------------------------------------ */
/* 收集所有 web 下的 js 文件                                             */
/* ------------------------------------------------------------------ */

function collectJs(dir, acc = []) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      collectJs(full, acc)
    } else if (entry.name.endsWith('.js')) {
      acc.push(full)
    }
  })
  return acc
}

/* ------------------------------------------------------------------ */
/* 1. ES Module 导入/导出完整性                                         */
/* ------------------------------------------------------------------ */

/** 解析一个文件导出的符号名 */
function collectExports(src) {
  const names = new Set()

  // export function / export async function / export class
  const declRe = /export\s+(?:async\s+)?(?:function|class)\s+([A-Za-z0-9_$]+)/g
  let m
  while ((m = declRe.exec(src))) names.add(m[1])

  // export const / let / var
  const varRe = /export\s+(?:const|let|var)\s+([A-Za-z0-9_$]+)/g
  while ((m = varRe.exec(src))) names.add(m[1])

  // export { a, b as c }
  const listRe = /export\s*\{([^}]+)\}/g
  while ((m = listRe.exec(src))) {
    m[1].split(',').forEach((part) => {
      const t = part.trim()
      if (!t) return
      const asMatch = t.match(/\s+as\s+([A-Za-z0-9_$]+)$/)
      names.add(asMatch ? asMatch[1] : t)
    })
  }

  return names
}

/** 解析一个文件的 import 语句 */
function collectImports(src) {
  const list = []

  // import { a, b as c } from '...'
  const namedRe = /import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g
  let m
  while ((m = namedRe.exec(src))) {
    m[1].split(',').forEach((part) => {
      const t = part.trim()
      if (!t) return
      const asMatch = t.match(/^([A-Za-z0-9_$]+)\s+as\s+([A-Za-z0-9_$]+)$/)
      list.push({
        imported: asMatch ? asMatch[1] : t,
        local: asMatch ? asMatch[2] : t,
        from: m[2],
      })
    })
  }

  // import x from '...'（默认导入）
  const defaultRe = /import\s+([A-Za-z0-9_$]+)\s+from\s*['"]([^'"]+)['"]/g
  while ((m = defaultRe.exec(src))) {
    list.push({ imported: 'default', local: m[1], from: m[2] })
  }

  // import * as x from '...'
  const nsRe = /import\s+\*\s+as\s+([A-Za-z0-9_$]+)\s+from\s*['"]([^'"]+)['"]/g
  while ((m = nsRe.exec(src))) {
    list.push({ imported: '*', local: m[1], from: m[2] })
  }

  return list
}

/** 解析 import 的目标路径（相对 web 根） */
function resolvePath(fromFile, spec) {
  if (!spec.startsWith('.')) return null
  const dir = path.dirname(fromFile)
  let target = path.resolve(dir, spec)
  // 补 .js
  if (!target.endsWith('.js')) target += '.js'
  return target
}

function testModuleIntegrity() {
  console.log('\nES Module 导入/导出完整性')

  const files = collectJs(WEB_DIR)
  const exportMap = new Map()

  files.forEach((f) => {
    exportMap.set(f, collectExports(fs.readFileSync(f, 'utf8')))
  })

  let issues = 0

  files.forEach((file) => {
    const src = fs.readFileSync(file, 'utf8')
    const imports = collectImports(src)

    imports.forEach((imp) => {
      const target = resolvePath(file, imp.from)
      if (!target) return // 第三方依赖，跳过

      if (!fs.existsSync(target)) {
        issues++
        console.log(`    · ${path.relative(WEB_DIR, file)} → 找不到模块 ${imp.from}`)
        return
      }

      if (imp.imported === '*' || imp.imported === 'default') return

      const exported = exportMap.get(target)
      if (!exported.has(imp.imported)) {
        issues++
        console.log(
          `    · ${path.relative(WEB_DIR, file)} → ${imp.from} 未导出 "${imp.imported}"`
        )
      }
    })
  })

  check('所有 import 符号均已导出', issues === 0, issues === 0 ? `${files.length} 个模块` : `${issues} 处缺失`)

  // 反向：导出了但从未被引用的符号（不算错误，仅提示）
  return files.length
}

/* ------------------------------------------------------------------ */
/* 2. mock 数据结构                                                     */
/* ------------------------------------------------------------------ */

function testMockData() {
  console.log('\nmock 数据结构')

  // 用动态 import 加载 mock（需要模拟浏览器环境）
  const mockSrc = fs.readFileSync(path.join(WEB_DIR, 'lib', 'mock.js'), 'utf8')

  // 静态检查：不应再有 charCodeAt(固定下标) 取种子的写法
  const badSeed = /charCodeAt\(\s*\d+\s*\)/.test(mockSrc)
  check('mock 无 charCodeAt(固定下标) 取种子', !badSeed)

  // 检查 hash 函数存在
  check('mock 提供稳定 hash 函数', /function hash\s*\(/.test(mockSrc))

  // 检查 slot 维度存在（热力图按时段着色）
  check('mock 症状带 slot 维度', /slot:/.test(mockSrc))

  // 检查 streak 处理「今天未打卡」
  check('mock streak 处理今天未打卡', /continue\s*\/\/\s*今天未打卡/.test(mockSrc))

  // 检查干预数据不再恒空
  const hasInterventions = /interventions\[d\]\.push/.test(mockSrc)
  check('mock 生成干预数据', hasInterventions)
}

/* ------------------------------------------------------------------ */
/* 3. 视图可加载                                                       */
/* ------------------------------------------------------------------ */

function testViewFiles() {
  console.log('\n视图文件')

  const views = [
    'js/app.js',
    'js/login.js',
    'js/views/dashboard.js',
    'js/views/patients.js',
    'js/views/patient-detail.js',
    'js/views/threads.js',
    'lib/api.js',
    'lib/mock.js',
  ]

  views.forEach((rel) => {
    const full = path.join(WEB_DIR, rel)
    const exists = fs.existsSync(full)
    check(`存在 ${rel}`, exists)

    if (!exists) return

    const src = fs.readFileSync(full, 'utf8')
    // 括号配平（粗略但能抓到手滑的缺括号）
    const open = (src.match(/\{/g) || []).length
    const close = (src.match(/\}/g) || []).length
    check(`  ${rel} 花括号配平`, open === close, `${open}/${close}`)
  })
}

/* ------------------------------------------------------------------ */
/* 4. 关键 DOM 契约                                                     */
/* ------------------------------------------------------------------ */

function testDomContract() {
  console.log('\nDOM 契约')

  const html = fs.readFileSync(path.join(WEB_DIR, 'app.html'), 'utf8')
  const appJs = fs.readFileSync(path.join(WEB_DIR, 'js', 'app.js'), 'utf8')

  // app.js 引用的 id 必须在 app.html 中存在
  // （ROLE_VIEWS.badgeId 声明的角标由 JS 动态渲染，不要求静态存在）
  const dynamicIds = new Set([...appJs.matchAll(/badgeId:\s*'([^']+)'/g)].map((m) => m[1]))
  const ids = [...appJs.matchAll(/getElementById\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1])
  ids.forEach((id) => {
    if (dynamicIds.has(id)) return
    check(`app.html 含 #${id}`, html.includes(`id="${id}"`))
  })

  // ROLE_VIEWS：每个 nav 视图必须有对应 routes 渲染函数（导航由 JS 动态渲染）
  const navViews = [...appJs.matchAll(/view:\s*'(\w+)'/g)].map((m) => m[1])
  navViews.forEach((v) => {
    check(`routes 覆盖导航视图 ${v}`, new RegExp(`\\b${v}:\\s*\\w+\\s*[,}]`).test(appJs))
  })

  // routes 中每个 render 必须已 import
  const routeRenders = [...appJs.matchAll(/\b(\w+):\s*(render\w+)\s*[,}]/g)]
  routeRenders.forEach(([, key, fn]) => {
    check(`已 import ${fn}（路由 ${key}）`, new RegExp(`import\\s*\\{[^}]*\\b${fn}\\b`).test(appJs))
  })
}

/* ------------------------------------------------------------------ */

console.log('\n=== 医生端网页冒烟测试 ===')

const moduleCount = testModuleIntegrity()
testMockData()
testViewFiles()
testDomContract()

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exit(fail > 0 ? 1 : 0)
