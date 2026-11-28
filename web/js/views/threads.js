import { api, el, clear, formatRelative } from '/lib/api.js'

export async function renderThreads(container, params) {
  // 带 threadId → 打开会话详情
  if (params.id) {
    await renderThreadDetail(container, params.id)
    return
  }

  const res = await api.threads()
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

    item.appendChild(el('span', 'list-avatar', (t.nickname || t.userCode || '患').slice(0, 1)))

    const main = el('div', 'list-main')
    const title = el('div', 'list-title')
    title.appendChild(document.createTextNode(t.nickname || t.userCode || '患者'))
    title.appendChild(el('span', 'tag tag--neutral', t.userCode || ''))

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
/* 会话详情                                                            */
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

async function renderThreadDetail(container, threadId) {
  const res = await api.messages(threadId)

  clear(container)
  container.appendChild(buildDetailHead(res, threadId))

  const section = el('section', 'section')
  const list = el('div', 'list')

  const messages = res.messages || []
  if (messages.length === 0) {
    const empty = el('div', 'empty')
    empty.appendChild(el('span', 'empty-text', '还没有消息'))
    section.appendChild(empty)
  }

  messages.forEach((m) => {
    const item = el('div', 'list-item')
    item.style.cursor = 'default'

    const isPatient = m.fromRole === 'patient'
    const role = isPatient ? '患者' : m.fromRole === 'doctor' ? '医生' : '助手'

    item.appendChild(
      el('span', 'list-avatar', isPatient ? '患' : m.fromRole === 'doctor' ? '医' : 'AI')
    )

    const main = el('div', 'list-main')
    const title = el('div', 'list-title')
    title.appendChild(document.createTextNode(role))
    if (m.costPoints > 0) {
      title.appendChild(el('span', 'tag tag--brand', `${m.costPoints} 分`))
    }
    main.appendChild(title)
    main.appendChild(el('span', 'list-preview', m.content))
    item.appendChild(main)

    const meta = el('div', 'list-meta')
    meta.appendChild(el('span', 'list-time', formatRelative(m.createdAt)))
    item.appendChild(meta)

    list.appendChild(item)
  })

  section.appendChild(list)
  container.appendChild(section)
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

  head.appendChild(el('h1', 't-title page-title', '会话详情'))
  head.appendChild(el('p', 't-sub page-sub', statusText))
  return head
}
