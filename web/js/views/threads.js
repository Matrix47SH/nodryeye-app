import { api, el, clear, showError, formatDate, formatRelative, getProfile } from '/lib/api.js'

/**
 * 会话视图（医生 / 终端）
 *
 * 两个视图分工明确：
 *   - renderThreads      列表视图：条目式（患者 / 终端名 + 最后消息 + 时间 + 未读角标）
 *   - renderThreadDetail 对话框视图：消息气泡流 + 底部输入框 + 发送按钮
 *
 * 需求原文：「医生现在与所有患者对话，应该是条目。而与某一个患者的对话应该是对话框」
 * —— 列表是「待处理清单」，对话框是「一对一沟通」，两者不该复用同一套组件。
 */

/* ------------------------------------------------------------------ */
/* 列表视图                                                            */
/* ------------------------------------------------------------------ */

export async function renderThreads(container, params) {
  // 带 threadId → 打开会话详情
  if (params.id) {
    await renderThreadDetail(container, params.id)
    return
  }

  clear(container)
  container.appendChild(el('div', 'loading', '加载中…'))

  let res
  try {
    res = await api.threads()
  } catch (err) {
    showError(container, `加载失败：${err.message}`)
    return
  }

  const threads = res.threads || []

  clear(container)
  container.appendChild(buildHead(threads.length))

  const section = el('section', 'section')
  const list = el('div', 'list')

  if (threads.length === 0) {
    const empty = el('div', 'empty')
    empty.appendChild(el('div', 'empty-icon', '✉'))
    empty.appendChild(el('span', 'empty-text', '还没有咨询'))
    empty.appendChild(el('span', 'empty-hint', '患者发起咨询后会出现在这里'))
    section.appendChild(empty)
    container.appendChild(section)
    return
  }

  threads.forEach((t) => {
    const item = el('div', 'list-item')
    item.addEventListener('click', () => {
      location.hash = `#/threads/${t.id}`
    })

    const counterpartyName = t.counterpartyName || t.nickname || t.userCode || '患者'
    item.appendChild(el('span', 'list-avatar', counterpartyName.slice(0, 1)))

    const main = el('div', 'list-main')
    const title = el('div', 'list-title')
    title.appendChild(document.createTextNode(counterpartyName))
    if (t.userCode) {
      title.appendChild(el('span', 'tag tag--neutral', t.userCode))
    }
    // 会话类型标签：终端型 / 经销商型会话与医生型会话区分显示
    if (t.threadType === 'terminal') {
      title.appendChild(el('span', 'tag tag--accent', '终端会话'))
    }
    if (t.threadType === 'distributor') {
      title.appendChild(el('span', 'tag tag--accent', '沟通会话'))
    }

    if (t.unread > 0) {
      title.appendChild(el('span', 'tag tag--danger', `${t.unread} 条未读`))
    }
    if (t.settlementStatus === 'awaiting_patient') {
      title.appendChild(el('span', 'tag tag--accent', `待确认 ${t.pendingAmount} 分`))
    }
    if (t.resolved) {
      title.appendChild(el('span', 'tag tag--neutral', '已结算'))
    }

    main.appendChild(title)
    main.appendChild(el('span', 'list-preview', t.lastPreview || '—'))
    item.appendChild(main)

    const meta = el('div', 'list-meta')
    meta.appendChild(el('span', 'list-time', formatRelative(t.lastMessageAt)))
    item.appendChild(meta)

    list.appendChild(item)
  })

  section.appendChild(list)
  container.appendChild(section)
}

/* ------------------------------------------------------------------ */
/* 对话框视图                                                          */
/* ------------------------------------------------------------------ */

/** 服务方角色 → 展示名 */
const ROLE_LABELS = {
  patient: '患者',
  doctor: '医生',
  terminal: '终端',
  distributor: '服务运营',
  agent: '助手',
}

/** 消息发送方是否是自己（自己右侧，对方左侧） */
function isOwnMessage(m, myRole) {
  if (m.fromRole === 'agent') return false
  if (m.fromRole === 'patient') return false
  return m.fromRole === myRole
}

/**
 * 当前登录人在会话中的角色
 *
 * 后端返回 myRole（参与方里的 staff role）；
 * 拿不到时回落到本地缓存的 profile.role。
 */
function currentRole(res) {
  if (res && res.myRole) return res.myRole
  const role = (getProfile() || {}).role
  if (role === 'terminal' || role === 'distributor') return role
  return 'doctor'
}

async function renderThreadDetail(container, threadId) {
  let res
  try {
    res = await api.messages(threadId)
  } catch (err) {
    showError(container, `加载失败：${err.message}`)
    return
  }

  res.myRole = currentRole(res)

  clear(container)
  container.appendChild(buildDetailHead(res, threadId))

  const chat = el('div', 'chat')

  /* --- 消息区（可滚动） --- */
  const scroll = el('div', 'chat-messages')
  const messages = res.messages || []
  if (messages.length === 0) {
    const empty = el('div', 'empty')
    empty.appendChild(el('span', 'empty-text', '还没有消息'))
    empty.appendChild(el('span', 'empty-hint', '发送第一条消息开始沟通'))
    scroll.appendChild(empty)
  } else {
    messages.forEach((m) => scroll.appendChild(buildBubble(m, res)))
  }
  chat.appendChild(scroll)

  /* --- 底部输入栏 --- */
  chat.appendChild(buildComposer(threadId, res))

  /* --- 双栏布局：左消息流 + 右患者数据摘要（需求 12） --- */
  const layout = el('div', 'chat-layout')
  layout.appendChild(chat)

  if (res.patientId) {
    const summary = el('aside', 'chat-summary')
    summary.appendChild(el('div', 'loading', '患者数据加载中'))
    layout.appendChild(summary)
    loadChatSummary(summary, res)
  }

  container.appendChild(layout)

  // 滚到底部看最新一条
  scroll.scrollTop = scroll.scrollHeight
}

/* ------------------------------------------------------------------ */
/* 对话框旁的患者数据摘要（需求 12）                                    */
/* ------------------------------------------------------------------ */

/** 症状 / 干预分类标签（与患者档案一致） */
const SUMMARY_SYMPTOM_LABELS = {
  dry: '干', gritty: '涩', foreign: '异物感', itchy: '痒',
  burning: '灼烧', stinging: '刺痛', pain: '疼痛', red: '红', swollen: '肿',
}

const SUMMARY_CATEGORY_LABELS = {
  drug: '用药', device: '设备', home: '居家', self: '自我管理',
}

/** 今天日期串 YYYY-MM-DD（本地时区） */
function todayDateStr() {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/**
 * 今日症状 / 当前干预
 *
 * 兼容两种返回结构：mock 的 symptoms/interventions 按日期映射；
 * live 的 records 按日期映射且症状/干预已是格式化字符串。
 */
function todayLogOf(detail, dateKey) {
  const symptoms = []
  const interventions = []

  const mockSym = (detail.symptoms || {})[dateKey] || []
  mockSym.forEach((s) => {
    symptoms.push(`${SUMMARY_SYMPTOM_LABELS[s.code] || s.code} ${s.severity}`)
  })
  const mockInt = (detail.interventions || {})[dateKey] || []
  mockInt.forEach((i) => {
    interventions.push(i.item_name || SUMMARY_CATEGORY_LABELS[i.category] || i.category || '干预')
  })

  if (symptoms.length === 0 && interventions.length === 0 && detail.records && !Array.isArray(detail.records)) {
    ;(detail.records[dateKey] || []).forEach((r) => {
      if (r.symptoms) symptoms.push(r.symptoms)
      if (r.interventions) interventions.push(r.interventions)
    })
  }

  return { symptoms, interventions }
}

function summaryItem(label, value) {
  const item = el('div', 'chat-summary-item')
  item.appendChild(el('span', 'chat-summary-label', label))
  item.appendChild(el('span', 'chat-summary-value', value))
  return item
}

/** 加载并渲染患者数据摘要（失败不阻塞对话框） */
async function loadChatSummary(host, res) {
  const patientId = res.patientId

  let detail
  try {
    detail = await api.patientDetail(patientId, 30)
  } catch (err) {
    clear(host)
    host.appendChild(el('div', 'chat-summary-title', res.nickname || res.userCode || '患者'))
    host.appendChild(el('div', 'notice', `患者数据暂不可用：${err.message}`))
    return
  }

  clear(host)

  const head = el('div', 'chat-summary-head')
  head.appendChild(el('span', 'chat-summary-title', detail.nickname || res.nickname || '患者'))
  const code = detail.userCode || res.userCode
  if (code) head.appendChild(el('span', 'tag tag--neutral', code))
  host.appendChild(head)

  const streak = detail.checkinStreak ?? (detail.stats && detail.stats.streak) ?? 0
  host.appendChild(summaryItem('连续打卡', `${streak} 天`))

  const { symptoms, interventions } = todayLogOf(detail, todayDateStr())
  host.appendChild(summaryItem('今日症状', symptoms.length > 0 ? symptoms.join('、') : '今日暂无症状记录'))
  host.appendChild(summaryItem('当前干预', interventions.length > 0 ? interventions.join('、') : '今日无干预记录'))

  const usages = detail.productUsage || []
  host.appendChild(
    summaryItem(
      '产品使用',
      usages.length > 0
        ? usages.slice(0, 3).map((u) => `${u.productName || '产品'}${u.brand ? `·${u.brand}` : ''}`).join('、')
        : '暂无产品使用记录'
    )
  )

  // 待复购提醒：逾期 / 临期
  const due = usages.filter((u) => u.repurchaseStatus === 'overdue' || u.repurchaseStatus === 'due')
  if (due.length > 0) {
    due.slice(0, 3).forEach((u) => {
      const when = u.repurchaseStatus === 'overdue' ? '已逾期' : '临期'
      host.appendChild(
        summaryItem('待复购', `${u.productName || '产品'} 预计 ${formatDate(u.nextPurchaseDate) || '—'}（${when}）`)
      )
    })
  } else {
    host.appendChild(summaryItem('待复购', '暂无待复购提醒'))
  }

  const link = el('button', 'btn btn--ghost btn--block', '查看完整档案')
  link.addEventListener('click', () => {
    location.hash = `#/patients/${patientId}`
  })
  host.appendChild(link)
}

/**
 * 消息气泡
 *
 * 自己发的在右、对方发的在左，助手居中。
 */
function buildBubble(m, res) {
  const row = el('div', 'chat-row')
  const own = isOwnMessage(m, res.myRole || 'doctor')

  if (m.fromRole === 'agent') {
    row.classList.add('chat-row--center')
    const bubble = el('div', 'bubble bubble--agent')
    bubble.appendChild(el('span', 'bubble-role', '助手'))
    bubble.appendChild(el('span', 'bubble-text', m.content))
    row.appendChild(bubble)
    return row
  }

  row.classList.add(own ? 'chat-row--mine' : 'chat-row--other')

  const bubble = el('div', `bubble ${own ? 'bubble--mine' : 'bubble--other'}`)
  bubble.appendChild(el('span', 'bubble-role', ROLE_LABELS[m.fromRole] || m.fromRole))
  bubble.appendChild(el('span', 'bubble-text', m.content))
  if (m.costPoints > 0) {
    bubble.appendChild(el('span', 'bubble-cost', `${m.costPoints} 分`))
  }
  bubble.appendChild(el('span', 'bubble-time', formatRelative(m.createdAt)))

  row.appendChild(bubble)
  return row
}

/**
 * 底部输入栏（输入框 + 发送按钮）
 */
function buildComposer(threadId, res) {
  const composer = el('div', 'composer')

  const input = el('textarea', 'composer-input')
  input.placeholder = '输入回复内容...'
  input.maxLength = 500
  input.rows = 1
  input.setAttribute('aria-label', '回复内容')

  const send = el('button', 'btn btn--primary composer-send', '发送')
  send.disabled = true

  const notice = el('div', 'notice notice--danger composer-notice')
  notice.hidden = true

  const toggle = () => {
    send.disabled = input.value.trim().length === 0
  }
  input.addEventListener('input', toggle)

  /** 回车发送（Shift+Enter 换行） */
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      doSend()
    }
  })

  async function doSend() {
    const content = input.value.trim()
    if (!content) return

    send.disabled = true
    notice.hidden = true
    try {
      const result = await api.replyMessage(threadId, content)
      input.value = ''
      toggle()

      // 本地先插入一条，服务端数据由后续刷新校准
      const scroll = composer.parentElement && composer.parentElement.querySelector('.chat-messages')
      if (scroll) {
        const localMsg = {
          id: `local_${Date.now()}`,
          fromRole: result.fromRole || 'doctor',
          content,
          costPoints: result.costPoints || 0,
          createdAt: Date.now(),
        }
        const emptyEl = scroll.querySelector('.empty')
        if (emptyEl) emptyEl.remove()
        scroll.appendChild(buildBubble(localMsg, res))
        scroll.scrollTop = scroll.scrollHeight
      }
    } catch (err) {
      notice.textContent = `发送失败：${err.message}`
      notice.hidden = false
      toggle()
    }
  }

  send.addEventListener('click', doSend)

  const inputWrap = el('div', 'composer-input-wrap')
  inputWrap.appendChild(input)
  inputWrap.appendChild(send)

  composer.appendChild(notice)
  composer.appendChild(inputWrap)

  // 已结算的会话不可再回复
  if (res.resolved) {
    input.disabled = true
    input.placeholder = '该咨询已结算，无法继续回复'
    const tip = el('div', 'composer-tip', '该咨询已结算')
    composer.appendChild(tip)
  }

  return composer
}

/* ------------------------------------------------------------------ */
/* 头部                                                                */
/* ------------------------------------------------------------------ */

function buildHead(count) {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'CONVERSATIONS · 咨询消息'))
  head.appendChild(el('h1', 't-title page-title', `共 ${count} 条会话`))
  head.appendChild(
    el('p', 't-sub page-sub', '待处理咨询置顶，回复与结算在同一处完成')
  )
  return head
}

function buildDetailHead(res, threadId) {
  const head = el('header', 'page-head')

  const back = el('button', 'btn btn--ghost', '← 返回会话列表')
  back.style.marginBottom = 'var(--s-4)'
  back.addEventListener('click', () => {
    location.hash = '#/threads'
  })
  head.appendChild(back)

  head.appendChild(el('span', 't-eyebrow', 'CONVERSATION · 会话'))

  const pending = res.pendingAmount || 0
  const statusText = res.resolved
    ? '咨询已结算'
    : pending > 0
      ? `待结算 ${pending} 分 · 患者确认后划拨`
      : '咨询进行中'

  const counterpartyName = res.counterpartyName || res.nickname || res.userCode || '患者'
  head.appendChild(el('h1', 't-title page-title', counterpartyName))
  head.appendChild(el('p', 't-sub page-sub', statusText))
  return head
}
