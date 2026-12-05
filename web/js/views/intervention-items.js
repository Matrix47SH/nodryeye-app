import { api, el, clear, showError } from '/lib/api.js'
import { buildAttrBadge, buildAttrFields, setAttributes } from '/lib/attr-ui.js'

/**
 * Admin：干预项目管理
 *
 * 干预项目 = 患者打卡页上所有可勾选的项目（行为类 + 商品类），
 * 与「产品」是两层关系：product_id 非空表示该干预由某个产品实现，
 * 患者打卡后自动写 patient_product_usage，复购统计才有数据。
 *
 * 列表列：项目名称 / 分类 / 关联产品 / 每次用量 / 建议疗程 / 来源 / 状态 / 操作。
 *   - 分类显示中文标签：预置 4 类走 PRESET_CATEGORIES，自建分类查 categories 表 label
 *   - 关联产品显示产品名（product_id → 产品表）
 *
 * 操作：给未关联产品的项目选产品（行内展开）；pending 项给「通过 / 驳回」。
 *
 * 新建干预项目表单放在列表下方，与其他 admin 页保持一致。
 */

/** 预置分类（与 cloud/functions/_shared/catalog-actions.js PRESET_CATEGORIES 同步） */
const PRESET_CATEGORIES = [
  { key: 'drug', label: '药品' },
  { key: 'device', label: '器械' },
  { key: 'home', label: '居家护理' },
  { key: 'self', label: '自护理' },
]

/** 来源标签 */
const SOURCE_LABELS = {
  preset: '预置',
  admin: '管理员',
  doctor: '医生',
  patient: '患者',
  user: '自建',
}

/** 表格列数（行内展开的 td.colSpan 对齐用） */
const COL_COUNT = 9

/** 当前筛选的分类 key（空 = 全部） */
let currentCategory = ''
/** 分类字典：key → label（预置 4 类 + 自建分类） */
let categoryLabels = new Map(PRESET_CATEGORIES.map((c) => [c.key, c.label]))
/** 产品列表（关联产品下拉的数据源） */
let productOptions = []
/** 列表容器引用（操作后就地刷新用） */
let listBody = null

export async function renderInterventionItems(container) {
  clear(container)
  // 每次进入重置筛选：筛选条初始高亮「全部分类」，避免残留筛选与高亮不一致
  currentCategory = ''
  container.appendChild(buildHead())

  const formWrap = el('div')
  container.appendChild(buildToolbar(formWrap))
  container.appendChild(buildFilter())

  const body = el('div')
  container.appendChild(body)
  listBody = body
  await loadList(body)

  // 新建表单放在列表下方：先看已有项目，需要时再往下展开录入区
  container.appendChild(formWrap)
}

/* ------------------------------------------------------------------ */
/* 头部 / 工具条 / 筛选                                                 */
/* ------------------------------------------------------------------ */

function buildHead() {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'INTERVENTION ITEMS · 干预项目'))
  head.appendChild(el('h1', 't-title page-title', '干预项目管理'))
  head.appendChild(
    el(
      'p',
      't-sub page-sub',
      '维护患者打卡页的可选项目；关联产品后，患者打卡会自动写入产品使用与复购记录'
    )
  )
  return head
}

function buildToolbar(formWrap) {
  const toolbar = el('div', 'toolbar')
  const btn = el('button', 'btn btn--primary', '新建干预项目')
  btn.addEventListener('click', () => {
    if (formWrap.firstChild) {
      clear(formWrap)
      return
    }
    formWrap.appendChild(buildCreateForm(formWrap))
  })
  toolbar.appendChild(btn)
  return toolbar
}

/** 分类筛选（全部 / 预置 4 类 / 自建分类） */
function buildFilter() {
  const bar = el('div', 'toolbar')

  /** 选中某个分类：更新高亮 + 重载列表 */
  const selectCategory = async (key, btn) => {
    currentCategory = key
    bar.querySelectorAll('.btn').forEach((b) => b.classList.remove('btn--brand'))
    btn.classList.add('btn--brand')
    await reloadList()
  }

  const allBtn = el('button', 'btn btn--ghost btn--brand', '全部分类')
  allBtn.addEventListener('click', () => selectCategory('', allBtn))
  bar.appendChild(allBtn)

  PRESET_CATEGORIES.forEach((c) => {
    const btn = el('button', 'btn btn--ghost', c.label)
    btn.addEventListener('click', () => selectCategory(c.key, btn))
    bar.appendChild(btn)
  })

  // 自建分类在分类字典加载后补上
  loadCategories().then((list) => {
    list
      .filter((c) => c.source !== 'preset')
      .forEach((c) => {
        const btn = el('button', 'btn btn--ghost', c.label)
        btn.addEventListener('click', () => selectCategory(c.key, btn))
        bar.appendChild(btn)
      })
  })

  return bar
}

/* ------------------------------------------------------------------ */
/* 数据加载                                                            */
/* ------------------------------------------------------------------ */

/**
 * 拉分类字典（预置 4 类 + 自建分类）
 *
 * 失败时静默降级为只保留预置 4 类 —— 页面仍可用，只是不展示自建分类。
 */
async function loadCategories() {
  try {
    const data = await api.interventionCategories()
    const list = data.categories || []
    categoryLabels = new Map(
      list.map((c) => [c.key, c.label]).concat(PRESET_CATEGORIES.map((c) => [c.key, c.label]))
    )
    return list
  } catch {
    return PRESET_CATEGORIES.map((c) => ({ ...c, source: 'preset', status: 'approved' }))
  }
}

/** 拉产品列表（关联产品下拉的数据源） */
async function loadProducts() {
  try {
    const data = await api.adminProducts()
    productOptions = data.products || []
    return productOptions
  } catch {
    productOptions = []
    return productOptions
  }
}

async function reloadList() {
  if (!listBody) return
  clear(listBody)
  await loadList(listBody)
}

async function loadList(body) {
  body.appendChild(el('div', 'loading', '加载中…'))

  // 分类字典与产品列表并行拉取：前者决定分类列的中文标签，后者决定关联产品列
  let data
  try {
    const [listResult] = await Promise.all([api.interventionItems(currentCategory), loadCategories()])
    data = listResult
  } catch (err) {
    showError(body, `加载失败：${err.message}`)
    return
  }

  await loadProducts()

  clear(body)

  // 主要属性字典（单一来源在云函数，徽章与表单下拉都用它）
  setAttributes(data.attributes)

  const items = data.items || []
  if (items.length === 0) {
    body.appendChild(el('div', 'empty', '没有匹配的干预项目，点击「新建干预项目」创建'))
    return
  }

  body.appendChild(el('h2', 't-section', `共 ${data.total ?? items.length} 个干预项目`))
  body.appendChild(buildTable(items))
}

/* ------------------------------------------------------------------ */
/* 表格                                                                */
/* ------------------------------------------------------------------ */

/** 分类 key → 中文标签；查不到时回退显示原始 key（不编造） */
function categoryText(key) {
  if (!key) return '—'
  return categoryLabels.get(key) || key
}

/** 关联产品：product_id → 产品名；没有 product_id 显示「行为类」 */
function productText(item) {
  if (!item.product_id) return '行为类'
  const hit = productOptions.find((p) => p.id === item.product_id)
  return hit ? hit.name : item.product_name || item.product_id
}

function statusTag(status) {
  if (status === 'approved') return el('span', 'tag tag--brand', '已通过')
  if (status === 'rejected') return el('span', 'tag tag--danger', '已驳回')
  return el('span', 'tag tag--accent', '待审批')
}

function sourceTag(source) {
  const label = SOURCE_LABELS[source] || SOURCE_LABELS.user
  return el('span', 'tag tag--neutral', label)
}

/** 数值降级显示：缺失 / 非数值 → 「—」（不编造 0） */
function numText(value) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '—'
}

function buildTable(items) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>项目名称</th>
        <th>分类</th>
        <th>主要属性</th>
        <th>关联产品</th>
        <th>每次用量</th>
        <th>建议疗程(天)</th>
        <th>来源</th>
        <th>状态</th>
        <th>操作</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  items.forEach((item) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', item.name || '—'))
    tr.appendChild(el('td', '', categoryText(item.category_key)))

    const tdAttr = el('td')
    tdAttr.appendChild(buildAttrBadge(item))
    tr.appendChild(tdAttr)

    tr.appendChild(el('td', '', productText(item)))
    tr.appendChild(el('td', '', numText(item.qty_per_use)))
    tr.appendChild(el('td', '', numText(item.cycle_days)))

    const tdSource = el('td')
    tdSource.appendChild(sourceTag(item.source))
    tr.appendChild(tdSource)

    const tdStatus = el('td')
    tdStatus.appendChild(statusTag(item.status))
    if (item.status === 'rejected' && item.rejected_reason) {
      tdStatus.appendChild(el('div', 't-sub', `原因：${item.rejected_reason}`))
    }
    tr.appendChild(tdStatus)

    tr.appendChild(buildActions(item))
    tbody.appendChild(tr)
  })

  return table
}

/* ------------------------------------------------------------------ */
/* 行内操作                                                            */
/* ------------------------------------------------------------------ */

/** 当前展开的「关联产品」行（同一时间只展开一行） */
let openLinkRow = null

function buildActions(item) {
  const td = el('td')
  const wrap = el('div', 'chip')

  // 未关联产品的项目给「关联产品」；已关联的给「更换产品」
  const linkBtn = el('button', 'btn btn--ghost', item.product_id ? '更换产品' : '关联产品')
  linkBtn.addEventListener('click', () => toggleLink(item, td))
  wrap.appendChild(linkBtn)

  // pending 态给通过 / 驳回
  if (item.status === 'pending') {
    const approveBtn = el('button', 'btn btn--primary', '通过')
    approveBtn.addEventListener('click', () => handleApprove(item))
    wrap.appendChild(approveBtn)

    const rejectBtn = el('button', 'btn btn--ghost', '驳回')
    rejectBtn.addEventListener('click', () => handleReject(item))
    wrap.appendChild(rejectBtn)
  }

  td.appendChild(wrap)
  return td
}

/** 展开 / 收起「关联产品」行内表单 */
function toggleLink(item, anchorTd) {
  const row = anchorTd.parentElement
  if (openLinkRow) {
    const prev = openLinkRow
    openLinkRow = null
    prev.remove()
    if (prev.dataset.itemId === item.id) return // 同一行再点 = 收起
  }

  const linkRow = buildLinkRow(item)
  linkRow.dataset.itemId = item.id
  openLinkRow = linkRow
  row.after(linkRow)
}

/** 关联产品行内表单：产品下拉 + 确认 / 取消 */
function buildLinkRow(item) {
  const tr = el('tr')
  const td = el('td')
  td.colSpan = COL_COUNT

  const form = el('div', 'card card-pad')

  const field = el('div', 'field')
  field.appendChild(el('label', 'field-label', `为「${item.name}」关联产品`))

  const select = el('select', 'field-input')
  const noneOpt = el('option', '', '（不关联 —— 行为类干预）')
  noneOpt.value = ''
  select.appendChild(noneOpt)
  productOptions.forEach((p) => {
    const opt = el('option', '', `${p.name}（${p.brand || '无品牌'} · ${p.category || '未分类'}）`)
    opt.value = p.id
    select.appendChild(opt)
  })
  select.value = item.product_id || ''
  field.appendChild(select)
  form.appendChild(field)

  if (productOptions.length === 0) {
    form.appendChild(el('div', 't-sub', '暂无产品，请先在「产品管理」录入产品'))
  }

  const error = el('div', 'notice notice--danger')
  error.hidden = true
  form.appendChild(error)

  const actions = el('div', 'chip')

  const saveBtn = el('button', 'btn btn--primary', '确认关联')
  saveBtn.addEventListener('click', async () => {
    error.hidden = true
    saveBtn.disabled = true
    try {
      await api.linkInterventionProduct(item.id, select.value)
      tr.remove()
      openLinkRow = null
      await reloadList()
    } catch (err) {
      error.textContent = `关联失败：${err.message}`
      error.hidden = false
      saveBtn.disabled = false
    }
  })
  actions.appendChild(saveBtn)

  const cancelBtn = el('button', 'btn btn--ghost', '取消')
  cancelBtn.addEventListener('click', () => {
    tr.remove()
    openLinkRow = null
  })
  actions.appendChild(cancelBtn)

  form.appendChild(actions)
  td.appendChild(form)
  tr.appendChild(td)
  return tr
}

async function handleApprove(item) {
  if (!confirm(`确认通过「${item.name}」？通过后该干预将对所有用户生效。`)) return
  try {
    await api.approveInterventionItem(item.id)
    await reloadList()
  } catch (err) {
    alert(`通过失败：${err.message}`)
  }
}

async function handleReject(item) {
  const reason = prompt(`驳回「${item.name}」的原因（可留空）：`, '')
  if (reason === null) return
  try {
    await api.rejectInterventionItem(item.id, reason.trim())
    await reloadList()
  } catch (err) {
    alert(`驳回失败：${err.message}`)
  }
}

/* ------------------------------------------------------------------ */
/* 新建干预项目                                                        */
/* ------------------------------------------------------------------ */

/**
 * 新建干预项目表单
 *
 * 字段：名称 / 分类 / 关联产品 / 每次用量 / 建议疗程天数
 * 关联产品可不选 —— 不选 = 行为类干预（不产生复购记录）。
 */
function buildCreateForm(formWrap) {
  const form = el('div', 'card card-pad')
  form.appendChild(el('h2', 't-section', '新建干预项目'))

  const nameField = el('div', 'field')
  nameField.appendChild(el('label', 'field-label', '项目名称'))
  const nameInput = el('input', 'field-input')
  nameInput.placeholder = '如：玻璃酸钠滴眼液'
  nameInput.maxLength = 30
  nameField.appendChild(nameInput)
  form.appendChild(nameField)

  const categoryField = el('div', 'field')
  categoryField.appendChild(el('label', 'field-label', '分类'))
  const categorySelect = el('select', 'field-input')
  categorySelect.appendChild(el('option', '', '加载分类…'))
  categoryField.appendChild(categorySelect)
  form.appendChild(categoryField)

  // 分类字典异步填充（预置 4 类 + 自建分类）
  loadCategories().then((list) => {
    clear(categorySelect)
    list.forEach((c) => {
      const opt = el('option', '', c.label)
      opt.value = c.key
      categorySelect.appendChild(opt)
    })
    if (list.length === 0) {
      clear(categorySelect)
      categorySelect.appendChild(el('option', '', '（暂无分类）'))
    }
  })

  const productField = el('div', 'field')
  productField.appendChild(el('label', 'field-label', '关联产品（选填）'))
  const productSelect = el('select', 'field-input')
  productSelect.appendChild(el('option', '', '加载产品…'))
  productField.appendChild(productSelect)
  form.appendChild(productField)

  loadProducts().then((list) => {
    clear(productSelect)
    const noneOpt = el('option', '', '不关联（行为类干预）')
    noneOpt.value = ''
    productSelect.appendChild(noneOpt)
    list.forEach((p) => {
      const opt = el('option', '', `${p.name}（${p.brand || '无品牌'} · ${p.category || '未分类'}）`)
      opt.value = p.id
      productSelect.appendChild(opt)
    })
    if (list.length === 0) {
      clear(productSelect)
      productSelect.appendChild(el('option', '', '（暂无产品，可稍后关联）'))
    }
  })

  const qtyField = el('div', 'field')
  qtyField.appendChild(el('label', 'field-label', '每次用量'))
  const qtyInput = el('input', 'field-input')
  qtyInput.type = 'number'
  qtyInput.min = '1'
  qtyInput.placeholder = '如：1'
  qtyInput.value = '1'
  qtyField.appendChild(qtyInput)
  form.appendChild(qtyField)

  const cycleField = el('div', 'field')
  cycleField.appendChild(el('label', 'field-label', '建议疗程天数'))
  const cycleInput = el('input', 'field-input')
  cycleInput.type = 'number'
  cycleInput.min = '1'
  cycleInput.placeholder = '如：30'
  cycleInput.value = '30'
  cycleField.appendChild(cycleInput)
  form.appendChild(cycleField)

  // 主要属性归类（干眼病因侧 + 能力值 1-5，游戏化「武器」底座）
  const attrFields = buildAttrFields(null)
  form.appendChild(attrFields.wrap)

  const error = el('div', 'notice notice--danger')
  error.hidden = true
  form.appendChild(error)

  const actions = el('div', 'chip')

  const saveBtn = el('button', 'btn btn--primary', '创建')
  saveBtn.addEventListener('click', async () => {
    error.hidden = true

    const name = nameInput.value.trim()
    if (!name) {
      error.textContent = '请填写干预项目名称'
      error.hidden = false
      return
    }

    const categoryKey = categorySelect.value
    if (!categoryKey) {
      error.textContent = '请选择干预分类'
      error.hidden = false
      return
    }

    const qtyPerUse = toPositiveInt(qtyInput.value)
    if (qtyPerUse === null) {
      error.textContent = '每次用量必须是正整数'
      error.hidden = false
      return
    }

    const cycleDays = toPositiveInt(cycleInput.value)
    if (cycleDays === null) {
      error.textContent = '建议疗程天数必须是正整数'
      error.hidden = false
      return
    }

    saveBtn.disabled = true
    try {
      await api.createInterventionItem({
        name,
        category_key: categoryKey,
        product_id: productSelect.value || null,
        qty_per_use: qtyPerUse,
        cycle_days: cycleDays,
        ...attrFields.values(),
      })
      clear(formWrap)
      await reloadList()
    } catch (err) {
      error.textContent = `创建失败：${err.message}`
      error.hidden = false
      saveBtn.disabled = false
    }
  })
  actions.appendChild(saveBtn)

  const cancelBtn = el('button', 'btn btn--ghost', '取消')
  cancelBtn.addEventListener('click', () => clear(formWrap))
  actions.appendChild(cancelBtn)

  form.appendChild(actions)
  return form
}

/** 正整数解析：空 / 非法 / ≤0 → null（由调用方报友好错误） */
function toPositiveInt(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.floor(n)
}
