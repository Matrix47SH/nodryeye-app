/**
 * 通过微信开发者工具自动化通道调用云函数
 *
 * 用法：
 *   node scripts/call-fn.js <fnName> '<jsonPayload>'
 *   node scripts/call-fn.js ops '{"action":"seed"}' --ops-key
 *
 * --ops-key 会带上 X-Ops-Key 头（运维函数需要）
 */
const automator = require('miniprogram-automator')
const path = require('path')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

const { readOpsKey } = require('./read-ops-key')

async function main() {
  const args = process.argv.slice(2)
  const fnName = args[0]
  const payload = args[1] ? JSON.parse(args[1]) : {}
  const withOpsKey = args.includes('--ops-key')

  if (!fnName) {
    console.error("用法: node scripts/call-fn.js <fnName> '<jsonPayload>' [--ops-key]")
    process.exit(1)
  }

  const opsKey = withOpsKey ? readOpsKey() : ''

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    const result = await mp.evaluate(
      (envId, name, data) => {
        wx.cloud.init({ env: envId })
        return new Promise((resolve) => {
          wx.cloud
            .callFunction({ name, data })
            .then((res) => resolve({ ok: true, result: res.result }))
            .catch((err) => resolve({ ok: false, message: String(err && err.errMsg ? err.errMsg : err) }))
        })
      },
      CLOUD_ENV_ID,
      fnName,
      opsKey ? { ...payload, opsKey } : payload,
    )
    console.log(JSON.stringify(result, null, 2))
  } finally {
    await mp.close()
  }
}

main().catch((err) => {
  console.error('调用失败:', err && err.message ? err.message : err)
  process.exit(1)
})
