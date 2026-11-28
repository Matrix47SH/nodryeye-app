import { api, el, clear, showError } from '/lib/api.js'

/**
 * 经销商统计（DEO）
 *
 * 数据口径（getDeoStats，按登录账号所属机构 org_id 聚合，只看本机构数据）：
 *   医生数 = staff_account(role=doctor) · 患者数 / 近 7 天新增 = patient_profile ·
 *   产品使用与复购 = patient_product_usage（临期 = next_purchase_date 未来 7 天内）
 * 后端降级字段返回 null，这里显示「—」，不把「取不到」伪装成 0。
 *
 * 匹配关系（getMatchingGraph）：医生 ↔ 终端 ↔ 患者边数据，
 * 按区域（province/city）分组表格呈现，支持按省 / 市筛选（前端过滤）。
 * 只含关系与基础标识，不含患者健康数据（经销商不可访问症状 / 用药明细）。
 */
export async function renderDeoStats(container) {
  clear(container)
  container.appendChild(el('div', 'loading', '加载中…'))

  let stats
  try {
    stats = await api.deoStats()
  } catch (err) {
    showError(container, `加载失败：${err.message}`)
    return
  }

  // 匹配关系独立降级：接口失败不影响统计卡展示
  let graph = null
  let graphError = ''
  try {
    graph = await api.matchingGraph()
  } catch (err) {
    graphError = err.message
  }

  clear(container)
  container.appendChild(buildHead(stats))
  container.appendChild(buildStatGrid(stats))
  container.appendChild(buildMatchingSection(graph, graphError))
  container.appendChild(buildDueSection(stats.dueRepurchases))
}

/* ------------------------------------------------------------------ */

function buildHead(s) {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'DEO · 经销商统计'))

  const d = new Date()
  head.appendChild(el('h1', 't-title page-title', '经销商业务数据'))
  head.appendChild(
    el(
      'p',
      't-sub page-sub',
      `${s.orgName || '本机构'} · ${d.getMonth() + 1} 月 ${d.getDate()} 日 · 医生、患者与产品复购一览`
    )
  )
  return head
}

function buildStatGrid(s) {
  const grid = el('div', 'stat-grid')

  grid.appendChild(stat('医生数', s.doctorCount, '人', '机构名下医生账号'))
  grid.appendChild(
    stat('患者数', s.patientCount, '位', `近 7 天新增 ${fmt(s.newPatients7d)} 位`, 'stat--accent')
  )
  grid.appendChild(
    stat('产品使用记录', s.usageCount, '条', '患者产品使用与复购记录')
  )
  grid.appendChild(
    stat('临期复购', s.repurchaseDue7d, '笔', `已逾期 ${fmt(s.repurchaseOverdue)} 笔`, 'stat--warn')
  )

  return grid
}

/* ------------------------------------------------------------------ */
/* 匹配关系：医生 ↔ 终端 ↔ 患者（按区域分组）                            */
/* ------------------------------------------------------------------ */

function buildMatchingSection(graph, graphError) {
  const box = el('div', 'card')
  box.appendChild(el('h2', 't-section', '医生-终端-患者匹配关系'))

  if (graphError || !graph) {
    const warn = el('div', 'notice notice--warn')
    warn.textContent = `匹配关系加载失败：${graphError || '无数据'}`
    box.appendChild(warn)
    return box
  }

  // 区域口径提示：getMatchingGraph 按账号负责区域过滤，空 = 不限区域
  const regionHint = el('p', 't-sub')
  regionHint.textContent = graph.scopeAll
    ? '当前账号未设置负责区域，展示全部匹配数据'
    : `负责区域：${regionLabel(graph.region?.province, graph.region?.city)}`
  box.appendChild(regionHint)

  /* --- 省 / 市筛选（前端过滤行） --- */
  const toolbar = el('div', 'toolbar')
  const provinceInput = el('input', 'field-input')
  provinceInput.placeholder = '按省份筛选，如：浙江省'
  provinceInput.maxLength = 20
  const cityInput = el('input', 'field-input')
  cityInput.placeholder = '按城市筛选，如：杭州市'
  cityInput.maxLength = 20
  const filterBtn = el('button', 'btn btn--ghost', '筛选')

  toolbar.appendChild(provinceInput)
  toolbar.appendChild(cityInput)
  toolbar.appendChild(filterBtn)
  box.appendChild(toolbar)

  const listWrap = el('div')
  box.appendChild(listWrap)

  const rows = buildMatchingRows(graph)

  function renderFiltered() {
    const province = provinceInput.value.trim()
    const city = cityInput.value.trim()
    const filtered = rows.filter(
      (r) => (!province || r.province === province) && (!city || r.city === city)
    )
    renderGroupedRows(listWrap, filtered)
  }

  filterBtn.addEventListener('click', renderFiltered)
  renderFiltered()
  return box
}

/**
 * 边数据 → 行：每个（医生, 终端, 患者）组合一行
 *
 * 患者只有医生没有终端（或反之）时也出一行，缺失侧显示「—」，
 * 不丢边也不编造关系。患者列只展示脱敏 user_code（不含健康数据）。
 */
function buildMatchingRows(graph) {
  const doctorNameById = new Map((graph.doctors || []).map((d) => [d.id, d.name || d.id]))
  const terminalById = new Map((graph.terminals || []).map((t) => [t.id, t]))

  const doctorsByPatient = new Map()
  ;(graph.edges?.doctorPatient || []).forEach((e) => {
    if (!doctorsByPatient.has(e.patientId)) doctorsByPatient.set(e.patientId, [])
    doctorsByPatient.get(e.patientId).push(doctorNameById.get(e.doctorId) || e.doctorId)
  })

  const terminalsByPatient = new Map()
  ;(graph.edges?.patientTerminal || []).forEach((e) => {
    if (!terminalsByPatient.has(e.patientId)) terminalsByPatient.set(e.patientId, [])
    terminalsByPatient.get(e.patientId).push(terminalById.get(e.terminalId) || null)
  })

  const rows = []
  ;(graph.patients || []).forEach((p) => {
    const doctors = doctorsByPatient.get(p.id) || []
    const terminals = terminalsByPatient.get(p.id) || []
    const doctorList = doctors.length > 0 ? doctors : [null]
    const terminalList = terminals.length > 0 ? terminals : [null]

    doctorList.forEach((doctorName) => {
      terminalList.forEach((terminal) => {
        // 区域取患者区域，缺失时回退终端区域
        const province = p.province || terminal?.province || ''
        const city = p.city || terminal?.city || ''
        rows.push({
          doctorName: doctorName || '—',
          terminalName: (terminal && terminal.name) || '—',
          userCode: p.userCode || '—',
          province,
          city,
        })
      })
    })
  })
  return rows
}

/** 按区域（province/city）分组渲染表格 */
function renderGroupedRows(container, rows) {
  clear(container)

  if (rows.length === 0) {
    const empty = el('div', 'empty')
    empty.appendChild(el('div', 'empty-icon', '◧'))
    empty.appendChild(el('span', 'empty-text', '没有匹配的匹配关系数据'))
    empty.appendChild(el('span', 'empty-hint', '调整省份 / 城市筛选，或检查区域内终端与患者关联'))
    container.appendChild(empty)
    return
  }

  const groups = new Map()
  rows.forEach((r) => {
    const key = regionLabel(r.province, r.city)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(r)
  })

  groups.forEach((list, key) => {
    container.appendChild(el('h3', 't-section', `${key}（${list.length} 条）`))

    const table = el('table', 'table')
    table.innerHTML = `
      <thead>
        <tr>
          <th>医生</th>
          <th>终端</th>
          <th>患者（脱敏绑定码）</th>
        </tr>
      </thead>
      <tbody></tbody>
    `
    const tbody = table.querySelector('tbody')

    list.forEach((r) => {
      const tr = el('tr')
      tr.appendChild(el('td', '', r.doctorName))
      tr.appendChild(el('td', '', r.terminalName))
      tr.appendChild(el('td', '', r.userCode))
      tbody.appendChild(tr)
    })

    container.appendChild(table)
  })
}

/** 区域标签：浙江省 · 杭州市 / 浙江省 / 未设置区域 */
function regionLabel(province, city) {
  const parts = [province, city].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : '未设置区域'
}

function buildDueSection(dueRepurchases) {
  const box = el('div', 'card')
  box.appendChild(el('h2', 't-section', '临期复购明细（未来 7 天）'))

  const list = dueRepurchases || []
  if (list.length === 0) {
    box.appendChild(el('div', 'empty', '暂无临期复购记录'))
    return box
  }

  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>产品</th>
        <th>复购日期</th>
        <th>已复购</th>
        <th>状态</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  list.forEach((u) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', u.productName || '—'))
    tr.appendChild(el('td', '', u.nextPurchaseDate || '—'))
    tr.appendChild(el('td', 'tnum', `${u.repurchaseCount ?? 0} 次`))

    const tdStatus = el('td')
    tdStatus.appendChild(statusTag(u.status))
    tr.appendChild(tdStatus)

    tbody.appendChild(tr)
  })

  box.appendChild(table)
  return box
}

/* ------------------------------------------------------------------ */

const USAGE_STATUS_LABELS = {
  active: '使用中',
  completed: '已完成',
  paused: '已暂停',
}

function statusTag(status) {
  if (status === 'active') return el('span', 'tag tag--brand', USAGE_STATUS_LABELS.active)
  if (status === 'paused') return el('span', 'tag tag--danger', USAGE_STATUS_LABELS.paused)
  return el('span', 'tag', USAGE_STATUS_LABELS[status] || status || '—')
}

/** 数值缺失（后端降级为 null）显示「—」，不显示 0 */
function fmt(value) {
  return value === null || value === undefined ? '—' : value
}

function stat(label, value, unit, hint, extraClass = '') {
  const box = el('div', `stat ${extraClass}`)
  box.appendChild(el('span', 'stat-label', label))

  const isMissing = value === null || value === undefined
  const v = el('span', 'stat-value tnum', isMissing ? '—' : value)
  if (unit && !isMissing) {
    v.appendChild(el('span', 'stat-unit', unit))
  }
  box.appendChild(v)

  if (hint) box.appendChild(el('span', 'stat-hint', hint))
  return box
}
