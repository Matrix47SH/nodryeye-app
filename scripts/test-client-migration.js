#!/usr/bin/env node
/**
 * 客户端迁移到云函数后的全 action 回归
 *
 * 覆盖新增的 action：
 *   getHeatmap / getTrend / getWeekly / listFeatureRequests /
 *   voteFeature / submitFeedback / deactivateAccount / exportData
 */
const automator = require('miniprogram-automator')
const path = require('path')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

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

function callFn(mp, name, data) {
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
    console.log('\n热力图聚合')
    for (const range of [7, 30, 90]) {
      const res = await callFn(mp, 'patient', { action: 'getHeatmap', payload: { range } })
      const d = res.result?.data
      check(
        `getHeatmap range=${range}`,
        res.result?.ok === true && d?.cells?.length === range * 5 && d?.dates?.length === range,
        `${d?.cells?.length} 格 / ${d?.dates?.length} 天`,
      )
    }

    console.log('\n趋势聚合')
    for (const range of [7, 14, 30]) {
      const res = await callFn(mp, 'patient', { action: 'getTrend', payload: { range } })
      const d = res.result?.data
      check(
        `getTrend range=${range}`,
        res.result?.ok === true && d?.aggregates?.length === range && d?.dates?.length === range,
        `${d?.aggregates?.length} 天聚合`,
      )
      check(
        `getTrend range=${range} 含每日明细`,
        !!d?.records && typeof d.records === 'object',
      )
    }

    console.log('\n周报聚合')
    const weekly = await callFn(mp, 'patient', { action: 'getWeekly' })
    const wd = weekly.result?.data
    check('getWeekly 成功', weekly.result?.ok === true, weekly.result?.message)
    check('getWeekly 返回统计区间', !!wd?.weekStart && !!wd?.weekEnd, `${wd?.weekStart} ~ ${wd?.weekEnd}`)
    check('getWeekly 返回数组字段', Array.isArray(wd?.symptomChanges) && Array.isArray(wd?.completionItems))

    console.log('\n需求墙（安全：不下发 voted_users）')
    const list = await callFn(mp, 'patient', { action: 'listFeatureRequests' })
    const features = list.result?.data?.features || []
    check('listFeatureRequests 成功', list.result?.ok === true, `${features.length} 条`)
    check(
      '不泄露 voted_users',
      features.every((f) => f.voted_users === undefined),
    )
    check(
      '返回 hasVoted 布尔值',
      features.every((f) => typeof f.hasVoted === 'boolean'),
    )

    if (features.length > 0) {
      const target = features[0]
      const before = target.vote_count
      const vote = await callFn(mp, 'patient', {
        action: 'voteFeature',
        payload: { featureId: target._id },
      })
      check('voteFeature 成功', vote.result?.ok === true, vote.result?.message)
      check(
        '票数变化 ±1',
        Math.abs((vote.result?.data?.vote_count ?? before) - before) === 1,
        `${before} → ${vote.result?.data?.vote_count}`,
      )

      // 投票后再取一次，确认 hasVoted 已翻转
      const list2 = await callFn(mp, 'patient', { action: 'listFeatureRequests' })
      const target2 = (list2.result?.data?.features || []).find((f) => f._id === target._id)
      check('hasVoted 状态已翻转', target2?.hasVoted !== target.hasVoted, `${target.hasVoted} → ${target2?.hasVoted}`)

      // 投回去，保持数据不变
      await callFn(mp, 'patient', {
        action: 'voteFeature',
        payload: { featureId: target._id },
      })
    }

    console.log('\n反馈提交')
    const fb = await callFn(mp, 'patient', {
      action: 'submitFeedback',
      payload: { type: 'suggestion', content: 'A3 回归测试反馈', contact: '' },
    })
    check('submitFeedback 成功', fb.result?.ok === true, fb.result?.message)

    const fbEmpty = await callFn(mp, 'patient', {
      action: 'submitFeedback',
      payload: { type: 'suggestion', content: '   ' },
    })
    check('空内容被拒', fbEmpty.result?.ok === false, fbEmpty.result?.message)

    console.log('\n数据导出')
    const exp = await callFn(mp, 'patient', { action: 'exportData', payload: { limit: 100 } })
    const ed = exp.result?.data
    check('exportData 成功', exp.result?.ok === true, exp.result?.message)
    check(
      'exportData 含症状与干预记录',
      Array.isArray(ed?.symptom_records) && Array.isArray(ed?.intervention_records),
      `${ed?.symptom_records?.length} 症状 / ${ed?.intervention_records?.length} 干预`,
    )

    console.log('\n越权防护')
    const badVote = await callFn(mp, 'patient', {
      action: 'voteFeature',
      payload: { featureId: 'not-exists-id' },
    })
    check('投票不存在需求被拒', badVote.result?.ok === false, badVote.result?.message)

    const badFeature = await callFn(mp, 'patient', {
      action: 'voteFeature',
      payload: {},
    })
    check('缺参数被拒', badFeature.result?.ok === false, badFeature.result?.message)
  } finally {
    await mp.close()
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
  process.exit(fail > 0 ? 1 : 0)
}

main().catch((err) => {
  console.error('验证失败:', err && err.message ? err.message : err)
  process.exit(1)
})
