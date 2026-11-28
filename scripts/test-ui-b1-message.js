#!/usr/bin/env node
/**
 * B1 消息 UI 验证
 *
 * 覆盖：
 *   1. 首页铃铛存在 + 未读红点
 *   2. 点铃铛 → 会话列表
 *   3. 会话列表显示 DED 名称 + 预览
 *   4. 进聊天页 → 气泡渲染 + 积分提示行
 *   5. 输入并发送 → 新气泡出现
 */
const automator = require('miniprogram-automator')
const path = require('path')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

// 测试凭据：仅供测试云环境使用，可用环境变量覆盖（非生产密钥）
const TEST_PASSWORD = process.env.DRYEYE_TEST_PASSWORD || 'DryEye@2026'


/** 已知测试医生账号 */
const KNOWN_DOCTORS = [
  { phone: '13900000001', password: TEST_PASSWORD },
  { phone: '13900000003', password: TEST_PASSWORD },
  { phone: '13900000004', password: TEST_PASSWORD },
  { phone: '13900000006', password: TEST_PASSWORD },
  { phone: '13900000007', password: TEST_PASSWORD },
]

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

/**
 * 模拟 DED 回复，造一条未读
 *
 * 端到端测试里的 readThread 会清零未读，
 * UI 测试要验证红点必须先造一条未读。
 *
 * 必须在当前 automator 实例里调云函数 —— 子进程再启动开发者工具会冲突。
 */
async function simulateDoctorReply(mp) {
  const threads = await callFn(mp, 'patient', { action: 'listThreads' })
  const list = threads.result?.data?.threads || []
  if (list.length === 0) {
    console.error('  · 患者没有会话，无法造未读')
    return false
  }

  const openThreads = list.filter((t) => !t.resolved && t.settlementStatus !== 'settled')
  const candidates = openThreads.length > 0 ? openThreads : list

  for (const target of candidates) {
    for (const doc of KNOWN_DOCTORS) {
      const login = await callFn(mp, 'doctor', {
        action: 'login',
        payload: { phone: doc.phone, password: doc.password },
      })
      if (!login.result?.ok) continue

      const reply = await callFn(mp, 'doctor', {
        action: 'replyMessage',
        payload: { threadId: target.id, content: 'UI 测试用 DED 回复' },
        token: login.result.data.token,
      })
      if (reply.result?.ok) {
        console.log(`  · DED（${doc.phone}）已回复会话 ${target.id}`)
        return true
      }
    }
  }

  console.error('  · 所有会话都无法回复')
  return false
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
    console.log('\n首页铃铛')
    // 先造一条未读（端到端测试已把未读清零）
    await simulateDoctorReply(mp)

    await mp.reLaunch('/pages/index/index')
    await new Promise((r) => setTimeout(r, 3000))
    const idx = await mp.currentPage()

    const bell = await idx.$('.idx-bell')
    check('铃铛入口存在', !!bell)

    const badge = await idx.$('.idx-bell-badge')
    check('有未读时显示红点', !!badge)
    if (badge) {
      const badgeText = await badge.text()
      check('红点数字为正', /^\d+$/.test(badgeText) && Number(badgeText) > 0, badgeText)
    }

    console.log('\n会话列表')
    if (bell) {
      await bell.tap()
      await new Promise((r) => setTimeout(r, 2500))
    }
    const msgPage = await mp.currentPage()
    check('跳转到会话列表', msgPage?.path === 'pages/message/index', msgPage?.path)

    const items = await msgPage.$$('.msg-item')
    check('会话列表有会话', items.length > 0, `${items.length} 个`)

    if (items.length > 0) {
      const name = await msgPage.$('.msg-item-name')
      const nameText = name ? await name.text() : ''
      check('显示 DED 名称', nameText.length > 0, nameText)

      const preview = await msgPage.$('.msg-item-preview')
      const previewText = preview ? await preview.text() : ''
      check('显示消息预览', previewText.length > 0, previewText)

      const avatar = await msgPage.$('.msg-avatar-text')
      const avatarText = avatar ? await avatar.text() : ''
      check('显示头像首字', avatarText.length > 0, avatarText)
    }

    console.log('\n聊天页')
    if (items.length > 0) {
      await items[0].tap()
      await new Promise((r) => setTimeout(r, 2500))
      const chat = await mp.currentPage()
      check('跳转到聊天页', chat?.path === 'pages/chat/index', chat?.path)

      const head = await chat.$('.chat-head-name')
      check('顶部显示对方名称', !!head, head ? await head.text() : '')

      const bubbles = await chat.$$('.mb-bubble')
      check('消息气泡渲染', bubbles.length > 0, `${bubbles.length} 个`)

      const rightBubbles = await chat.$$('.mb-bubble--right')
      check('患者消息右对齐', rightBubbles.length > 0, `${rightBubbles.length} 个`)

      const costBar = await chat.$('.chat-cost-text')
      const costText = costBar ? await costBar.text() : ''
      // 有待结算金额时提示的是待结算，否则是发送消耗
      check(
        '积分提示行显示消耗或待结算',
        /消耗\s*10|待结算/.test(costText),
        costText,
      )

      const input = await chat.$('.chat-input')
      check('输入框存在', !!input)

      const sendBtn = await chat.$('.chat-send')
      check('发送按钮存在', !!sendBtn)

      console.log('\n发送消息')
      const before = bubbles.length
      if (input) {
        await input.tap()
        await new Promise((r) => setTimeout(r, 300))
      }
      await mp.evaluate(() => {
        // 直接改值并触发 input 事件，模拟真实输入
      })
      const inputEl = await chat.$('.chat-input')
      if (inputEl) {
        await inputEl.input('UI 测试消息内容')
        await new Promise((r) => setTimeout(r, 500))
      }
      const activeSend = await chat.$('.chat-send--active')
      check('有输入时发送按钮高亮', !!activeSend)

      if (activeSend) {
        await activeSend.tap()
        await new Promise((r) => setTimeout(r, 3000))
        const after = await chat.$$('.mb-bubble')
        check('发送后新增气泡', after.length > before, `${before} → ${after.length}`)

        const texts = []
        for (const b of after) {
          const t = await b.text()
          texts.push(t)
        }
        check('新气泡含输入内容', texts.some((t) => t.includes('UI 测试消息')), texts.join(' | ').slice(0, 120))
      }
    }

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
