import { api, el, clear, formatRelative } from '/lib/api.js'

export async function renderPatients(container, params) {
  const res = await api.patients()
  const patients = res.patients || []

  clear(container)
  container.appendChild(buildHead(patients.length))

  const toolbar = buildToolbar(patients)
  container.appendChild(toolbar)

  const listWrap = el('div')
  container.appendChild(listWrap)

  renderList(listWrap, patients)
}

/* ------------------------------------------------------------------ */

function buildHead(count) {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'PATIENTS · 我的患者'))
  head.appendChild(el('h1', 't-title page-title', `共 ${count} 位患者`))
  head.appendChild(
    el('p', 't-sub page-sub', '按绑定码或姓名搜索；点击进入个体症状档案')
  )
  return head
}

function buildToolbar(patients) {
  const toolbar = el('div', 'toolbar')

  const input = el('input', 'field-input')
  input.type = 'search'
  input.placeholder = '搜索绑定码或姓名'
  input.addEventListener('input', () => {
    const kw = input.value.trim().toLowerCase()
    const filtered = patients.filter(
      (p) =>
        !kw ||
        (p.userCode || '').toLowerCase().includes(kw) ||
        (p.nickname || '').toLowerCase().includes(kw)
    )
    const listWrap = toolbar.nextSibling
    clear(listWrap)
    renderList(listWrap, filtered)
  })

  toolbar.appendChild(input)
  return toolbar
}

/* ------------------------------------------------------------------ */

function renderList(container, patients) {
  clear(container)

  if (patients.length === 0) {
    const empty = el('div', 'card')
    const inner = el('div', 'empty')
    inner.appendChild(el('div', 'empty-icon', '☰'))
    inner.appendChild(el('span', 'empty-text', '没有匹配的患者'))
    inner.appendChild(el('span', 'empty-hint', '在小程序「我的」页出示绑定码，即可建立关系'))
    empty.appendChild(inner)
    container.appendChild(empty)
    return
  }

  const section = el('section', 'section')
  const list = el('div', 'list')

  patients.forEach((p) => {
    const item = el('div', 'list-item')
    item.addEventListener('click', () => {
      location.hash = `#/patients/${p.patientId}`
    })

    item.appendChild(el('span', 'list-avatar', (p.nickname || p.userCode || '患').slice(0, 1)))

    const main = el('div', 'list-main')
    const title = el('div', 'list-title')
    title.appendChild(document.createTextNode(p.nickname || '未命名患者'))
    title.appendChild(el('span', 'tag tag--neutral', p.userCode || '—'))

    if (p.unread > 0) {
      title.appendChild(el('span', 'tag tag--danger', `${p.unread} 条未读`))
    }
    if (p.hasPlan) {
      title.appendChild(el('span', 'tag tag--accent', '方案执行中'))
    }

    main.appendChild(title)
    main.appendChild(
      el('span', 'list-preview', `近 7 天记录 ${p.recordDays7d} 天`)
    )
    item.appendChild(main)

    const meta = el('div', 'list-meta')
    meta.appendChild(el('span', 'list-time', formatRelative(p.lastActiveAt)))
    item.appendChild(meta)

    list.appendChild(item)
  })

  section.appendChild(list)
  container.appendChild(section)
}
