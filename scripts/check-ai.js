#!/usr/bin/env node
/**
 * AI 能力自检
 *
 * 调 agent 云函数的 diagnose action，逐个探测候选模型。
 *
 * 用法：node scripts/check-ai.js
 *
 * 常见结论：
 *   403 model_not_enabled   → 云开发控制台 → AI → 生文模型 中开启对应模型
 *   429 quota_or_concurrency → 套餐额度耗尽 / 并发超限
 *   ok:true                  → Agent 可用
 */
const automator = require('miniprogram-automator')
const path = require('path')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

function callFn(mp, name, data) {
  return mp.evaluate(
    (envId, fnName, payload) => {
      wx.cloud.init({ env: envId })
      return new Promise((resolve) => {
        wx.cloud
          .callFunction({ name: fnName, data: payload })
          .then((res) => resolve({ ok: true, result: res.result }))
          .catch((err) =>
            resolve({ ok: false, message: String(err && err.errMsg ? err.errMsg : err) })
          )
      })
    },
    CLOUD_ENV_ID,
    name,
    data,
  )
}

async function main() {
  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    const diag = await callFn(mp, 'agent', { action: 'diagnose', payload: {} })
    const data = diag.result?.data

    if (!data) {
      console.error('诊断失败:', diag.result?.message || '无返回')
      process.exit(1)
    }

    console.log('\n=== AI 能力自检 ===')
    console.log(`SDK cloud.ai(): ${data.sdkHasAi ? '可用' : '不可用（需 3.0.5-beta.1+）'}`)
    console.log('')

    for (const p of data.probes || []) {
      if (p.ok) {
        console.log(`  ✓ ${p.model}：可用`)
        console.log(`     「${p.text}」`)
        if (p.usage) console.log(`     tokens: ${JSON.stringify(p.usage)}`)
      } else {
        console.log(`  ✗ ${p.model}：${p.message}`)
      }
    }

    console.log('')
    if (data.ok) {
      console.log(`结论：Agent 可用，使用模型 ${data.availableModel}`)
    } else {
      console.log(`结论：${data.message}`)
    }
    process.exit(data.ok ? 0 : 1)
  } finally {
    await mp.close()
  }
}

main().catch((err) => {
  console.error('失败:', err && err.message ? err.message : err)
  process.exit(1)
})
