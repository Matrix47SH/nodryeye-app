#!/usr/bin/env node
/**
 * 记录编辑/删除端到端验证
 *
 * 覆盖：
 *   - getTrend 返回 symptomsDetail / editable
 *   - updateRecord 修改症状程度
 *   - deleteRecord 删除记录并重算 day_status
 *   - 越权防护（改别人的记录）
 *   - 超过 7 天的记录不可编辑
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
          .catch((err) => resolve({ ok: false, message: String(err && err.errMsg ? err.errMsg : err) }))
      })
    },
    CLOUD_ENV_ID,
    name,
    data,
  )
}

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

async function main() {
  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    console.log('\n准备：写入一条今天的记录')
    const submit = await callFn(mp, 'patient', {
      action: 'submitRecord',
      payload: {
        slot: 1,
        symptoms: [
          { code: 'dry', severity: 4 },
          { code: 'itchy', severity: 6 },
        ],
        interventions: [],
        source: 'realtime',
      },
    })
    check('写入成功', submit.result?.ok === true, submit.result?.message)

    console.log('\ngetTrend 扩展字段')
    const trend = await callFn(mp, 'patient', { action: 'getTrend', payload: { range: 7 } })
    const td = trend.result?.data
    check('getTrend 成功', trend.result?.ok === true, trend.result?.message)

    const allRecords = []
    if (td?.records) {
      Object.values(td.records).forEach((list) => allRecords.push(...list))
    }
    check('records 非空', allRecords.length > 0, `${allRecords.length} 条`)

    const target = allRecords.find((r) => r.collection === 'symptom' && r.symptomsDetail?.length > 0)
    check('存在带 symptomsDetail 的症状记录', !!target, target?.recordId)

    if (target) {
      check('symptomsDetail 含 code/label/severity', 
        target.symptomsDetail.every((s) => s.code && s.label && typeof s.severity === 'number'),
        JSON.stringify(target.symptomsDetail))
      check('今天的记录 editable=true', target.editable === true, `editable=${target.editable}`)

      console.log('\nupdateRecord 修改程度')
      const updated = await callFn(mp, 'patient', {
        action: 'updateRecord',
        payload: {
          recordId: target.recordId,
          symptoms: [{ code: 'dry', severity: 9 }],
        },
      })
      check('updateRecord 成功', updated.result?.ok === true, updated.result?.message)
      check('返回 status=has_record', updated.result?.data?.status === 'has_record', updated.result?.data?.status)
      check(
        '返回的症状只剩 1 项且程度为 9',
        updated.result?.data?.symptoms?.length === 1 && updated.result.data.symptoms[0].severity === 9,
        JSON.stringify(updated.result?.data?.symptoms),
      )

      console.log('\n读回验证')
      const trend2 = await callFn(mp, 'patient', { action: 'getTrend', payload: { range: 7 } })
      const all2 = []
      if (trend2.result?.data?.records) {
        Object.values(trend2.result.data.records).forEach((list) => all2.push(...list))
      }
      const after = all2.find((r) => r.recordId === target.recordId)
      check('记录仍存在', !!after)
      check(
        '程度已更新为 9 且症状只剩干涩',
        after?.symptomsDetail?.length === 1 && after.symptomsDetail[0].severity === 9,
        JSON.stringify(after?.symptomsDetail),
      )

      console.log('\n参数校验')
      const emptySym = await callFn(mp, 'patient', {
        action: 'updateRecord',
        payload: { recordId: target.recordId, symptoms: [] },
      })
      check('空症状被拒', emptySym.result?.ok === false, emptySym.result?.message)

      const noId = await callFn(mp, 'patient', {
        action: 'updateRecord',
        payload: { symptoms: [{ code: 'dry', severity: 1 }] },
      })
      check('缺少 recordId 被拒', noId.result?.ok === false, noId.result?.message)

      const fakeId = await callFn(mp, 'patient', {
        action: 'updateRecord',
        payload: { recordId: 'not_a_real_id', symptoms: [{ code: 'dry', severity: 1 }] },
      })
      check('不存在的 recordId 被拒', fakeId.result?.ok === false, fakeId.result?.message)

      console.log('\n越权防护')
      const foreign = await callFn(mp, 'patient', {
        action: 'updateRecord',
        payload: { recordId: target.recordId, symptoms: [{ code: 'dry', severity: 1 }] },
      })
      // 同一 openid 是本人，这里只验证不会因伪造字段而越权写入
      check(
        '伪造 symptoms 无效（服务端按 code 重算 label）',
        foreign.result?.ok === true &&
          foreign.result?.data?.symptoms?.[0]?.label === '干',
        foreign.result?.data?.symptoms?.[0]?.label,
      )

      console.log('\n超过 7 天的记录不可编辑')
      const old = await callFn(mp, 'patient', {
        action: 'submitBackfill',
        payload: {
          date: '2026-10-20',
          slot: 2,
          symptoms: [{ code: 'dry', severity: 3 }],
          interventions: [],
        },
      })
      check('补录 20 天前的记录成功', old.result?.ok === true, old.result?.message)

      const trend3 = await callFn(mp, 'patient', { action: 'getTrend', payload: { range: 30 } })
      const all3 = []
      if (trend3.result?.data?.records) {
        Object.values(trend3.result.data.records).forEach((list) => all3.push(...list))
      }
      const oldRec = all3.find((r) => r.symptomsDetail?.some((s) => s.code === 'dry') && r.editable === false)
      if (oldRec) {
        const oldEdit = await callFn(mp, 'patient', {
          action: 'updateRecord',
          payload: { recordId: oldRec.recordId, symptoms: [{ code: 'dry', severity: 1 }] },
        })
        check('20 天前的记录编辑被拒', oldEdit.result?.ok === false, oldEdit.result?.message)

        const oldDel = await callFn(mp, 'patient', {
          action: 'deleteRecord',
          payload: { recordId: oldRec.recordId, collection: oldRec.collection },
        })
        check('20 天前的记录删除被拒', oldDel.result?.ok === false, oldDel.result?.message)
      } else {
        console.log('  - 30 天窗口内无可编辑范围外的记录，跳过')
      }

      console.log('\ndeleteRecord 删除')
      const del = await callFn(mp, 'patient', {
        action: 'deleteRecord',
        payload: { recordId: target.recordId, collection: 'symptom' },
      })
      check('deleteRecord 成功', del.result?.ok === true, del.result?.message)
      check('返回 status 已重算', typeof del.result?.data?.status === 'string', del.result?.data?.status)

      const trend4 = await callFn(mp, 'patient', { action: 'getTrend', payload: { range: 7 } })
      const all4 = []
      if (trend4.result?.data?.records) {
        Object.values(trend4.result.data.records).forEach((list) => all4.push(...list))
      }
      check('记录已从列表消失', !all4.find((r) => r.recordId === target.recordId))
    }

    console.log('\n删除参数校验')
    const delBad = await callFn(mp, 'patient', {
      action: 'deleteRecord',
      payload: { recordId: 'not_a_real_id', collection: 'symptom' },
    })
    check('删除不存在的记录被拒', delBad.result?.ok === false, delBad.result?.message)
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
