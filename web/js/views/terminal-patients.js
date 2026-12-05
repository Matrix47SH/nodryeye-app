import { api, formatRelative, el, clear, showError } from '/lib/api.js'
import { buildAccessRequestButton } from './access-request.js'
import { startChat } from './terminal-stats.js'

/**
 * 终端患者管理（terminal）—— 需求 5「终端缺少针对患者的管理界面」
 *
 * 单店与连锁总部共用：
 *   - 单店：固定看本终端名下患者（terminalId 由服务端从账号解析，前端不传）
 *   - 连锁总部：默认聚合旗下全部网点，可按网点下钻（?terminalId=，服务端校验归属）
 *
 * 患者列表列：绑定码 / 昵称 / 主医生 / 绑定医生 / 区域 / 归属终端 /
 * 绑定方式（扫码 / 手动）/ 绑定时间；支持按绑定码 / 昵称搜索。
 * 每行操作：
 *   - 查看详情 → #/patients/:id（复用 patient-detail；检查报告与用药记录按患者授权展示）
 *   - 发起会话 → startTerminalThread（P2）
 *   - 申请查看医疗数据 → buildAccessRequestButton（P4 授权弹层）
 *
 * 数据口径（getTerminalPatients）：patient_terminal 归属，患者范围只从服务端
 * 解析的 actor 推导；bindSource = scan（扫码自动绑定）/ manual（手动关联）。
 */
export async function renderTerminalPatients(container) {
  clear(container)
  container.appendChild(buildHead())
  container.appendChild(el('div', 'loading', '加载中…'))

  // 身份以服务端为准：连锁总部才显示「按网点筛选」
  const me = await api.me().catch(() => null)
  const isChainHQ = !!me && me.role === 'terminal' && !me.terminalId && !!me.orgId

  const state = { patients: [], keyword: '', terminalId: '', isChainHQ }
  const toolbarWrap = el('div')
  const listWrap = el('div')

  const reload = async () => {
    clear(listWrap)
    listWrap.appendChild(el('div', 'loading', '加载中…'))
    try {
      const data = await api.terminalPatients(state.terminalId || undefined)
      state.patients = (data && data.patients) || []
    } catch (err) {
      showError(listWrap, `患者列表加载失败：${err.message}`)
      return
    }
    renderList()
  }

  // 只重绘列表区：搜索输入保持焦点，工具栏不重建
  function renderList() {
    clear(listWrap)
    listWrap.appendChild(buildPatientSection(state))
  }

  clear(container)
  container.appendChild(buildHead())
  container.appendChild(toolbarWrap)
  container.appendChild(listWrap)
  await loadChainTerminals(state)
  toolbarWrap.appendChild(buildToolbar(state, reload, renderList))
  await reload()
}

/* ------------------------------------------------------------------ */

function buildHead() {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'TERMINAL · 终端患者'))
  head.appendChild(el('h1', 't-title page-title', '终端患者管理'))
  head.appendChild(
    el(
      'p',
      't-sub page-sub',
      '名下患者的绑定来源、归属医生与产品使用情况；可发起会话或申请查看医疗数据。'
    )
  )
  return head
}

/** 连锁总部：拉旗下网点列表供「按网点筛选」下钻（单店跳过） */
async function loadChainTerminals(state) {
  if (!state.isChainHQ) return
  try {
    const res = await api.adminTerminals()
    state.terminals = res.terminals || []
  } catch {
    // 网点列表取不到只影响筛选下拉，患者列表照常展示
    state.terminals = []
  }
}

/** 工具栏：搜索框（绑定码 / 昵称）+ 连锁总部按网点筛选 */
function buildToolbar(state, reload, rerender) {
  const toolbar = el('div', 'toolbar')

  const search = el('input', 'field-input')
  search.placeholder = '搜索绑定码 / 昵称'
  search.maxLength = 20
  search.value = state.keyword
  search.addEventListener('input', () => {
    state.keyword = search.value.trim()
    rerender()
  })
  toolbar.appendChild(search)

  if (state.isChainHQ) {
    const select = el('select', 'field-input')
    select.appendChild(buildOption('全部网点', ''))
    ;(state.terminals || []).forEach((t) => {
      select.appendChild(buildOption(t.name || t.id, t.id))
    })
    select.value = state.terminalId
    select.addEventListener('change', () => {
      state.terminalId = select.value
      reload()
    })
    toolbar.appendChild(select)
  }

  return toolbar
}

/** 搜索过滤（绑定码 / 昵称，不区分大小写） */
function visiblePatients(state) {
  const kw = state.keyword.toLowerCase()
  if (!kw) return state.patients
  return state.patients.filter(
    (p) =>
      (p.userCode || '').toLowerCase().includes(kw) ||
      (p.nickname || '').toLowerCase().includes(kw)
  )
}

/* ------------------------------------------------------------------ */
/* 患者表格                                                            */
/* ------------------------------------------------------------------ */

function buildPatientSection(state) {
  const box = el('div', 'card')
  box.appendChild(el('h2', 't-section', '名下患者'))

  const list = visiblePatients(state)
  const meta = el('p', 't-sub')
  meta.textContent =
    `共 ${state.patients.length} 位患者` +
    (state.keyword ? ` · 匹配 ${list.length} 位` : '')
  box.appendChild(meta)

  if (state.patients.length === 0) {
    box.appendChild(buildEmpty('暂无关联患者', '让患者扫描本终端小程序码即可自动绑定'))
    return box
  }
  if (list.length === 0) {
    box.appendChild(buildEmpty('没有匹配的患者', '换个绑定码 / 昵称试试'))
    return box
  }

  box.appendChild(buildTable(list))
  return box
}

/** 患者管理表：标识 / 归属 / 绑定信息 + 每行操作 */
function buildTable(patients) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>绑定码</th>
        <th>昵称</th>
        <th>主医生</th>
        <th>绑定医生</th>
        <th>区域</th>
        <th>归属终端</th>
        <th>绑定方式</th>
        <th>绑定时间</th>
        <th>操作</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  patients.forEach((p) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', p.userCode || '—'))

    // 昵称 → 患者详情（#/patients/:id，医疗数据按患者授权展示）
    const tdName = el('td')
    const nameLink = el('a', '', p.nickname || '—')
    nameLink.href = `#/patients/${p.patientId}`
    nameLink.title = '查看患者详情'
    tdName.appendChild(nameLink)
    tr.appendChild(tdName)

    tr.appendChild(el('td', '', p.primaryDoctorName || '—'))
    const doctors = Array.isArray(p.doctorNames) ? p.doctorNames.filter(Boolean) : []
    tr.appendChild(el('td', '', doctors.length > 0 ? doctors.join('、') : '—'))
    tr.appendChild(el('td', '', regionText(p.province, p.city)))
    tr.appendChild(el('td', '', p.terminalName || '—'))

    const tdSource = el('td')
    tdSource.appendChild(bindSourceTag(p.bindSource))
    tr.appendChild(tdSource)

    tr.appendChild(el('td', '', p.boundAt ? formatRelative(p.boundAt) : '—'))

    const tdAction = el('td')
    const actions = el('div', 'chip-row')

    const detailBtn = el('button', 'btn btn--ghost', '查看详情')
    detailBtn.addEventListener('click', () => {
      location.hash = `#/patients/${p.patientId}`
    })
    actions.appendChild(detailBtn)

    const chatBtn = el('button', 'btn btn--ghost', '发起会话')
    chatBtn.addEventListener('click', () => startChat(p.patientId, chatBtn))
    actions.appendChild(chatBtn)

    actions.appendChild(buildAccessRequestButton(p.patientId, '申请医疗数据'))
    tdAction.appendChild(actions)
    tr.appendChild(tdAction)

    tbody.appendChild(tr)
  })

  return table
}

/** 绑定方式标签：扫码（患者扫小程序码自动绑定）/ 手动（终端手动关联） */
function bindSourceTag(source) {
  if (source === 'scan') return el('span', 'tag tag--brand', '扫码绑定')
  if (source === 'manual') return el('span', 'tag tag--neutral', '手动关联')
  return el('span', 'tag', '—')
}

function buildEmpty(text, hint) {
  const empty = el('div', 'empty')
  empty.appendChild(el('div', 'empty-icon', '☰'))
  empty.appendChild(el('span', 'empty-text', text))
  if (hint) empty.appendChild(el('span', 'empty-hint', hint))
  return empty
}

/** 省 / 市拼接展示；都为空显示「—」 */
function regionText(province, city) {
  const text = [province, city].filter(Boolean).join(' ')
  return text || '—'
}

function buildOption(text, value) {
  const opt = el('option', '', text)
  opt.value = value
  return opt
}
