import { api, el, clear, showError } from '/lib/api.js'

/**
 * Admin：产品管理
 *
 * 产品列表（名称 / 品牌 / 分类 / 规格 / 疗程 / 价格 / 所属机构 / 状态），
 * 按状态、机构、分类筛选；支持新建产品、行内编辑、启用 / 停用。
 * 字段口径同 src/utils/types.ts Product（duration_days / org_id），
 * 数值缺失降级显示「—」，不编造。
 */

const STATUS_FILTERS = [
  { key: '', label: '全部' },
  { key: 'active', label: '启用' },
  { key: 'disabled', label: '停用' },
]

let currentStatus = ''
let currentOrgId = ''
let currentCategory = ''
/** 列表容器引用（新建 / 编辑 / 启停后就地刷新用） */
let listBody = null
/** 当前展开的「编辑」行（同一时间只展开一行） */
let openEditRow = null
/** 机构下拉选项（一次加载，新建表单与行内编辑复用） */
let orgOptionsPromise = null

export async function renderProducts(container) {
  clear(container)
  container.appendChild(buildHead())

  const formWrap = el('div')
  container.appendChild(buildToolbar(formWrap))
  container.appendChild(buildFilter())
  container.appendChild(formWrap)

  const body = el('div')
  container.appendChild(body)
  listBody = body
  await loadList(body)
}

/* ------------------------------------------------------------------ */

function buildHead() {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'PRODUCTS · 产品管理'))
  head.appendChild(el('h1', 't-title page-title', '产品列表'))
  head.appendChild(el('p', 't-sub page-sub', '录入干眼相关产品；停用后不再出现在终端 / 经销商的产品统计口径中'))
  return head
}

function buildToolbar(formWrap) {
  const toolbar = el('div', 'toolbar')
  const btn = el('button', 'btn btn--primary', '新建产品')
  btn.addEventListener('click', () => {
    if (formWrap.firstChild) {
      clear(formWrap)
      return
    }
    formWrap.appendChild(buildProductForm(formWrap, null))
  })
  toolbar.appendChild(btn)
  return toolbar
}

function buildFilter() {
  const bar = el('div', 'toolbar')

  STATUS_FILTERS.forEach((f) => {
    const btn = el(
      'button',
      `btn btn--ghost${f.key === currentStatus ? ' btn--brand' : ''}`,
      f.label
    )
    btn.addEventListener('click', async () => {
      currentStatus = f.key
      bar.querySelectorAll('.btn').forEach((b) => b.classList.remove('btn--brand'))
      btn.classList.add('btn--brand')
      await reloadList()
    })
    bar.appendChild(btn)
  })

  // 机构筛选
  const orgSelect = el('select', 'field-input')
  orgSelect.style.maxWidth = '220px'
  const allOrgOpt = el('option', '', '全部机构')
  allOrgOpt.value = ''
  orgSelect.appendChild(allOrgOpt)
  loadOrgOptions()
    .then((orgs) => {
      orgs.forEach((o) => {
        const opt = el('option', '', o.name)
        opt.value = o.id
        orgSelect.appendChild(opt)
      })
      orgSelect.value = currentOrgId
    })
    .catch(() => {
      const opt = el('option', '', '机构列表加载失败')
      opt.disabled = true
      orgSelect.appendChild(opt)
    })
  orgSelect.addEventListener('change', async () => {
    currentOrgId = orgSelect.value
    await reloadList()
  })
  bar.appendChild(orgSelect)

  // 分类筛选（回车 / 失焦生效）
  const categoryInput = el('input', 'field-input')
  categoryInput.style.maxWidth = '180px'
  categoryInput.placeholder = '分类，如：药品'
  categoryInput.maxLength = 30
  categoryInput.value = currentCategory
  categoryInput.addEventListener('change', async () => {
    currentCategory = categoryInput.value.trim()
    await reloadList()
  })
  categoryInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') categoryInput.blur()
  })
  bar.appendChild(categoryInput)

  return bar
}

async function reloadList() {
  clear(listBody)
  await loadList(listBody)
}

async function loadList(body) {
  openEditRow = null
  body.appendChild(el('div', 'loading', '加载中…'))

  let data
  try {
    data = await api.adminProducts({
      status: currentStatus,
      orgId: currentOrgId,
      category: currentCategory,
    })
  } catch (err) {
    showError(body, `加载失败：${err.message}`)
    return
  }

  clear(body)

  const products = data.products || []
  if (products.length === 0) {
    body.appendChild(el('div', 'empty', '没有匹配的产品，点击「新建产品」创建'))
    return
  }

  body.appendChild(el('h2', 't-section', `共 ${data.total ?? products.length} 个产品`))
  body.appendChild(buildTable(products))
}

/* ------------------------------------------------------------------ */

function statusTag(status) {
  return status === 'active'
    ? el('span', 'tag tag--brand', '启用')
    : el('span', 'tag tag--danger', '已停用')
}

/** 数值降级显示：缺失 / 非数值 → 「—」（不编造 0） */
function numText(value) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '—'
}

/** 录入时间：2026/11/28 14:30；存量数据无该字段显示「—」 */
function createdAtText(ts) {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return '—'
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 表格列数（编辑行 td.colSpan 对齐用） */
const COL_COUNT = 10

function buildTable(products) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>名称</th>
        <th>品牌</th>
        <th>分类</th>
        <th>规格</th>
        <th>疗程(天)</th>
        <th>价格</th>
        <th>所属机构</th>
        <th>状态</th>
        <th>录入时间</th>
        <th>操作</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  products.forEach((prod) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', prod.name || '—'))
    tr.appendChild(el('td', '', prod.brand || '—'))
    tr.appendChild(el('td', '', prod.category || '—'))
    tr.appendChild(el('td', '', prod.spec || '—'))
    tr.appendChild(el('td', '', numText(prod.duration_days)))
    tr.appendChild(el('td', '', numText(prod.price)))
    tr.appendChild(el('td', '', prod.org_name || '—'))

    const tdStatus = el('td')
    tdStatus.appendChild(statusTag(prod.status))
    tr.appendChild(tdStatus)

    tr.appendChild(el('td', '', createdAtText(prod.created_at)))

    tr.appendChild(buildActions(prod, tr))
    tbody.appendChild(tr)
  })

  return table
}

function buildActions(prod, tr) {
  const td = el('td')

  const editBtn = el('button', 'btn btn--ghost', '编辑')
  editBtn.addEventListener('click', () => toggleEdit(prod, tr))
  td.appendChild(editBtn)

  if (prod.status === 'active') {
    const btn = el('button', 'btn btn--ghost', '停用')
    btn.addEventListener('click', () => handleToggle(prod, 'disabled'))
    td.appendChild(btn)
  } else {
    const btn = el('button', 'btn btn--primary', '启用')
    btn.addEventListener('click', () => handleToggle(prod, 'active'))
    td.appendChild(btn)
  }

  return td
}

/* ------------------------------------------------------------------ */
/* 新建 / 行内编辑（同一张表单，product 为空表示新建）                    */
/* ------------------------------------------------------------------ */

/** 机构下拉选项（listOrgs，失败不重试，重新打开表单即可恢复） */
function loadOrgOptions() {
  if (!orgOptionsPromise) {
    orgOptionsPromise = api.adminOrgs().then((data) => data.orgs || [])
  }
  return orgOptionsPromise
}

/**
 * 产品表单（新建 / 编辑共用）
 * 字段：名称 / 品牌 / 分类 / 规格 / 疗程天数 / 价格 / 所属机构
 * onCancel：编辑行场景下收起整行（缺省只清空表单）
 */
function buildProductForm(formWrap, product, onCancel) {
  const form = el('div', 'card card-pad')
  form.appendChild(el('h2', 't-section', product ? '编辑产品' : '新建产品'))

  const nameField = el('div', 'field')
  nameField.appendChild(el('label', 'field-label', '产品名称'))
  const nameInput = el('input', 'field-input')
  nameInput.placeholder = '如：玻璃酸钠滴眼液'
  nameInput.maxLength = 50
  nameInput.value = product ? product.name || '' : ''
  nameField.appendChild(nameInput)

  const brandField = el('div', 'field')
  brandField.appendChild(el('label', 'field-label', '品牌（选填）'))
  const brandInput = el('input', 'field-input')
  brandInput.placeholder = '如：恩颂'
  brandInput.maxLength = 50
  brandInput.value = product ? product.brand || '' : ''
  brandField.appendChild(brandInput)

  const categoryField = el('div', 'field')
  categoryField.appendChild(el('label', 'field-label', '分类（选填）'))
  const categoryInput = el('input', 'field-input')
  categoryInput.placeholder = '如：药品 / 器械 / 营养补充'
  categoryInput.maxLength = 30
  categoryInput.value = product ? product.category || '' : ''
  categoryField.appendChild(categoryInput)

  const specField = el('div', 'field')
  specField.appendChild(el('label', 'field-label', '规格（选填）'))
  const specInput = el('input', 'field-input')
  specInput.placeholder = '如：10ml:5mg'
  specInput.maxLength = 100
  specInput.value = product ? product.spec || '' : ''
  specField.appendChild(specInput)

  const durationField = el('div', 'field')
  durationField.appendChild(el('label', 'field-label', '疗程天数'))
  const durationInput = el('input', 'field-input')
  durationInput.type = 'number'
  durationInput.min = '0'
  durationInput.placeholder = '如：30'
  durationInput.value =
    product && typeof product.duration_days === 'number' ? String(product.duration_days) : ''
  durationField.appendChild(durationInput)

  const priceField = el('div', 'field')
  priceField.appendChild(el('label', 'field-label', '价格'))
  const priceInput = el('input', 'field-input')
  priceInput.type = 'number'
  priceInput.min = '0'
  priceInput.step = '0.01'
  priceInput.placeholder = '如：68'
  priceInput.value = product && typeof product.price === 'number' ? String(product.price) : ''
  priceField.appendChild(priceInput)

  const orgField = el('div', 'field')
  orgField.appendChild(el('label', 'field-label', '所属机构（选填）'))
  const orgSelect = el('select', 'field-input')
  const noneOpt = el('option', '', '（无）')
  noneOpt.value = ''
  orgSelect.appendChild(noneOpt)
  orgField.appendChild(orgSelect)

  loadOrgOptions()
    .then((orgs) => {
      orgs.forEach((o) => {
        const opt = el('option', '', o.name)
        opt.value = o.id
        orgSelect.appendChild(opt)
      })
      orgSelect.value = product ? product.org_id || '' : ''
    })
    .catch(() => {
      const opt = el('option', '', '机构列表加载失败，请收起后重试')
      opt.disabled = true
      orgSelect.appendChild(opt)
    })

  const error = el('div', 'notice notice--danger')
  error.hidden = true

  const actions = el('div', 'chip')
  const saveBtn = el('button', 'btn btn--primary', product ? '保存' : '创建')
  saveBtn.addEventListener('click', async () => {
    error.hidden = true

    const name = nameInput.value.trim()
    if (!name) {
      error.textContent = '请填写产品名称'
      error.hidden = false
      return
    }

    const durationDays = toNonNegative(durationInput.value)
    if (durationDays === null) {
      error.textContent = '请填写疗程天数'
      error.hidden = false
      return
    }
    if (Number.isNaN(durationDays)) {
      error.textContent = '疗程天数必须是非负数字'
      error.hidden = false
      return
    }

    const price = toNonNegative(priceInput.value)
    if (price === null) {
      error.textContent = '请填写产品价格'
      error.hidden = false
      return
    }
    if (Number.isNaN(price)) {
      error.textContent = '产品价格必须是非负数字'
      error.hidden = false
      return
    }

    const payload = {
      name,
      brand: brandInput.value.trim(),
      category: categoryInput.value.trim(),
      spec: specInput.value.trim(),
      duration_days: durationDays,
      price,
      org_id: orgSelect.value || null,
    }

    saveBtn.disabled = true
    try {
      if (product) {
        await api.updateProduct(product.id, payload)
      } else {
        await api.createProduct(payload)
      }
      clear(formWrap)
      await reloadList()
    } catch (err) {
      error.textContent = `保存失败：${err.message}`
      error.hidden = false
      saveBtn.disabled = false
    }
  })

  const cancelBtn = el('button', 'btn btn--ghost', '取消')
  cancelBtn.addEventListener('click', () => {
    if (product && openEditRow) openEditRow = null
    if (onCancel) {
      onCancel()
      return
    }
    clear(formWrap)
  })

  actions.appendChild(saveBtn)
  actions.appendChild(cancelBtn)

  form.appendChild(nameField)
  form.appendChild(brandField)
  form.appendChild(categoryField)
  form.appendChild(specField)
  form.appendChild(durationField)
  form.appendChild(priceField)
  form.appendChild(orgField)
  form.appendChild(error)
  form.appendChild(actions)
  return form
}

/** 非负数值解析：空 → null（必填报错）；非法 / 负数 → NaN */
function toNonNegative(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : NaN
}

/** 展开 / 收起某行的编辑表单（同一时间只展开一行） */
function toggleEdit(prod, anchorTr) {
  if (openEditRow) {
    const prev = openEditRow
    const prevProductId = prev.dataset.productId
    openEditRow = null
    prev.remove()
    if (prevProductId === prod.id) return // 同一行再点 = 收起
  }

  const editRow = buildEditRow(prod)
  editRow.dataset.productId = prod.id
  openEditRow = editRow
  anchorTr.after(editRow)
}

function buildEditRow(prod) {
  const tr = el('tr')
  const td = el('td')
  td.colSpan = COL_COUNT
  const formWrap = el('div')
  formWrap.appendChild(buildProductForm(formWrap, prod, () => tr.remove()))
  td.appendChild(formWrap)
  tr.appendChild(td)
  return tr
}

async function handleToggle(prod, status) {
  const label = status === 'active' ? '启用' : '停用'
  if (!confirm(`确认${label}「${prod.name}」？`)) return

  try {
    await api.setProductStatus(prod.id, status)
  } catch (err) {
    alert(`${label}失败：${err.message}`)
    return
  }

  await reloadList()
}
