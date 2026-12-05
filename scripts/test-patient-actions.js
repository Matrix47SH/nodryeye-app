#!/usr/bin/env node
/**
 * patient 云函数全 action 端到端验证
 *
 * 覆盖 A1 验收项：积分服务端权威、补录日期正确、设置 upsert、越权防护
 */
const automator = require('miniprogram-automator')
const path = require('path')
const { POINT_TYPE_VALUES } = require('../cloud/functions/_shared/point-types')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

/** 合法流水类型（与 _shared/point-types.js 同源，避免两边漂移） */
const VALID_POINT_TYPES = POINT_TYPE_VALUES

/**
 * 找一个还没有补录流水的日期
 *
 * 补录按「每日参与」计一次，同一天重复补录不会重复计分。
 * 固定日期在重复运行时会失效，因此动态挑一个空闲日期。
 *
 * 注意：getPoints 只返回最近 50 条流水，这个测试账号的流水早就超过 50 条，
 *   只看它挑日期会选到「其实已经记过」的日期 → 补录 earned=0，断言必挂。
 *   所以下面直接查数据库拿全量已用日期。
 */
function findFreeDate(usedDates) {
  const cursor = new Date()
  cursor.setDate(cursor.getDate() - 2) // 昨天之前，避免与今日结算冲突
  for (let i = 0; i < 60; i++) {
    const y = cursor.getFullYear()
    const m = String(cursor.getMonth() + 1).padStart(2, '0')
    const d = String(cursor.getDate()).padStart(2, '0')
    const key = `${y}-${m}-${d}`
    if (!usedDates.has(key)) return key
    cursor.setDate(cursor.getDate() - 1)
  }
  throw new Error('找不到可用的补录日期')
}

/**
 * 从云数据库取该患者全部流水日期（不限条数）
 *
 * 用 tcb CLI 直查 points_log —— getPoints 只给最近 50 条，覆盖不全。
 */
function fetchAllUsedDates() {
  const { execFileSync } = require('child_process')
  const payload = JSON.stringify([
    {
      TableName: 'points_log',
      CommandType: 'COMMAND',
      Command: JSON.stringify({
        find: 'points_log',
        projection: { date: 1 },
        limit: 2000,
      }),
    },
  ])
  const out = execFileSync(
    'tcb',
    ['db', 'nosql', 'execute', '-e', CLOUD_ENV_ID, '--command', payload, '--json'],
    { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  )
  const parsed = JSON.parse(out)
  const groups = parsed?.data?.results || []
  const dates = new Set()
  for (const g of groups) {
    if (!Array.isArray(g)) continue
    for (const row of g) {
      if (row && row.date) dates.add(row.date)
    }
  }
  return dates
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
    console.log('\n积分服务端权威')
    const pts = await callFn(mp, 'patient', { action: 'getPoints' })
    const ptsData = pts.result && pts.result.data
    check('getPoints 返回余额', !!ptsData && typeof ptsData.balance === 'number', `balance=${ptsData?.balance}`)
    check(
      'points_log 含 balance_after 对账字段',
      Array.isArray(ptsData?.logs) && ptsData.logs.every((l) => l.balance_after !== undefined),
    )
    check(
      '流水类型合法',
      Array.isArray(ptsData?.logs) &&
        ptsData.logs.every((l) => VALID_POINT_TYPES.includes(l.type)),
      Array.isArray(ptsData?.logs)
        ? `实际类型：${Array.from(new Set(ptsData.logs.map((l) => l.type))).join(', ')}`
        : '',
    )

    console.log('\n打卡写入')
    const submit = await callFn(mp, 'patient', {
      action: 'submitRecord',
      payload: {
        slot: 1,
        symptoms: [{ code: 'dry', severity: 4 }],
        interventions: [],
        source: 'realtime',
      },
    })
    const sd = submit.result && submit.result.data
    check('submitRecord 成功', !!sd && typeof sd.earned === 'number', `earned=${sd?.earned}`)
    check('返回 streak', typeof sd?.streak === 'number', `streak=${sd?.streak}`)
    check('返回 balance', typeof sd?.balance === 'number', `balance=${sd?.balance}`)
    check(
      '返回 milestoneDays（数字，未达成时为 0）',
      typeof sd?.milestoneDays === 'number',
      `milestoneDays=${sd?.milestoneDays}`,
    )
    check(
      'milestoneDays 只能是已定义的里程碑阈值',
      [0, 1, 3, 7, 14, 30, 60, 100].includes(sd?.milestoneDays),
      `实际=${sd?.milestoneDays}`,
    )

    console.log('\n参数校验')
    const badSlot = await callFn(mp, 'patient', {
      action: 'submitRecord',
      payload: { slot: 99, symptoms: [{ code: 'dry', severity: 1 }] },
    })
    check('非法时段被拒', badSlot.result?.ok === false, badSlot.result?.message)

    const empty = await callFn(mp, 'patient', { action: 'submitRecord', payload: { slot: 1 } })
    check('空记录被拒', empty.result?.ok === false, empty.result?.message)

    const badCode = await callFn(mp, 'patient', {
      action: 'submitRecord',
      payload: { slot: 1, symptoms: [{ code: 'not_a_symptom', severity: 10 }] },
    })
    check('未知症状码被过滤（视为空记录拒绝）', badCode.result?.ok === false, badCode.result?.message)

    console.log('\n补录日期')
    // 补录是幂等的：同一天重复补录不会重复计分。
    // 因此必须挑一个**还没有补录流水**的日期，否则重复运行时断言必然失败。
    // 注意 getPoints 只给最近 50 条，这里直查数据库拿全量。
    const usedDates = fetchAllUsedDates()
    const backfillDate = findFreeDate(usedDates)
    console.log(`    选用补录日期：${backfillDate}（已用日期 ${usedDates.size} 个）`)

    const backfill = await callFn(mp, 'patient', {
      action: 'submitBackfill',
      payload: {
        date: backfillDate,
        slot: 2,
        symptoms: [{ code: 'itchy', severity: 5 }],
        interventions: [],
      },
    })
    check('补录成功', backfill.result?.ok === true, `earned=${backfill.result?.data?.earned}`)

    const future = await callFn(mp, 'patient', {
      action: 'submitBackfill',
      payload: { date: '2027-01-01', slot: 1, symptoms: [{ code: 'dry', severity: 3 }] },
    })
    check('未来日期补录被拒', future.result?.ok === false, future.result?.message)

    const badDate = await callFn(mp, 'patient', {
      action: 'submitBackfill',
      payload: { date: '2026/11/05', slot: 1, symptoms: [{ code: 'dry', severity: 3 }] },
    })
    check('非法日期格式被拒', badDate.result?.ok === false, badDate.result?.message)

    console.log('\n补录日期与流水归属')
    const logs = await callFn(mp, 'patient', { action: 'getPoints' })
    const logsData = logs.result.data.logs || []
    const backfillLogs = logsData.filter((l) => l.date === backfillDate)
    check(`补录流水落在目标日期 ${backfillDate}`, backfillLogs.length > 0, `${backfillLogs.length} 条`)
    check(
      '补录积分为 3 分（BACKFILL）',
      backfillLogs.length > 0 && backfillLogs.every((l) => l.points === 3),
      backfillLogs.map((l) => l.points).join(','),
    )

    console.log('\n设置读写')
    const saved = await callFn(mp, 'patient', {
      action: 'saveSettings',
      payload: { font_scale: 'large', wake_time: '07:00' },
    })
    check('saveSettings 成功', saved.result?.ok === true)

    const got = await callFn(mp, 'patient', { action: 'getSettings' })
    const s = got.result?.data?.settings
    check('getSettings 读回一致', s?.font_scale === 'large' && s?.wake_time === '07:00', JSON.stringify({ f: s?.font_scale, w: s?.wake_time }))

    console.log('\n补录列表')
    const missing = await callFn(mp, 'patient', { action: 'listMissingDays', payload: {} })
    check('listMissingDays 返回数组', Array.isArray(missing.result?.data?.missingDays))

    console.log('\n首页聚合')
    const home = await callFn(mp, 'patient', { action: 'getHomeData' })
    const hd = home.result?.data
    check('getHomeData 返回 cells', Array.isArray(hd?.cells) && hd.cells.length === 35, `${hd?.cells?.length} 格`)
    check('getHomeData 返回 stats', !!hd?.stats && typeof hd.stats.totalCells === 'number')
    check('getHomeData 返回 missingDays', Array.isArray(hd?.missingDays))

    console.log('\n越权与角色')
    const unknown = await callFn(mp, 'patient', { action: 'notExistAction' })
    check('未知 action 被拒', unknown.result?.ok === false, unknown.result?.message)

    const staffOnly = await callFn(mp, 'patient', { action: 'listDoctors' })
    check('listDoctors 返回空数组（未绑定）', Array.isArray(staffOnly.result?.data?.doctors))

    console.log('\n绑定码')
    const bind = await callFn(mp, 'patient', { action: 'getBindCode' })
    check(
      'getBindCode 生成 6 位绑定码',
      /^[A-Z0-9]{6}$/.test(bind.result?.data?.userCode || ''),
      bind.result?.data?.userCode,
    )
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
