/**
 * 密钥读取
 *
 * 优先级：
 *   1. 进程环境变量（云控制台配置的环境变量）
 *   2. 函数目录下的 secret.json（由 scripts/sync-secrets.js 从 .secrets/env.json 生成）
 *
 * 为什么要有第 2 条：微信开发者工具 CLI 的 deploy 不注入 config.json 里的
 * envVariables（实测 hasOpsKey=false）。secret.json 随代码上传，效果等价，
 * 且 .gitignore 已排除，不会进版本库。
 *
 * 暴露面说明：能读云函数代码的人就能拿到密钥，这与能读环境变量的人等价。
 * 真正的防线是「谁有权部署/下载云函数代码」，不是密钥藏在哪。
 */

const fs = require('fs')
const path = require('path')

let localCache = null

/** 读取函数目录下的 secret.json */
function loadLocalSecrets() {
  if (localCache !== null) return localCache
  localCache = {}
  try {
    const file = path.join(__dirname, '..', 'secret.json')
    if (fs.existsSync(file)) {
      localCache = JSON.parse(fs.readFileSync(file, 'utf8'))
    }
  } catch (err) {
    console.error('[secrets] 读取 secret.json 失败：', err.message)
  }
  return localCache
}

/**
 * 取密钥值
 * @param {string} name 变量名
 * @returns {string} 未配置时返回空串
 */
function getSecret(name) {
  const fromEnv = process.env[name]
  if (fromEnv) return fromEnv
  const local = loadLocalSecrets()
  return local[name] || ''
}

/**
 * 取密钥，未配置时抛错（用于 fail closed 场景）
 * @param {string} name 变量名
 * @param {string} label 报错时展示的名称
 */
function requireSecret(name, label) {
  const value = getSecret(name)
  if (!value) {
    const err = new Error(`${label || name} 未配置，拒绝服务`)
    err.statusCode = 500
    throw err
  }
  return value
}

module.exports = { getSecret, requireSecret, loadLocalSecrets }
