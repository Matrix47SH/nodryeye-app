import { api, el, clear, showError } from '/lib/api.js'
import { buildAttrBadge, buildAttrFields, setAttributes } from '/lib/attr-ui.js'

/**
 * Admin：产品管理
 *
 * 产品 = 可购买实体（不再从属于任何机构，任何机构都能用系统里的产品）。
 * 列表列：名称 / 品牌 / 分类 / 规格 / 疗程 / 价格 / 注册证号 / 状态 / 录入时间 / 操作，
 * 按状态、分类筛选；支持新建产品、行内编辑、启用 / 停用。
 *
 * 字段口径同 src/utils/types.ts Product（duration_days / registration_no），
 * 数值缺失降级显示「—」，不编造。
 */

const STATUS_FILTERS = [
  { key: '', label: '全部' },
  { key: 'active', label: '启用' },
  { key: 'disabled', label: '停用' },
]

let currentStatus = ''
let currentCategory = ''
/** 列表容器引用（新建 / 编辑 / 启停后就地刷新用） */
let listBody = null
/** 当前展开的「编辑」行（同一时间只展开一行） */
let openEditRow = null

export async function renderProducts(container) {
  clear(container)
  container.appendChild(buildHead())

  const formWrap = el('div')
  container.appendChild(buildToolbar(formWrap))
  container.appendChild(buildFilter())

  const body = el('div')
  container.appendChild(body)
  listBody = body
  await loadList(body)

  // 新建表单放在列表下方：先看已有产品，需要时再往下展开录入区
  container.appendChild(formWrap)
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
      category: currentCategory,
    })
  } catch (err) {
    showError(body, `加载失败：${err.message}`)
    return
  }

  clear(body)

  // 主要属性字典（单一来源在云函数，表单下拉与徽章都用它）
  setAttributes(data.attributes)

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
const COL_COUNT = 11

function buildTable(products) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>名称</th>
        <th>品牌</th>
        <th>分类</th>
        <th>主要属性</th>
        <th>规格</th>
        <th>疗程(天)</th>
        <th>价格</th>
        <th>注册证号</th>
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

    const tdAttr = el('td')
    tdAttr.appendChild(buildAttrBadge(prod))
    tr.appendChild(tdAttr)

    tr.appendChild(el('td', '', prod.spec || '—'))
    tr.appendChild(el('td', '', numText(prod.duration_days)))
    tr.appendChild(el('td', '', numText(prod.price)))
    tr.appendChild(el('td', '', prod.registration_no || '—'))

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

/**
 * 产品表单（新建 / 编辑共用）
 * 字段：名称 / 品牌 / 分类 / 主要属性归类 / 规格 / 疗程天数 / 价格 / 注册证号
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

  const registrationField = el('div', 'field')
  registrationField.appendChild(el('label', 'field-label', '注册证号（选填）'))
  const registrationInput = el('input', 'field-input')
  registrationInput.placeholder = '如：粤械注准20203140215'
  registrationInput.maxLength = 50
  registrationInput.value = product ? product.registration_no || '' : ''
  registrationField.appendChild(registrationInput)

  // 主要属性归类（干眼病因侧 + 能力值 1-5，游戏化「武器」底座）
  const attrFields = buildAttrFields(product)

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
      registration_no: registrationInput.value.trim(),
      ...attrFields.values(),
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
  form.appendChild(registrationField)
  form.appendChild(attrFields.wrap)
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
