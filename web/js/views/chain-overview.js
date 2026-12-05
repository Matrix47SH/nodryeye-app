import { api, el, clear, showError } from '/lib/api.js'
import { buildPatientTable, buildQrcodeSection, stat, fmt } from './terminal-stats.js'

/**
 * 连锁总部总览（terminal · 连锁总部）—— 由 terminal-stats.js 按层级分流进入
 *
 * 三块内容（需求 2：排版整理，术语统一为「终端」）：
 *   1. 连锁汇总数字卡：终端总数 / 总患者数 / 总用药记录 / 临期复购（getChainOverview.summary）
 *   2. 终端数据明细表：终端名 / 省 / 市 / 患者数（扫码 / 手动绑定拆分）/ 用药数 / 临期复购，
 *      可按列排序 + 按省筛选；点「患者群 / 二维码」下钻
 *   3. 管理入口（列表下方）：新建终端（createTerminal）
 *
 * 绑定口径（需求 2 / 3）：患者绑定是终端自己的事 —— 总部不再「把患者关联到网点」，
 * 该表单已移除，改为提示各终端在自己的管理页出码、患者扫码自动绑定。
 *
 * 数据口径（getChainOverview）：汇总与明细都按名下患者（patient_terminal 归属）；
 * 患者挂多终端时明细逐终端各计一次，汇总按患者去重。
 * 后端降级字段返回 null，这里显示「—」，不把「取不到」伪装成 0。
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

  /** 管理操作成功后重新拉数，就地刷新汇总卡与终端表 */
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
  // 管理入口固定放列表下方（与 admin 终端管理页一致），避免和数据表抢视线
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
      `${overview.orgName || '本连锁'} · ${d.getMonth() + 1} 月 ${d.getDate()} 日 · 旗下终端患者、用药与复购一览`
    )
  )
  return head
}

function buildStatGrid(summary) {
  const grid = el('div', 'stat-grid')
  grid.appendChild(stat('终端总数', summary.terminalCount, '个', '旗下在册终端'))
  grid.appendChild(
    stat('总患者数', summary.patientCount, '位', '旗下终端关联患者（去重）', 'stat--accent')
  )
  grid.appendChild(stat('总用药记录', summary.usageCount, '条', '全连锁产品使用记录'))
  grid.appendChild(
    stat('临期复购', summary.repurchaseDue7d, '笔', `已逾期 ${fmt(summary.repurchaseOverdue)} 笔`, 'stat--warn')
  )
  return grid
}

/* ------------------------------------------------------------------ */
/* 终端数据明细（可排序 / 按省筛选 / 下钻）                                */
/* ------------------------------------------------------------------ */

/** 可排序列：患者数 / 扫码绑定 / 用药数 / 临期复购为数值列 */
const SORTABLE_COLUMNS = {
  name: '终端名称',
  patientCount: '患者数',
  scanBoundCount: '扫码绑定',
  usageCount: '用药数',
  dueRepurchaseCount: '临期复购',
}

function buildTerminalSection(state, drillWrap) {
  const box = el('div', 'card')
  box.appendChild(el('h2', 't-section', '终端数据明细'))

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
      `共 ${list.length} 个终端` + (state.province ? ` · 筛选：${state.province}` : '')

    if (list.length === 0) {
      const empty = el('div', 'empty')
      empty.appendChild(el('div', 'empty-icon', '⌂'))
      empty.appendChild(el('span', 'empty-text', '没有匹配的终端'))
      tableWrap.appendChild(empty)
      return
    }

    tableWrap.appendChild(buildTable(list, state, renderList, drillWrap))
  }

  renderList()
  return box
}

/** 筛选 + 排序后的终端行；数值缺失（null）不参与比较、恒排最后 */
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
    { key: 'name', label: '终端名称' },
    { key: '', label: '省' },
    { key: '', label: '市' },
    { key: 'patientCount', label: '患者数' },
    { key: 'scanBoundCount', label: '扫码绑定' },
    { key: 'manualBoundCount', label: '手动关联' },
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
    // 绑定来源拆分（patient_terminal.source）：扫码自动绑定 / 手动关联
    tr.appendChild(el('td', 'tnum', fmt(row.scanBoundCount)))
    tr.appendChild(el('td', 'tnum', fmt(row.manualBoundCount)))
    tr.appendChild(el('td', 'tnum', fmt(row.usageCount)))
    tr.appendChild(el('td', 'tnum', fmt(row.dueRepurchaseCount)))

    const tdAction = el('td')
    const drillBtn = el('button', 'btn btn--ghost', '患者群')
    drillBtn.addEventListener('click', () => showTerminalDrill(row, drillWrap))
    tdAction.appendChild(drillBtn)

    const qrBtn = el('button', 'btn btn--ghost', '二维码')
    qrBtn.addEventListener('click', () => showTerminalQrcode(row, drillWrap))
    tdAction.appendChild(qrBtn)

    tr.appendChild(tdAction)

    tbody.appendChild(tr)
  })
  table.appendChild(tbody)

  return table
}

/* ------------------------------------------------------------------ */
/* 终端下钻：该终端患者群（复用单店视图患者表）                            */
/* ------------------------------------------------------------------ */

function showTerminalDrill(row, drillWrap) {
  clear(drillWrap)

  const box = el('div', 'card')
  box.appendChild(el('h2', 't-section', `终端患者群 · ${row.name}`))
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
        empty.appendChild(el('span', 'empty-text', '该终端暂无关联患者'))
        empty.appendChild(el('span', 'empty-hint', '让患者扫描该终端的小程序码即可自动绑定'))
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
/* 终端出码信息（下钻）                                                 */
/* ------------------------------------------------------------------ */

/**
 * 展示某个终端的扫码绑定信息（scene + mp 后台出码指引）
 *
 * 总部视角：每个终端各自出码、各自承接患者扫码绑定；
 * 总部不替终端做绑定。
 */
function showTerminalQrcode(row, drillWrap) {
  clear(drillWrap)

  const box = el('div', 'card')
  box.appendChild(el('h2', 't-section', `扫码绑定 · ${row.name}`))

  const actions = el('div', 'chip')
  const backBtn = el('button', 'btn btn--ghost', '返回明细')
  backBtn.addEventListener('click', () => clear(drillWrap))
  actions.appendChild(backBtn)
  box.appendChild(actions)

  const qrWrap = el('div')
  box.appendChild(qrWrap)
  drillWrap.appendChild(box)

  qrWrap.appendChild(
    buildQrcodeSection({
      terminalId: row.terminalId,
      title: '该终端的小程序码',
    })
  )
}

/* ------------------------------------------------------------------ */
/* 管理入口：新建终端（列表下方）                                        */
/* ------------------------------------------------------------------ */

/**
 * 终端管理（需求 2）：
 *   - 「新建终端」表单放列表下方（与 admin 终端管理页一致）
 *   - 不再提供「关联患者到网点」表单 —— 患者绑定是终端自己的事：
 *     由各终端在自己的管理页出小程序码、患者扫码自动绑定。
 */
function buildManageSection(state, refresh) {
  const box = el('div', 'card')
  box.appendChild(el('h2', 't-section', '终端管理'))

  const notice = el('div', 'notice')
  notice.textContent =
    '患者不在这里关联到终端：请让各终端在「终端统计 → 扫码绑定患者」生成自己的小程序码，' +
    '患者扫码后自动绑定到该终端；码未印到店时，终端也可在本店管理页用患者 6 位绑定码手动关联。'
  box.appendChild(notice)

  const formWrap = el('div')
  const actions = el('div', 'chip')

  const openForm = (build) => {
    const wasOpen = !!formWrap.firstChild
    clear(formWrap)
    if (!wasOpen) formWrap.appendChild(build())
  }

  const createBtn = el('button', 'btn btn--primary', '新建终端')
  createBtn.addEventListener('click', () => openForm(() => buildCreateForm(state, formWrap, refresh)))
  actions.appendChild(createBtn)
  box.appendChild(actions)
  box.appendChild(formWrap)

  return box
}

/** 新建终端（createTerminal；orgId 由服务端强制为本连锁） */
function buildCreateForm(state, formWrap, refresh) {
  const form = el('div', 'card-pad')
  const notice = el('div', 'notice')
  notice.hidden = true

  const nameField = el('div', 'field')
  nameField.appendChild(el('label', 'field-label', '终端名称'))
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
      notice.textContent = '请填写终端名称'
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

/* ------------------------------------------------------------------ */

function buildOption(text, value) {
  const opt = el('option', '', text)
  opt.value = value
  return opt
}
