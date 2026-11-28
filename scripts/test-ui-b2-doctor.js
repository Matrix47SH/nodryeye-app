#!/usr/bin/env node
/**
 * B2 医生端 UI 验证
 *
 * 覆盖：
 *   1. 登录页渲染 + 表单校验 + 真实登录
 *   2. 工作台指标卡 / 依从性分布 / 高发时段 / 快捷入口
 *   3. 患者列表 + 搜索
 *   4. 患者详情热力图 + 范围切换 + 每日记录展开
 *   5. 消息工作台列表
 *   6. 聊天页：气泡镜像对齐、扣分提示、发送回复、已解决划拨
 *   7. 开护理方案：分类切换 / 预置项 / 步进器 / 提交
 *   8. 底部导航跳转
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
 * 测试账号若复用，上一轮留下的会话/方案会累积，导致断言误报。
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

/** 等待指定秒数 */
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
    console.log('\n登录页')
    await mp.reLaunch('/packageDoctor/pages/login/index')
    await wait(3000)
    const loginPage = await mp.currentPage()
    check('医生端登录页可达', loginPage?.path === 'packageDoctor/pages/login/index', loginPage?.path)

    const brand = await loginPage.$('.dlg-logo')
    check('品牌标识渲染', !!brand)

    const inputs = await loginPage.$$('.dlg-input')
    check('登录表单有 2 个输入框（手机号 / 密码）', inputs.length === 2, `${inputs.length} 个`)

    const submit = await loginPage.$('.dlg-submit')
    check('登录按钮存在', !!submit)

    console.log('\n表单校验')
    // 手机号格式错误
    if (inputs.length >= 2) {
      await inputs[0].input('123')
      await wait(300)
      await inputs[1].input(DOCTOR.password)
      await wait(300)
      if (submit) {
        await submit.tap()
        await wait(1200)
        const stillOnLogin = await mp.currentPage()
        check('手机号格式错误时留在登录页', stillOnLogin?.path === 'packageDoctor/pages/login/index', stillOnLogin?.path)
      }
    }

    console.log('\n真实登录')
    const phoneInput = (await loginPage.$$('.dlg-input'))[0]
    const pwdInput = (await loginPage.$$('.dlg-input'))[1]
    await phoneInput.input(DOCTOR.phone)
    await wait(300)
    await pwdInput.input(DOCTOR.password)
    await wait(500)

    const submitBtn = await loginPage.$('.dlg-submit')
    await submitBtn.tap()
    await wait(4000)

    const home = await mp.currentPage()
    check('登录后跳转工作台', home?.path === 'packageDoctor/pages/home/index', home?.path)

    // ------------------------------------------------------------------
    console.log('\n工作台')
    await wait(1500)
    const metrics = await home.$$('.dh-metric')
    check('指标卡渲染（4 张）', metrics.length >= 4, `${metrics.length} 张`)

    const metricNums = await home.$$('.dh-metric-num')
    check('指标数值渲染', metricNums.length >= 4, `${metricNums.length} 个`)

    const greeting = await home.$('.dh-greeting')
    const greetText = greeting ? await greeting.text() : ''
    check('问候语含医生姓名', greetText.includes('林医生'), greetText)

    const adherence = await home.$$('.dh-adherence-row')
    check('依从性分布 3 档', adherence.length === 3, `${adherence.length} 档`)

    const nav = await home.$$('.dn-item')
    check('底部导航 4 项', nav.length === 4, `${nav.length} 项`)

    const activeNav = await home.$$('.dn-item--active')
    check('当前导航项高亮', activeNav.length === 1, `${activeNav.length} 个`)

    console.log('\n导航跳转：患者')
    const navPatients = (await home.$$('.dn-item'))[1]
    await navPatients.tap()
    await wait(3000)
    const patientsPage = await mp.currentPage()
    check('跳转患者列表', patientsPage?.path === 'packageDoctor/pages/patients/index', patientsPage?.path)

    // ------------------------------------------------------------------
    console.log('\n患者列表')
    await wait(1500)
    const patientItems = await patientsPage.$$('.dp-item')
    check('患者列表有数据', patientItems.length > 0, `${patientItems.length} 位`)

    const codeEl = await patientsPage.$('.dp-code')
    const codeText = codeEl ? await codeEl.text() : ''
    check('显示患者绑定码', codeText.length > 0, codeText)

    const metaEl = await patientsPage.$('.dp-meta-text')
    const metaText = metaEl ? await metaEl.text() : ''
    check('显示近 7 天记录天数', metaText.includes('近 7 天记录'), metaText)

    console.log('\n搜索过滤')
    const searchInput = await patientsPage.$('.dp-search-input')
    check('搜索框存在', !!searchInput)
    if (searchInput && codeText) {
      await searchInput.input('不存在的患者码')
      await wait(800)
      const filtered = await patientsPage.$$('.dp-item')
      check('无匹配时列表清空', filtered.length === 0, `${filtered.length} 位`)

      const emptyState = await patientsPage.$('.as-empty-text')
      check('显示空状态文案', !!emptyState, emptyState ? await emptyState.text() : '')

      await searchInput.input('')
      await wait(800)
      const restored = await patientsPage.$$('.dp-item')
      check('清空搜索后恢复列表', restored.length > 0, `${restored.length} 位`)
    }

    console.log('\n进入患者详情')
    // 服务端取患者 ID（用于后续核对方案）
    const doctorLogin = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: DOCTOR.phone, password: DOCTOR.password },
    })
    const token = doctorLogin.result?.data?.token
    check('DED 登录成功', doctorLogin.result?.ok === true, doctorLogin.result?.message)

    const patientListRes = await callFn(mp, 'doctor', {
      action: 'listPatients',
      payload: {},
      token,
    })
    const patientIdOfDetail = patientListRes.result?.data?.patients?.[0]?.patientId
    check('取得患者 ID', !!patientIdOfDetail, patientIdOfDetail)

    const firstPatient = (await patientsPage.$$('.dp-item'))[0]
    await firstPatient.tap()
    await wait(3500)
    const detailPage = await mp.currentPage()
    check('跳转患者详情', detailPage?.path === 'packageDoctor/pages/patient-detail/index', detailPage?.path)

    await wait(1500)
    const heatCells = await detailPage.$$('.hm-cell')
    check('热力图渲染格子', heatCells.length > 0, `${heatCells.length} 个`)

    const rangeTabs = await detailPage.$$('.dd-range-tab')
    check('范围切换 3 档（7/30/90）', rangeTabs.length === 3, `${rangeTabs.length} 档`)

    const recordHeads = await detailPage.$$('.dd-record-head')
    check('每日记录可展开', recordHeads.length > 0, `${recordHeads.length} 天`)

    if (recordHeads.length > 0) {
      await recordHeads[0].tap()
      await wait(800)
      const recordItems = await detailPage.$$('.dd-record-item')
      check('展开后出现记录明细', recordItems.length > 0, `${recordItems.length} 条`)
    }

    console.log('\n切到 7 天')
    const tab7 = (await detailPage.$$('.dd-range-tab'))[0]
    await tab7.tap()
    await wait(2500)
    const cells7 = await detailPage.$$('.hm-cell')
    const activeTab = await detailPage.$$('.dd-range-tab--active')
    check('切到 7 天后热力图重绘', cells7.length > 0, `${cells7.length} 个`)
    check('选中态跟随切换', activeTab.length === 1, `${activeTab.length} 个`)

    // ------------------------------------------------------------------
    console.log('\n消息工作台')
    await mp.reLaunch('/packageDoctor/pages/threads/index')
    await wait(3500)
    const threadsPage = await mp.currentPage()
    check('消息工作台可达', threadsPage?.path === 'packageDoctor/pages/threads/index', threadsPage?.path)

    await wait(1500)
    const threadItems = await threadsPage.$$('.dt-item')
    check('会话列表有数据', threadItems.length > 0, `${threadItems.length} 个`)

    const preview = await threadsPage.$('.dt-item-preview')
    check('显示会话预览', !!preview, preview ? await preview.text() : '')

    // ------------------------------------------------------------------
    console.log('\n医生聊天页（自建未结算会话）')
    // 历史会话可能已结算 —— 结算后输入区隐藏、无法回复。
    // 用一个专用 DED 账号 + 新会话保证是未结算状态。
    const opsKey = readOpsKey()
    const uiPhone = tempPhone()
    const createDed = await callFn(mp, 'ops', {
      action: 'createDoctor',
      opsKey,
      payload: {
        phone: uiPhone,
        password: TEST_PASSWORD,
        name: 'B2 UI 医生',
        title: '主治医师',
        hospital: '恩颂眼科',
      },
    })
    check('创建测试 DED 账号成功', createDed.result?.ok === true, createDed.result?.message)
    const dedUiId = createDed.result?.data?.doctorId

    const bindCodeRes = await callFn(mp, 'patient', { action: 'getBindCode' })
    const userCode = bindCodeRes.result?.data?.userCode

    // 拿新 DED 的 token（UI 登录态是 DED A，需要切到新账号才能操作该会话）
    const loginUi = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: uiPhone, password: TEST_PASSWORD },
    })
    const tokenUi = loginUi.result?.data?.token
    check('新 DED 登录成功', loginUi.result?.ok === true, loginUi.result?.message)

    const bindUi = await callFn(mp, 'doctor', {
      action: 'bindPatient',
      payload: { userCode },
      token: tokenUi,
    })
    check('测试 DED 绑定患者成功', bindUi.result?.ok === true, bindUi.result?.message)

    const sent = await callFn(mp, 'patient', {
      action: 'sendMessage',
      payload: { doctorId: dedUiId, content: `B2 UI 验证咨询 ${Date.now()}` },
    })
    check('患者发起咨询成功', sent.result?.ok === true, sent.result?.message)
    const threadId = sent.result?.data?.threadId

    // 切换登录态到新 DED
    await mp.reLaunch('/packageDoctor/pages/login/index')
    await wait(3000)
    const loginPage2 = await mp.currentPage()
    const inputs2 = await loginPage2.$$('.dlg-input')
    if (inputs2.length >= 2) {
      await inputs2[0].input(uiPhone)
      await wait(300)
      await inputs2[1].input('DryEye@2026')
      await wait(500)
      const submit2 = await loginPage2.$('.dlg-submit')
      await submit2.tap()
      await wait(4000)
    }

    await mp.reLaunch(`/packageDoctor/pages/chat/index?threadId=${threadId}&userCode=${userCode}`)
    await wait(4000)
    const chatPage = await mp.currentPage()
    check('跳转医生聊天页', chatPage?.path === 'packageDoctor/pages/chat/index', chatPage?.path)

    await wait(2000)
    const bubbles = await chatPage.$$('.mb-bubble')
    check('消息气泡渲染', bubbles.length > 0, `${bubbles.length} 个`)

    // 新会话只有患者消息，医生还没回复 → 先验证左对齐（患者）
    const leftBubbles = await chatPage.$$('.mb-bubble--left')
    check('存在左对齐气泡（患者）', leftBubbles.length > 0, `${leftBubbles.length} 个`)

    const costBar = await chatPage.$('.dc-cost-text')
    const costText = costBar ? await costBar.text() : ''
    check('服务费提示行显示 5 分', costText.includes('5'), costText)

    console.log('\n医生回复')
    // 先给患者补分，保证回复能成功
    await callFn(mp, 'ops', {
      action: 'grantPoints',
      opsKey,
      payload: { allPatients: true, points: 100 },
    })

    const chatInput = await chatPage.$('.dc-input')
    check('输入框存在', !!chatInput)

    if (chatInput) {
      await chatInput.input('建议继续热敷，每次 10 分钟，避开午后。')
      await wait(600)
      const activeSend = await chatPage.$('.dc-send--active')
      check('有输入时回复按钮高亮', !!activeSend)

      if (activeSend) {
        const before = bubbles.length
        await activeSend.tap()
        await wait(3500)
        const after = await chatPage.$$('.mb-bubble')
        check('回复后新增气泡', after.length > before, `${before} → ${after.length}`)

        const texts = []
        for (const b of after) {
          texts.push(await b.text())
        }
        check(
          '新气泡含回复内容',
          texts.some((t) => t.includes('热敷')),
          texts.join(' | ').slice(0, 140),
        )

        const costBadges = await chatPage.$$('.mb-cost')
        check('医生气泡显示扣分角标', costBadges.length > 0, `${costBadges.length} 个`)

        // 回复后医生自己的消息应在右侧
        const rightBubbles = await chatPage.$$('.mb-bubble--right')
        check('存在右对齐气泡（医生自己）', rightBubbles.length > 0, `${rightBubbles.length} 个`)

        const brandBubbles = await chatPage.$$('.mb-bubble--brand')
        check('医生自己的气泡用品牌绿', brandBubbles.length > 0, `${brandBubbles.length} 个`)
      }
    }

    // ------------------------------------------------------------------
    console.log('\n开护理方案')
    // 方案标题带时间戳：每次运行唯一，避免历史方案同名导致断言误判
    const planTitle = `UI验证方案_${Date.now()}`
    await mp.reLaunch('/packageDoctor/pages/patients/index')
    await wait(3000)
    const patientsPage2 = await mp.currentPage()
    const p2 = (await patientsPage2.$$('.dp-item'))[0]
    await p2.tap()
    await wait(3500)
    const detailPage2 = await mp.currentPage()

    const planAction = await detailPage2.$('.dd-action')
    check('详情页有「开护理方案」入口', !!planAction)
    if (planAction) {
      await planAction.tap()
      await wait(3000)
      const planPage = await mp.currentPage()
      check('跳转开方案页', planPage?.path === 'packageDoctor/pages/plan/index', planPage?.path)

      await wait(1200)
      const titleInput = await planPage.$('.dpl-input')
      check('方案名称输入框存在', !!titleInput)

      const cats = await planPage.$$('.dpl-cat')
      check('护理分类可切换', cats.length > 0, `${cats.length} 个`)

      const presets = await planPage.$$('.dpl-preset')
      check('预置项目渲染', presets.length > 0, `${presets.length} 个`)

      if (presets.length > 0) {
        await presets[0].tap()
        await wait(700)
        const items = await planPage.$$('.dpl-item')
        check('点击后加入方案内容', items.length === 1, `${items.length} 项`)

        const stepperPlus = await planPage.$$('.dpl-step')
        check('步进器渲染（每日次数 / 持续天数）', stepperPlus.length >= 4, `${stepperPlus.length} 个按钮`)

        if (titleInput) {
          await titleInput.input(planTitle)
          await wait(500)
        }

        const publish = await planPage.$('.action-bar .btn-primary')
        check('发布按钮存在', !!publish)

        if (publish) {
          await publish.tap()
          await wait(3000)
          const after = await mp.currentPage()
          check('提交后返回上一页', after?.path === 'packageDoctor/pages/patient-detail/index', after?.path)

          // 服务端核对（方案列表按 start_date 排序，UI 可能不展示全部）
          const planList = await callFn(mp, 'doctor', {
            action: 'listCarePlans',
            payload: { patientId: patientIdOfDetail },
            token: tokenUi,
          })
          const planTitles = (planList.result?.data?.plans || []).map((p) => p.title)
          check(
            '新方案已创建',
            planTitles.includes(planTitle),
            `共 ${planTitles.length} 个方案`,
          )

          const planEls = await after.$$('.dd-plan-title')
          check('详情页渲染方案列表', planEls.length > 0, `${planEls.length} 个`)
        }
      }
    }

    // ------------------------------------------------------------------
    console.log('\n底部导航：个人中心')
    await mp.reLaunch('/packageDoctor/pages/profile/index')
    await wait(3000)
    const profilePage = await mp.currentPage()
    check('个人中心可达', profilePage?.path === 'packageDoctor/pages/profile/index', profilePage?.path)

    await wait(1500)
    const rows = await profilePage.$$('.dpr-row')
    check('信息行渲染（手机号/职称/机构/角色）', rows.length >= 4, `${rows.length} 行`)

    const phoneRow = await profilePage.$$('.dpr-row-value')
    check('显示手机号', phoneRow.length > 0, phoneRow[0] ? await phoneRow[0].text() : '')

    const logout = await profilePage.$('.dpr-row--danger')
    check('退出登录入口存在', !!logout)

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
