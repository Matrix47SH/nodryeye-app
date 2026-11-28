import { api, el, clear, formatRelative, showError } from '/lib/api.js'

/**
 * Admin：干预项目审批
 *
 * 患者提交的自定义分类 / 项目在此审批：
 *   通过 → 项目转 global 全局生效，关联的新分类一并通过（需求 7）
 *   驳回 → 仅阻止全局生效，提交者本人仍可继续使用
 *
 * 顶部 tab 切换「待审批 / 已通过 / 已驳回」，对应 listApprovals 的 status 参数。
 */

const STATUS_TABS = [
  { key: 'pending', label: '待审批' },
  { key: 'approved', label: '已通过' },
  { key: 'rejected', label: '已驳回' },
]

let currentStatus = 'pending'

export async function renderApprovals(container) {
  clear(container)
  container.appendChild(buildHead())
  container.appendChild(buildTabs())

  const body = el('div')
  container.appendChild(body)
  await loadList(body)
}

/* ------------------------------------------------------------------ */

function buildHead() {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'APPROVALS · 项目审批'))
  head.appendChild(el('h1', 't-title page-title', '自定义分类与项目'))
  head.appendChild(
    el('p', 't-sub page-sub', '通过后该分类与项目对所有用户生效；驳回仅阻止全局生效，提交者本人仍可使用')
  )
  return head
}

function buildTabs() {
  const tabs = el('div', 'toolbar')
  STATUS_TABS.forEach((t) => {
    const btn = el('button', `btn btn--ghost${t.key === currentStatus ? ' btn--brand' : ''}`, t.label)
    btn.addEventListener('click', async () => {
      currentStatus = t.key
      const body = tabs.nextSibling
      clear(body)
      // 高亮当前 tab
      tabs.querySelectorAll('.btn').forEach((b) => b.classList.remove('btn--brand'))
      btn.classList.add('btn--brand')
      await loadList(body)
    })
    tabs.appendChild(btn)
  })
  return tabs
}

async function loadList(body) {
  body.appendChild(el('div', 'loading', '加载中…'))

  let data
  try {
    data = await api.approvals(currentStatus)
  } catch (err) {
    showError(body, `加载失败：${err.message}`)
    return
  }

  clear(body)

  const cats = data.categories || []
  const items = data.items || []

  if (cats.length === 0 && items.length === 0) {
    body.appendChild(el('div', 'empty', currentStatus === 'pending' ? '暂无待审批项' : '暂无记录'))
    return
  }

  if (items.length > 0) {
    body.appendChild(el('h2', 't-section', `自定义项目 · ${items.length}`))
    body.appendChild(buildItemTable(items))
  }

  if (cats.length > 0) {
    body.appendChild(el('h2', 't-section', `自定义分类 · ${cats.length}`))
    body.appendChild(buildCatTable(cats))
  }
}

/* ------------------------------------------------------------------ */

function statusTag(status) {
  const map = {
    pending: { text: '待审批', cls: 'tag--accent' },
    approved: { text: '已通过', cls: 'tag--brand' },
    rejected: { text: '已驳回', cls: 'tag--danger' },
  }
  const cfg = map[status] || map.pending
  return el('span', `tag ${cfg.cls}`, cfg.text)
}

function buildItemTable(items) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>项目名称</th>
        <th>所属分类</th>
        <th>提交者</th>
        <th>提交时间</th>
        <th>状态</th>
        <th>操作</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  items.forEach((item) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', item.name))
    tr.appendChild(el('td', '', item.category_key))
    tr.appendChild(el('td', '', maskId(item.created_by)))
    tr.appendChild(el('td', '', formatRelative(item.created_at)))

    const tdStatus = el('td')
    tdStatus.appendChild(statusTag(item.status))
    if (item.status === 'rejected' && item.rejected_reason) {
      tdStatus.appendChild(el('div', 't-sub', `原因：${item.rejected_reason}`))
    }
    tr.appendChild(tdStatus)

    tr.appendChild(buildActions('item', item.id, item.name))
    tbody.appendChild(tr)
  })

  return table
}

function buildCatTable(cats) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>分类名称</th>
        <th>分类标识</th>
        <th>提交者</th>
        <th>提交时间</th>
        <th>状态</th>
        <th>操作</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  cats.forEach((cat) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', cat.label))
    tr.appendChild(el('td', '', cat.key))
    tr.appendChild(el('td', '', maskId(cat.created_by)))
    tr.appendChild(el('td', '', formatRelative(cat.created_at)))

    const tdStatus = el('td')
    tdStatus.appendChild(statusTag(cat.status))
    tr.appendChild(tdStatus)

    tr.appendChild(buildActions('category', cat.id, cat.label))
    tbody.appendChild(tr)
  })

  return table
}

/**
 * 操作列：待审批态给「通过 / 驳回」，驳回走行内展开输入原因
 */
function buildActions(type, id, name) {
  const td = el('td')

  if (currentStatus !== 'pending') {
    td.appendChild(el('span', 't-sub', '—'))
    return td
  }

  const wrap = el('div', 'chip')
  const approveBtn = el('button', 'btn btn--primary', '通过')
  approveBtn.addEventListener('click', () => handleApprove(type, id, name))
  wrap.appendChild(approveBtn)

  const rejectBtn = el('button', 'btn btn--ghost', '驳回')
  rejectBtn.addEventListener('click', () => {
    // 行内展开原因输入
    const row = td.parentElement
    if (row.nextElementSibling && row.nextElementSibling.classList.contains('reject-row')) {
      row.nextElementSibling.remove()
      return
    }
    row.after(buildRejectRow(type, id))
  })
  wrap.appendChild(rejectBtn)

  td.appendChild(wrap)
  return td
}

/** 驳回原因行内输入 */
function buildRejectRow(type, id) {
  const tr = el('tr', 'reject-row')
  const td = el('td')
  td.colSpan = 6

  const input = el('input', 'field-input')
  input.placeholder = '驳回原因（会展示给提交者）'
  input.maxLength = 100

  const confirmBtn = el('button', 'btn btn--primary', '确认驳回')
  confirmBtn.addEventListener('click', async () => {
    const reason = input.value.trim()
    try {
      await api.rejectItem(type, id, reason)
      await refresh()
    } catch (err) {
      alert(`驳回失败：${err.message}`)
    }
  })

  const cancelBtn = el('button', 'btn btn--ghost', '取消')
  cancelBtn.addEventListener('click', () => tr.remove())

  td.appendChild(input)
  td.appendChild(confirmBtn)
  td.appendChild(cancelBtn)
  tr.appendChild(td)
  return tr
}

async function handleApprove(type, id, name) {
  if (!confirm(`确认通过「${name}」？通过后将对所有用户生效。`)) return
  try {
    await api.approveItem(type, id)
    await refresh()
  } catch (err) {
    alert(`通过失败：${err.message}`)
  }
}

async function refresh() {
  const body = document.querySelector('.page-head')?.parentElement?.lastElementChild
  if (body) {
    clear(body)
    await loadList(body)
  } else {
    location.reload()
  }
}

/** openid 脄敏展示：o****a1b2 */
function maskId(openid) {
  const s = String(openid || '')
  if (s.length <= 6) return s || '—'
  return `${s.slice(0, 2)}****${s.slice(-4)}`
}
