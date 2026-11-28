import { api, el, clear, showError } from '/lib/api.js'

/**
 * Admin：机构管理
 *
 * 机构列表（名称 / 类型 / 状态），支持新建机构（行内表单）。
 * type=pharmacy 表示连锁药房总部（枚举值保留不改名），下属网点在「终端」模型里。
 */

const TYPE_LABELS = {
  platform: '平台',
  hospital: '医院',
  distributor: '经销商',
  pharmacy: '连锁药房',
}

const TYPE_OPTIONS = [
  { key: 'hospital', label: '医院' },
  { key: 'distributor', label: '经销商' },
  { key: 'pharmacy', label: '连锁药房' },
  { key: 'platform', label: '平台' },
]

export async function renderOrgs(container) {
  clear(container)
  container.appendChild(buildHead())

  const formWrap = el('div')
  const body = el('div')

  container.appendChild(formWrap)
  container.appendChild(buildToolbar(formWrap, body))
  container.appendChild(body)
  await loadList(body)
}

/* ------------------------------------------------------------------ */

function buildHead() {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'ORGS · 机构管理'))
  head.appendChild(el('h1', 't-title page-title', '机构列表'))
  head.appendChild(el('p', 't-sub page-sub', '医院 / 经销商 / 连锁药房等合作机构；新建后可被员工账号关联'))
  return head
}

function buildToolbar(formWrap, listBody) {
  const toolbar = el('div', 'toolbar')

  const btn = el('button', 'btn btn--primary', '新建机构')
  btn.addEventListener('click', () => {
    if (formWrap.firstChild) {
      clear(formWrap)
      return
    }
    formWrap.appendChild(buildCreateForm(formWrap, listBody))
  })
  toolbar.appendChild(btn)
  return toolbar
}

function buildCreateForm(formWrap, listBody) {
  const form = el('div', 'card card-pad')

  const nameField = el('div', 'field')
  nameField.appendChild(el('label', 'field-label', '机构名称'))
  const nameInput = el('input', 'field-input')
  nameInput.placeholder = '如：恩颂眼科中心'
  nameInput.maxLength = 50
  nameField.appendChild(nameInput)

  const typeField = el('div', 'field')
  typeField.appendChild(el('label', 'field-label', '机构类型'))
  const typeSelect = el('select', 'field-input')
  TYPE_OPTIONS.forEach((t) => {
    const opt = el('option', '', t.label)
    opt.value = t.key
    typeSelect.appendChild(opt)
  })
  typeField.appendChild(typeSelect)

  const contactField = el('div', 'field')
  contactField.appendChild(el('label', 'field-label', '联系电话（选填）'))
  const contactInput = el('input', 'field-input')
  contactInput.placeholder = '机构联系电话'
  contactInput.maxLength = 20
  contactField.appendChild(contactInput)

  const actions = el('div', 'chip')
  const error = el('div', 'notice notice--danger')
  error.hidden = true

  const submitBtn = el('button', 'btn btn--primary', '创建')
  submitBtn.addEventListener('click', async () => {
    error.hidden = true
    const name = nameInput.value.trim()
    if (!name) {
      error.textContent = '请填写机构名称'
      error.hidden = false
      return
    }

    submitBtn.disabled = true
    try {
      await api.createOrg({
        name,
        type: typeSelect.value,
        contactPhone: contactInput.value.trim(),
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

  form.appendChild(nameField)
  form.appendChild(typeField)
  form.appendChild(contactField)
  form.appendChild(error)
  form.appendChild(actions)
  return form
}

async function loadList(body) {
  body.appendChild(el('div', 'loading', '加载中…'))

  let data
  try {
    data = await api.adminOrgs()
  } catch (err) {
    showError(body, `加载失败：${err.message}`)
    return
  }

  clear(body)

  const orgs = data.orgs || []
  if (orgs.length === 0) {
    body.appendChild(el('div', 'empty', '暂无机构，点击「新建机构」创建'))
    return
  }

  body.appendChild(el('h2', 't-section', `共 ${orgs.length} 家机构`))
  body.appendChild(buildTable(orgs))
}

/* ------------------------------------------------------------------ */

function buildTable(orgs) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>机构名称</th>
        <th>类型</th>
        <th>联系人电话</th>
        <th>状态</th>
        <th>创建时间</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  orgs.forEach((o) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', o.name || '—'))
    tr.appendChild(el('td', '', TYPE_LABELS[o.type] || o.type || '—'))
    tr.appendChild(el('td', '', o.contactPhone || '—'))

    const tdStatus = el('td')
    tdStatus.appendChild(
      o.status === 'active'
        ? el('span', 'tag tag--brand', '正常')
        : el('span', 'tag tag--neutral', '停用')
    )
    tr.appendChild(tdStatus)

    tr.appendChild(el('td', '', tsDate(o.createdAt) || '—'))
    tbody.appendChild(tr)
  })

  return table
}

/** 时间戳 → 2026-11-28 */
function tsDate(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}
