import { api, el, clear, formatRelative } from '/lib/api.js'

/** 5 时段名 */
const SLOT_NAMES = {
  1: '晨起',
  2: '上午',
  3: '午后',
  4: '下午',
  5: '夜间',
}

export async function renderDashboard(container) {
  const [stats, threadsRes] = await Promise.all([api.dashboard(), api.threads()])

  clear(container)
  container.appendChild(buildHead())
  container.appendChild(buildStatGrid(stats))
  container.appendChild(buildTwoColumns(stats, threadsRes))
}

/* ------------------------------------------------------------------ */

function buildHead() {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'DASHBOARD · 工作台'))

  const title = el('h1', 't-title page-title', '今天要看什么')
  head.appendChild(title)

  const d = new Date()
  const weekday = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]
  head.appendChild(
    el('p', 't-sub page-sub', `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${weekday} · 数据实时更新`)
  )
  return head
}

/* ------------------------------------------------------------------ */

function buildStatGrid(s) {
  const grid = el('div', 'stat-grid')

  grid.appendChild(
    stat('待回复咨询', s.pendingMessages, '条', '患者在等你的回复', 'stat--warn')
  )
  grid.appendChild(
    stat('我的患者', s.patientCount, '位', `近 7 天活跃 ${s.activeCount7d} 位`)
  )
  grid.appendChild(
    stat('响应中位时长', s.medianResponseMinutes, '分钟', '从患者提问到医生回复', 'stat--accent')
  )
  grid.appendChild(
    stat('生效中方案', s.planCount, '份', '正在执行中的护理方案')
  )

  // 今日打卡率（需求 12）：当天有打卡的患者 / 绑定患者
  const checkin = s.todayCheckinRate || {}
  grid.appendChild(
    stat(
      '今日打卡',
      `${checkin.checkedIn ?? 0}/${checkin.total ?? 0}`,
      '',
      `${toPercent(checkin.rate)} · 今日有打卡记录的患者 / 绑定患者`
    )
  )

  // 症状改善率（需求 12）：近 14 天平均严重度较前 14 天下降的患者占比
  const improv = s.improvementRate || {}
  grid.appendChild(
    stat(
      '症状改善',
      `${improv.improved ?? 0}/${improv.evaluated ?? 0}`,
      '',
      `${toPercent(improv.rate)} · 近 14 天较前 14 天平均严重度下降（数据不足不计）`,
      'stat--accent'
    )
  )

  return grid
}

/** 比率（0~1）→ 百分比文案 */
function toPercent(rate) {
  return `${Math.round((Number(rate) || 0) * 100)}%`
}

function stat(label, value, unit, hint, extraClass = '') {
  const box = el('div', `stat ${extraClass}`)
  box.appendChild(el('span', 'stat-label', label))

  const v = el('span', 'stat-value tnum', value)
  if (unit) {
    const u = el('span', 'stat-unit', unit)
    v.appendChild(u)
  }
  box.appendChild(v)

  if (hint) box.appendChild(el('span', 'stat-hint', hint))
  return box
}

/* ------------------------------------------------------------------ */

function buildTwoColumns(stats, threadsRes) {
  const wrap = el('div', 'detail-grid')

  const left = el('div')
  left.appendChild(buildAdherence(stats.adherence))
  left.appendChild(buildPeakSlots(stats.peakSlots))

  const right = el('div')
  right.appendChild(buildPendingList(threadsRes.threads || []))

  wrap.appendChild(left)
  wrap.appendChild(right)
  return wrap
}

/* --- 依从性分布 --- */

function buildAdherence(a) {
  const section = el('section', 'section')
  const head = el('div', 'section-head')
  head.appendChild(el('span', 'section-title', '患者依从性分布'))
  head.appendChild(el('span', 't-sub', '近 7 天记录天数'))
  section.appendChild(head)

  const body = el('div', 'section-body')
  const box = el('div', 'adherence')

  const rows = [
    { key: 'zero', label: '0 天', cls: 'zero', hint: '本周未打卡' },
    { key: 'low', label: '1–3 天', cls: 'low', hint: '记录偏少' },
    { key: 'high', label: '4–7 天', cls: 'high', hint: '依从良好' },
  ]

  const total = rows.reduce((sum, r) => sum + (a[r.key] || 0), 0) || 1

  rows.forEach((r) => {
    const value = a[r.key] || 0
    const row = el('div', 'adherence-row')
    row.appendChild(el('span', 'adherence-label', r.label))

    const track = el('div', 'adherence-track')
    const fill = el('div', `adherence-fill adherence-fill--${r.cls}`)
    fill.style.width = `${(value / total) * 100}%`
    fill.title = `${r.hint}：${value} 人`
    track.appendChild(fill)
    row.appendChild(track)

    row.appendChild(el('span', 'adherence-value tnum', value))
    box.appendChild(row)
  })

  body.appendChild(box)
  section.appendChild(body)
  return section
}

/* --- 高发时段 --- */

function buildPeakSlots(peakSlots) {
  const section = el('section', 'section')
  const head = el('div', 'section-head')
  head.appendChild(el('span', 'section-title', '症状高发时段'))
  head.appendChild(el('span', 't-sub', '近 30 天患者群分布'))
  section.appendChild(head)

  const body = el('div', 'section-body')
  const box = el('div', 'slots')

  const all = [1, 2, 3, 4, 5].map((slot) => ({
    slot,
    count: (peakSlots.find((p) => p.slot === slot) || {}).count || 0,
  }))
  const max = Math.max(...all.map((s) => s.count), 1)

  all.forEach((s) => {
    const col = el('div', 'slot-col')
    col.appendChild(el('span', 'slot-count tnum', s.count))

    const bar = el('div', 'slot-bar')
    bar.style.height = `${Math.max(4, (s.count / max) * 100)}%`
    col.appendChild(bar)

    col.appendChild(el('span', 'slot-label', SLOT_NAMES[s.slot]))
    box.appendChild(col)
  })

  body.appendChild(box)
  section.appendChild(body)
  return section
}

/* --- 待处理咨询 --- */

function buildPendingList(threads) {
  const section = el('section', 'section')
  const head = el('div', 'section-head')
  head.appendChild(el('span', 'section-title', '待处理咨询'))

  const pending = threads.filter((t) => !t.resolved && (t.unread > 0 || t.needsHuman))
  head.appendChild(el('span', 't-sub', `${pending.length} 条待处理`))
  section.appendChild(head)

  if (pending.length === 0) {
    const empty = el('div', 'empty')
    empty.appendChild(el('div', 'empty-icon', '✓'))
    empty.appendChild(el('span', 'empty-text', '没有待处理的咨询'))
    empty.appendChild(el('span', 'empty-hint', '患者提问后会出现在这里'))
    section.appendChild(empty)
    return section
  }

  const list = el('div', 'list')
  pending.slice(0, 6).forEach((t) => {
    const item = el('div', 'list-item')
    item.addEventListener('click', () => {
      location.hash = `#/threads/${t.id}`
    })

    item.appendChild(el('span', 'list-avatar', (t.nickname || '患').slice(0, 1)))

    const main = el('div', 'list-main')
    const title = el('div', 'list-title')
    title.appendChild(document.createTextNode(t.nickname || t.userCode || '患者'))
    if (t.unread > 0) {
      const tag = el('span', 'tag tag--danger', `${t.unread} 条未读`)
      title.appendChild(tag)
    }
    if (t.settlementStatus === 'awaiting_patient') {
      title.appendChild(el('span', 'tag tag--accent', `待确认 ${t.pendingAmount} 分`))
    }
    main.appendChild(title)
    main.appendChild(el('span', 'list-preview', t.lastPreview || '—'))
    item.appendChild(main)

    const meta = el('div', 'list-meta')
    meta.appendChild(el('span', 'list-time', formatRelative(t.lastMessageAt)))
    item.appendChild(meta)

    list.appendChild(item)
  })

  section.appendChild(list)
  return section
}
