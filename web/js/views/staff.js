import { api, el, clear, showError } from '/lib/api.js'

/**
 * Admin：员工 / 用户管理
 *
 * 账号列表（姓名 / 手机 / 角色 / 机构 / 状态），按角色筛选，支持启用 / 停用。
 */

const ROLE_LABELS = {
  doctor: '医生',
  distributor: '经销商',
  terminal: '终端',
  admin: '管理员',
}

const ROLE_FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'doctor', label: '医生' },
  { key: 'distributor', label: '经销商' },
  { key: 'terminal', label: '终端' },
  { key: 'admin', label: '管理员' },
]

let currentRole = 'all'
/** 列表容器引用（启用/停用后就地刷新用） */
let listBody = null
/** 当前展开的「区域/终端」编辑行（同一时间只展开一行） */
let openEditRow = null
/** 终端下拉选项（一次加载，行内编辑复用） */
let terminalOptionsPromise = null

export async function renderStaff(container) {
  clear(container)
  container.appendChild(buildHead())
  container.appendChild(buildFilter())

  const body = el('div')
  container.appendChild(body)
  listBody = body
  await loadList(body)
}

/* ------------------------------------------------------------------ */

function buildHead() {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'STAFF · 员工管理'))
  head.appendChild(el('h1', 't-title page-title', '员工与用户账号'))
  head.appendChild(el('p', 't-sub page-sub', '按角色筛选；停用后该账号立即无法登录'))
  return head
}

function buildFilter() {
  const toolbar = el('div', 'toolbar')
  ROLE_FILTERS.forEach((f) => {
    const btn = el(
      'button',
      `btn btn--ghost${f.key === currentRole ? ' btn--brand' : ''}`,
      f.label
    )
    btn.addEventListener('click', async () => {
      currentRole = f.key
      toolbar.querySelectorAll('.btn').forEach((b) => b.classList.remove('btn--brand'))
      btn.classList.add('btn--brand')

      clear(listBody)
      await loadList(listBody)
    })
    toolbar.appendChild(btn)
  })
  return toolbar
}

async function loadList(body) {
  openEditRow = null
  body.appendChild(el('div', 'loading', '加载中…'))

  let data
  try {
    data = await api.adminStaff(currentRole)
  } catch (err) {
    showError(body, `加载失败：${err.message}`)
    return
  }

  clear(body)

  const staff = data.staff || []
  if (staff.length === 0) {
    body.appendChild(el('div', 'empty', '没有匹配的账号'))
    return
  }

  body.appendChild(el('h2', 't-section', `共 ${data.total} 个账号`))
  body.appendChild(buildTable(staff))
}

/* ------------------------------------------------------------------ */

function statusTag(status) {
  return status === 'active'
    ? el('span', 'tag tag--brand', '正常')
    : el('span', 'tag tag--danger', '已停用')
}

/** 表格列数（「区域/终端」编辑行 td.colSpan 对齐用） */
const COL_COUNT = 8

function buildTable(staff) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>姓名</th>
        <th>手机</th>
        <th>角色</th>
        <th>机构</th>
        <th>所属终端</th>
        <th>负责区域</th>
        <th>状态</th>
        <th>操作</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  staff.forEach((s) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', s.name || '—'))
    tr.appendChild(el('td', '', s.phone || '—'))
    tr.appendChild(el('td', '', ROLE_LABELS[s.role] || s.role || '—'))
    tr.appendChild(el('td', '', s.orgName || '—'))
    tr.appendChild(el('td', '', s.terminalName || s.terminalId || '—'))
    tr.appendChild(el('td', '', regionText(s.province, s.city)))

    const tdStatus = el('td')
    tdStatus.appendChild(statusTag(s.status))
    tr.appendChild(tdStatus)

    tr.appendChild(buildActions(s, tr))
    tbody.appendChild(tr)
  })

  return table
}

function buildActions(s, tr) {
  const td = el('td')

  if (s.status === 'active') {
    const btn = el('button', 'btn btn--ghost', '停用')
    btn.addEventListener('click', () => handleToggle(s, 'disabled'))
    td.appendChild(btn)
  } else {
    const btn = el('button', 'btn btn--primary', '启用')
    btn.addEventListener('click', () => handleToggle(s, 'active'))
    td.appendChild(btn)
  }

  const scopeBtn = el('button', 'btn btn--ghost', '区域/终端')
  scopeBtn.addEventListener('click', () => toggleScopeEdit(s, tr))
  td.appendChild(scopeBtn)

  return td
}

/* ------------------------------------------------------------------ */
/* 员工所属终端 / 负责区域维护（updateStaffScope）                        */
/* ------------------------------------------------------------------ */

/** 终端下拉选项（listTerminals，失败不重试，重新展开编辑行即可恢复） */
function loadTerminalOptions() {
  if (!terminalOptionsPromise) {
    terminalOptionsPromise = api.adminTerminals().then((data) => data.terminals || [])
  }
  return terminalOptionsPromise
}

/** 展开 / 收起某行的「区域/终端」编辑行 */
function toggleScopeEdit(s, anchorTr) {
  if (openEditRow) {
    const prev = openEditRow
    const prevStaffId = prev.dataset.staffId
    openEditRow = null
    prev.remove()
    if (prevStaffId === s.id) return // 同一行再点 = 收起
  }

  const editRow = buildScopeEditRow(s)
  editRow.dataset.staffId = s.id
  openEditRow = editRow
  anchorTr.after(editRow)
}

function buildScopeEditRow(s) {
  const tr = el('tr')
  const td = el('td')
  td.colSpan = COL_COUNT
  const form = el('div', 'card card-pad')

  const terminalField = el('div', 'field')
  terminalField.appendChild(el('label', 'field-label', '所属终端（terminal_id）'))
  const terminalSelect = el('select', 'field-input')
  const noneOpt = el('option', '', '（无）')
  noneOpt.value = ''
  terminalSelect.appendChild(noneOpt)
  terminalField.appendChild(terminalSelect)

  loadTerminalOptions()
    .then((terminals) => {
      terminals.forEach((t) => {
        const opt = el('option', '', `${t.name}（${t.id}）`)
        opt.value = t.id
        terminalSelect.appendChild(opt)
      })
      terminalSelect.value = s.terminalId || ''
    })
    .catch(() => {
      const opt = el('option', '', '终端列表加载失败，请收起后重试')
      opt.disabled = true
      terminalSelect.appendChild(opt)
    })

  const provinceField = el('div', 'field')
  provinceField.appendChild(el('label', 'field-label', '负责省份（空 = 不限区域）'))
  const provinceInput = el('input', 'field-input')
  provinceInput.placeholder = '如：浙江省'
  provinceInput.maxLength = 20
  provinceInput.value = s.province || ''
  provinceField.appendChild(provinceInput)

  const cityField = el('div', 'field')
  cityField.appendChild(el('label', 'field-label', '负责城市（空 = 不限区域）'))
  const cityInput = el('input', 'field-input')
  cityInput.placeholder = '如：杭州市'
  cityInput.maxLength = 20
  cityInput.value = s.city || ''
  cityField.appendChild(cityInput)

  const error = el('div', 'notice notice--danger')
  error.hidden = true

  const actions = el('div', 'chip')
  const saveBtn = el('button', 'btn btn--primary', '保存')
  saveBtn.addEventListener('click', async () => {
    error.hidden = true
    saveBtn.disabled = true
    try {
      await api.updateStaffScope(s.id, {
        terminalId: terminalSelect.value,
        province: provinceInput.value.trim(),
        city: cityInput.value.trim(),
      })
      clear(listBody)
      await loadList(listBody)
    } catch (err) {
      error.textContent = `保存失败：${err.message}`
      error.hidden = false
      saveBtn.disabled = false
    }
  })

  const cancelBtn = el('button', 'btn btn--ghost', '取消')
  cancelBtn.addEventListener('click', () => {
    if (openEditRow === tr) openEditRow = null
    tr.remove()
  })

  actions.appendChild(saveBtn)
  actions.appendChild(cancelBtn)

  form.appendChild(terminalField)
  form.appendChild(provinceField)
  form.appendChild(cityField)
  form.appendChild(error)
  form.appendChild(actions)

  td.appendChild(form)
  tr.appendChild(td)
  return tr
}

/** 省 / 市拼接展示；都为空显示「—」 */
function regionText(province, city) {
  const text = [province, city].filter(Boolean).join(' ')
  return text || '—'
}

async function handleToggle(s, status) {
  const label = status === 'active' ? '启用' : '停用'
  if (!confirm(`确认${label}「${s.name || s.phone}」？`)) return

  try {
    await api.setStaffStatus(s.id, status)
  } catch (err) {
    alert(`${label}失败：${err.message}`)
    return
  }

  clear(listBody)
  await loadList(listBody)
}
