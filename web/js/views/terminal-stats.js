import { api, getProfile, el, clear, showError } from '/lib/api.js'
import { renderChainOverview } from './chain-overview.js'

/**
 * 终端统计（terminal）—— terminal 角色的 home 视图
 *
 * 层级分流（与后端 isChainHQ 同口径）：
 *   - 连锁总部（terminalId 空 + orgId 有值）→ 连锁总览（chain-overview.js）
 *   - 单店 → 本视图：本店患者群 + 统计卡
 *
 * 单店视图三块内容：
 *   1. 顶部 stat 卡：本终端患者数（getTerminalPatients）+ 产品 / 用药记录 / 复购（getTerminalStats）
 *   2. 本终端患者群：患者列表（getTerminalPatients）+ 「关联患者」（bindPatientTerminal，输入 6 位绑定码）
 *   3. 临期复购明细（getTerminalStats）
 *
 * 数据口径（getTerminalStats，单店按 patient_terminal 归属只看本终端）：
 *   产品数 = product（机构维）· 用药记录数 / 近 7 天新增 = patient_product_usage ·
 *   临期复购 = next_purchase_date 未来 7 天内
 * 后端降级字段返回 null，这里显示「—」，不把「取不到」伪装成 0。
 * 患者范围铁律：只看本终端（terminalId 由服务端从账号解析，前端不传）。
 */
export async function renderTerminalStats(container, params = {}) {
  // 身份以服务端为准（本地缓存可能过期），取不到再退回缓存
  const me = await api.me().catch(() => getProfile() || {})
  if (me.role === 'terminal' && !me.terminalId && me.orgId) {
    return renderChainOverview(container, params)
  }

  clear(container)
  container.appendChild(el('div', 'loading', '加载中…'))

  let stats
  try {
    stats = await api.terminalStats()
  } catch (err) {
    showError(container, `加载失败：${err.message}`)
    return
  }

  // 患者群独立降级：接口失败（如账号未关联终端）不影响统计卡展示
  let patientData = null
  let patientError = ''
  try {
    patientData = await api.terminalPatients()
  } catch (err) {
    patientError = err.message
  }

  clear(container)
  container.appendChild(buildHead(stats))
  container.appendChild(buildStatGrid(stats, patientData))
  container.appendChild(buildPatientSection(patientData, patientError, container))
  container.appendChild(buildDueSection(stats.dueRepurchases))
}

/* ------------------------------------------------------------------ */

function buildHead(s) {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'TERMINAL · 终端统计'))

  const d = new Date()
  head.appendChild(el('h1', 't-title page-title', '终端经营数据'))
  head.appendChild(
    el(
      'p',
      't-sub page-sub',
      `${s.orgName || '本终端'} · ${d.getMonth() + 1} 月 ${d.getDate()} 日 · 患者群、产品与复购一览`
    )
  )
  return head
}

function buildStatGrid(s, patientData) {
  const grid = el('div', 'stat-grid')

  // 本终端患者数（getTerminalPatients 计数；接口失败显示「—」）
  const patientCount = patientData ? (patientData.patients || []).length : null
  const patientCard = stat('本终端患者数', patientCount, '位', '名下已关联患者', 'stat--accent')
  patientCard.querySelector('.stat-value').id = 'terminalPatientCount'
  grid.appendChild(patientCard)

  grid.appendChild(stat('相关产品', s.productCount, '款', '本终端在册产品'))
  grid.appendChild(stat('用药记录', s.usageCount, '条', '患者产品使用记录'))
  grid.appendChild(stat('近 7 天新增记录', s.newUsage7d, '条', '近 7 天新增用药记录'))
  grid.appendChild(
    stat('临期复购', s.repurchaseDue7d, '笔', `已逾期 ${fmt(s.repurchaseOverdue)} 笔`, 'stat--warn')
  )

  return grid
}

/* ------------------------------------------------------------------ */
/* 本终端患者群                                                        */
/* ------------------------------------------------------------------ */

/**
 * 患者表格（单店视图与连锁总部下钻共用）
 * 列：绑定码 / 昵称 / 主医生 / 绑定医生 / 区域
 */
export function buildPatientTable(patients) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>绑定码</th>
        <th>昵称</th>
        <th>主医生</th>
        <th>绑定医生</th>
        <th>区域</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  patients.forEach((p) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', p.userCode || '—'))
    tr.appendChild(el('td', '', p.nickname || '—'))
    // 主医生 = patient_profile.doctor_id；绑定医生 = doctor_patient_binding 多对多
    tr.appendChild(el('td', '', p.primaryDoctorName || '—'))
    const doctors = Array.isArray(p.doctorNames) ? p.doctorNames.filter(Boolean) : []
    tr.appendChild(el('td', '', doctors.length > 0 ? doctors.join('、') : '—'))
    tr.appendChild(el('td', '', regionText(p.province, p.city)))
    tbody.appendChild(tr)
  })

  return table
}

function buildPatientSection(patientData, patientError, container) {
  const box = el('div', 'card')
  box.appendChild(el('h2', 't-section', '本终端患者群'))

  const meta = el('p', 't-sub')
  box.appendChild(meta)

  if (patientError) {
    const warn = el('div', 'notice notice--warn')
    warn.textContent = `患者列表加载失败：${patientError}`
    box.appendChild(warn)
  }

  /* --- 关联患者（输入 6 位绑定码 → bindPatientTerminal） --- */
  const formNotice = el('div', 'notice')
  formNotice.hidden = true

  const field = el('div', 'field')
  field.appendChild(el('label', 'field-label', '关联患者（输入患者 6 位绑定码）'))
  const input = el('input', 'field-input')
  input.placeholder = '如：A1B2C3（小程序「我的」页出示）'
  input.maxLength = 6
  field.appendChild(input)

  const actions = el('div', 'chip')
  const submitBtn = el('button', 'btn btn--primary', '关联患者')
  actions.appendChild(submitBtn)

  const tableWrap = el('div')
  box.appendChild(field)
  box.appendChild(actions)
  box.appendChild(formNotice)
  box.appendChild(tableWrap)

  /** 重新拉取患者列表并重绘表格 + 顶部患者数卡 */
  async function refresh() {
    let fresh
    try {
      fresh = await api.terminalPatients()
    } catch (err) {
      formNotice.className = 'notice notice--danger'
      formNotice.textContent = `列表刷新失败：${err.message}`
      formNotice.hidden = false
      return
    }
    renderTable(fresh)

    const countEl = container.querySelector('#terminalPatientCount')
    if (countEl) {
      clear(countEl)
      countEl.appendChild(document.createTextNode(String((fresh.patients || []).length)))
      countEl.appendChild(el('span', 'stat-unit', '位'))
    }
  }

  function renderTable(data) {
    clear(tableWrap)
    const patients = (data && data.patients) || []
    // data 为 null = 列表取不到，不把「未知」写成「0 位」
    meta.textContent = data ? `共 ${patients.length} 位患者` : '患者列表暂不可用'

    if (patients.length === 0) {
      const empty = el('div', 'empty')
      empty.appendChild(el('div', 'empty-icon', '☰'))
      if (data) {
        empty.appendChild(el('span', 'empty-text', '暂无关联患者'))
        empty.appendChild(el('span', 'empty-hint', '在上方输入患者出示的 6 位绑定码即可关联'))
      } else {
        empty.appendChild(el('span', 'empty-text', '患者列表暂不可用'))
        empty.appendChild(el('span', 'empty-hint', '请确认当前账号已关联终端（联系管理员维护）'))
      }
      tableWrap.appendChild(empty)
      return
    }

    tableWrap.appendChild(buildPatientTable(patients))
  }

  submitBtn.addEventListener('click', async () => {
    formNotice.hidden = true
    const userCode = input.value.trim().toUpperCase()
    if (!/^[A-Z0-9]{6}$/.test(userCode)) {
      formNotice.className = 'notice notice--danger'
      formNotice.textContent = '请输入 6 位患者绑定码（字母 + 数字）'
      formNotice.hidden = false
      return
    }

    submitBtn.disabled = true
    try {
      const res = await api.bindPatientTerminal({ userCode })
      formNotice.className = 'notice'
      formNotice.textContent = res.message || '关联成功'
      formNotice.hidden = false
      input.value = ''
      await refresh()
    } catch (err) {
      formNotice.className = 'notice notice--danger'
      formNotice.textContent = `关联失败：${err.message}`
      formNotice.hidden = false
    } finally {
      submitBtn.disabled = false
    }
  })

  renderTable(patientError ? null : patientData)
  return box
}

/* ------------------------------------------------------------------ */
/* 临期复购                                                            */
/* ------------------------------------------------------------------ */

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

/** 省 / 市拼接展示；都为空显示「—」 */
function regionText(province, city) {
  const text = [province, city].filter(Boolean).join(' ')
  return text || '—'
}

/** 数值缺失（后端降级为 null）显示「—」，不显示 0 */
export function fmt(value) {
  return value === null || value === undefined ? '—' : value
}

export function stat(label, value, unit, hint, extraClass = '') {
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
