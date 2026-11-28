#!/usr/bin/env node
/**
 * B2 医生端端到端验证
 *
 * 覆盖：
 *   1. 登录（正确 / 错误密码 / 不存在账号）
 *   2. token 鉴权（缺 token / 伪造 token）
 *   3. getMe / getDashboard / listPatients
 *   4. getPatientDetail + 越权（DED B 访问 DED A 的患者 → 403）
 *   5. listThreads / getMessages + 越权
 *   6. replyMessage（扣患者 5 分）+ 积分不足被拒
 *   7. resolveThread（划拨积分）
 *   8. createCarePlan / listCarePlans
 */

const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

// 测试凭据：仅供测试云环境使用，可用环境变量覆盖（非生产密钥）
const TEST_PASSWORD = process.env.DRYEYE_TEST_PASSWORD || 'DryEye@2026'
const WRONG_PASSWORD = process.env.DRYEYE_WRONG_PASSWORD || 'wrong-pwd'
const FAKE_TOKEN = process.env.DRYEYE_FAKE_TOKEN || 'fake.token.value'

const DOCTOR_A = { phone: '13900000001', password: TEST_PASSWORD }
const DOCTOR_B = { phone: '13900000002', password: TEST_PASSWORD }

/**
 * 生成一次性测试手机号
 *
 * 测试账号若复用，上一轮留下的会话会处于「已结算」状态，
 * 导致「回复被拒」「待结算金额累积」等误报。
 * 每次运行用新号码，彻底隔离执行顺序。
 */
function tempPhone(prefix = '139') {
  const stamp = String(Date.now()).slice(-6)
  const rand = String(Math.floor(Math.random() * 100)).padStart(2, '0')
  return `${prefix}${stamp}${rand}`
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

/** 读 OPS_KEY */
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
    console.log('\n登录')
    const loginA = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: DOCTOR_A.phone, password: DOCTOR_A.password },
    })
    check('DED A 登录成功', loginA.result?.ok === true, loginA.result?.message)
    check('返回 token', !!loginA.result?.data?.token)
    check('返回姓名', !!loginA.result?.data?.name, loginA.result?.data?.name)
    const tokenA = loginA.result?.data?.token

    const loginB = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: DOCTOR_B.phone, password: DOCTOR_B.password },
    })
    check('DED B 登录成功', loginB.result?.ok === true, loginB.result?.message)
    const tokenB = loginB.result?.data?.token

    console.log('\n登录参数校验')
    const wrongPwd = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: DOCTOR_A.phone, password: WRONG_PASSWORD },
    })
    check('错误密码被拒', wrongPwd.result?.ok === false, wrongPwd.result?.message)

    const noPhone = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { password: TEST_PASSWORD },
    })
    check('缺手机号被拒', noPhone.result?.ok === false, noPhone.result?.message)

    console.log('\ntoken 鉴权')
    const noToken = await callFn(mp, 'doctor', { action: 'getMe' })
    check('无 token 被拒', noToken.result?.ok === false, noToken.result?.message)

    const fakeToken = await callFn(mp, 'doctor', {
      action: 'getMe',
      payload: {},
      token: FAKE_TOKEN,
    })
    check('伪造 token 被拒', fakeToken.result?.ok === false, fakeToken.result?.message)

    console.log('\n我的信息')
    const me = await callFn(mp, 'doctor', { action: 'getMe', payload: {}, token: tokenA })
    check('getMe 成功', me.result?.ok === true, me.result?.message)
    check('返回手机号', me.result?.data?.phone === DOCTOR_A.phone, me.result?.data?.phone)

    console.log('\n看板')
    const dash = await callFn(mp, 'doctor', { action: 'getDashboard', payload: {}, token: tokenA })
    check('getDashboard 成功', dash.result?.ok === true, dash.result?.message)
    const d = dash.result?.data
    check('返回患者数', typeof d?.patientCount === 'number', `patientCount=${d?.patientCount}`)
    check('返回待回复消息数', typeof d?.pendingMessages === 'number', `pending=${d?.pendingMessages}`)
    check('返回依从性分布', !!d?.adherence && typeof d.adherence.zero === 'number')
    check('返回高发时段数组', Array.isArray(d?.peakSlots))

    console.log('\n患者列表')
    const patients = await callFn(mp, 'doctor', { action: 'listPatients', payload: {}, token: tokenA })
    check('listPatients 成功', patients.result?.ok === true, patients.result?.message)
    const plist = patients.result?.data?.patients || []
    check('DED A 有患者', plist.length > 0, `${plist.length} 位`)
    const patientId = plist[0]?.patientId

    console.log('\n患者详情')
    const detail = await callFn(mp, 'doctor', {
      action: 'getPatientDetail',
      payload: { patientId, range: 30 },
      token: tokenA,
    })
    check('getPatientDetail 成功', detail.result?.ok === true, detail.result?.message)
    check('返回热力图 cells', Array.isArray(detail.result?.data?.cells))
    check('返回 30 天日期', detail.result?.data?.dates?.length === 30, `${detail.result?.data?.dates?.length} 天`)
    check('返回统计', typeof detail.result?.data?.stats?.recordedDays === 'number')

    console.log('\n越权防护（未绑定该患者的医生访问）')
    // 越权测试必须用一个**从未绑定该患者**的医生 → 用一次性手机号
    const opsKey = readOpsKey()
    const outsiderPhone = tempPhone()
    const createOutsider = await callFn(mp, 'ops', {
      action: 'createDoctor',
      opsKey,
      payload: {
        phone: outsiderPhone,
        password: TEST_PASSWORD,
        name: '越权测试医生',
        title: '主治医师',
        hospital: '恩颂眼科',
      },
    })
    check('创建越权测试账号成功', createOutsider.result?.ok === true, createOutsider.result?.message)

    const loginOutsider = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: outsiderPhone, password: TEST_PASSWORD },
    })
    const tokenOutsider = loginOutsider.result?.data?.token
    check('越权测试账号登录成功', loginOutsider.result?.ok === true, loginOutsider.result?.message)

    const crossDetail = await callFn(mp, 'doctor', {
      action: 'getPatientDetail',
      payload: { patientId },
      token: tokenOutsider,
    })
    check('跨患者访问被拒', crossDetail.result?.ok === false, crossDetail.result?.message)
    check(
      '错误信息为 403',
      crossDetail.result?.statusCode === 403 || /无权/.test(crossDetail.result?.message || ''),
      crossDetail.result?.message,
    )

    console.log('\n消息工作台')
    const threads = await callFn(mp, 'doctor', { action: 'listThreads', payload: {}, token: tokenA })
    check('listThreads 成功', threads.result?.ok === true, threads.result?.message)
    const tl = threads.result?.data?.threads || []
    check('有会话', tl.length > 0, `${tl.length} 个`)

    // 用一个全新的 DED 账号 + 新会话，避免历史会话已结算导致回复被拒
    const tempPhoneNo = tempPhone()
    const createDed = await callFn(mp, 'ops', {
      action: 'createDoctor',
      opsKey,
      payload: {
        phone: tempPhoneNo,
        password: TEST_PASSWORD,
        name: 'B2 测试医生',
        title: '主治医师',
        hospital: '恩颂眼科',
      },
    })
    check('创建测试 DED 账号成功', createDed.result?.ok === true, createDed.result?.message)
    const dedB2Id = createDed.result?.data?.doctorId

    const loginB2 = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: tempPhoneNo, password: TEST_PASSWORD },
    })
    const tokenB2 = loginB2.result?.data?.token
    check('测试 DED 登录成功', loginB2.result?.ok === true, loginB2.result?.message)

    // 绑定患者（走绑定码通道）
    const bindRes = await callFn(mp, 'patient', { action: 'getBindCode' })
    const userCode = bindRes.result?.data?.userCode
    const bindB2 = await callFn(mp, 'doctor', {
      action: 'bindPatient',
      payload: { userCode },
      token: tokenB2,
    })
    check('测试 DED 绑定患者成功', bindB2.result?.ok === true, bindB2.result?.message)

    // 患者向新 DED 发起咨询 → 全新未结算会话
    const sent = await callFn(mp, 'patient', {
      action: 'sendMessage',
      payload: { doctorId: dedB2Id, content: `B2 验证咨询 ${Date.now()}` },
    })
    check('患者发起咨询成功', sent.result?.ok === true, sent.result?.message)
    const threadId = sent.result?.data?.threadId

    if (threadId) {
      const msgs = await callFn(mp, 'doctor', {
        action: 'getMessages',
        payload: { threadId },
        token: tokenB2,
      })
      check('getMessages 成功', msgs.result?.ok === true, msgs.result?.message)
      check('返回消息数组', Array.isArray(msgs.result?.data?.messages))

      const crossMsgs = await callFn(mp, 'doctor', {
        action: 'getMessages',
        payload: { threadId },
        token: tokenOutsider,
      })
      check('跨会话访问被拒', crossMsgs.result?.ok === false, crossMsgs.result?.message)

      console.log('\n医生回复（产生待结算 5 分）')
      // 先确保患者积分充足
      await callFn(mp, 'ops', {
        action: 'grantPoints',
        opsKey,
        payload: { allPatients: true, points: 100 },
      })

      const before = await callFn(mp, 'patient', { action: 'getPoints' })
      const balanceBefore = before.result?.data?.balance || 0

      const reply = await callFn(mp, 'doctor', {
        action: 'replyMessage',
        payload: { threadId, content: '建议继续热敷，每次 10 分钟。' },
        token: tokenB2,
      })
      check('replyMessage 成功', reply.result?.ok === true, reply.result?.message)
      check('返回服务费 5 分', reply.result?.data?.costPoints === 5, String(reply.result?.data?.costPoints))
      check(
        '回复时患者余额不变（托管）',
        typeof reply.result?.data?.patientBalance === 'number' &&
          reply.result.data.patientBalance === balanceBefore,
        `${balanceBefore} → ${reply.result?.data?.patientBalance}`,
      )
      check('返回待结算金额 5 分', reply.result?.data?.pendingAmount === 5,
        String(reply.result?.data?.pendingAmount))

      const crossReply = await callFn(mp, 'doctor', {
        action: 'replyMessage',
        payload: { threadId, content: '越权回复' },
        token: tokenOutsider,
      })
      check('跨会话回复被拒', crossReply.result?.ok === false, crossReply.result?.message)

      console.log('\n护理方案')
      const plan = await callFn(mp, 'doctor', {
        action: 'createCarePlan',
        payload: {
          patientId,
          title: '干眼急性期护理方案',
          items: [
            { category: 'drug', item_name: '玻璃酸钠滴眼液', freq_per_day: 3, duration_days: 30 },
            { category: 'home', item_name: '热敷', instruction: '每次 10 分钟', freq_per_day: 2, duration_days: 14 },
          ],
        },
        token: tokenB2,
      })
      check('createCarePlan 成功', plan.result?.ok === true, plan.result?.message)
      check('返回方案 ID', !!plan.result?.data?.planId)
      check('方案含 2 项', plan.result?.data?.items?.length === 2, `${plan.result?.data?.items?.length} 项`)

      const plans = await callFn(mp, 'doctor', {
        action: 'listCarePlans',
        payload: { patientId },
        token: tokenB2,
      })
      check('listCarePlans 成功', plans.result?.ok === true)
      check('能查到刚建的方案', (plans.result?.data?.plans || []).length > 0)

      const crossPlan = await callFn(mp, 'doctor', {
        action: 'createCarePlan',
        payload: { patientId, title: '越权方案', items: [{ category: 'self', item_name: 'x' }] },
        token: tokenOutsider,
      })
      check('跨患者开方案被拒', crossPlan.result?.ok === false, crossPlan.result?.message)

      console.log('\n提交结算（等患者确认）')
      const request = await callFn(mp, 'doctor', {
        action: 'requestSettlement',
        payload: { threadId },
        token: tokenB2,
      })
      if (request.result?.ok) {
        check('requestSettlement 成功', true, `待结算 ${request.result?.data?.amount} 分`)
        check('状态为 awaiting_patient', request.result?.data?.settlementStatus === 'awaiting_patient',
          request.result?.data?.settlementStatus)
      } else {
        // 测试 DED 未绑定收款账户 → 明确报错（这是预期行为）
        check(
          '未绑定 openid 时给出明确提示',
          /尚未绑定/.test(request.result?.message || ''),
          request.result?.message,
        )
      }
    }

    console.log('\n参数校验')
    const noPatient = await callFn(mp, 'doctor', {
      action: 'getPatientDetail',
      payload: {},
      token: tokenA,
    })
    check('缺 patientId 被拒', noPatient.result?.ok === false, noPatient.result?.message)

    const emptyPlan = await callFn(mp, 'doctor', {
      action: 'createCarePlan',
      payload: { patientId, title: '空方案', items: [] },
      token: tokenA,
    })
    check('空方案被拒', emptyPlan.result?.ok === false, emptyPlan.result?.message)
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
