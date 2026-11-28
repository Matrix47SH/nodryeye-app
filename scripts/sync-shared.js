#!/usr/bin/env node
/**
 * 同步共享层到各云函数目录
 *
 * cloud/functions/_shared/ 是唯一的共享代码源。
 * 云函数上传时不会带上 _shared 目录（它不是函数），
 * 因此每个需要共享代码的函数目录下都要有一份副本。
 *
 * 用法：node scripts/sync-shared.js
 */

const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const FUNCTIONS_DIR = path.join(ROOT, 'cloud', 'functions')
const SHARED_DIR = path.join(FUNCTIONS_DIR, '_shared')

/** 需要共享层的函数（其余函数不含 _shared 引用） */
const TARGETS = ['patient', 'doctor', 'settleDayStatus', 'generateWeekly', 'ops', 'agent', 'api']

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name)
    const destPath = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath)
    } else {
      fs.copyFileSync(srcPath, destPath)
    }
  }
}

function rmDir(dir) {
  if (!fs.existsSync(dir)) return
  fs.rmSync(dir, { recursive: true, force: true })
}

function main() {
  if (!fs.existsSync(SHARED_DIR)) {
    console.error('[sync-shared] 共享层目录不存在：' + SHARED_DIR)
    process.exit(1)
  }

  const sharedFiles = fs.readdirSync(SHARED_DIR).filter((f) => f.endsWith('.js'))

  for (const fn of TARGETS) {
    const fnDir = path.join(FUNCTIONS_DIR, fn)
    if (!fs.existsSync(fnDir)) {
      console.warn(`[sync-shared] 跳过不存在的函数目录：${fn}`)
      continue
    }

    const destDir = path.join(fnDir, '_shared')
    // 先清空再拷贝，避免残留旧文件
    rmDir(destDir)
    copyDir(SHARED_DIR, destDir)

    console.log(`[sync-shared] ${fn} ← ${sharedFiles.length} 个共享模块`)
  }

  console.log('[sync-shared] 完成')
}

main()
