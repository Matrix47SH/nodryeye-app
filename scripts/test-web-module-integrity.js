#!/usr/bin/env node
/**
 * 网页端 ES module 完整性守卫（纯静态，不联网不跑浏览器）
 *
 * 为什么需要：
 *   2026-12-05 线上实测踩过一个 P0 —— patients.js 里 `showError` 既 import 又本地声明，
 *   整个 ES module 图加载失败，页面只剩「加载中」+ 空侧栏。
 *   `node --check` 抓不到这类重复声明，test-web-smoke 也只看 HTTP 200。
 *
 * 覆盖：
 *   1. import 进来的绑定名与本文件 function/const/let/var/class 声明重名 → 报错
 *   2. 每个模块能被解析器以 module 模式解析（语法错误）
 *
 * 用法：node scripts/test-web-module-integrity.js
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', 'web')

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

function listJsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return listJsFiles(full)
    return entry.name.endsWith('.js') ? [full] : []
  })
}

/** 收集 import { a, b as c } 的本地绑定名 */
function importedNames(src) {
  const names = new Set()
  for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from/g)) {
    m[1]
      .split(',')
      .map((s) => s.trim().split(/\s+as\s+/).pop())
      .filter(Boolean)
      .forEach((n) => names.add(n))
  }
  return names
}

/** 顶层（缩进 0-2 空格）同名声明 —— 精确匹配即可，嵌套作用域的不算 */
function hasTopLevelDecl(src, name) {
  const re = new RegExp(`(?:^|\\n)\\s*(?:async\\s+)?(?:function|const|let|var|class)\\s+${name}\\b`)
  return re.test(src)
}

async function main() {
  console.log('\n=== 网页端 ES module 完整性守卫 ===\n')

  const files = [...listJsFiles(path.join(ROOT, 'js')), ...listJsFiles(path.join(ROOT, 'lib'))]
  check('扫描到网页端 JS 模块', files.length > 10, `共 ${files.length} 个`)

  console.log('\n[1] import 绑定与本地声明重名')
  const dups = []
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8')
    for (const name of importedNames(src)) {
      if (hasTopLevelDecl(src, name)) {
        dups.push(`${path.relative(ROOT, f)} :: ${name}`)
      }
    }
  }
  check('无重复声明（重名会让整个模块图加载失败）', dups.length === 0, dups.join(' | '))

  console.log('\n[2] 模块语法解析（vm.SourceTextModule 只解析不执行）')
  // 不能用动态 import：view 模块里的 '/lib/api.js' 绝对说明符在 Node 下解析不了，会误报。
  // SourceTextModule 只做模块解析（含重复声明这类 early error），不求值、不解析依赖。
  const parseCode = `
    const vm = require('vm')
    const fs = require('fs')
    let bad = 0
    for (const f of process.argv.slice(1)) {
      try {
        new vm.SourceTextModule(fs.readFileSync(f, 'utf8'))
      } catch (err) {
        bad += 1
        console.log('ERR ' + f + ' :: ' + (err && err.message ? err.message : err))
      }
    }
    process.exit(bad > 0 ? 1 : 0)
  `
  let broken = []
  try {
    execFileSync(process.execPath, ['--experimental-vm-modules', '-e', parseCode, ...files], {
      stdio: 'pipe',
      timeout: 30000,
    })
  } catch (err) {
    broken = String(err.stdout || '')
      .split('\n')
      .filter((l) => l.startsWith('ERR '))
      .map((l) => l.replace('ERR ', '').replace(ROOT + '/', ''))
    // 子进程自身挂了（flag 失效等）不能误报通过
    if (broken.length === 0) {
      broken = [`解析子进程异常: ${String(err.stderr || err.message).slice(0, 160)}`]
    }
  }
  check('全部模块可解析', broken.length === 0, broken.join(' | '))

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
