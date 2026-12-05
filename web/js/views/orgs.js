import { api, el, clear, showError } from '/lib/api.js'

/**
 * Admin：机构管理（CRM）
 *
 * 机构档案列表 + 新建 / 行内编辑：
 *   必填仅「机构名称 / 类型」，其余 CRM 字段全部选填 ——
 *   统一社会信用代码 / 法人 / 联系人 / 电话 / 省市地址 /
 *   执业许可证号 / 经营范围 / 客户等级 / 来源 / 备注。
 *
 * 筛选：类型 / 省 / 状态；行内「编辑」展开预填表单保存（updateOrg）。
 * type=pharmacy 表示连锁药房总部（枚举值保留不改名），下属网点在「终端」模型里。
 *
 * 新建机构表单放在列表下方，与其他 admin 页保持一致。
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

/** 机构 CRM 选填字段（key / 标签 / 最大长度 / 占位提示） */
const CRM_FIELDS = [
  { key: 'credit_code', label: '统一社会信用代码', max: 32, placeholder: '如：91330100MA2GX0001X' },
  { key: 'legal_name', label: '法人 / 负责人', max: 50, placeholder: '如：陈志远' },
  { key: 'contact_name', label: '联系人', max: 20, placeholder: '如：林医生' },
  { key: 'contactPhone', label: '联系电话', max: 20, placeholder: '机构联系电话' },
  { key: 'province', label: '省', max: 20, placeholder: '如：浙江省' },
  { key: 'city', label: '市', max: 20, placeholder: '如：杭州市' },
  { key: 'address', label: '详细地址', max: 100, placeholder: '街道门牌' },
  { key: 'license_no', label: '执业许可证号', max: 50, placeholder: '如：PDY0012333010101' },
  { key: 'business_scope', label: '经营范围', max: 200, placeholder: '如：眼科诊疗' },
  { key: 'customer_level', label: '客户等级', max: 10, placeholder: '如：A / B / C' },
  { key: 'source', label: '客户来源', max: 20, placeholder: '如：地推 / 转介绍 / 线上' },
  { key: 'notes', label: '备注', max: 200, placeholder: '其他需要记录的信息' },
]

/** 表格列数（编辑行 td.colSpan 对齐用） */
const COL_COUNT = 9

/** 当前筛选条件（客户端过滤，listOrgs 一次拉全量） */
let currentFilters = { type: '', province: '', status: '' }
/** 全量机构（筛选与省份选项的数据源） */
let orgsCache = []
/** 列表容器引用（创建 / 保存后就地刷新用） */
let listBody = null
/** 当前展开的编辑行（同一时间只展开一行） */
let openEditRow = null
/** 省份筛选下拉（数据加载后回填选项） */
let provinceSelectRef = null

export async function renderOrgs(container) {
  clear(container)
  container.appendChild(buildHead())

  const formWrap = el('div')
  const body = el('div')

  container.appendChild(buildToolbar(formWrap))
  container.appendChild(body)
  listBody = body
  await loadList(body)

  // 新建表单放在列表下方：先看已有机构，需要时再往下展开录入区
  container.appendChild(formWrap)
}

/* ------------------------------------------------------------------ */

function buildHead() {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'ORGS · 机构管理'))
  head.appendChild(el('h1', 't-title page-title', '机构列表'))
  head.appendChild(
    el(
      'p',
      't-sub page-sub',
      '医院 / 经销商 / 连锁药房等合作机构档案；必填仅名称与类型，其余信息可随时补录，新建后可被用户账号关联'
    )
  )
  return head
}

function buildToolbar(formWrap) {
  const toolbar = el('div', 'toolbar')

  // 类型筛选
  const typeSelect = el('select', 'field-input')
  typeSelect.appendChild(option('', '全部类型'))
  TYPE_OPTIONS.forEach((t) => typeSelect.appendChild(option(t.key, t.label)))
  typeSelect.addEventListener('change', () => applyFilters({ type: typeSelect.value }))
  toolbar.appendChild(typeSelect)

  // 省份筛选（选项在机构数据加载后回填）
  const provinceSelect = el('select', 'field-input')
  provinceSelect.appendChild(option('', '全部省份'))
  provinceSelect.addEventListener('change', () => applyFilters({ province: provinceSelect.value }))
  provinceSelectRef = provinceSelect
  toolbar.appendChild(provinceSelect)

  // 状态筛选
  const statusSelect = el('select', 'field-input')
  statusSelect.appendChild(option('', '全部状态'))
  statusSelect.appendChild(option('active', '正常'))
  statusSelect.appendChild(option('disabled', '停用'))
  statusSelect.addEventListener('change', () => applyFilters({ status: statusSelect.value }))
  toolbar.appendChild(statusSelect)

  const createBtn = el('button', 'btn btn--primary', '新建机构')
  createBtn.addEventListener('click', () => {
    if (formWrap.firstChild) {
      clear(formWrap)
      return
    }
    formWrap.appendChild(buildCreateForm(formWrap))
  })
  toolbar.appendChild(createBtn)

  return toolbar
}

function option(value, label) {
  const opt = el('option', '', label)
  opt.value = value
  return opt
}

async function applyFilters(patch) {
  Object.assign(currentFilters, patch)
  if (listBody) {
    clear(listBody)
    renderList(listBody)
  }
}

/* ------------------------------------------------------------------ */
/* 数据加载 / 列表                                                       */
/* ------------------------------------------------------------------ */

async function loadList(body) {
  openEditRow = null
  body.appendChild(el('div', 'loading', '加载中…'))

  let data
  try {
    data = await api.adminOrgs()
  } catch (err) {
    showError(body, `加载失败：${err.message}`)
    return
  }

  orgsCache = data.orgs || []
  refreshProvinceOptions()
  renderList(body)
}

/** 省份筛选选项：从机构数据里取不重复的省（无省信息的机构不贡献选项） */
function refreshProvinceOptions() {
  if (!provinceSelectRef) return
  const selected = currentFilters.province
  const provinces = [...new Set(orgsCache.map((o) => o.province).filter(Boolean))].sort()
  clear(provinceSelectRef)
  provinceSelectRef.appendChild(option('', '全部省份'))
  provinces.forEach((p) => provinceSelectRef.appendChild(option(p, p)))
  // 保留当前筛选值（机构数据里已无该省时回落到「全部省份」）
  if (selected && provinces.includes(selected)) {
    provinceSelectRef.value = selected
  } else {
    currentFilters.province = ''
    provinceSelectRef.value = ''
  }
}

function filteredOrgs() {
  const { type, province, status } = currentFilters
  return orgsCache.filter(
    (o) =>
      (!type || o.type === type) &&
      (!province || o.province === province) &&
      (!status || o.status === status)
  )
}

function renderList(body) {
  clear(body)

  const orgs = filteredOrgs()
  if (orgs.length === 0) {
    body.appendChild(
      el(
        'div',
        'empty',
        orgsCache.length === 0 ? '暂无机构，点击「新建机构」创建' : '没有匹配的机构'
      )
    )
    return
  }

  body.appendChild(el('h2', 't-section', `共 ${orgs.length} 家机构`))
  body.appendChild(buildTable(orgs))
}

/* ------------------------------------------------------------------ */
/* 表格                                                                */
/* ------------------------------------------------------------------ */

function buildTable(orgs) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>机构名称</th>
        <th>类型</th>
        <th>统一社会信用代码</th>
        <th>省 · 市</th>
        <th>联系人</th>
        <th>联系电话</th>
        <th>客户等级</th>
        <th>状态</th>
        <th>操作</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  orgs.forEach((o) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', o.name || '—'))
    tr.appendChild(el('td', '', TYPE_LABELS[o.type] || o.type || '—'))
    tr.appendChild(el('td', '', o.credit_code || '—'))
    tr.appendChild(el('td', '', regionText(o.province, o.city)))
    tr.appendChild(el('td', '', o.contact_name || '—'))
    tr.appendChild(el('td', '', o.contactPhone || '—'))
    tr.appendChild(el('td', '', o.customer_level || '—'))

    const tdStatus = el('td')
    tdStatus.appendChild(
      o.status === 'active'
        ? el('span', 'tag tag--brand', '正常')
        : el('span', 'tag tag--neutral', '停用')
    )
    tr.appendChild(tdStatus)

    tr.appendChild(buildActions(o, tr))
    tbody.appendChild(tr)
  })

  return table
}

/** 省 / 市拼接展示；都为空显示「—」 */
function regionText(province, city) {
  const text = [province, city].filter(Boolean).join(' · ')
  return text || '—'
}

function buildActions(o, tr) {
  const td = el('td')
  const btn = el('button', 'btn btn--ghost', '编辑')
  btn.addEventListener('click', () => toggleEdit(o, tr))
  td.appendChild(btn)
  return td
}

/* ------------------------------------------------------------------ */
/* 表单（新建 / 行内编辑共用字段区）                                      */
/* ------------------------------------------------------------------ */

/**
 * 机构字段区：名称（必填）+ 类型（必填）+ CRM 选填字段
 *
 * @param {object} values 预填值（新建传 {}，编辑传机构行）
 * @returns {{ wrap: HTMLElement, read: () => object, nameInput, typeSelect }}
 */
function buildOrgFields(values) {
  const wrap = el('div')

  const nameField = el('div', 'field')
  nameField.appendChild(el('label', 'field-label', '机构名称（必填）'))
  const nameInput = el('input', 'field-input')
  nameInput.placeholder = '如：恩颂眼科中心'
  nameInput.maxLength = 50
  nameInput.value = values.name || ''
  nameField.appendChild(nameInput)
  wrap.appendChild(nameField)

  const typeField = el('div', 'field')
  typeField.appendChild(el('label', 'field-label', '机构类型（必填）'))
  const typeSelect = el('select', 'field-input')
  TYPE_OPTIONS.forEach((t) => typeSelect.appendChild(option(t.key, t.label)))
  typeSelect.value = values.type || TYPE_OPTIONS[0].key
  typeField.appendChild(typeSelect)
  wrap.appendChild(typeField)

  const inputs = {}
  CRM_FIELDS.forEach((spec) => {
    const field = el('div', 'field')
    field.appendChild(el('label', 'field-label', `${spec.label}（选填）`))
    const input = el('input', 'field-input')
    input.placeholder = spec.placeholder
    input.maxLength = spec.max
    input.value = values[spec.key] || ''
    field.appendChild(input)
    wrap.appendChild(field)
    inputs[spec.key] = input
  })

  /** 读取表单值（名称 trim；选填字段空串原样保留 = 可清空） */
  const read = () => {
    const payload = {
      name: nameInput.value.trim(),
      type: typeSelect.value,
    }
    CRM_FIELDS.forEach((spec) => {
      payload[spec.key] = inputs[spec.key].value.trim()
    })
    return payload
  }

  return { wrap, read, nameInput, typeSelect }
}

function buildCreateForm(formWrap) {
  const form = el('div', 'card card-pad')
  form.appendChild(el('h2', 't-section', '新建机构'))

  const fields = buildOrgFields({})
  form.appendChild(fields.wrap)

  const error = el('div', 'notice notice--danger')
  error.hidden = true
  form.appendChild(error)

  const actions = el('div', 'chip')

  const submitBtn = el('button', 'btn btn--primary', '创建')
  submitBtn.addEventListener('click', async () => {
    error.hidden = true
    const payload = fields.read()
    if (!payload.name) {
      error.textContent = '请填写机构名称'
      error.hidden = false
      return
    }

    submitBtn.disabled = true
    try {
      await api.createOrg(payload)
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
  form.appendChild(actions)
  return form
}

/** 展开 / 收起某行的编辑表单（预填全部字段） */
function toggleEdit(o, anchorTr) {
  if (openEditRow) {
    const prev = openEditRow
    const prevOrgId = prev.dataset.orgId
    openEditRow = null
    prev.remove()
    if (prevOrgId === o.id) return // 同一行再点 = 收起
  }

  const editRow = buildEditRow(o)
  editRow.dataset.orgId = o.id
  openEditRow = editRow
  anchorTr.after(editRow)
}

function buildEditRow(o) {
  const tr = el('tr')
  const td = el('td')
  td.colSpan = COL_COUNT

  const form = el('div', 'card card-pad')
  form.appendChild(el('h2', 't-section', `编辑「${o.name}」`))

  const fields = buildOrgFields(o)
  form.appendChild(fields.wrap)

  const error = el('div', 'notice notice--danger')
  error.hidden = true
  form.appendChild(error)

  const actions = el('div', 'chip')

  const saveBtn = el('button', 'btn btn--primary', '保存')
  saveBtn.addEventListener('click', async () => {
    error.hidden = true
    const payload = fields.read()
    if (!payload.name) {
      error.textContent = '请填写机构名称'
      error.hidden = false
      return
    }

    saveBtn.disabled = true
    try {
      await api.updateOrg(o.id, payload)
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
  form.appendChild(actions)

  td.appendChild(form)
  tr.appendChild(td)
  return tr
}
