import { api, el, clear, showError } from '/lib/api.js'

/**
 * Admin：终端管理
 *
 * 终端 = 连锁 organization 下属的药店 / 商业网点（terminal 集合）。
 * 列表（名称 / 所属连锁 org_id / 省 / 市 / 状态），按省份、城市筛选（listTerminals 服务端过滤），
 * 支持新建终端、行内编辑、启用 / 停用。
 */

/** 当前筛选条件（空 = 不过滤） */
const currentFilters = { province: '', city: '' }
/** 列表容器引用（新建后就地刷新用） */
let listBody = null
/** 当前展开的编辑行（同一时间只展开一行） */
let openEditRow = null

export async function renderTerminals(container) {
  clear(container)
  container.appendChild(buildHead())

  const formWrap = el('div')
  container.appendChild(formWrap)
  container.appendChild(buildToolbar(formWrap))

  const body = el('div')
  container.appendChild(body)
  listBody = body
  await loadList(body)
}

/* ------------------------------------------------------------------ */

function buildHead() {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'TERMINALS · 终端管理'))
  head.appendChild(el('h1', 't-title page-title', '终端列表'))
  head.appendChild(
    el('p', 't-sub page-sub', '连锁下属药店 / 商业网点；按省、市筛选，支持新建终端')
  )
  return head
}

function buildToolbar(formWrap) {
  const toolbar = el('div', 'toolbar')

  const provinceInput = el('input', 'field-input')
  provinceInput.placeholder = '省份，如：浙江省'
  provinceInput.maxLength = 20
  provinceInput.value = currentFilters.province

  const cityInput = el('input', 'field-input')
  cityInput.placeholder = '城市，如：杭州市'
  cityInput.maxLength = 20
  cityInput.value = currentFilters.city

  const filterBtn = el('button', 'btn btn--ghost', '筛选')
  filterBtn.addEventListener('click', async () => {
    currentFilters.province = provinceInput.value.trim()
    currentFilters.city = cityInput.value.trim()
    clear(listBody)
    await loadList(listBody)
  })

  const createBtn = el('button', 'btn btn--primary', '新建终端')
  createBtn.addEventListener('click', () => {
    if (formWrap.firstChild) {
      clear(formWrap)
      return
    }
    formWrap.appendChild(buildCreateForm(formWrap))
  })

  toolbar.appendChild(provinceInput)
  toolbar.appendChild(cityInput)
  toolbar.appendChild(filterBtn)
  toolbar.appendChild(createBtn)
  return toolbar
}

/* ------------------------------------------------------------------ */

function buildCreateForm(formWrap) {
  const form = el('div', 'card card-pad')

  const orgField = el('div', 'field')
  orgField.appendChild(el('label', 'field-label', '所属连锁机构（org_id）'))
  const orgSelect = el('select', 'field-input')
  orgSelect.appendChild(el('option', '', '加载机构…'))
  orgField.appendChild(orgSelect)

  // 机构列表异步填充（新建终端必须挂在已存在的连锁下）
  api
    .adminOrgs()
    .then((data) => {
      clear(orgSelect)
      const placeholder = el('option', '', '请选择所属连锁机构')
      placeholder.value = ''
      orgSelect.appendChild(placeholder)
      ;(data.orgs || []).forEach((o) => {
        const opt = el('option', '', `${o.name}（${o.id}）`)
        opt.value = o.id
        orgSelect.appendChild(opt)
      })
      if ((data.orgs || []).length === 0) {
        clear(orgSelect)
        orgSelect.appendChild(el('option', '', '（暂无机构，请先在「机构管理」创建）'))
      }
    })
    .catch(() => {
      clear(orgSelect)
      orgSelect.appendChild(el('option', '', '机构加载失败，请关闭后重试'))
    })

  const nameField = el('div', 'field')
  nameField.appendChild(el('label', 'field-label', '终端名称'))
  const nameInput = el('input', 'field-input')
  nameInput.placeholder = '如：康明大药房（中山路店）'
  nameInput.maxLength = 50
  nameField.appendChild(nameInput)

  const provinceField = el('div', 'field')
  provinceField.appendChild(el('label', 'field-label', '省份（选填）'))
  const provinceInput = el('input', 'field-input')
  provinceInput.placeholder = '如：浙江省'
  provinceInput.maxLength = 20
  provinceField.appendChild(provinceInput)

  const cityField = el('div', 'field')
  cityField.appendChild(el('label', 'field-label', '城市（选填）'))
  const cityInput = el('input', 'field-input')
  cityInput.placeholder = '如：杭州市'
  cityInput.maxLength = 20
  cityField.appendChild(cityInput)

  const actions = el('div', 'chip')
  const error = el('div', 'notice notice--danger')
  error.hidden = true

  const submitBtn = el('button', 'btn btn--primary', '创建')
  submitBtn.addEventListener('click', async () => {
    error.hidden = true
    const orgId = orgSelect.value
    const name = nameInput.value.trim()
    if (!orgId) {
      error.textContent = '请选择所属连锁机构'
      error.hidden = false
      return
    }
    if (!name) {
      error.textContent = '请填写终端名称'
      error.hidden = false
      return
    }

    submitBtn.disabled = true
    try {
      await api.createTerminal({
        orgId,
        name,
        province: provinceInput.value.trim(),
        city: cityInput.value.trim(),
      })
      clear(formWrap)
      clear(listBody)
      await loadList(listBody)
    } catch (err) {
      error.textContent = `创建失败：${err.message}`
      error.hidden = false
      submitBtn.disabled = false
    }
  })

  const cancelBtn = el('button', 'btn btn--ghost', '取消')
  cancelBtn.addEventListener('click', () => clear(formWrap))

  actions.appendChild(submitBtn)
  actions.appendChild(cancelBtn)

  form.appendChild(orgField)
  form.appendChild(nameField)
  form.appendChild(provinceField)
  form.appendChild(cityField)
  form.appendChild(error)
  form.appendChild(actions)
  return form
}

/* ------------------------------------------------------------------ */

async function loadList(body) {
  body.appendChild(el('div', 'loading', '加载中…'))

  let data
  try {
    data = await api.adminTerminals(currentFilters)
  } catch (err) {
    showError(body, `加载失败：${err.message}`)
    return
  }

  clear(body)

  const terminals = data.terminals || []
  if (terminals.length === 0) {
    const empty = el('div', 'card')
    const inner = el('div', 'empty')
    inner.appendChild(el('div', 'empty-icon', '⌂'))
    inner.appendChild(el('span', 'empty-text', '没有匹配的终端'))
    inner.appendChild(el('span', 'empty-hint', '点击「新建终端」创建，或调整省份 / 城市筛选'))
    empty.appendChild(inner)
    body.appendChild(empty)
    return
  }

  body.appendChild(el('h2', 't-section', `共 ${terminals.length} 个终端`))
  body.appendChild(buildTable(terminals))
}

/* ------------------------------------------------------------------ */

function buildTable(terminals) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>终端名称</th>
        <th>所属连锁（org_id）</th>
        <th>省</th>
        <th>市</th>
        <th>状态</th>
        <th>操作</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  terminals.forEach((t) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', t.name || '—'))

    const tdOrg = el('td')
    tdOrg.appendChild(document.createTextNode(t.orgName || '—'))
    if (t.orgId) {
      tdOrg.appendChild(document.createTextNode(' '))
      tdOrg.appendChild(el('span', 'tag tag--neutral', t.orgId))
    }
    tr.appendChild(tdOrg)

    tr.appendChild(el('td', '', t.province || '—'))
    tr.appendChild(el('td', '', t.city || '—'))

    const tdStatus = el('td')
    tdStatus.appendChild(
      t.status === 'active'
        ? el('span', 'tag tag--brand', '正常')
        : el('span', 'tag tag--neutral', '停用')
    )
    tr.appendChild(tdStatus)

    tr.appendChild(buildActions(t, tr))
    tbody.appendChild(tr)
  })

  return table
}

/* ------------------------------------------------------------------ */
/* 行内编辑 / 启停                                                     */
/* ------------------------------------------------------------------ */

/** 表格列数（编辑行 td.colSpan 对齐用） */
const COL_COUNT = 6

function buildActions(t, tr) {
  const td = el('td')

  const editBtn = el('button', 'btn btn--ghost', '编辑')
  editBtn.addEventListener('click', () => toggleEdit(t, tr))
  td.appendChild(editBtn)

  if (t.status === 'active') {
    const btn = el('button', 'btn btn--ghost', '停用')
    btn.addEventListener('click', () => handleToggle(t, 'disabled'))
    td.appendChild(btn)
  } else {
    const btn = el('button', 'btn btn--primary', '启用')
    btn.addEventListener('click', () => handleToggle(t, 'active'))
    td.appendChild(btn)
  }

  return td
}

/**
 * 展开 / 收起某行的编辑表单（同一时间只展开一行）
 */
function toggleEdit(t, anchorTr) {
  if (openEditRow) {
    const prev = openEditRow
    const prevId = prev.dataset.terminalId
    openEditRow = null
    prev.remove()
    if (prevId === t.id) return // 同一行再点 = 收起
  }

  const editRow = buildEditRow(t)
  editRow.dataset.terminalId = t.id
  openEditRow = editRow
  anchorTr.after(editRow)
}

function buildEditRow(t) {
  const tr = el('tr')
  const td = el('td')
  td.colSpan = COL_COUNT
  const formWrap = el('div')
  formWrap.appendChild(buildEditForm(formWrap, t, () => tr.remove()))
  td.appendChild(formWrap)
  tr.appendChild(td)
  return tr
}

/**
 * 编辑表单：名称 / 省 / 市（所属连锁也可改，跨连锁调整是运营的真实需求）
 */
function buildEditForm(formWrap, t, onCancel) {
  const form = el('div', 'card card-pad')
  form.appendChild(el('h2', 't-section', `编辑终端：${t.name || ''}`))

  const nameField = el('div', 'field')
  nameField.appendChild(el('label', 'field-label', '终端名称'))
  const nameInput = el('input', 'field-input')
  nameInput.maxLength = 50
  nameInput.value = t.name || ''
  nameField.appendChild(nameInput)

  const orgField = el('div', 'field')
  orgField.appendChild(el('label', 'field-label', '所属连锁机构'))
  const orgSelect = el('select', 'field-input')
  orgSelect.appendChild(el('option', '', '加载机构…'))
  orgField.appendChild(orgSelect)

  api
    .adminOrgs()
    .then((data) => {
      clear(orgSelect)
      const placeholder = el('option', '', '请选择所属连锁机构')
      placeholder.value = ''
      orgSelect.appendChild(placeholder)
      ;(data.orgs || []).forEach((o) => {
        const opt = el('option', '', `${o.name}（${o.id}）`)
        opt.value = o.id
        if (o.id === t.orgId) opt.selected = true
        orgSelect.appendChild(opt)
      })
    })
    .catch(() => {
      clear(orgSelect)
      orgSelect.appendChild(el('option', '', '机构加载失败'))
    })

  const provinceField = el('div', 'field')
  provinceField.appendChild(el('label', 'field-label', '省份'))
  const provinceInput = el('input', 'field-input')
  provinceInput.placeholder = '如：浙江省'
  provinceInput.maxLength = 20
  provinceInput.value = t.province || ''
  provinceField.appendChild(provinceInput)

  const cityField = el('div', 'field')
  cityField.appendChild(el('label', 'field-label', '城市'))
  const cityInput = el('input', 'field-input')
  cityInput.placeholder = '如：杭州市'
  cityInput.maxLength = 20
  cityInput.value = t.city || ''
  cityField.appendChild(cityInput)

  const error = el('div', 'notice notice--danger')
  error.hidden = true

  const actions = el('div', 'chip')
  const saveBtn = el('button', 'btn btn--primary', '保存')
  saveBtn.addEventListener('click', async () => {
    error.hidden = true

    const name = nameInput.value.trim()
    if (!name) {
      error.textContent = '请填写终端名称'
      error.hidden = false
      return
    }
    const orgId = orgSelect.value
    if (!orgId) {
      error.textContent = '请选择所属连锁机构'
      error.hidden = false
      return
    }

    saveBtn.disabled = true
    try {
      await api.updateTerminal(t.id, {
        name,
        orgId,
        province: provinceInput.value.trim(),
        city: cityInput.value.trim(),
      })
      openEditRow = null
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
    openEditRow = null
    onCancel()
  })

  actions.appendChild(saveBtn)
  actions.appendChild(cancelBtn)

  form.appendChild(nameField)
  form.appendChild(orgField)
  form.appendChild(provinceField)
  form.appendChild(cityField)
  form.appendChild(error)
  form.appendChild(actions)
  return form
}

async function handleToggle(t, status) {
  const label = status === 'active' ? '启用' : '停用'
  if (!confirm(`确认${label}「${t.name}」？`)) return

  try {
    await api.setTerminalStatus(t.id, status)
  } catch (err) {
    alert(`${label}失败：${err.message}`)
    return
  }

  clear(listBody)
  await loadList(listBody)
}
