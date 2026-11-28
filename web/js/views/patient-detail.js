import { api, el, clear, formatDate, formatWeekday } from '/lib/api.js'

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
    host.appendChild(buildLayout(detail))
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
  head.appendChild(
    el(
      'p',
      't-sub page-sub',
      `近 ${d.range} 天记录 ${s.recordedDays || 0} 天 · 连续打卡 ${s.streak || 0} 天 · 共 ${s.totalSymptoms || 0} 次症状`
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
  return toolbar
}

/* ------------------------------------------------------------------ */

function buildLayout(d) {
  const wrap = el('div', 'detail-grid')

  const left = el('div')
  left.appendChild(buildHeatmap(d))
  left.appendChild(buildRecords(d))

  const right = el('div')
  right.appendChild(buildSymptomRank(d))
  right.appendChild(buildPlans(d))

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

/* --- 记录列表 --- */

function buildRecords(d) {
  const section = el('section', 'section')
  const head = el('div', 'section-head')
  head.appendChild(el('span', 'section-title', '打卡记录'))
  head.appendChild(el('span', 't-sub', `${(d.records || []).length} 条`))
  section.appendChild(head)

  const records = d.records || []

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
    ;(r.symptoms || []).forEach((s) => {
      const chip = el('span', 'chip')
      chip.appendChild(document.createTextNode(SYMPTOM_LABELS[s.code] || s.code))
      chip.appendChild(el('span', 'chip__sev', String(s.severity || '')))
      chips.appendChild(chip)
    })
    ;(r.interventions || []).forEach((i) => {
      const chip = el('span', 'chip')
      chip.appendChild(document.createTextNode(CATEGORY_LABELS[i.category] || i.category))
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
  section.appendChild(head)

  const body = el('div', 'section-body')
  const list = el('div', 'side-list')

  const count = (d.stats || {}).symptomCount || {}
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

function buildPlans(d) {
  const section = el('section', 'section')
  const head = el('div', 'section-head')
  head.appendChild(el('span', 'section-title', '护理方案'))
  section.appendChild(head)

  const plans = d.plans || []

  if (plans.length === 0) {
    const empty = el('div', 'empty')
    empty.appendChild(el('span', 'empty-text', '尚未制定方案'))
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
