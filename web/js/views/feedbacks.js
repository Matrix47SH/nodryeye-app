import { api, el, clear, showError } from '/lib/api.js'

/**
 * Admin：患者反馈与需求墙
 *
 * 为什么单独一页：
 *   `feedback` 集合此前只有患者端写入、没有读取入口 —— 患者提了意见，
 *   运营在后台根本看不到；`feature_request` 的状态（候选 / 开发中 / 已上线）
 *   只能靠手改数据库。两边都是「数据黑洞」，本页把它们接上。
 *
 * 两个页签：
 *   反馈箱  患者提的建议 / 问题 / 表扬，按状态流转处理
 *   需求墙  运营创建需求 + 推进状态，患者端能看能投
 */

const FEEDBACK_STATUS = [
  { key: 'pending', label: '待处理' },
  { key: 'processing', label: '处理中' },
  { key: 'resolved', label: '已解决' },
  { key: 'closed', label: '已关闭' },
  { key: 'all', label: '全部' },
]

const FEEDBACK_TYPE = [
  { key: 'all', label: '全部类型' },
  { key: 'suggestion', label: '建议' },
  { key: 'issue', label: '问题' },
  { key: 'praise', label: '表扬' },
]

const FEATURE_STATUS = [
  { key: 'candidate', label: '候选' },
  { key: 'developing', label: '开发中' },
  { key: 'launched', label: '已上线' },
]

let currentFeedbackStatus = 'pending'
let currentFeedbackType = 'all'
let feedbackBody = null
let featureBody = null

export async function renderFeedbacks(container) {
  clear(container)
  container.appendChild(buildHead())

  const tabs = el('div', 'toolbar')
  const inboxTab = el('button', 'btn btn--brand', '反馈箱')
  const wallTab = el('button', 'btn btn--ghost', '需求墙')
  const feedbackPane = el('div')
  const featurePane = el('div')
  featurePane.hidden = true

  inboxTab.addEventListener('click', () => switchTab(true))
  wallTab.addEventListener('click', () => switchTab(false))

  tabs.appendChild(inboxTab)
  tabs.appendChild(wallTab)

  container.appendChild(tabs)
  container.appendChild(feedbackPane)
  container.appendChild(featurePane)

  feedbackBody = el('div')
  featureBody = el('div')
  feedbackPane.appendChild(buildFeedbackFilters())
  feedbackPane.appendChild(feedbackBody)
  featureBody.appendChild(buildFeatureToolbar())

  const featureList = el('div')
  featureBody.appendChild(featureList)

  function switchTab(showFeedback) {
    feedbackPane.hidden = !showFeedback
    featurePane.hidden = showFeedback
    inboxTab.className = showFeedback ? 'btn btn--brand' : 'btn btn--ghost'
    wallTab.className = showFeedback ? 'btn btn--ghost' : 'btn btn--brand'
  }

  await loadFeedbacks(feedbackBody)
  await loadFeatures(featureList)
}

/* ------------------------------------------------------------------ */
/* 头部                                                                */
/* ------------------------------------------------------------------ */

function buildHead() {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'FEEDBACK · 反馈与需求'))
  head.appendChild(el('h1', 't-title page-title', '患者反馈 · 需求墙'))
  head.appendChild(
    el(
      'p',
      't-sub page-sub',
      '患者在「反馈表单」提交的建议、问题与表扬会进入反馈箱；需求墙的状态可在此推进'
    )
  )
  return head
}

/* ------------------------------------------------------------------ */
/* 反馈箱                                                              */
/* ------------------------------------------------------------------ */

function buildFeedbackFilters() {
  const bar = el('div', 'toolbar')

  FEEDBACK_STATUS.forEach((f) => {
    const btn = el(
      'button',
      `btn btn--ghost${f.key === currentFeedbackStatus ? ' btn--brand' : ''}`,
      f.label
    )
    btn.addEventListener('click', async () => {
      currentFeedbackStatus = f.key
      bar.querySelectorAll('.btn').forEach((b) => b.classList.remove('btn--brand'))
      btn.classList.add('btn--brand')
      await reloadFeedbacks()
    })
    bar.appendChild(btn)
  })

  const typeSelect = el('select', 'field-input')
  typeSelect.style.maxWidth = '140px'
  FEEDBACK_TYPE.forEach((f) => {
    const opt = el('option', '', f.label)
    opt.value = f.key
    if (f.key === currentFeedbackType) opt.selected = true
    typeSelect.appendChild(opt)
  })
  typeSelect.addEventListener('change', async () => {
    currentFeedbackType = typeSelect.value
    await reloadFeedbacks()
  })
  bar.appendChild(typeSelect)

  return bar
}

async function reloadFeedbacks() {
  clear(feedbackBody)
  await loadFeedbacks(feedbackBody)
}

async function loadFeedbacks(body) {
  body.appendChild(el('div', 'loading', '加载中…'))

  let data
  try {
    data = await api.adminFeedbacks({
      status: currentFeedbackStatus,
      type: currentFeedbackType,
    })
  } catch (err) {
    showError(body, `加载失败：${err.message}`)
    return
  }

  clear(body)

  const list = data.feedbacks || []
  if (list.length === 0) {
    body.appendChild(el('div', 'empty', '没有匹配的反馈'))
    return
  }

  body.appendChild(el('h2', 't-section', `共 ${data.total ?? list.length} 条`))

  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>类型</th>
        <th>内容</th>
        <th>患者</th>
        <th>联系方式</th>
        <th>提交时间</th>
        <th>状态</th>
        <th>操作</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  list.forEach((f) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', typeLabel(f.type)))

    const tdContent = el('td')
    tdContent.appendChild(el('div', 'fb-content', f.content || '—'))
    tr.appendChild(tdContent)

    tr.appendChild(el('td', '', f.patientName || '—'))
    tr.appendChild(el('td', '', f.contact || '—'))
    tr.appendChild(el('td', '', timeText(f.created_at)))
    tr.appendChild(el('td', '', statusLabel(f.status)))
    tr.appendChild(buildFeedbackActions(f))
    tbody.appendChild(tr)
  })

  body.appendChild(table)
}

function typeLabel(type) {
  const hit = FEEDBACK_TYPE.find((t) => t.key === type)
  return hit && type !== 'all' ? hit.label : type
}

function statusLabel(status) {
  const hit = FEEDBACK_STATUS.find((s) => s.key === status)
  if (!hit || status === 'all') return status || '—'
  return hit.label
}

function timeText(ts) {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return '—'
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/**
 * 反馈操作：推进状态 + 写处理备注
 *
 * 只有「下一个状态」这一个推进方向 —— 反馈流程是线性的，
 * 需要回退时直接改数据库更合适，前端不做复杂流转。
 */
function buildFeedbackActions(f) {
  const td = el('td')

  const next = nextStatus(f.status)
  if (next) {
    const btn = el('button', 'btn btn--primary', statusLabel(next))
    btn.addEventListener('click', () => advance(f, next))
    td.appendChild(btn)
  } else {
    td.appendChild(el('span', 't-caption', '已归档'))
  }

  const replyBtn = el('button', 'btn btn--ghost', '备注')
  replyBtn.addEventListener('click', () => {
    const text = prompt('处理备注（仅运营可见）：', f.reply || '')
    if (text === null) return
    handleReply(f, text.trim())
  })
  td.appendChild(replyBtn)

  return td
}

function nextStatus(status) {
  const order = ['pending', 'processing', 'resolved', 'closed']
  const idx = order.indexOf(status)
  if (idx < 0 || idx === order.length - 1) return ''
  return order[idx + 1]
}

async function advance(f, status) {
  try {
    await api.updateFeedback(f.id, { status })
  } catch (err) {
    alert(`更新失败：${err.message}`)
    return
  }
  await reloadFeedbacks()
}

async function handleReply(f, reply) {
  try {
    await api.updateFeedback(f.id, { status: f.status, reply })
  } catch (err) {
    alert(`保存失败：${err.message}`)
    return
  }
  await reloadFeedbacks()
}

/* ------------------------------------------------------------------ */
/* 需求墙                                                              */
/* ------------------------------------------------------------------ */

function buildFeatureToolbar() {
  const bar = el('div', 'toolbar')
  const btn = el('button', 'btn btn--primary', '新建需求')
  btn.addEventListener('click', async () => {
    const title = prompt('需求标题：')
    if (!title || !title.trim()) return
    const desc = prompt('需求说明（选填）：', '') || ''
    try {
      await api.createFeature({ title: title.trim(), desc: desc.trim() })
    } catch (err) {
      alert(`创建失败：${err.message}`)
      return
    }
    await reloadFeatures()
  })
  bar.appendChild(btn)
  return bar
}

async function reloadFeatures() {
  const list = featureBody.querySelector('div:last-child')
  if (!list) return
  clear(list)
  await loadFeatures(list)
}

async function loadFeatures(body) {
  body.appendChild(el('div', 'loading', '加载中…'))

  let data
  try {
    data = await api.adminFeatures()
  } catch (err) {
    showError(body, `加载失败：${err.message}`)
    return
  }

  clear(body)

  const list = data.features || []
  if (list.length === 0) {
    body.appendChild(el('div', 'empty', '还没有需求，点击「新建需求」创建'))
    return
  }

  body.appendChild(el('h2', 't-section', `共 ${list.length} 条需求`))

  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>标题</th>
        <th>说明</th>
        <th>票数</th>
        <th>状态</th>
        <th>操作</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  list.forEach((f) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', f.title || '—'))
    tr.appendChild(el('td', '', f.desc || '—'))
    tr.appendChild(el('td', '', String(f.vote_count || 0)))

    const tdStatus = el('td')
    tdStatus.appendChild(featureStatusTag(f.status))
    tr.appendChild(tdStatus)

    tr.appendChild(buildFeatureActions(f))
    tbody.appendChild(tr)
  })

  body.appendChild(table)
}

function featureStatusTag(status) {
  if (status === 'launched') return el('span', 'tag tag--brand', '已上线')
  if (status === 'developing') return el('span', 'tag tag--warn', '开发中')
  return el('span', 'tag tag--neutral', '候选')
}

function buildFeatureActions(f) {
  const td = el('td')

  FEATURE_STATUS.forEach((s) => {
    if (s.key === f.status) return
    const btn = el('button', 'btn btn--ghost', s.label)
    btn.addEventListener('click', async () => {
      try {
        await api.updateFeatureStatus(f.id, s.key)
      } catch (err) {
        alert(`更新失败：${err.message}`)
        return
      }
      await reloadFeatures()
    })
    td.appendChild(btn)
  })

  if (td.childElementCount === 0) {
    td.appendChild(el('span', 't-caption', '—'))
  }

  return td
}
