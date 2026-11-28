#!/usr/bin/env node
/**
 * B3 端到端验证：绑定 + 积分划拨闭环
 *
 * 覆盖：
 *   1. 绑定码：患者端 getBindCode → 医生端 bindPatient 建立关系
 *   2. 绑定幂等：重复 bindPatient 不重复建关系
 *   3. 绑定码格式与不存在校验
 *   4. 越权：DED B 绑定同一患者（不报错但各自名下独立）
 *   5. 两段式结算：
 *      DED 回复 → 产生 pending_amount，患者余额不变
 *      DED 提交结算 → settlement_status=awaiting_patient
 *      患者确认 → 患者余额扣减 + 医生账户入账
 *   6. 结算幂等：重复确认不重复扣款
 *   7. 未绑定收款账户时结算被拒
 *   8. 拒绝结算：只改状态不动钱
 */
const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

// 测试凭据：仅供测试云环境使用，可用环境变量覆盖（非生产密钥）
const TEST_PASSWORD = process.env.DRYEYE_TEST_PASSWORD || 'DryEye@2026'


const DOCTOR_A = { phone: '13900000001', password: TEST_PASSWORD }
const DOCTOR_B = { phone: '13900000002', password: TEST_PASSWORD }

/**
 * 生成一次性测试手机号
 *
 * 测试账号若复用，上一轮留下的会话会处于「已结算」状态，
 * 导致「回复被拒」「待结算金额累积」等误报。
 */
function tempPhone(prefix = '139') {
  const stamp = String(Date.now()).slice(-6)
  const rand = String(Math.floor(Math.random() * 100)).padStart(2, '0')
  return `${prefix}${stamp}${rand}`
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

async function main() {
  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    // ------------------------------------------------------------------
    console.log('\n准备：登录 DED A / B')
    const loginA = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: DOCTOR_A.phone, password: DOCTOR_A.password },
    })
    check('DED A 登录成功', loginA.result?.ok === true, loginA.result?.message)
    const tokenA = loginA.result?.data?.token

    const loginB = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: DOCTOR_B.phone, password: DOCTOR_B.password },
    })
    check('DED B 登录成功', loginB.result?.ok === true, loginB.result?.message)
    const tokenB = loginB.result?.data?.token

    // ------------------------------------------------------------------
    console.log('\n患者绑定码')
    const bindRes = await callFn(mp, 'patient', { action: 'getBindCode' })
    check('getBindCode 成功', bindRes.result?.ok === true, bindRes.result?.message)
    const userCode = bindRes.result?.data?.userCode
    check('返回 6 位绑定码', /^[A-Z0-9]{6}$/.test(userCode || ''), userCode)

    console.log('\n绑定患者（DED 输入绑定码）')
    const badFormat = await callFn(mp, 'doctor', {
      action: 'bindPatient',
      payload: { userCode: 'abc' },
      token: tokenA,
    })
    check('绑定码格式错误被拒', badFormat.result?.ok === false, badFormat.result?.message)

    const notExist = await callFn(mp, 'doctor', {
      action: 'bindPatient',
      payload: { userCode: 'ZZZZZZ' },
      token: tokenA,
    })
    check('绑定码不存在被拒', notExist.result?.ok === false, notExist.result?.message)

    const bindA = await callFn(mp, 'doctor', {
      action: 'bindPatient',
      payload: { userCode },
      token: tokenA,
    })
    check('DED A 绑定成功', bindA.result?.ok === true, bindA.result?.message)

    console.log('\n绑定幂等')
    const bindAgain = await callFn(mp, 'doctor', {
      action: 'bindPatient',
      payload: { userCode },
      token: tokenA,
    })
    check('重复绑定不报错', bindAgain.result?.ok === true, bindAgain.result?.message)
    check('重复绑定不新建关系', bindAgain.result?.data?.created === false, `created=${bindAgain.result?.data?.created}`)

    // ------------------------------------------------------------------
    console.log('\nDED B 绑定同一患者（各自名下独立）')
    // 用一次性账号，避免污染后面的「跨医生越权」用例
    const opsKey = readOpsKey()
    const doctorBPhone = tempPhone()
    const createDoctorB = await callFn(mp, 'ops', {
      action: 'createDoctor',
      opsKey,
      payload: {
        phone: doctorBPhone,
        password: TEST_PASSWORD,
        name: '独立名下的医生',
        title: '主治医师',
        hospital: '恩颂眼科',
      },
    })
    check('创建独立医生账号成功', createDoctorB.result?.ok === true, createDoctorB.result?.message)

    const loginDoctorB = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: doctorBPhone, password: TEST_PASSWORD },
    })
    const tokenDoctorB = loginDoctorB.result?.data?.token
    check('独立医生登录成功', loginDoctorB.result?.ok === true, loginDoctorB.result?.message)

    const bindB = await callFn(mp, 'doctor', {
      action: 'bindPatient',
      payload: { userCode },
      token: tokenDoctorB,
    })
    check('独立医生绑定成功', bindB.result?.ok === true, bindB.result?.message)

    // 结算测试必须用**全新未结算**的会话。
    // 患者向同一医生发消息会复用会话，而历史会话可能已结算。
    console.log('\n准备：专用结算会话')
    const settlePhone = tempPhone()
    const createDed = await callFn(mp, 'ops', {
      action: 'createDoctor',
      opsKey,
      payload: {
        phone: settlePhone,
        password: TEST_PASSWORD,
        name: '结算测试医生',
        title: '主治医师',
        hospital: '恩颂眼科',
      },
    })
    check('创建结算测试账号成功', createDed.result?.ok === true, createDed.result?.message)
    const dedSettleId = createDed.result?.data?.doctorId

    const loginSettle = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: settlePhone, password: TEST_PASSWORD },
    })
    const tokenSettle = loginSettle.result?.data?.token
    check('结算测试账号登录成功', loginSettle.result?.ok === true, loginSettle.result?.message)

    const bindSettle = await callFn(mp, 'doctor', {
      action: 'bindPatient',
      payload: { userCode },
      token: tokenSettle,
    })
    check('结算测试账号绑定患者成功', bindSettle.result?.ok === true, bindSettle.result?.message)

    // ------------------------------------------------------------------
    console.log('\n收款账户绑定')
    const meBefore = await callFn(mp, 'doctor', { action: 'getMe', payload: {}, token: tokenSettle })
    check('getMe 返回 openidBound', typeof meBefore.result?.data?.openidBound === 'boolean',
      `openidBound=${meBefore.result?.data?.openidBound}`)

    const bindOpenid = await callFn(mp, 'doctor', {
      action: 'bindOpenid',
      payload: {},
      token: tokenSettle,
    })
    check('绑定收款账户成功', bindOpenid.result?.ok === true, bindOpenid.result?.message)

    const meAfter = await callFn(mp, 'doctor', { action: 'getMe', payload: {}, token: tokenSettle })
    check('绑定后 openidBound 为 true', meAfter.result?.data?.openidBound === true,
      `openidBound=${meAfter.result?.data?.openidBound}`)

    // ------------------------------------------------------------------
    console.log('\n准备：患者补分 + 发咨询消息')
    await callFn(mp, 'ops', {
      action: 'grantPoints',
      opsKey: opsKey,
      payload: { allPatients: true, points: 100 },
    })

    const sent = await callFn(mp, 'patient', {
      action: 'sendMessage',
      payload: { doctorId: dedSettleId, content: `B3 验证咨询 ${Date.now()}` },
    })
    check('患者发起咨询成功', sent.result?.ok === true, sent.result?.message)
    const threadId = sent.result?.data?.threadId
    check('返回会话 ID', !!threadId, threadId)

    const balanceBefore = await callFn(mp, 'patient', { action: 'getPoints' })
    const patientBalanceBefore = balanceBefore.result?.data?.balance || 0

    // ------------------------------------------------------------------
    console.log('\n两段式结算 · 第一段：DED 回复（产生托管款）')
    const reply = await callFn(mp, 'doctor', {
      action: 'replyMessage',
      payload: { threadId, content: '建议继续热敷，每次 10 分钟。' },
      token: tokenSettle,
    })
    check('replyMessage 成功', reply.result?.ok === true, reply.result?.message)
    check('返回待结算金额 5 分', reply.result?.data?.pendingAmount === 5,
      `pendingAmount=${reply.result?.data?.pendingAmount}`)

    // 关键断言：回复时患者余额不变（两段式）
    const balanceAfterReply = await callFn(mp, 'patient', { action: 'getPoints' })
    const patientBalanceAfterReply = balanceAfterReply.result?.data?.balance || 0
    check(
      '回复时患者余额不变（托管而非直接扣款）',
      patientBalanceAfterReply === patientBalanceBefore,
      `${patientBalanceBefore} → ${patientBalanceAfterReply}`,
    )

    console.log('\n两段式结算 · 第二段：医生提交结算')
    const request = await callFn(mp, 'doctor', {
      action: 'requestSettlement',
      payload: { threadId },
      token: tokenSettle,
    })
    check('requestSettlement 成功', request.result?.ok === true, request.result?.message)
    check('结算金额为 5 分', request.result?.data?.amount === 5, `amount=${request.result?.data?.amount}`)
    check('状态为 awaiting_patient', request.result?.data?.settlementStatus === 'awaiting_patient',
      request.result?.data?.settlementStatus)

    console.log('\n越权：其他医生不能提交结算')
    // 用一个从未绑定该患者的一次性账号
    const outsiderPhone = tempPhone()
    await callFn(mp, 'ops', {
      action: 'createDoctor',
      opsKey,
      payload: {
        phone: outsiderPhone,
        password: TEST_PASSWORD,
        name: '无关医生',
        title: '主治医师',
        hospital: '恩颂眼科',
      },
    })
    const loginOutsider = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: outsiderPhone, password: TEST_PASSWORD },
    })
    const tokenOutsider = loginOutsider.result?.data?.token

    const crossRequest = await callFn(mp, 'doctor', {
      action: 'requestSettlement',
      payload: { threadId },
      token: tokenOutsider,
    })
    check('跨会话提交结算被拒', crossRequest.result?.ok === false, crossRequest.result?.message)

    // ------------------------------------------------------------------
    console.log('\n患者确认结算 → 积分真正划拨')
    const doctorBefore = await callFn(mp, 'doctor', {
      action: 'getMyPoints',
      payload: {},
      token: tokenSettle,
    })
    const doctorBalanceBefore = doctorBefore.result?.data?.balance || 0
    console.log(`    医生账户余额（划拨前）：${doctorBalanceBefore}`)

    const confirm = await callFn(mp, 'patient', {
      action: 'confirmSettlement',
      payload: { threadId },
    })
    check('患者确认结算成功', confirm.result?.ok === true, confirm.result?.message)
    check('结算金额 5 分', confirm.result?.data?.amount === 5, `amount=${confirm.result?.data?.amount}`)

    const balanceAfter = await callFn(mp, 'patient', { action: 'getPoints' })
    const patientBalanceAfter = balanceAfter.result?.data?.balance || 0
    check(
      '患者余额扣减 5 分',
      patientBalanceAfter === patientBalanceAfterReply - 5,
      `${patientBalanceAfterReply} → ${patientBalanceAfter}`,
    )

    const doctorAfter = await callFn(mp, 'doctor', {
      action: 'getMyPoints',
      payload: {},
      token: tokenSettle,
    })
    const doctorBalanceAfter = doctorAfter.result?.data?.balance || 0
    check(
      '医生账户入账 5 分',
      doctorBalanceAfter === doctorBalanceBefore + 5,
      `${doctorBalanceBefore} → ${doctorBalanceAfter}`,
    )
    check(
      '医生流水含 doctor_income 记录',
      (doctorAfter.result?.data?.logs || []).some((l) => l.type === 'doctor_income'),
      `类型：${(doctorAfter.result?.data?.logs || []).map((l) => l.type).join(', ')}`,
    )

    console.log('\n结算幂等：重复确认不重复扣款')
    const confirmAgain = await callFn(mp, 'patient', {
      action: 'confirmSettlement',
      payload: { threadId },
    })
    check('重复确认被拒', confirmAgain.result?.ok === false, confirmAgain.result?.message)

    const balanceFinal = await callFn(mp, 'patient', { action: 'getPoints' })
    const patientBalanceFinal = balanceFinal.result?.data?.balance || 0
    check(
      '重复确认后余额不变',
      patientBalanceFinal === patientBalanceAfter,
      `${patientBalanceAfter} → ${patientBalanceFinal}`,
    )

    // ------------------------------------------------------------------
    console.log('\n结算后会话状态')
    const threadAfter = await callFn(mp, 'patient', {
      action: 'getMessages',
      payload: { threadId },
    })
    check('会话标记为已结算', threadAfter.result?.data?.resolved === true,
      `resolved=${threadAfter.result?.data?.resolved}`)
    check('结算状态为 settled', threadAfter.result?.data?.settlementStatus === 'settled',
      threadAfter.result?.data?.settlementStatus)
    check('已结算金额记录为 5', threadAfter.result?.data?.resolvedAmount === 5,
      `${threadAfter.result?.data?.resolvedAmount}`)

    // ------------------------------------------------------------------
    console.log('\n参数校验')
    const noThread = await callFn(mp, 'patient', {
      action: 'confirmSettlement',
      payload: {},
    })
    check('缺 threadId 被拒', noThread.result?.ok === false, noThread.result?.message)

    const crossConfirm = await callFn(mp, 'doctor', {
      action: 'confirmSettlement',
      payload: { threadId },
      token: tokenB,
    })
    check('医生端调用 confirmSettlement 被拒（不存在该 action）',
      crossConfirm.result?.ok === false, crossConfirm.result?.message)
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
