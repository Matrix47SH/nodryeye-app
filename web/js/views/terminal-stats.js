import { api, getProfile, el, clear, showError } from '/lib/api.js'
import { renderChainOverview } from './chain-overview.js'
import { buildAccessRequestButton } from './access-request.js'

/**
 * 终端经营数据（terminal）—— terminal 角色的 home 视图
 *
 * 层级分流（与后端 isChainHQ 同口径）：
 *   - 连锁总部（terminalId 空 + orgId 有值）→ 连锁总览（chain-overview.js）
 *   - 单店 → 本视图
 *
 * 区块顺序（需求 4 / 5）：
 *   1. 统计卡：患者数 / 平台产品数 / 用药记录 / 近 7 天新增 / 临期复购
 *   2. 患者维度复购明细（主体）：按患者分组的产品使用与复购，可展开该患者全部明细
 *   3. 全店汇总（折叠）：全店患者混排视图，参考意义有限，降级为次要
 *   4. 扫码绑定区块（绑定主路径）+ 手输 6 位绑定码（备用）
 *   5. 患者群列表（简化）：详细管理走「终端患者」页（terminal-patients.js）
 *
 * 复购明细口径（getTerminalStats.dueRepurchases，需求 4）：
 *   按患者分组 —— 终端关心的是「某一个患者是否使用得当」，不把全店混在一起分析。
 *   产品字段以 product 表（master）为权威：名称 / 品牌 / 规格 / 注册证号 / 疗程 / 价格。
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
  container.appendChild(buildPatientDueSection(stats.dueRepurchases))
  container.appendChild(buildStoreSummarySection(stats.dueRepurchases))
  container.appendChild(buildQrcodeSection({ title: '扫码绑定患者' }))
  container.appendChild(buildPatientSection(patientData, patientError, container))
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

  grid.appendChild(stat('平台产品数', s.productCount, '款', '平台产品 master（product 表）'))
  grid.appendChild(stat('用药记录', s.usageCount, '条', '患者产品使用记录'))
  grid.appendChild(stat('近 7 天新增记录', s.newUsage7d, '条', '近 7 天新增用药记录'))
  grid.appendChild(
    stat('临期复购', s.repurchaseDue7d, '笔', `已逾期 ${fmt(s.repurchaseOverdue)} 笔`, 'stat--warn')
  )

  return grid
}

/* ------------------------------------------------------------------ */
/* 患者维度复购明细（需求 4 核心）                                       */
/* ------------------------------------------------------------------ */

/**
 * 患者维度复购明细（主体区块）
 *
 * 按患者分组展示产品使用与复购；点患者名展开该患者的全部产品使用明细
 * （含规格 / 注册证号 / 疗程 / 单价等产品 master 字段）。
 *
 * @param {Array} groups getPatientRepurchaseGroups 的按患者分组数组
 */
function buildPatientDueSection(groups) {
  const box = el('div', 'card')
  box.appendChild(el('h2', 't-section', '患者复购明细（按患者）'))
  box.appendChild(
    el('p', 't-sub', '按患者分组的产品使用与复购记录，点患者名可展开该患者的全部产品使用明细。')
  )

  const list = groups || []
  if (list.length === 0) {
    const empty = el('div', 'empty')
    empty.appendChild(el('div', 'empty-icon', '☰'))
    empty.appendChild(el('span', 'empty-text', '暂无产品使用记录'))
    empty.appendChild(el('span', 'empty-hint', '患者打卡选择产品类干预后自动生成使用与复购记录'))
    box.appendChild(empty)
    return box
  }

  box.appendChild(buildPatientDueTable(list))
  return box
}

/** 患者维度表格：患者 / 产品 / 品牌 / 开始使用日 / 购买数量 / 预计复购日期 / 状态 */
function buildPatientDueTable(groups) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>患者</th>
        <th>产品</th>
        <th>品牌</th>
        <th>开始使用日</th>
        <th>购买数量</th>
        <th>预计复购日期</th>
        <th>状态</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  groups.forEach((g) => {
    // 展开行：该患者全部产品使用明细（默认折叠）
    const detailRow = el('tr')
    const detailCell = el('td')
    detailCell.colSpan = 7
    detailCell.appendChild(buildPatientUsageDetail(g))
    detailRow.appendChild(detailCell)
    detailRow.hidden = true

    g.items.forEach((item, idx) => {
      const tr = el('tr')

      const tdPatient = el('td')
      if (idx === 0) {
        const toggle = el('button', 'btn btn--ghost', patientLabel(g))
        toggle.title = '展开该患者的全部产品使用明细'
        toggle.addEventListener('click', () => {
          detailRow.hidden = !detailRow.hidden
          toggle.textContent = patientLabel(g) + (detailRow.hidden ? ' ▾' : ' ▴')
        })
        toggle.textContent += ' ▾'
        tdPatient.appendChild(toggle)
      } else {
        tdPatient.appendChild(el('span', '', '〃'))
      }
      tr.appendChild(tdPatient)

      tr.appendChild(el('td', '', item.productName || '—'))
      tr.appendChild(el('td', '', item.brand || '—'))
      tr.appendChild(el('td', '', item.startDate || '—'))
      tr.appendChild(el('td', 'tnum', item.purchaseQty === null || item.purchaseQty === undefined ? '—' : item.purchaseQty))
      tr.appendChild(el('td', '', item.nextPurchaseDate || '无复购计划'))

      const tdStatus = el('td')
      tdStatus.appendChild(repurchaseStatusTag(item.repurchaseStatus))
      tr.appendChild(tdStatus)

      tbody.appendChild(tr)
    })

    tbody.appendChild(detailRow)
  })

  return table
}

/** 患者列文案：昵称（绑定码）+ 逾期 / 临期计数 */
function patientLabel(g) {
  const name = `${g.nickname || '—'}（${g.userCode || '—'}）`
  const flags = []
  if (g.overdueCount > 0) flags.push(`逾期 ${g.overdueCount}`)
  if (g.dueCount > 0) flags.push(`临期 ${g.dueCount}`)
  return flags.length > 0 ? `${name} · ${flags.join(' / ')}` : name
}

/** 展开面板：该患者全部产品使用明细（产品 master 字段全展示） */
function buildPatientUsageDetail(g) {
  const wrap = el('div', 'card-pad')
  wrap.appendChild(
    el('div', 't-sub', `${g.nickname || '—'}（${g.userCode || '—'}）的全部产品使用明细 · 共 ${g.items.length} 条`)
  )

  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>产品</th>
        <th>品牌</th>
        <th>规格</th>
        <th>注册证号</th>
        <th>疗程</th>
        <th>单价</th>
        <th>开始使用日</th>
        <th>购买数量</th>
        <th>最近购买</th>
        <th>已复购</th>
        <th>预计复购日期</th>
        <th>状态</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  g.items.forEach((item) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', item.productName || '—'))
    tr.appendChild(el('td', '', item.brand || '—'))
    tr.appendChild(el('td', '', item.spec || '—'))
    tr.appendChild(el('td', '', item.registrationNo || '—'))
    tr.appendChild(
      el('td', 'tnum', item.durationDays === null || item.durationDays === undefined ? '—' : `${item.durationDays} 天`)
    )
    tr.appendChild(
      el('td', 'tnum', item.price === null || item.price === undefined ? '—' : `¥${item.price}`)
    )
    tr.appendChild(el('td', '', item.startDate || '—'))
    tr.appendChild(
      el('td', 'tnum', item.purchaseQty === null || item.purchaseQty === undefined ? '—' : item.purchaseQty)
    )
    tr.appendChild(el('td', '', item.lastPurchaseDate || '—'))
    tr.appendChild(el('td', 'tnum', `${item.repurchaseCount ?? 0} 次`))
    tr.appendChild(el('td', '', item.nextPurchaseDate || '无复购计划'))

    const tdStatus = el('td')
    tdStatus.appendChild(repurchaseStatusTag(item.repurchaseStatus))
    tr.appendChild(tdStatus)

    tbody.appendChild(tr)
  })

  wrap.appendChild(table)
  return wrap
}

/** 复购状态标签：逾期 / 临期 / 正常 / 无复购计划 */
function repurchaseStatusTag(status) {
  if (status === 'overdue') return el('span', 'tag tag--danger', '已逾期')
  if (status === 'due') return el('span', 'tag tag--accent', '临期')
  if (status === 'normal') return el('span', 'tag tag--neutral', '正常')
  return el('span', 'tag', '无复购计划')
}

/* ------------------------------------------------------------------ */
/* 全店汇总（折叠，降级为次要）                                          */
/* ------------------------------------------------------------------ */

/**
 * 全店汇总：把该店所有患者的所有产品混在一起的视图
 *
 * 用户反馈「拟合在一起没有太大意义」——保留做速览，但降级为折叠块，
 * 主视图是上方的患者维度明细。
 */
function buildStoreSummarySection(groups) {
  const box = el('div', 'card')
  box.appendChild(el('h2', 't-section', '全店汇总（折叠）'))
  box.appendChild(
    el('p', 't-sub', '全店患者所有产品混排的速览视图，参考意义有限；按患者使用情况请看上方明细。')
  )

  const toggleBtn = el('button', 'btn btn--ghost', '展开全店汇总')
  const wrap = el('div')
  wrap.hidden = true
  toggleBtn.addEventListener('click', () => {
    wrap.hidden = !wrap.hidden
    toggleBtn.textContent = wrap.hidden ? '展开全店汇总' : '收起全店汇总'
    if (!wrap.hidden && !wrap.firstChild) wrap.appendChild(buildStoreSummaryTable(groups))
  })

  box.appendChild(toggleBtn)
  box.appendChild(wrap)
  return box
}

/** 混排平铺表：患者 / 产品 / 品牌 / 预计复购日期 / 状态（按复购紧急度排序） */
function buildStoreSummaryTable(groups) {
  const rows = []
  ;(groups || []).forEach((g) => {
    g.items.forEach((item) => rows.push(item))
  })
  const SEVERITY = { overdue: 0, due: 1, normal: 2, none: 3 }
  rows.sort((a, b) => {
    const bySeverity = SEVERITY[a.repurchaseStatus] - SEVERITY[b.repurchaseStatus]
    if (bySeverity !== 0) return bySeverity
    return String(a.nextPurchaseDate).localeCompare(String(b.nextPurchaseDate))
  })

  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>患者</th>
        <th>产品</th>
        <th>品牌</th>
        <th>预计复购日期</th>
        <th>状态</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  rows.forEach((item) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', `${item.nickname || '—'}（${item.userCode || '—'}）`))
    tr.appendChild(el('td', '', item.productName || '—'))
    tr.appendChild(el('td', '', item.brand || '—'))
    tr.appendChild(el('td', '', item.nextPurchaseDate || '无复购计划'))

    const tdStatus = el('td')
    tdStatus.appendChild(repurchaseStatusTag(item.repurchaseStatus))
    tr.appendChild(tdStatus)

    tbody.appendChild(tr)
  })

  return table
}

/* ------------------------------------------------------------------ */
/* 扫码绑定二维码（单店与连锁总部共用）                                  */
/* ------------------------------------------------------------------ */

/**
 * 扫码绑定区块（绑定主路径）
 *
 * 后端只提供 qr_token / scene / 出码指引；小程序码本体由运营在 mp 后台图形化生成
 * （云调用 getwxacodeunlimit 需要小程序 AppSecret，当前密钥不具备）。
 *
 * @param {object} options
 *   terminalId  取码的网点 id（单店不传，服务端强制取本终端）
 *   title       区块标题
 *   onRotated   轮换二维码后的回调（用于刷新父级数据）
 */
export function buildQrcodeSection({ terminalId, title, onRotated }) {
  const box = el('div', 'card qrcode-card')

  const head = el('div', 'qrcode-head')
  head.appendChild(el('h2', 't-section', title || '扫码绑定患者'))
  head.appendChild(
    el('p', 't-sub', '患者用微信「扫一扫」本店小程序码，即可自动绑定到本门店，无需输入任何码。')
  )
  box.appendChild(head)

  const body = el('div', 'qrcode-body')
  body.appendChild(el('div', 'loading', '加载中…'))
  box.appendChild(body)

  /** 重新拉取二维码信息并重绘 */
  async function load(rotate = false) {
    clear(body)
    body.appendChild(el('div', 'loading', rotate ? '重新生成中…' : '加载中…'))
    try {
      const data = await api.terminalQrcode(terminalId, rotate)
      render(data)
    } catch (err) {
      clear(body)
      const warn = el('div', 'notice notice--danger')
      warn.textContent = `二维码信息获取失败：${err.message}`
      body.appendChild(warn)
    }
  }

  function render(data) {
    clear(body)

    /* --- 场景值（贴码时唯一要填的东西） --- */
    const sceneBox = el('div', 'qrcode-scene')
    sceneBox.appendChild(el('span', 'qrcode-scene-label', 'scene 场景值'))
    sceneBox.appendChild(el('code', 'qrcode-scene-value', data.scene || '—'))
    body.appendChild(sceneBox)

    /* --- 页面路径 --- */
    const pathBox = el('div', 'qrcode-scene')
    pathBox.appendChild(el('span', 'qrcode-scene-label', '页面路径'))
    pathBox.appendChild(el('code', 'qrcode-scene-value', data.page || 'pages/terminal-bind/index'))
    body.appendChild(pathBox)

    /* --- 出码指引 --- */
    const guide = el('ol', 'qrcode-guide')
    ;(data.guide || []).forEach((line) => {
      guide.appendChild(el('li', 'qrcode-guide-item', line))
    })
    body.appendChild(guide)

    /* --- 重新生成（旧码立即失效，需重新打印） --- */
    const actions = el('div', 'chip-row')
    const rotateBtn = el('button', 'btn btn--ghost', '重新生成二维码')
    rotateBtn.addEventListener('click', async () => {
      rotateBtn.disabled = true
      await load(true)
      rotateBtn.disabled = false
      if (onRotated) onRotated()
    })
    actions.appendChild(rotateBtn)
    body.appendChild(actions)

    const warn = el('p', 'qrcode-note', '重新生成后旧码立即失效，需重新打印并更换。')
    body.appendChild(warn)
  }

  load()
  return box
}

/* ------------------------------------------------------------------ */
/* 本终端患者群（简化列表；详细管理走「终端患者」页）                      */
/* ------------------------------------------------------------------ */

/**
 * 简化患者表格：绑定码 / 昵称 / 区域 / 绑定方式 / 绑定时间 + 管理入口
 * 会话 / 医疗数据申请等完整操作在「终端患者」页（terminal-patients.js）。
 */
function buildSimplePatientTable(patients) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>绑定码</th>
        <th>昵称</th>
        <th>区域</th>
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

    const tdName = el('td')
    const nameLink = el('a', '', p.nickname || '—')
    nameLink.href = `#/patients/${p.patientId}`
    nameLink.title = '查看患者详情'
    tdName.appendChild(nameLink)
    tr.appendChild(tdName)

    tr.appendChild(el('td', '', regionText(p.province, p.city)))

    const tdSource = el('td')
    tdSource.appendChild(bindSourceTag(p.bindSource))
    tr.appendChild(tdSource)

    tr.appendChild(el('td', '', p.boundAt ? new Date(p.boundAt).toLocaleDateString('zh-CN') : '—'))

    const tdAction = el('td')
    const manageLink = el('a', 'btn btn--ghost', '管理')
    manageLink.href = '#/terminalPatients'
    tdAction.appendChild(manageLink)
    tr.appendChild(tdAction)

    tbody.appendChild(tr)
  })

  return table
}

/** 绑定方式标签：扫码（患者扫码自动绑定）/ 手动（终端手动关联） */
function bindSourceTag(source) {
  if (source === 'scan') return el('span', 'tag tag--brand', '扫码绑定')
  if (source === 'manual') return el('span', 'tag tag--neutral', '手动关联')
  return el('span', 'tag', '—')
}

/**
 * 患者表格（连锁总部下钻用）
 * 列：绑定码 / 昵称 / 主医生 / 绑定医生 / 区域 / 会话 / 医疗数据
 *
 * 「会话」列是终端与患者沟通的入口（需求 3）：点击后建会话并跳到对话框。
 * 「医疗数据」列是检查报告 / 用药记录的授权申请入口（需求 13）：
 * 终端人员默认只能看热力图与干预记录，医疗数据需患者同意后可见。
 * 昵称可点进患者详情（#/patients/:id）。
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
        <th>会话</th>
        <th>医疗数据</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  patients.forEach((p) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', p.userCode || '—'))

    // 昵称 → 患者详情（热力图 / 记录默认可见；检查报告与用药记录按授权展示）
    const tdName = el('td')
    const nameLink = el('a', '', p.nickname || '—')
    nameLink.href = `#/patients/${p.patientId}`
    nameLink.title = '查看患者详情'
    tdName.appendChild(nameLink)
    tr.appendChild(tdName)

    // 主医生 = patient_profile.doctor_id；绑定医生 = doctor_patient_binding 多对多
    tr.appendChild(el('td', '', p.primaryDoctorName || '—'))
    const doctors = Array.isArray(p.doctorNames) ? p.doctorNames.filter(Boolean) : []
    tr.appendChild(el('td', '', doctors.length > 0 ? doctors.join('、') : '—'))
    tr.appendChild(el('td', '', regionText(p.province, p.city)))

    const tdChat = el('td')
    const chatBtn = el('button', 'btn btn--ghost', '发起会话')
    chatBtn.addEventListener('click', () => {
      startChat(p.patientId, chatBtn)
    })
    tdChat.appendChild(chatBtn)
    tr.appendChild(tdChat)

    // 申请查看医疗数据（需求 13）：患者同意后才可见检查报告 / 用药记录
    const tdAccess = el('td')
    tdAccess.appendChild(buildAccessRequestButton(p.patientId))
    tr.appendChild(tdAccess)

    tbody.appendChild(tr)
  })

  return table
}

/**
 * 与患者建立会话并跳到对话框（终端患者页共用）
 */
export async function startChat(patientId, btn) {
  if (!patientId) return
  const originalText = btn.textContent
  btn.disabled = true
  btn.textContent = '发起中…'
  try {
    const res = await api.startTerminalThread({ patientId })
    location.hash = `#/threads/${res.threadId}`
  } catch (err) {
    btn.disabled = false
    btn.textContent = originalText
    btn.title = `发起会话失败：${err.message}`
  }
}

function buildPatientSection(patientData, patientError, container) {
  const box = el('div', 'card')
  box.appendChild(el('h2', 't-section', '本终端患者群'))

  const meta = el('p', 't-sub')
  box.appendChild(meta)

  // 详细管理入口（需求 5）：搜索 / 发起会话 / 申请医疗数据都在「终端患者」页
  const manageLink = el('a', 'btn btn--primary', '进入终端患者管理')
  manageLink.href = '#/terminalPatients'
  const actions = el('div', 'chip')
  actions.appendChild(manageLink)
  box.appendChild(actions)

  if (patientError) {
    const warn = el('div', 'notice notice--warn')
    warn.textContent = `患者列表加载失败：${patientError}`
    box.appendChild(warn)
  }

  /* --- 备用方式：手动输入 6 位绑定码（扫码出码前的过渡手段） --- */
  const formNotice = el('div', 'notice')
  formNotice.hidden = true

  const fallbackBox = el('div', 'qrcode-fallback')
  fallbackBox.appendChild(el('div', 'qrcode-fallback-title', '备用方式 · 手动关联'))
  fallbackBox.appendChild(
    el('p', 'qrcode-fallback-desc', '小程序码尚未打印到位时，可让患者出示 6 位绑定码手动关联。')
  )

  const field = el('div', 'field')
  field.appendChild(el('label', 'field-label', '患者 6 位绑定码'))
  const input = el('input', 'field-input')
  input.placeholder = '如：A1B2C3（小程序「我的」页出示）'
  input.maxLength = 6
  field.appendChild(input)

  const bindActions = el('div', 'chip')
  const submitBtn = el('button', 'btn btn--ghost', '手动关联')
  bindActions.appendChild(submitBtn)

  const tableWrap = el('div')
  fallbackBox.appendChild(field)
  fallbackBox.appendChild(bindActions)
  box.appendChild(fallbackBox)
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
    meta.textContent = data ? `共 ${patients.length} 位患者 · 完整管理见「终端患者」页` : '患者列表暂不可用'

    if (patients.length === 0) {
      const empty = el('div', 'empty')
      empty.appendChild(el('div', 'empty-icon', '☰'))
      if (data) {
        empty.appendChild(el('span', 'empty-text', '暂无关联患者'))
        empty.appendChild(el('span', 'empty-hint', '让患者扫描本店小程序码即可自动绑定'))
      } else {
        empty.appendChild(el('span', 'empty-text', '患者列表暂不可用'))
        empty.appendChild(el('span', 'empty-hint', '请确认当前账号已关联终端（联系管理员维护）'))
      }
      tableWrap.appendChild(empty)
      return
    }

    tableWrap.appendChild(buildSimplePatientTable(patients))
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
