#!/usr/bin/env node
/**
 * B3 UI 验证：绑定码出示 + 绑定患者 + 结算确认
 *
 * 覆盖：
 *   1. 患者端「我的」页显示绑定码 + 复制
 *   2. 医生端患者列表「绑定患者」入口 → 绑定页 → 输入绑定码
 *   3. 医生端个人中心「绑定收款账户」入口
 *   4. 医生端聊天页「提交结算」按钮 + 待确认态
 *   5. 患者端聊天页结算卡片（确认支付 / 暂不结算）
 */
const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

// 测试凭据：仅供测试云环境使用，可用环境变量覆盖（非生产密钥）
const TEST_PASSWORD = process.env.DRYEYE_TEST_PASSWORD || 'DryEye@2026'


const DOCTOR = { phone: '13900000001', password: TEST_PASSWORD }

/**
 * 生成一次性测试手机号
 *
 * 测试账号若复用，上一轮留下的会话已结算，导致「提交结算」按钮不出现。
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

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

async function main() {
  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  const errors = []
  mp.on('exception', (e) => errors.push(String(e && e.message ? e.message : e)))

  try {
    // ------------------------------------------------------------------
    console.log('\n患者端「我的」页绑定码')
    await mp.reLaunch('/pages/mine/index')
    await wait(3500)
    const minePage = await mp.currentPage()
    check('我的页可达', minePage?.path === 'pages/mine/index', minePage?.path)

    await wait(1500)
    const bindCodeEl = await minePage.$('.mine-bind-code-text')
    const bindCodeText = bindCodeEl ? await bindCodeEl.text() : ''
    check('显示绑定码', /^[A-Z0-9]{6}$/.test(bindCodeText.trim()), bindCodeText)

    const copyBtn = await minePage.$('.mine-bind-copy')
    check('复制入口存在', !!copyBtn, copyBtn ? await copyBtn.text() : '')

    const hint = await minePage.$('.mine-bind-hint')
    check('显示绑定说明', !!hint)

    // ------------------------------------------------------------------
    console.log('\n医生端登录')
    await mp.reLaunch('/packageDoctor/pages/login/index')
    await wait(3000)
    const loginPage = await mp.currentPage()
    const inputs = await loginPage.$$('.dlg-input')
    if (inputs.length >= 2) {
      await inputs[0].input(DOCTOR.phone)
      await wait(300)
      await inputs[1].input(DOCTOR.password)
      await wait(500)
      const submit = await loginPage.$('.dlg-submit')
      await submit.tap()
      await wait(4000)
    }
    const home = await mp.currentPage()
    check('登录后进入工作台', home?.path === 'packageDoctor/pages/home/index', home?.path)

    // ------------------------------------------------------------------
    console.log('\n医生端患者列表「绑定患者」入口')
    await mp.reLaunch('/packageDoctor/pages/patients/index')
    await wait(3500)
    const patientsPage = await mp.currentPage()
    await wait(1000)

    const addBtn = await patientsPage.$('.dp-add')
    check('「绑定患者」入口存在', !!addBtn, addBtn ? await addBtn.text() : '')

    if (addBtn) {
      await addBtn.tap()
      await wait(3000)
      const bindPage = await mp.currentPage()
      check('跳转绑定患者页', bindPage?.path === 'packageDoctor/pages/bind-patient/index', bindPage?.path)

      await wait(1000)
      const codeInput = await bindPage.$('.dbp-input')
      check('绑定码输入框存在', !!codeInput)

      const submit = await bindPage.$('.dbp-submit')
      check('确认绑定按钮存在', !!submit)

      if (codeInput && submit) {
        // 输入患者真实绑定码
        await codeInput.input(bindCodeText.trim())
        await wait(500)
        await submit.tap()
        await wait(2500)

        const result = await bindPage.$('.dbp-result-text')
        check('显示绑定结果', !!result, result ? await result.text() : '')

        // 重复绑定应提示「已在你的名下」
        await codeInput.input(bindCodeText.trim())
        await wait(400)
        await submit.tap()
        await wait(2500)
        const result2 = await bindPage.$('.dbp-result-text')
        const result2Text = result2 ? await result2.text() : ''
        check(
          '重复绑定给出幂等提示',
          /已在你的名下|绑定成功/.test(result2Text),
          result2Text,
        )
      }
    }

    // ------------------------------------------------------------------
    console.log('\n医生端个人中心「绑定收款账户」')
    await mp.reLaunch('/packageDoctor/pages/profile/index')
    await wait(3000)
    const profilePage = await mp.currentPage()
    await wait(1200)

    const rows = await profilePage.$$('.dpr-row')
    check('信息行渲染', rows.length >= 5, `${rows.length} 行`)

    const descs = await profilePage.$$('.dpr-row-desc')
    let hasBindRow = false
    for (const d of descs) {
      const t = await d.text()
      if (t.includes('绑定') || t.includes('接收结算')) {
        hasBindRow = true
        break
      }
    }
    check('显示收款账户绑定状态', hasBindRow)

    // ------------------------------------------------------------------
    console.log('\n准备：新建独立会话（保证是未结算的新会话）')
    await callFn(mp, 'ops', {
      action: 'grantPoints',
      opsKey: readOpsKey(),
      payload: { allPatients: true, points: 100 },
    })

    // 患者向同一医生发消息会复用同一会话，而旧会话可能已结算。
    // 用一次性 DED 账号产生独立会话。
    const opsKey = readOpsKey()
    const settlePhone = tempPhone()
    const createDed = await callFn(mp, 'ops', {
      action: 'createDoctor',
      opsKey,
      payload: {
        phone: settlePhone,
        password: TEST_PASSWORD,
        name: '测试医生',
        title: '主治医师',
        hospital: '恩颂眼科',
      },
    })
    check('创建测试 DED 账号成功', createDed.result?.ok === true, createDed.result?.message)
    const dedCId = createDed.result?.data?.doctorId

    const loginC = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: settlePhone, password: TEST_PASSWORD },
    })
    const tokenC = loginC.result?.data?.token
    check('测试 DED 登录成功', loginC.result?.ok === true, loginC.result?.message)

    // 绑定收款账户
    const bindC = await callFn(mp, 'doctor', {
      action: 'bindOpenid',
      payload: {},
      token: tokenC,
    })
    check('测试 DED 绑定收款账户', bindC.result?.ok === true, bindC.result?.message)

    // 患者自助绑定该医生
    const bindPatientC = await callFn(mp, 'patient', {
      action: 'bindDoctor',
      payload: { staffId: dedCId },
    })
    check('患者绑定测试 DED 成功', bindPatientC.result?.ok === true, bindPatientC.result?.message)

    const sent = await callFn(mp, 'patient', {
      action: 'sendMessage',
      payload: { doctorId: dedCId, content: `B3 UI 验证咨询 ${Date.now()}` },
    })
    check('患者发起新咨询成功', sent.result?.ok === true, sent.result?.message)
    const threadId = sent.result?.data?.threadId
    console.log(`    新会话：${threadId}`)

    // ------------------------------------------------------------------
    console.log('\n医生端聊天页「提交结算」')
    // 必须用该会话所属的医生登录态打开，否则越权进错误态
    await mp.reLaunch('/packageDoctor/pages/login/index')
    await wait(3000)
    const loginPage2 = await mp.currentPage()
    const inputs2 = await loginPage2.$$('.dlg-input')
    if (inputs2.length >= 2) {
      await inputs2[0].input(settlePhone)
      await wait(300)
      await inputs2[1].input('DryEye@2026')
      await wait(500)
      const submit2 = await loginPage2.$('.dlg-submit')
      await submit2.tap()
      await wait(4000)
    }

    await mp.reLaunch(`/packageDoctor/pages/chat/index?threadId=${threadId}&userCode=${bindCodeText.trim()}`)
    await wait(4000)
    const chatPage = await mp.currentPage()
    check('跳转医生聊天页', chatPage?.path === 'packageDoctor/pages/chat/index', chatPage?.path)

    await wait(1500)
    const costText = await chatPage.$('.dc-cost-text')
    const cost = costText ? await costText.text() : ''
    // 会话可能已有历史待结算金额，因此两种文案都合法
    check('提示行显示服务费信息', /服务费|待结算/.test(cost), cost)

    // 回复一条，待结算金额应增加 5
    const pendingBefore = Number((cost.match(/待结算\s*(\d+)/) || [])[1] || 0)
    const chatInput = await chatPage.$('.dc-input')
    if (chatInput) {
      await chatInput.input('B3 UI 验证回复')
      await wait(600)
      const activeSend = await chatPage.$('.dc-send--active')
      if (activeSend) {
        await activeSend.tap()
        await wait(3000)
        const costAfter = await chatPage.$('.dc-cost-text')
        const costAfterText = costAfter ? await costAfter.text() : ''
        const pendingAfter = Number((costAfterText.match(/待结算\s*(\d+)/) || [])[1] || 0)
        check(
          '回复后待结算金额增加 5',
          pendingAfter === pendingBefore + 5,
          `${pendingBefore} → ${pendingAfter}（${costAfterText}）`,
        )
      }
    }

    await wait(1000)
    const resolveBtn = await chatPage.$('.dc-resolve')
    check('「提交结算」按钮出现', !!resolveBtn, resolveBtn ? await resolveBtn.text() : '')

    // 提交结算（mock 弹窗确认）
    if (resolveBtn) {
      await mp.mockWxMethod('showModal', { confirm: true, cancel: false })
      await resolveBtn.tap()
      await wait(3000)
      await mp.restoreWxMethod('showModal')

      const pendingBtn = await chatPage.$('.dc-resolve--pending')
      check('提交后显示「待确认」态', !!pendingBtn, pendingBtn ? await pendingBtn.text() : '')

      const headSub = await chatPage.$('.dc-head-sub')
      check('顶部显示待患者确认结算', headSub ? /待患者确认/.test(await headSub.text()) : false,
        headSub ? await headSub.text() : '')
    }

    // ------------------------------------------------------------------
    console.log('\n患者端聊天页结算卡片')
    await mp.reLaunch(`/pages/chat/index?threadId=${threadId}&doctorId=${dedCId}&doctorName=${encodeURIComponent('测试医生')}`)
    await wait(4000)
    const pChat = await mp.currentPage()
    check('跳转患者聊天页', pChat?.path === 'pages/chat/index', pChat?.path)

    await wait(2000)
    const settleCard = await pChat.$('.chat-settle')
    check('结算卡片渲染', !!settleCard)

    if (settleCard) {
      const amount = await pChat.$('.chat-settle-amount')
      const amountText = amount ? await amount.text() : ''
      check('显示待结算金额', /\d+/.test(amountText), amountText)

      const confirmBtn = await pChat.$('.chat-settle-btn--primary')
      check('「确认支付」按钮存在', !!confirmBtn, confirmBtn ? await confirmBtn.text() : '')

      const declineBtn = await pChat.$('.chat-settle-btn--ghost')
      check('「暂不结算」按钮存在', !!declineBtn, declineBtn ? await declineBtn.text() : '')

      const desc = await pChat.$('.chat-settle-desc')
      check('显示结算说明', !!desc)
    }

    const costBar = await pChat.$('.chat-cost-text')
    const pCostText = costBar ? await costBar.text() : ''
    check('底部提示行显示待结算', /待结算/.test(pCostText), pCostText)

    console.log('\n运行时异常')
    check('无未捕获异常', errors.length === 0, errors.slice(0, 3).join(' | '))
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
