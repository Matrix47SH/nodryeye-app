import { api, el, clear, formatRelative, showError } from '/lib/api.js'

/**
 * Admin：干预项目审批
 *
 * 患者 / 医生提交的自定义分类与项目在此审批：
 *   通过 → 项目转 global 全局生效，关联的新分类一并通过（需求 7）
 *   驳回 → 仅阻止全局生效，提交者本人仍可继续使用
 *
 * 顶部 tab 切换「待审批 / 已通过 / 已驳回」，对应 listApprovals 的 status 参数；
 * 下方来源筛选「全部 / 医生提交 / 患者提交」按行内 source 过滤。
 *
 * 「所属分类」列展示中文分类名：预置 4 类走 PRESET_CATEGORIES，
 * 自建分类查 categories 表 label（后台列表接口返回），查不到回退显示原始 key。
 *
 * 职责划分：本页专注审批流；admin 直接新建干预项目在「干预项目管理」页，
 * 那里建的项目立即全局生效，不走审批队列。
 */

/** 预置分类（与 cloud/functions/_shared/catalog-actions.js PRESET_CATEGORIES 同步） */
const PRESET_CATEGORIES = [
  { key: 'drug', label: '药品' },
  { key: 'device', label: '器械' },
  { key: 'home', label: '居家护理' },
  { key: 'self', label: '自护理' },
]

const STATUS_TABS = [
  { key: 'pending', label: '待审批' },
  { key: 'approved', label: '已通过' },
  { key: 'rejected', label: '已驳回' },
]

/** 提交来源筛选（空 = 全部） */
const SOURCE_FILTERS = [
  { key: '', label: '全部来源' },
  { key: 'doctor', label: '医生提交' },
  { key: 'patient', label: '患者提交' },
]

/** 来源标签 */
const SOURCE_LABELS = {
  preset: '预置',
  admin: '管理员',
  doctor: '医生',
  patient: '患者',
  user: '自建',
}

let currentStatus = 'pending'
let currentSource = ''
/** 分类字典：key → label（预置 4 类 + 自建分类） */
let categoryLabels = new Map(PRESET_CATEGORIES.map((c) => [c.key, c.label]))

export async function renderApprovals(container) {
  clear(container)
  container.appendChild(buildHead())
  container.appendChild(buildTabs())
  container.appendChild(buildSourceFilter())

  const body = el('div')
  container.appendChild(body)

  // 分类字典先行加载：决定「所属分类」列的中文标签
  await loadCategories()
  await loadList(body)
}

/* ------------------------------------------------------------------ */

function buildHead() {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'APPROVALS · 项目审批'))
  head.appendChild(el('h1', 't-title page-title', '自定义分类与项目'))
  head.appendChild(
    el(
      'p',
      't-sub page-sub',
      '收到患者 / 医生提交的干预项目；通过后对所有用户生效，驳回仅阻止全局生效。如需直接新建全局项目，请到「干预项目管理」'
    )
  )
  return head
}

function buildTabs() {
  const tabs = el('div', 'toolbar')
  STATUS_TABS.forEach((t) => {
    const btn = el('button', `btn btn--ghost${t.key === currentStatus ? ' btn--brand' : ''}`, t.label)
    btn.addEventListener('click', async () => {
      currentStatus = t.key
      const body = tabs.nextSibling.nextSibling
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

function buildSourceFilter() {
  const bar = el('div', 'toolbar')
  SOURCE_FILTERS.forEach((f) => {
    const btn = el(
      'button',
      `btn btn--ghost${f.key === currentSource ? ' btn--brand' : ''}`,
      f.label
    )
    btn.addEventListener('click', async () => {
      currentSource = f.key
      bar.querySelectorAll('.btn').forEach((b) => b.classList.remove('btn--brand'))
      btn.classList.add('btn--brand')
      const body = bar.nextSibling
      clear(body)
      await loadList(body)
    })
    bar.appendChild(btn)
  })
  return bar
}

async function loadCategories() {
  try {
    const data = await api.interventionCategories()
    const list = data.categories || []
    categoryLabels = new Map(
      list.map((c) => [c.key, c.label]).concat(PRESET_CATEGORIES.map((c) => [c.key, c.label]))
    )
  } catch {
    // 静默降级：只保留预置 4 类，自建分类回退显示原始 key
    categoryLabels = new Map(PRESET_CATEGORIES.map((c) => [c.key, c.label]))
  }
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

  // 来源筛选只作用于项目（分类均为患者提交，仅在「患者提交 / 全部来源」下展示）
  const allCats = data.categories || []
  const allItems = data.items || []
  const cats = currentSource === 'doctor' ? [] : allCats
  const items = currentSource ? allItems.filter((i) => i.source === currentSource) : allItems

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

/** 提交来源标签（患者 / 医生 / 管理员） */
function sourceTag(source) {
  const label = SOURCE_LABELS[source] || SOURCE_LABELS.user
  return el('span', 'tag tag--neutral', label)
}

/** 分类 key → 中文标签；查不到时回退显示原始 key（不编造） */
function categoryText(key) {
  if (!key) return '—'
  return categoryLabels.get(key) || key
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
    tr.appendChild(el('td', '', categoryText(item.category_key)))

    const tdCreator = el('td')
    tdCreator.appendChild(sourceTag(item.source))
    tdCreator.appendChild(el('div', 't-sub', maskId(item.created_by)))
    tr.appendChild(tdCreator)

    tr.appendChild(el('td', '', formatRelative(item.created_at)))

    const tdStatus = el('td')
    tdStatus.appendChild(statusTag(item.status))
    if (item.status === 'rejected' && item.rejected_reason) {
      tdStatus.appendChild(el('div', 't-sub', `原因：${item.rejected_reason}`))
    }
    tr.appendChild(tdStatus)

    tr.appendChild(buildActions('item', item))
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

    const tdCreator = el('td')
    tdCreator.appendChild(sourceTag(cat.source))
    tdCreator.appendChild(el('div', 't-sub', maskId(cat.created_by)))
    tr.appendChild(tdCreator)

    tr.appendChild(el('td', '', formatRelative(cat.created_at)))

    const tdStatus = el('td')
    tdStatus.appendChild(statusTag(cat.status))
    tr.appendChild(tdStatus)

    tr.appendChild(buildActions('category', cat))
    tbody.appendChild(tr)
  })

  return table
}

/**
 * 操作列：待审批态给「通过 / 驳回」，驳回走行内展开输入原因
 */
function buildActions(type, row) {
  const td = el('td')

  if (currentStatus !== 'pending') {
    td.appendChild(el('span', 't-sub', '—'))
    return td
  }

  const wrap = el('div', 'chip')
  const approveBtn = el('button', 'btn btn--primary', '通过')
  approveBtn.addEventListener('click', () => handleApprove(type, row))
  wrap.appendChild(approveBtn)

  const rejectBtn = el('button', 'btn btn--ghost', '驳回')
  rejectBtn.addEventListener('click', () => {
    // 行内展开原因输入
    const tr = td.parentElement
    if (tr.nextElementSibling && tr.nextElementSibling.classList.contains('reject-row')) {
      tr.nextElementSibling.remove()
      return
    }
    tr.after(buildRejectRow(type, row))
  })
  wrap.appendChild(rejectBtn)

  td.appendChild(wrap)
  return td
}

/**
 * 审批动作按 origin 分流：
 *   intervention_item（医生 / admin 自建）→ 干预项目目录的审批接口
 *   custom_items（患者提交）              → 自定义项目审批接口
 */
function approveRow(type, row) {
  if (type === 'item' && row.origin === 'intervention_item') {
    return api.approveInterventionItem(row.id)
  }
  return api.approveItem(type, row.id)
}

function rejectRow(type, row, reason) {
  if (type === 'item' && row.origin === 'intervention_item') {
    return api.rejectInterventionItem(row.id, reason)
  }
  return api.rejectItem(type, row.id, reason)
}

/** 驳回原因行内输入 */
function buildRejectRow(type, row) {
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
      await rejectRow(type, row, reason)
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

async function handleApprove(type, row) {
  const name = row.name || row.label
  if (!confirm(`确认通过「${name}」？通过后将对所有用户生效。`)) return
  try {
    await approveRow(type, row)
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
