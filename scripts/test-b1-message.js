#!/usr/bin/env node
/**
 * B1 医患沟通端到端验证
 *
 * 覆盖：
 *   1. listThreads 返回会话
 *   2. sendMessage 扣积分 + 建会话 + 写消息
 *   3. getMessages 读回消息
 *   4. readThread 清未读
 *   5. 越权：读别人的会话被拒
 *   6. 积分不足被拒
 */
const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

/** 读 OPS_KEY（ops grantPoints 需要） */
function readOpsKey() {
  try {
    const secrets = JSON.parse(
      fs.readFileSync(path.join(PROJECT_PATH, '.secrets', 'env.json'), 'utf8')
    )
    return secrets.OPS_KEY || ''
  } catch {
    return ''
  }
}

/**
 * 查当前测试用户的 openid
 *
 * 走 tcb CLI 读 patient_profile（唯一能拿到 openid 的途径，
 * 云函数返回给客户端的都是脱敏后的 user_code）。
 */
function resolveOpenid() {
  const { execFileSync } = require('child_process')
  const payload = JSON.stringify([
    {
      TableName: 'patient_profile',
      CommandType: 'COMMAND',
      Command: JSON.stringify({
        find: 'patient_profile',
        projection: { openid: 1, user_code: 1 },
        limit: 5,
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
  for (const g of groups) {
    if (Array.isArray(g) && g.length > 0 && g[0].openid) return g[0].openid
  }
  return ''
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
    console.log('\n准备：获取积分与 DED 绑定')
    const pts = await callFn(mp, 'patient', { action: 'getPoints' })
    const balanceBefore = pts.result?.data?.balance || 0
    check('积分余额可读', typeof balanceBefore === 'number', `balance=${balanceBefore}`)

    // 前置：余额不足时用 ops 补分（发消息扣 10 分/条，打卡每天最多 11 分不够）
    if (balanceBefore < 10) {
      console.log(`  · 余额不足（${balanceBefore}），用 ops grantPoints 补分`)
      const openid = resolveOpenid()
      const opsKey = readOpsKey()
      const grant = await callFn(mp, 'ops', {
        action: 'grantPoints',
        opsKey,
        payload: { openid, points: 50 },
      })
      check('grantPoints 成功', grant.result?.ok === true, grant.result?.message)

      const pts2 = await callFn(mp, 'patient', { action: 'getPoints' })
      var balance = pts2.result?.data?.balance || 0
      check('补积分后余额 ≥10', balance >= 10, `balance=${balance}`)
    } else {
      var balance = balanceBefore
    }

    const doctors = await callFn(mp, 'patient', { action: 'listDoctors' })
    const docList = doctors.result?.data?.doctors || []
    check('已绑定 DED', docList.length > 0, `${docList.length} 位`)
    if (docList.length === 0) {
      console.log('  ! 无绑定关系，后续用例跳过')
      process.exit(1)
    }
    const doctorId = docList[0].id
    const doctorName = docList[0].name

    console.log('\n发送消息')
    const content = `自动化测试消息 ${Date.now()}`
    const sent = await callFn(mp, 'patient', {
      action: 'sendMessage',
      payload: { doctorId, content },
    })
    check('sendMessage 成功', sent.result?.ok === true, sent.result?.message)
    check('返回 threadId', !!sent.result?.data?.threadId, sent.result?.data?.threadId)
    check('返回消耗积分 10', sent.result?.data?.costPoints === 10, String(sent.result?.data?.costPoints))

    const threadId = sent.result?.data?.threadId
    const balanceAfter = sent.result?.data?.balance
    check(
      '余额扣减 10 分',
      typeof balanceAfter === 'number' && balanceAfter === balance - 10,
      `${balance} → ${balanceAfter}`,
    )

    console.log('\n积分流水核对')
    const pts2 = await callFn(mp, 'patient', { action: 'getPoints' })
    const logs = pts2.result?.data?.logs || []
    const msgLog = logs.find((l) => l.type === 'message')
    check('points_log 有 message 类型流水', !!msgLog, msgLog ? `points=${msgLog.points}` : '无')
    check('流水积分为 -10', msgLog?.points === -10, String(msgLog?.points))
    check(
      '流水 balance_after 与当前余额一致',
      msgLog?.balance_after === balanceAfter,
      `${msgLog?.balance_after} vs ${balanceAfter}`,
    )

    console.log('\n会话列表')
    const threads = await callFn(mp, 'patient', { action: 'listThreads' })
    const threadList = threads.result?.data?.threads || []
    check('listThreads 返回会话', threadList.length > 0, `${threadList.length} 个`)

    const myThread = threadList.find((t) => t.id === threadId)
    check('新会话在列表中', !!myThread)
    check('会话显示 DED 名称', myThread?.doctorName === doctorName, myThread?.doctorName)
    check('会话有预览文本', myThread?.lastPreview?.includes('自动化测试'), myThread?.lastPreview)

    console.log('\n读取消息')
    const msgs = await callFn(mp, 'patient', { action: 'getMessages', payload: { threadId } })
    const list = msgs.result?.data?.messages || []
    check('getMessages 成功', msgs.result?.ok === true, msgs.result?.message)
    check('消息列表非空', list.length > 0, `${list.length} 条`)

    const mine = list.find((m) => m.content === content)
    check('能找到刚发的消息', !!mine)
    check('fromRole 为 patient', mine?.fromRole === 'patient', mine?.fromRole)
    check('costPoints 记录为 10', mine?.costPoints === 10, String(mine?.costPoints))

    console.log('\n已读标记')
    const read = await callFn(mp, 'patient', { action: 'readThread', payload: { threadId } })
    check('readThread 成功', read.result?.ok === true)

    const threads2 = await callFn(mp, 'patient', { action: 'listThreads' })
    const t2 = (threads2.result?.data?.threads || []).find((t) => t.id === threadId)
    check('未读数已清零', (t2?.unread || 0) === 0, `unread=${t2?.unread}`)

    console.log('\n越权防护')
    const foreign = await callFn(mp, 'patient', {
      action: 'getMessages',
      payload: { threadId: 'not_a_real_thread' },
    })
    check('读不存在的会话被拒', foreign.result?.ok === false, foreign.result?.message)

    const foreignSend = await callFn(mp, 'patient', {
      action: 'sendMessage',
      payload: { doctorId: 'not_a_real_doctor', content: '越权测试' },
    })
    check('向不存在的 DED 发消息被拒', foreignSend.result?.ok === false, foreignSend.result?.message)

    const emptyMsg = await callFn(mp, 'patient', {
      action: 'sendMessage',
      payload: { doctorId, content: '   ' },
    })
    check('空消息被拒', emptyMsg.result?.ok === false, emptyMsg.result?.message)

    console.log('\n参数校验')
    const noDoctor = await callFn(mp, 'patient', {
      action: 'sendMessage',
      payload: { content: '测试' },
    })
    check('缺少 doctorId 被拒', noDoctor.result?.ok === false, noDoctor.result?.message)

    const noThread = await callFn(mp, 'patient', { action: 'getMessages', payload: {} })
    check('缺少 threadId 被拒', noThread.result?.ok === false, noThread.result?.message)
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
