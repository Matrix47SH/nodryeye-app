#!/usr/bin/env node
/**
 * 定时函数幂等性验证
 *
 * 验收标准：连续调用 settleDayStatus / generateWeekly 3 次，
 * day_status 与 weekly_report 不产生重复记录。
 */
const automator = require('miniprogram-automator')
const path = require('path')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

async function callFn(mp, name, data) {
  return mp.evaluate(
    (envId, fnName, payload) => {
      wx.cloud.init({ env: envId })
      return new Promise((resolve) => {
        wx.cloud
          .callFunction({ name: fnName, data: payload })
          .then((res) => resolve({ ok: true, result: res.result }))
          .catch((err) => resolve({ ok: false, message: String(err && err.errMsg ? err.errMsg : err) }))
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
    for (const fnName of ['settleDayStatus', 'generateWeekly']) {
      console.log(`\n=== ${fnName} 连跑 3 次 ===`)
      for (let i = 1; i <= 3; i++) {
        const res = await callFn(mp, fnName, {})
        const data = res.ok ? res.result : res
        console.log(`  第 ${i} 次:`, JSON.stringify(data))
      }
    }

    // 统计 day_status / weekly_report 的重复情况
    const check = await mp.evaluate(
      (envId) => {
        wx.cloud.init({ env: envId })
        return new Promise((resolve) => {
          const db = wx.cloud.database()
          Promise.all([
            db.collection('day_status').limit(1000).get(),
            db.collection('weekly_report').limit(1000).get(),
          ])
            .then(([ds, wr]) => {
              const dsKeys = (ds.data || []).map((r) => `${r._openid}|${r.date}`)
              const wrKeys = (wr.data || []).map((r) => `${r._openid}|${r.week_start}`)
              const dup = (arr) => {
                const seen = new Set()
                const out = []
                arr.forEach((k) => {
                  if (seen.has(k)) out.push(k)
                  seen.add(k)
                })
                return out
              }
              resolve({
                dayStatusTotal: dsKeys.length,
                dayStatusDuplicates: dup(dsKeys),
                weeklyReportTotal: wrKeys.length,
                weeklyReportDuplicates: dup(wrKeys),
              })
            })
            .catch((err) => resolve({ error: String(err && err.errMsg ? err.errMsg : err) }))
        })
      },
      CLOUD_ENV_ID,
    )
    console.log('\n=== 重复检查 ===')
    console.log(JSON.stringify(check, null, 2))
  } finally {
    await mp.close()
  }
}

main().catch((err) => {
  console.error('验证失败:', err && err.message ? err.message : err)
  process.exit(1)
})
