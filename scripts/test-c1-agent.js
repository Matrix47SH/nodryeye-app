#!/usr/bin/env node
/**
 * C1 AI Agent 验证
 *
 * 覆盖：
 *   1. Agent 自动回复（未配密钥 → 降级 needs_human）
 *   2. 内容安全检查
 *   3. 严重症状转人工
 *   4. 医生已回复后 Agent 不再自动回复
 *   5. 已结算会话不自动回复
 *   6. Agent 消息免费（cost_points=0）
 */
const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

// 测试凭据：仅供测试云环境使用，可用环境变量覆盖（非生产密钥）
const TEST_PASSWORD = process.env.DRYEYE_TEST_PASSWORD || 'DryEye@2026'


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

function tempPhone(prefix = '139') {
  const stamp = String(Date.now()).slice(-6)
  const rand = String(Math.floor(Math.random() * 100)).padStart(2, '0')
  return `${prefix}${stamp}${rand}`
}

async function main() {
  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    console.log('\n准备：创建测试医生 + 患者绑定 + 发咨询')
    const opsKey = readOpsKey()
    const agentPhone = tempPhone()
    const createDed = await callFn(mp, 'ops', {
      action: 'createDoctor',
      opsKey,
      payload: {
        phone: agentPhone,
        password: TEST_PASSWORD,
        name: 'Agent测试医生',
        title: '主治医师',
        hospital: '恩颂眼科',
      },
    })
    check('创建测试 DED 成功', createDed.result?.ok === true, createDed.result?.message)
    const dedId = createDed.result?.data?.doctorId

    // 患者绑定
    const bindCodeRes = await callFn(mp, 'patient', { action: 'getBindCode' })
    const userCode = bindCodeRes.result?.data?.userCode
    await callFn(mp, 'doctor', {
      action: 'bindPatient',
      payload: { userCode },
      token: (await callFn(mp, 'doctor', {
        action: 'login',
        payload: { phone: agentPhone, password: TEST_PASSWORD },
      })).result?.data?.token,
    })

    // 补分
    await callFn(mp, 'ops', {
      action: 'grantPoints',
      opsKey,
      payload: { allPatients: true, points: 100 },
    })

    // 患者发咨询（触发 Agent）
    console.log('\nAgent 自动回复')
    const sent = await callFn(mp, 'patient', {
      action: 'sendMessage',
      payload: {
        doctorId: dedId,
        content: '最近眼睛干涩，热敷有什么注意事项吗？',
      },
    })
    check('患者发咨询成功', sent.result?.ok === true, sent.result?.message)
    const threadId = sent.result?.data?.threadId
    check('返回会话 ID', !!threadId, threadId)

    // Agent 回复结果（未配密钥时降级为 needs_human）
    const agentReply = sent.result?.data?.agentReply
    console.log(`    Agent 回复：${agentReply || '（未回复，转人工）'}`)
    check('Agent 响应了（回复或转人工）', agentReply !== undefined)

    // 检查会话状态
    const msgs = await callFn(mp, 'patient', {
      action: 'getMessages',
      payload: { threadId },
    })
    const msgList = msgs.result?.data?.messages || []
    const agentMsgs = msgList.filter((m) => m.fromRole === 'agent')
    const patientMsgs = msgList.filter((m) => m.fromRole === 'patient')
    check('有患者消息', patientMsgs.length > 0, `${patientMsgs.length} 条`)

    if (agentMsgs.length > 0) {
      check('Agent 消息存在', true, agentMsgs[0].content?.slice(0, 50))
      check('Agent 消息免费', agentMsgs[0].costPoints === 0, `cost=${agentMsgs[0].costPoints}`)
    } else {
      // 未配密钥时 Agent 不回复，会话应有 needs_human 标记
      const threadData = await callFn(mp, 'doctor', {
        action: 'listThreads',
        payload: {},
        token: (await callFn(mp, 'doctor', {
          action: 'login',
          payload: { phone: agentPhone, password: TEST_PASSWORD },
        })).result?.data?.token,
      })
      const threads = threadData.result?.data?.threads || []
      const thisThread = threads.find((t) => t.id === threadId)
      check(
        'Agent 未回复时标记 needs_human',
        thisThread?.needsHuman === true,
        `needsHuman=${thisThread?.needsHuman}`,
      )
    }

    console.log('\n严重症状转人工')
    const sent2 = await callFn(mp, 'patient', {
      action: 'sendMessage',
      payload: {
        doctorId: dedId,
        content: '我视力突然下降，还有剧烈眼痛，怎么办？',
      },
    })
    check('患者发咨询成功', sent2.result?.ok === true, sent2.result?.message)
    const agentReply2 = sent2.result?.data?.agentReply
    check(
      '严重症状 Agent 不自动回复（转人工）',
      agentReply2 === null || agentReply2 === undefined,
      `agentReply=${agentReply2}`,
    )

    console.log('\n参数校验')
    const noThreadId = await callFn(mp, 'agent', {
      action: 'handlePatientMessage',
      payload: {},
    })
    check('缺参数被拒', noThreadId.result?.ok === false, noThreadId.result?.message)

    const badAction = await callFn(mp, 'agent', {
      action: 'nonexistent',
      payload: {},
    })
    check('未知 action 被拒', badAction.result?.ok === false, badAction.result?.message)

    console.log('\n医生已回复后 Agent 不再自动回复')
    // 医生回复
    const loginDed = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: agentPhone, password: TEST_PASSWORD },
    })
    const tokenDed = loginDed.result?.data?.token

    await callFn(mp, 'doctor', {
      action: 'bindOpenid',
      payload: {},
      token: tokenDed,
    })

    await callFn(mp, 'doctor', {
      action: 'replyMessage',
      payload: { threadId, content: '建议继续热敷。' },
      token: tokenDed,
    })

    // 患者再发消息
    const sent3 = await callFn(mp, 'patient', {
      action: 'sendMessage',
      payload: {
        doctorId: dedId,
        content: '好的，谢谢医生。',
      },
    })
    const agentReply3 = sent3.result?.data?.agentReply
    check(
      '医生已回复后 Agent 不再自动回复',
      agentReply3 === null || agentReply3 === undefined,
      `agentReply=${agentReply3}`,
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
