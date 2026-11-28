/**
 * 读取 OPS_KEY（运维云函数访问密钥）
 *
 * 来源优先级：
 *   1. cloudbaserc.json 的 functions[].envVariables.OPS_KEY
 *   2. .secrets/env.json 的 OPS_KEY
 *
 * 抽成独立模块，避免密钥读取逻辑散落在多个脚本里。
 */
const fs = require('fs')
const path = require('path')

const PROJECT_PATH = path.resolve(__dirname, '..')

function readOpsKey() {
  try {
    const conf = JSON.parse(
      fs.readFileSync(path.join(PROJECT_PATH, 'cloudbaserc.json'), 'utf8')
    )
    const ops = (conf.functions || []).find((f) => f.name === 'ops')
    const fromConfig = ops && ops.envVariables && ops.envVariables.OPS_KEY
    if (fromConfig) return fromConfig
  } catch {}

  try {
    const secrets = JSON.parse(
      fs.readFileSync(path.join(PROJECT_PATH, '.secrets', 'env.json'), 'utf8')
    )
    return secrets.OPS_KEY || ''
  } catch {}

  return ''
}

module.exports = { readOpsKey }
