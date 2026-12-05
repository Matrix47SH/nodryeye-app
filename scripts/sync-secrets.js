#!/usr/bin/env node
/**
 * 把本地密钥注入到各云函数目录
 *
 * 密钥来源：.secrets/env.json（不入版本库）
 * 输出：cloud/functions/<fn>/secret.json —— 随代码包上传，_shared/secrets.js 读取
 *
 * 为什么用 secret.json 而不是环境变量：
 *   微信开发者工具 CLI 的 deploy 不注入 config.json 里的 envVariables（实测 hasOpsKey=false）。
 *   secret.json 随代码上传，效果等价。.gitignore 已排除，不会进版本库。
 *
 * 用法：node scripts/sync-secrets.js
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const SECRETS_FILE = path.join(ROOT, '.secrets', 'env.json')
const FUNCTIONS_DIR = path.join(ROOT, 'cloud', 'functions')

/** 需要注入密钥的函数 */
const TARGETS = [
  'patient',
  'doctor',
  'api',
  'settleDayStatus',
  'generateWeekly',
  'agent',
  'ops',
]

/**
 * 每个函数需要的变量
 *
 * INTERNAL_KEY：内部调用鉴权密钥（agent / settleDayStatus / generateWeekly 三个
 * 无用户上下文的函数用它 + SOURCE 白名单放行；patient 侧也要带，因为要调 agent）。
 */
const VARS = {
  patient: ['TOKEN_SECRET', 'INTERNAL_KEY'],
  doctor: ['TOKEN_SECRET'],
  api: ['TOKEN_SECRET'],
  settleDayStatus: ['TOKEN_SECRET', 'INTERNAL_KEY'],
  generateWeekly: ['TOKEN_SECRET', 'INTERNAL_KEY'],
  agent: ['TOKEN_SECRET', 'INTERNAL_KEY'],
  // ops 也要 INTERNAL_KEY：它是运维探针的发起方，
  // 需要用真实内部调用路径（cloud.callFunction）验证 agent 的鉴权是否放行。
  ops: ['TOKEN_SECRET', 'OPS_KEY', 'INTERNAL_KEY'],
}

function main() {
  if (!fs.existsSync(SECRETS_FILE)) {
    console.error('[sync-secrets] 缺少密钥文件：' + SECRETS_FILE)
    console.error('[sync-secrets] 创建方式：mkdir -p .secrets && 写入 {"TOKEN_SECRET":"...","OPS_KEY":"..."}')
    process.exit(1)
  }

  const secrets = JSON.parse(fs.readFileSync(SECRETS_FILE, 'utf8'))

  const missing = []
  TARGETS.forEach((fn) => {
    VARS[fn].forEach((key) => {
      if (!secrets[key]) missing.push(`${fn}.${key}`)
    })
  })

  if (missing.length > 0) {
    console.error('[sync-secrets] 密钥缺失：' + missing.join(', '))
    process.exit(1)
  }

  TARGETS.forEach((fn) => {
    const fnDir = path.join(FUNCTIONS_DIR, fn)
    if (!fs.existsSync(fnDir)) {
      console.warn(`[sync-secrets] 跳过不存在的函数目录：${fn}`)
      return
    }

    const env = {}
    VARS[fn].forEach((key) => {
      env[key] = secrets[key]
    })

    fs.writeFileSync(path.join(fnDir, 'secret.json'), JSON.stringify(env, null, 2))
    console.log(`[sync-secrets] ${fn} ← ${Object.keys(env).length} 个变量`)
  })

  console.log('[sync-secrets] 完成')
}

main()
