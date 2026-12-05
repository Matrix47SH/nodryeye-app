import { api, el, clear, formatDate, formatWeekday } from '/lib/api.js'
// live 与 mock 的 records 形状不一致（对象 vs 数组），统一走归一化
import { normalizeRecords } from '/lib/record-shape.js'

const SYMPTOM_LABELS = {
  dry: '干', gritty: '涩', foreign: '异物感', itchy: '痒',
  burning: '灼烧', stinging: '刺痛', pain: '疼痛', red: '红', swollen: '肿',
}

const SLOT_NAMES = { 1: '晨起', 2: '上午', 3: '午后', 4: '下午', 5: '夜间' }

const CATEGORY_LABELS = {
  drug: '用药', device: '设备', home: '居家', self: '自我管理',
}

export async function renderPatientDetail(container, params) {
  const id = params.id
  let range = 30

  clear(container)
  const host = el('div')
  container.appendChild(host)

  async function load() {
    clear(host)
    host.appendChild(el('div', 'loading', '加载中'))

    const detail = await api.patientDetail(id, range)
    clear(host)
    host.appendChild(buildHead(detail))
    host.appendChild(buildRangeSwitch(detail, load, (r) => (range = r)))
    host.appendChild(buildLayout(detail, load))
  }

  await load()
}

/* ------------------------------------------------------------------ */

function buildHead(d) {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', `PATIENT · ${d.userCode || ''}`))

  const title = el('h1', 't-title page-title', d.nickname || '患者')
  head.appendChild(title)

  const s = d.stats || {}
  const streak = d.checkinStreak ?? s.streak ?? 0
  head.appendChild(
    el(
      'p',
      't-sub page-sub',
      `近 ${d.range} 天记录 ${s.recordedDays || 0} 天 · 连续打卡 ${streak} 天 · 共 ${s.totalSymptoms || 0} 次症状`
    )
  )
  return head
}

function buildRangeSwitch(d, load, setRange) {
  const toolbar = el('div', 'toolbar')

  const group = el('div', 'section-body')
  const wrap = el('div')
  wrap.style.display = 'flex'
  wrap.style.gap = 'var(--s-2)'

  ;[7, 14, 30, 90].forEach((r) => {
    const btn = el('button', 'btn btn--ghost', `${r} 天`)
    if (r === d.range) {
      btn.className = 'btn btn--primary'
    }
    btn.addEventListener('click', () => {
      setRange(r)
      load()
    })
    wrap.appendChild(btn)
  })

  toolbar.appendChild(wrap)
  toolbar.appendChild(buildChatButton(d))
  return toolbar
}

/**
 * 「发起会话」按钮 —— 医生主动开一条医患会话
 *
 * 之前只有终端 / 经销商能主动发起（startTerminalThread / startDistributorThread），
 * DED 拿到绑定码后只能等患者先发消息 —— 「患者付了积分却不知道医生有没有看」。
 * 这里补上 startDoctorThread 的入口。
 */
function buildChatButton(d) {
  const btn = el('button', 'btn btn--brand', '发起会话')
  btn.addEventListener('click', async () => {
    btn.disabled = true
    btn.textContent = '创建中…'
    try {
      const r = await api.startDoctorThread({ patientId: d.patientId || d.id })
      // 会话 id 放在 hash 里：#/threads/<threadId> 由 app.js 路由到会话详情
      location.hash = `#/threads/${r.threadId}`
    } catch (err) {
      btn.disabled = false
      btn.textContent = '发起会话'
      window.alert(`发起会话失败：${err.message}`)
    }
  })
  return btn
}

/* ------------------------------------------------------------------ */

function buildLayout(d, load) {
  const wrap = el('div', 'detail-grid')

  const left = el('div')
  left.appendChild(buildHeatmap(d))
  left.appendChild(buildInterventionAdherence(d))
  left.appendChild(buildMedical(d))
  left.appendChild(buildProductUsage(d))
  left.appendChild(buildRecords(d))

  const right = el('div')
  right.appendChild(buildSymptomRank(d))
  right.appendChild(buildSeverityTrend(d))
  right.appendChild(buildPlans(d, load))

  wrap.appendChild(left)
  wrap.appendChild(right)
  return wrap
}

/* --- 症状热力图 --- */

/**
 * 网格语义与小程序 HeatmapGrid 一致：
 *   每列 = 一天（由近到远）
 *   每行 = 一个时段（晨起/上午/午后/下午/夜间）
 *   色深 = 该时段症状严重度
 */
function buildHeatmap(d) {
  const section = el('section', 'section')
  const head = el('div', 'section-head')
  head.appendChild(el('span', 'section-title', '症状热力图'))
  head.appendChild(el('span', 't-sub', '每列一天，每行一个时段'))
  section.appendChild(head)

  const body = el('div', 'section-body')
  const box = el('div', 'heatmap')

  const dates = d.dates || []
  const symptoms = d.symptoms || {}
  const slots = d.slots || [1, 2, 3, 4, 5]

  // 按「日期 × 时段」取最大严重度 —— 行间才有差异
  const severityMap = new Map()
  Object.entries(symptoms).forEach(([date, list]) => {
    ;(list || []).forEach((s) => {
      const key = `${date}|${s.slot}`
      const prev = severityMap.get(key) || 0
      if ((s.severity || 0) > prev) severityMap.set(key, s.severity || 0)
    })
  })

  // 表头：日期
  const headRow = el('div', 'heat-row')
  headRow.appendChild(el('span', 'heat-label', ''))
  const headCells = el('div', 'heat-cells')
  dates.forEach((date) => {
    const c = el('div', 'heat-cell heat-cell--head')
    c.title = date
    headCells.appendChild(c)
  })
  headRow.appendChild(headCells)
  box.appendChild(headRow)

  // 数据行：每行一个时段
  slots.forEach((slot) => {
    const row = el('div', 'heat-row')
    row.appendChild(el('span', 'heat-label', SLOT_NAMES[slot] || slot))

    const cells = el('div', 'heat-cells')
    dates.forEach((date) => {
      const sev = severityMap.get(`${date}|${slot}`) || 0
      const cell = el('div', 'heat-cell')
      if (sev >= 3) cell.classList.add('heat-cell--l3')
      else if (sev === 2) cell.classList.add('heat-cell--l2')
      else if (sev === 1) cell.classList.add('heat-cell--l1')
      cell.title = `${date} ${SLOT_NAMES[slot]} · 严重度 ${sev}`
      cells.appendChild(cell)
    })

    row.appendChild(cells)
    box.appendChild(row)
  })

  body.appendChild(box)
  section.appendChild(body)
  return section
}

/* --- 干预依从性（需求 12） --- */

/**
 * 干预依从性：近 30 天实际干预打卡天数 / 计划天数
 *
 * 计划天数 = 生效护理方案在近 30 天内覆盖的天数；无生效方案按 30 天算。
 * 进度条封顶 100%，超出计划时文案如实显示比值。
 */
function buildInterventionAdherence(d) {
  const section = el('section', 'section')
  const head = el('div', 'section-head')
  head.appendChild(el('span', 'section-title', '干预依从性'))
  head.appendChild(el('span', 't-sub', '近 30 天实际干预打卡 / 计划天数'))
  section.appendChild(head)

  const body = el('div', 'section-body')
  const a = d.interventionAdherence
  if (!a) {
    body.appendChild(el('div', 't-sub', '暂无数据'))
    section.appendChild(body)
    return section
  }

  const pct = a.planned > 0 ? Math.round((a.actual / a.planned) * 100) : 0

  const summary = el('div', 'side-row')
  summary.appendChild(el('span', 'side-label', `实际 ${a.actual} / 计划 ${a.planned} 天`))
  summary.appendChild(el('span', 'side-value tnum', `${pct}%`))
  body.appendChild(summary)

  const track = el('div', 'adherence-track')
  const fill = el('div', 'adherence-fill adherence-fill--high')
  fill.style.width = `${Math.min(100, pct)}%`
  fill.title = `依从率 ${pct}%`
  track.appendChild(fill)
  body.appendChild(track)

  // 近 30 天逐日格子（深色 = 有干预记录）
  const grid = el('div', 'adh-days')
  ;(a.days || []).forEach((day) => {
    const cell = el('div', day.done ? 'adh-day adh-day--done' : 'adh-day')
    cell.title = `${day.date} · ${day.done ? `干预 ${day.count} 次` : '无干预记录'}`
    grid.appendChild(cell)
  })
  body.appendChild(grid)

  section.appendChild(body)
  return section
}

/* --- 产品使用明细（需求 12） --- */

const REPURCHASE_LABELS = {
  overdue: '已逾期',
  due: '临期',
  normal: '正常',
  none: '无复购计划',
}

const REPURCHASE_TAG = {
  overdue: 'tag tag--danger',
  due: 'tag tag--brand',
  normal: 'tag tag--neutral',
  none: 'tag tag--neutral',
}

/**
 * 产品使用明细：患者在用产品 / 品牌 / 开始使用 / 购买数量 / 预计复购日期 / 状态
 */
function buildProductUsage(d) {
  const section = el('section', 'section')
  const head = el('div', 'section-head')
  head.appendChild(el('span', 'section-title', '产品使用明细'))
  head.appendChild(el('span', 't-sub', '在用产品与复购计划'))
  section.appendChild(head)

  const items = d.productUsage || []
  if (items.length === 0) {
    section.appendChild(el('div', 't-sub', '暂无产品使用记录'))
    return section
  }

  items.forEach((u) => {
    const box = el('div', 'usage-item')

    const top = el('div', 'usage-head')
    top.appendChild(el('span', 'usage-name', `${u.productName || '产品'}${u.brand ? ` · ${u.brand}` : ''}`))
    top.appendChild(el('span', u.status === 'paused' ? 'tag tag--neutral' : 'tag tag--accent', u.status === 'paused' ? '暂停' : '在用'))
    box.appendChild(top)

    const meta = el('div', 'usage-meta')
    const parts = [
      `开始 ${formatDate(u.startDate) || '—'}`,
      `购买 ${u.purchaseQty ?? '—'}`,
      `最近购买 ${formatDate(u.lastPurchaseDate) || '—'}`,
    ]
    meta.textContent = parts.join(' · ')
    box.appendChild(meta)

    const rep = el('div', 'usage-meta')
    rep.appendChild(
      document.createTextNode(`预计复购 ${u.nextPurchaseDate ? formatDate(u.nextPurchaseDate) : '—'} `)
    )
    rep.appendChild(el('span', REPURCHASE_TAG[u.repurchaseStatus] || 'tag tag--neutral', REPURCHASE_LABELS[u.repurchaseStatus] || '—'))
    box.appendChild(rep)

    section.appendChild(box)
  })

  return section
}

/* --- 症状改善（近 14 天 vs 前 14 天）：改善率的可解释性（需求 12） --- */

function buildSeverityTrend(d) {
  const section = el('section', 'section')
  const head = el('div', 'section-head')
  head.appendChild(el('span', 'section-title', '症状严重度趋势'))
  head.appendChild(el('span', 't-sub', '近 14 天 vs 前 14 天'))
  section.appendChild(head)

  const body = el('div', 'section-body')
  const t = d.severityTrend

  if (!t || !t.sufficient) {
    body.appendChild(el('div', 'notice', '数据不足：两个 14 天窗口都需要至少 1 条症状记录，才能判断是否改善'))
    section.appendChild(body)
    return section
  }

  const list = el('div', 'side-list')

  const prevRow = el('div', 'side-row')
  prevRow.appendChild(el('span', 'side-label', `前 14 天平均严重度（${t.prevCount} 条症状）`))
  prevRow.appendChild(el('span', 'side-value tnum', t.prevAvg))
  list.appendChild(prevRow)

  const recRow = el('div', 'side-row')
  recRow.appendChild(el('span', 'side-label', `近 14 天平均严重度（${t.recentCount} 条症状）`))
  recRow.appendChild(el('span', 'side-value tnum', t.recentAvg))
  list.appendChild(recRow)

  body.appendChild(list)

  const change = el('div', 'side-row')
  change.appendChild(el('span', 'side-label', '变化'))
  const tagCls = t.improved ? 'tag tag--accent' : t.change > 0 ? 'tag tag--danger' : 'tag tag--neutral'
  const tagText = t.improved ? `下降 ${Math.abs(t.change)}` : t.change > 0 ? `上升 ${t.change}` : '持平'
  change.appendChild(el('span', tagCls, tagText))
  body.appendChild(change)

  body.appendChild(
    el('p', 't-sub', '症状改善率 = 平均严重度下降的患者数 / 两个窗口都有数据的患者数')
  )

  section.appendChild(body)
  return section
}

/* --- 检查报告与用药记录（需求 13：按患者授权展示） --- */

/** 时间戳 → M/D */
function formatTsDate(ts) {
  if (!ts) return '—'
  const d = new Date(ts)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

/**
 * 检查报告与用药记录
 *
 * 后端按角色与患者授权裁剪（getPatientDetail）：
 *   绑定医生默认返回；终端人员需患者批准的有效授权；
 *   未获授权时字段缺失（不是空数组）—— 这里据此显示「需患者授权」。
 */
/**
 * 医疗凭证条目：只展示元数据与图片链接，不做网页端图片预览渲染
 *
 * @param {object} r 报告 / 用药记录行（name / created_at / valid_until? / file_id）
 * @param {string} metaText 右上角日期文案
 * @param {string[]} [extraTags] 附加标签（如「已过期」）
 */
function buildMedicalEntry(r, metaText, extraTags = []) {
  const box = el('div', 'med-item')

  const row = el('div', 'side-row')
  row.appendChild(el('span', 'side-label', r.name || '—'))
  row.appendChild(el('span', 'side-value tnum', metaText))
  box.appendChild(row)

  if (extraTags.length > 0) {
    const tagRow = el('div', 'chip-row')
    extraTags.forEach(([cls, text]) => tagRow.appendChild(el('span', cls, text)))
    box.appendChild(tagRow)
  }

  if (r.file_id) {
    if (/^https?:\/\//.test(r.file_id)) {
      const link = el('a', 'med-file', '查看凭证图片')
      link.href = r.file_id
      link.target = '_blank'
      link.rel = 'noopener'
      box.appendChild(link)
    } else {
      box.appendChild(el('span', 'med-file tnum', `凭证：${r.file_id}`))
    }
  }

  return box
}

function buildMedical(d) {
  const section = el('section', 'section')
  const head = el('div', 'section-head')
  head.appendChild(el('span', 'section-title', '检查报告与用药记录'))
  head.appendChild(el('span', 't-sub', '按患者授权展示'))
  section.appendChild(head)

  /* --- 当前用药记录 --- */
  section.appendChild(el('div', 't-section', '当前用药记录'))
  if (!d.prescriptions) {
    section.appendChild(el('div', 'notice', '用药记录需患者授权后展示（可向患者发起授权申请）'))
  } else if (d.prescriptions.length === 0) {
    section.appendChild(el('div', 't-sub', '患者暂未上传用药记录'))
  } else {
    const list = el('div', 'side-list')
    d.prescriptions.forEach((r) => {
      const metaText = `上传 ${formatTsDate(r.created_at)}${
        r.valid_until ? ` · 有效期至 ${formatDate(r.valid_until)}` : ''
      }`
      const extraTags = []
      if (r.valid_until && r.valid_until < todayStr()) {
        extraTags.push(['tag tag--danger', '已过期'])
      }
      list.appendChild(buildMedicalEntry(r, metaText, extraTags))
    })
    section.appendChild(list)
  }

  /* --- 检查报告 --- */
  section.appendChild(el('div', 't-section', '检查报告'))
  if (!d.medical_reports) {
    section.appendChild(el('div', 'notice', '检查报告需患者授权后展示（可向患者发起授权申请）'))
  } else if (d.medical_reports.length === 0) {
    section.appendChild(el('div', 't-sub', '患者暂未上传检查报告'))
  } else {
    const list = el('div', 'side-list')
    d.medical_reports.forEach((r) => {
      const metaText = `上传 ${formatTsDate(r.created_at)}`
      list.appendChild(buildMedicalEntry(r, metaText))
    })
    section.appendChild(list)
  }

  return section
}

/** 今天日期串 YYYY-MM-DD（本地时区） */
function todayStr() {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/* --- 记录列表 --- */

function buildRecords(d) {
  // live 返回「日期 → 行数组」对象，mock 是扁平数组 —— 归一化后再渲染
  const records = normalizeRecords(d.records)

  const section = el('section', 'section')
  const head = el('div', 'section-head')
  head.appendChild(el('span', 'section-title', '打卡记录'))
  head.appendChild(el('span', 't-sub', `${records.length} 条`))
  section.appendChild(head)

  if (records.length === 0) {
    const empty = el('div', 'empty')
    empty.appendChild(el('div', 'empty-icon', '◷'))
    empty.appendChild(el('span', 'empty-text', '还没有打卡记录'))
    section.appendChild(empty)
    return section
  }

  records.forEach((r) => {
    const box = el('div', 'record')

    const h = el('div', 'record-head')
    h.appendChild(el('span', 'record-date', formatDate(r.date)))
    h.appendChild(el('span', 'record-slot', formatWeekday(r.date)))
    h.appendChild(el('span', 'record-slot', SLOT_NAMES[r.slot] || ''))
    box.appendChild(h)

    const chips = el('div', 'chip-row')
    // 归一化后条目可能是 {code,severity}（mock）或 {label,severity}（live 解析）—— label 优先
    ;(r.symptoms || []).forEach((s) => {
      const chip = el('span', 'chip')
      chip.appendChild(document.createTextNode(s.label || SYMPTOM_LABELS[s.code] || s.code || ''))
      if (s.severity) chip.appendChild(el('span', 'chip__sev', String(s.severity)))
      chips.appendChild(chip)
    })
    ;(r.interventions || []).forEach((i) => {
      const chip = el('span', 'chip')
      chip.appendChild(document.createTextNode(i.label || CATEGORY_LABELS[i.category] || i.category || ''))
      chips.appendChild(chip)
    })
    box.appendChild(chips)

    if (r.note) {
      box.appendChild(el('div', 'record-note', r.note))
    }

    section.appendChild(box)
  })

  return section
}

/* --- 症状频次排名 --- */

function buildSymptomRank(d) {
  const section = el('section', 'section')
  const head = el('div', 'section-head')
  head.appendChild(el('span', 'section-title', '症状频次'))
  head.appendChild(el('span', 't-sub', '近 30 天'))
  section.appendChild(head)

  const body = el('div', 'section-body')
  const list = el('div', 'side-list')

  // 近 30 天症状频次（需求 12 为后端新增字段），旧结构回落到 stats.symptomCount
  const count = d.recentSymptoms || (d.stats || {}).symptomCount || {}
  const entries = Object.entries(count).sort((a, b) => b[1] - a[1])

  if (entries.length === 0) {
    list.appendChild(el('span', 't-sub', '暂无数据'))
  }

  entries.forEach(([code, n]) => {
    const row = el('div', 'side-row')
    row.appendChild(el('span', 'side-label', SYMPTOM_LABELS[code] || code))
    row.appendChild(el('span', 'side-value tnum', `${n} 次`))
    list.appendChild(row)
  })

  body.appendChild(list)
  section.appendChild(body)
  return section
}

/* --- 护理方案 --- */

/**
 * 护理方案区块（看 + 开）
 *
 * 之前只能看已有方案 —— 医生给患者开方案是医患互动的核心动作，
 * 后端 createCarePlan 一直在，网页端却没有入口（`api.createCarePlan` 零调用方）。
 *
 * 表单字段（与 createCarePlan 的 payload 对齐）：
 *   title   方案名称（必填）
 *   items[] 护理项：{ category, item_name, instruction, freq_per_day, duration_days }
 *
 * 项目名带 datalist 建议（来自干预项目目录），既能选也能手输。
 */
function buildPlans(d, load) {
  const section = el('section', 'section')
  const head = el('div', 'section-head')
  head.appendChild(el('span', 'section-title', '护理方案'))

  const formWrap = el('div')
  const createBtn = el('button', 'btn btn--primary', '新建方案')
  createBtn.addEventListener('click', () => {
    if (formWrap.firstChild) {
      clear(formWrap)
      return
    }
    formWrap.appendChild(buildPlanForm(d, formWrap, load))
  })
  head.appendChild(createBtn)
  section.appendChild(head)
  section.appendChild(formWrap)

  const plans = d.plans || []

  if (plans.length === 0) {
    const empty = el('div', 'empty')
    empty.appendChild(el('span', 'empty-text', '尚未制定方案'))
    empty.appendChild(
      el('span', 'empty-hint', '点右上角「新建方案」给患者开出这份护理计划')
    )
    section.appendChild(empty)
    return section
  }

  plans.forEach((p) => {
    const box = el('div', 'plan')
    const title = el('div', 'plan-title', p.title)
    box.appendChild(title)

    ;(p.items || []).forEach((item) => {
      const row = el('div', 'plan-item')
      const name = el('span', 'plan-item-name')

      const dot = el('span', `cat-dot cat-dot--${item.category}`)
      name.appendChild(dot)
      name.appendChild(document.createTextNode(item.item_name))
      row.appendChild(name)

      row.appendChild(
        el('span', 't-sub tnum', `${item.freq_per_day || 1} 次/日 · ${item.duration_days || 0} 天`)
      )
      box.appendChild(row)
    })

    section.appendChild(box)
  })

  return section
}

/** 分类下拉（与 createCarePlan 白名单一致） */
const PLAN_CATEGORIES = [
  { key: 'drug', label: '用药' },
  { key: 'device', label: '设备' },
  { key: 'home', label: '居家' },
  { key: 'self', label: '自我管理' },
]

/**
 * 新建方案表单
 *
 * 护理项可增删，项目名带目录建议（datalist）。
 * 保存成功后调 load() 整页重载 —— 方案生效会让旧方案置 ended，
 * 局部刷新容易出现「新旧都在」的错觉。
 */
function buildPlanForm(d, formWrap, load) {
  const form = el('div', 'card card-pad')
  form.appendChild(el('h2', 't-section', '新建护理方案'))

  const patientId = d.patientId || d.id

  const titleField = el('div', 'field')
  titleField.appendChild(el('label', 'field-label', '方案名称'))
  const titleInput = el('input', 'field-input')
  titleInput.placeholder = '如：干眼基础护理 30 天'
  titleInput.maxLength = 50
  titleField.appendChild(titleInput)

  // 干预项目目录建议（异步填充 datalist，加载失败不影响手输）
  const datalistId = `plan-items-${Date.now()}`
  const datalist = el('datalist')
  datalist.id = datalistId
  api
    .interventionItems()
    .then((data) => {
      ;(data.items || []).forEach((item) => {
        const opt = el('option')
        opt.value = item.name
        datalist.appendChild(opt)
      })
    })
    .catch(() => {
      // 目录取不到就纯手输，不打断开方案
    })

  const itemsWrap = el('div', 'field')
  itemsWrap.appendChild(el('label', 'field-label', '护理项'))

  const rowsWrap = el('div')
  itemsWrap.appendChild(rowsWrap)

  /** 加一行护理项 */
  function addItemRow(preset = {}) {
    const row = el('div', 'plan-item-row')

    const catSelect = el('select', 'field-input plan-item-cat')
    PLAN_CATEGORIES.forEach((c) => {
      const opt = el('option', '', c.label)
      opt.value = c.key
      if (c.key === (preset.category || 'self')) opt.selected = true
      catSelect.appendChild(opt)
    })

    const nameInput = el('input', 'field-input plan-item-name')
    nameInput.placeholder = '项目名，如：玻璃酸钠滴眼液'
    nameInput.maxLength = 30
    nameInput.setAttribute('list', datalistId)
    nameInput.value = preset.item_name || ''

    const instrInput = el('input', 'field-input plan-item-instr')
    instrInput.placeholder = '用法说明（选填）'
    instrInput.maxLength = 100
    instrInput.value = preset.instruction || ''

    const freqInput = el('input', 'field-input plan-item-freq')
    freqInput.type = 'number'
    freqInput.min = '1'
    freqInput.max = '10'
    freqInput.placeholder = '次/日'
    freqInput.value = String(preset.freq_per_day || 1)

    const durInput = el('input', 'field-input plan-item-dur')
    durInput.type = 'number'
    durInput.min = '1'
    durInput.max = '365'
    durInput.placeholder = '天'
    durInput.value = String(preset.duration_days || 30)

    const removeBtn = el('button', 'btn btn--ghost', '删除')
    removeBtn.addEventListener('click', () => row.remove())

    row.appendChild(catSelect)
    row.appendChild(nameInput)
    row.appendChild(instrInput)
    row.appendChild(freqInput)
    row.appendChild(durInput)
    row.appendChild(removeBtn)
    rowsWrap.appendChild(row)
    return row
  }

  addItemRow()

  const addItemBtn = el('button', 'btn btn--ghost', '+ 添加一项')
  addItemBtn.addEventListener('click', () => addItemRow())
  itemsWrap.appendChild(addItemBtn)

  const error = el('div', 'notice notice--danger')
  error.hidden = true

  const actions = el('div', 'chip')
  const saveBtn = el('button', 'btn btn--primary', '保存方案')
  saveBtn.addEventListener('click', async () => {
    error.hidden = true

    const title = titleInput.value.trim()
    if (!title) {
      error.textContent = '请填写方案名称'
      error.hidden = false
      return
    }

    const items = []
    rowsWrap.querySelectorAll('.plan-item-row').forEach((row) => {
      const name = row.querySelector('.plan-item-name').value.trim()
      if (!name) return
      items.push({
        category: row.querySelector('.plan-item-cat').value,
        item_name: name,
        instruction: row.querySelector('.plan-item-instr').value.trim(),
        freq_per_day: Number(row.querySelector('.plan-item-freq').value) || 1,
        duration_days: Number(row.querySelector('.plan-item-dur').value) || 30,
      })
    })

    if (items.length === 0) {
      error.textContent = '请至少填写一项护理内容'
      error.hidden = false
      return
    }

    saveBtn.disabled = true
    try {
      await api.createCarePlan({ patientId, title, items })
      clear(formWrap)
      if (load) await load()
    } catch (err) {
      error.textContent = `保存失败：${err.message}`
      error.hidden = false
      saveBtn.disabled = false
    }
  })

  const cancelBtn = el('button', 'btn btn--ghost', '取消')
  cancelBtn.addEventListener('click', () => clear(formWrap))

  actions.appendChild(saveBtn)
  actions.appendChild(cancelBtn)

  form.appendChild(titleField)
  form.appendChild(itemsWrap)
  form.appendChild(datalist)
  form.appendChild(error)
  form.appendChild(actions)
  return form
}
