import { api, el, clear, showError } from '/lib/api.js'
import { buildPatientTable, stat, fmt } from './terminal-stats.js'

/**
 * 连锁总部总览（terminal · 连锁总部）—— 由 terminal-stats.js 按层级分流进入
 *
 * 四块内容：
 *   1. 连锁汇总数字卡：总网点数 / 总患者数 / 总用药记录 / 临期复购（getChainOverview.summary）
 *   2. 各网点数据明细表：网点名 / 省 / 市 / 患者数 / 用药数 / 临期复购，可按列排序 + 按省筛选
 *   3. 网点下钻：点「患者群」看该网点名下患者（chainTerminalPatients → getTerminalPatients）
 *   4. 管理入口：新建网点（createTerminal）· 关联患者到网点（bindPatientTerminal 选网点）
 *
 * 数据口径（getChainOverview）：汇总按 org_id 维度；网点明细按 patient_terminal 归属，
 * 患者挂多网点时逐网点各计一次。后端降级字段返回 null，这里显示「—」，不把「取不到」伪装成 0。
 */
export async function renderChainOverview(container) {
  clear(container)
  container.appendChild(el('div', 'loading', '加载中…'))

  let overview
  try {
    overview = await api.chainOverview()
  } catch (err) {
    showError(container, `加载失败：${err.message}`)
    return
  }

  clear(container)
  // 排序 / 筛选状态放 state，管理操作后刷新数据不丢现场
  const state = { overview, sortKey: 'patientCount', sortDir: 'desc', province: '' }
  container.appendChild(buildHead(state.overview))

  const dataWrap = el('div')
  const drillWrap = el('div')
  container.appendChild(dataWrap)
  container.appendChild(drillWrap)

  const paint = () => {
    clear(dataWrap)
    dataWrap.appendChild(buildStatGrid(state.overview.summary))
    dataWrap.appendChild(buildTerminalSection(state, drillWrap))
  }

  /** 管理操作成功后重新拉数，就地刷新汇总卡与网点表 */
  const refresh = async () => {
    try {
      state.overview = await api.chainOverview()
    } catch {
      // 刷新失败保留旧数据，下次操作再试
    }
    clear(drillWrap)
    paint()
  }

  paint()
  container.appendChild(buildManageSection(state, refresh))
}

/* ------------------------------------------------------------------ */

function buildHead(overview) {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'CHAIN · 连锁总部'))

  const d = new Date()
  head.appendChild(el('h1', 't-title page-title', '连锁经营总览'))
  head.appendChild(
    el(
      'p',
      't-sub page-sub',
      `${overview.orgName || '本连锁'} · ${d.getMonth() + 1} 月 ${d.getDate()} 日 · 旗下网点患者、用药与复购一览`
    )
  )
  return head
}

function buildStatGrid(summary) {
  const grid = el('div', 'stat-grid')
  grid.appendChild(stat('总网点数', summary.terminalCount, '个', '旗下在册网点'))
  grid.appendChild(
    stat('总患者数', summary.patientCount, '位', '旗下网点关联患者（去重）', 'stat--accent')
  )
  grid.appendChild(stat('总用药记录', summary.usageCount, '条', '全连锁产品使用记录'))
  grid.appendChild(
    stat('临期复购', summary.repurchaseDue7d, '笔', `已逾期 ${fmt(summary.repurchaseOverdue)} 笔`, 'stat--warn')
  )
  return grid
}

/* ------------------------------------------------------------------ */
/* 网点数据明细（可排序 / 按省筛选 / 下钻）                                */
/* ------------------------------------------------------------------ */

/** 可排序列：患者数 / 用药数 / 临期复购为数值列 */
const SORTABLE_COLUMNS = {
  name: '网点名称',
  patientCount: '患者数',
  usageCount: '用药数',
  dueRepurchaseCount: '临期复购',
}

function buildTerminalSection(state, drillWrap) {
  const box = el('div', 'card')
  box.appendChild(el('h2', 't-section', '网点数据明细'))

  const meta = el('p', 't-sub')
  box.appendChild(meta)

  /* --- 按省筛选 --- */
  const toolbar = el('div', 'toolbar')
  const provinceSelect = el('select', 'field-input')
  provinceSelect.appendChild(buildOption('全部省份', ''))
  ;[...new Set((state.overview.terminals || []).map((r) => r.province).filter(Boolean))].forEach(
    (province) => provinceSelect.appendChild(buildOption(province, province))
  )
  provinceSelect.value = state.province
  provinceSelect.addEventListener('change', () => {
    state.province = provinceSelect.value
    renderList()
  })
  toolbar.appendChild(provinceSelect)
  box.appendChild(toolbar)

  const tableWrap = el('div')
  box.appendChild(tableWrap)

  function renderList() {
    clear(tableWrap)
    const list = visibleRows(state)
    meta.textContent =
      `共 ${list.length} 个网点` + (state.province ? ` · 筛选：${state.province}` : '')

    if (list.length === 0) {
      const empty = el('div', 'empty')
      empty.appendChild(el('div', 'empty-icon', '⌂'))
      empty.appendChild(el('span', 'empty-text', '没有匹配的网点'))
      tableWrap.appendChild(empty)
      return
    }

    tableWrap.appendChild(buildTable(list, state, renderList, drillWrap))
  }

  renderList()
  return box
}

/** 筛选 + 排序后的网点行；数值缺失（null）不参与比较、恒排最后 */
function visibleRows(state) {
  const rows = (state.overview.terminals || []).filter(
    (r) => !state.province || r.province === state.province
  )
  const { sortKey, sortDir } = state
  if (!sortKey) return rows

  const dir = sortDir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const va = a[sortKey]
    const vb = b[sortKey]
    const aMissing = va === null || va === undefined
    const bMissing = vb === null || vb === undefined
    if (aMissing && bMissing) return 0
    if (aMissing) return 1
    if (bMissing) return -1
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir
    return String(va).localeCompare(String(vb), 'zh') * dir
  })
}

function buildTable(list, state, rerender, drillWrap) {
  const table = el('table', 'table')
  const thead = el('thead')
  const headRow = el('tr')

  const columns = [
    { key: 'name', label: '网点名称' },
    { key: '', label: '省' },
    { key: '', label: '市' },
    { key: 'patientCount', label: '患者数' },
    { key: 'usageCount', label: '用药数' },
    { key: 'dueRepurchaseCount', label: '临期复购' },
    { key: '', label: '操作' },
  ]

  columns.forEach((c) => {
    const th = el('th')
    const sortable = c.key && SORTABLE_COLUMNS[c.key]
    const active = state.sortKey === c.key
    th.textContent = c.label + (active ? (state.sortDir === 'asc' ? ' ↑' : ' ↓') : '')
    if (sortable) {
      th.addEventListener('click', () => {
        if (state.sortKey === c.key) {
          state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc'
        } else {
          state.sortKey = c.key
          state.sortDir = c.key === 'name' ? 'asc' : 'desc'
        }
        rerender()
      })
    }
    headRow.appendChild(th)
  })
  thead.appendChild(headRow)
  table.appendChild(thead)

  const tbody = el('tbody')
  list.forEach((row) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', row.name || '—'))
    tr.appendChild(el('td', '', row.province || '—'))
    tr.appendChild(el('td', '', row.city || '—'))
    tr.appendChild(el('td', 'tnum', fmt(row.patientCount)))
    tr.appendChild(el('td', 'tnum', fmt(row.usageCount)))
    tr.appendChild(el('td', 'tnum', fmt(row.dueRepurchaseCount)))

    const tdAction = el('td')
    const drillBtn = el('button', 'btn btn--ghost', '患者群')
    drillBtn.addEventListener('click', () => showTerminalDrill(row, drillWrap))
    tdAction.appendChild(drillBtn)
    tr.appendChild(tdAction)

    tbody.appendChild(tr)
  })
  table.appendChild(tbody)

  return table
}

/* ------------------------------------------------------------------ */
/* 网点下钻：该网点患者群（复用单店视图患者表）                            */
/* ------------------------------------------------------------------ */

function showTerminalDrill(row, drillWrap) {
  clear(drillWrap)

  const box = el('div', 'card')
  box.appendChild(el('h2', 't-section', `网点患者群 · ${row.name}`))
  const meta = el('p', 't-sub', '加载中…')
  box.appendChild(meta)

  const actions = el('div', 'chip')
  const backBtn = el('button', 'btn btn--ghost', '返回明细')
  backBtn.addEventListener('click', () => clear(drillWrap))
  actions.appendChild(backBtn)
  box.appendChild(actions)

  const tableWrap = el('div')
  box.appendChild(tableWrap)
  drillWrap.appendChild(box)

  api
    .chainTerminalPatients(row.terminalId)
    .then((data) => {
      const patients = (data && data.patients) || []
      meta.textContent = `共 ${patients.length} 位患者`
      clear(tableWrap)

      if (patients.length === 0) {
        const empty = el('div', 'empty')
        empty.appendChild(el('div', 'empty-icon', '☰'))
        empty.appendChild(el('span', 'empty-text', '该网点暂无关联患者'))
        empty.appendChild(el('span', 'empty-hint', '在「网点管理」用患者 6 位绑定码关联到该网点'))
        tableWrap.appendChild(empty)
        return
      }

      tableWrap.appendChild(buildPatientTable(patients))
    })
    .catch((err) => {
      meta.textContent = ''
      clear(tableWrap)
      const warn = el('div', 'notice notice--danger')
      warn.textContent = `患者列表加载失败：${err.message}`
      tableWrap.appendChild(warn)
    })
}

/* ------------------------------------------------------------------ */
/* 管理入口：新建网点 / 关联患者到网点                                    */
/* ------------------------------------------------------------------ */

function buildManageSection(state, refresh) {
  const box = el('div', 'card')
  box.appendChild(el('h2', 't-section', '网点管理'))

  const formWrap = el('div')
  const actions = el('div', 'chip')

  const openForm = (build) => {
    const wasOpen = !!formWrap.firstChild
    clear(formWrap)
    if (!wasOpen) formWrap.appendChild(build())
  }

  const createBtn = el('button', 'btn btn--primary', '新建网点')
  createBtn.addEventListener('click', () => openForm(() => buildCreateForm(state, formWrap, refresh)))
  const bindBtn = el('button', 'btn btn--ghost', '关联患者到网点')
  bindBtn.addEventListener('click', () => openForm(() => buildBindForm(state, formWrap, refresh)))

  actions.appendChild(createBtn)
  actions.appendChild(bindBtn)
  box.appendChild(actions)
  box.appendChild(formWrap)
  return box
}

/** 新建网点（createTerminal；orgId 由服务端强制为本连锁） */
function buildCreateForm(state, formWrap, refresh) {
  const form = el('div', 'card-pad')
  const notice = el('div', 'notice')
  notice.hidden = true

  const nameField = el('div', 'field')
  nameField.appendChild(el('label', 'field-label', '网点名称'))
  const nameInput = el('input', 'field-input')
  nameInput.placeholder = '如：康明大药房（新店）'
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
  const submitBtn = el('button', 'btn btn--primary', '创建')
  submitBtn.addEventListener('click', async () => {
    notice.hidden = true
    const name = nameInput.value.trim()
    if (!name) {
      notice.className = 'notice notice--danger'
      notice.textContent = '请填写网点名称'
      notice.hidden = false
      return
    }

    submitBtn.disabled = true
    try {
      await api.createTerminal({
        orgId: state.overview.orgId,
        name,
        province: provinceInput.value.trim(),
        city: cityInput.value.trim(),
      })
      notice.className = 'notice'
      notice.textContent = '创建成功'
      notice.hidden = false
      nameInput.value = ''
      provinceInput.value = ''
      cityInput.value = ''
      await refresh()
    } catch (err) {
      notice.className = 'notice notice--danger'
      notice.textContent = `创建失败：${err.message}`
      notice.hidden = false
    } finally {
      submitBtn.disabled = false
    }
  })

  const cancelBtn = el('button', 'btn btn--ghost', '取消')
  cancelBtn.addEventListener('click', () => clear(formWrap))

  actions.appendChild(submitBtn)
  actions.appendChild(cancelBtn)

  form.appendChild(nameField)
  form.appendChild(provinceField)
  form.appendChild(cityField)
  form.appendChild(notice)
  form.appendChild(actions)
  return form
}

/** 把患者关联到旗下网点（bindPatientTerminal：6 位绑定码 + 选网点） */
function buildBindForm(state, formWrap, refresh) {
  const form = el('div', 'card-pad')
  const notice = el('div', 'notice')
  notice.hidden = true

  const terminalField = el('div', 'field')
  terminalField.appendChild(el('label', 'field-label', '所属网点'))
  const terminalSelect = el('select', 'field-input')
  terminalSelect.appendChild(buildOption('请选择网点', ''))
  ;(state.overview.terminals || []).forEach((t) => {
    terminalSelect.appendChild(buildOption(`${t.name}`, t.terminalId))
  })
  terminalField.appendChild(terminalSelect)

  const codeField = el('div', 'field')
  codeField.appendChild(el('label', 'field-label', '患者 6 位绑定码'))
  const codeInput = el('input', 'field-input')
  codeInput.placeholder = '如：A1B2C3（小程序「我的」页出示）'
  codeInput.maxLength = 6
  codeField.appendChild(codeInput)

  const actions = el('div', 'chip')
  const submitBtn = el('button', 'btn btn--primary', '关联患者')
  submitBtn.addEventListener('click', async () => {
    notice.hidden = true
    const terminalId = terminalSelect.value
    const userCode = codeInput.value.trim().toUpperCase()
    if (!terminalId) {
      notice.className = 'notice notice--danger'
      notice.textContent = '请选择所属网点'
      notice.hidden = false
      return
    }
    if (!/^[A-Z0-9]{6}$/.test(userCode)) {
      notice.className = 'notice notice--danger'
      notice.textContent = '请输入 6 位患者绑定码（字母 + 数字）'
      notice.hidden = false
      return
    }

    submitBtn.disabled = true
    try {
      const res = await api.bindPatientTerminal({ userCode, terminalId })
      notice.className = 'notice'
      notice.textContent = res.message || '关联成功'
      notice.hidden = false
      codeInput.value = ''
      await refresh()
    } catch (err) {
      notice.className = 'notice notice--danger'
      notice.textContent = `关联失败：${err.message}`
      notice.hidden = false
    } finally {
      submitBtn.disabled = false
    }
  })

  const cancelBtn = el('button', 'btn btn--ghost', '取消')
  cancelBtn.addEventListener('click', () => clear(formWrap))

  actions.appendChild(submitBtn)
  actions.appendChild(cancelBtn)

  form.appendChild(terminalField)
  form.appendChild(codeField)
  form.appendChild(notice)
  form.appendChild(actions)
  return form
}

/* ------------------------------------------------------------------ */

function buildOption(text, value) {
  const opt = el('option', '', text)
  opt.value = value
  return opt
}
