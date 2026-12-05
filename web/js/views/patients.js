// showError 用本文件的行内版（往表单盒子里插 notice），
// 不要从 api.js import 同名函数 —— 重复声明会让整个 ES module 图加载失败，
// 线上表现是侧栏空白 + 永远「加载中」（2026-12-05 实测踩过）。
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
  toolbar.appendChild(buildBindButton(toolbar))
  return toolbar
}

/**
 * 「绑定患者」按钮 —— 弹层输入 6 位绑定码
 *
 * 之前网页端没有这个入口，只能在小程序医生分包里绑定；
 * 患者在「我的」页出示绑定码却找不到地方输入，这条链路是断的。
 */
function buildBindButton(toolbar) {
  const btn = el('button', 'btn btn--ghost', '绑定患者')
  btn.addEventListener('click', () => {
    const input = el('input', 'field-input')
    input.type = 'text'
    input.maxLength = 6
    input.placeholder = '6 位绑定码'
    input.style.textTransform = 'uppercase'

    const confirm = el('button', 'btn btn--brand', '建立关系')
    const cancel = el('button', 'btn btn--ghost', '取消')

    const row = el('div', 'chip-row')
    row.appendChild(input)
    row.appendChild(confirm)
    row.appendChild(cancel)

    const box = el('div', 'card')
    box.appendChild(el('h2', 't-section', '用绑定码建立关系'))
    box.appendChild(
      el(
        'p',
        't-sub',
        '请患者在「我的 → 我的绑定码」出示 6 位绑定码，在这里输入即可建立服务关系。'
      )
    )
    box.appendChild(row)

    const close = () => {
      clear(toolbar.nextSibling)
      toolbar.nextSibling.appendChild(listHost)
    }

    confirm.addEventListener('click', async () => {
      const code = input.value.trim().toUpperCase()
      if (!code) {
        showError(box, '请输入绑定码')
        return
      }
      confirm.disabled = true
      try {
        const r = await api.bindPatient(code)
        showSuccess(box, r.created ? '绑定成功' : '该患者已在你的名下')
        // 绑定后刷新列表：新增的患者要出现在列表里
        setTimeout(() => location.reload(), 900)
      } catch (err) {
        showError(box, `绑定失败：${err.message}`)
        confirm.disabled = false
      }
    })
    cancel.addEventListener('click', close)

    const listHost = toolbar.nextSibling
    clear(listHost)
    listHost.appendChild(box)
  })
  return btn
}

function showSuccess(box, text) {
  const old = box.querySelector('.notice')
  if (old) old.remove()
  const ok = el('div', 'notice notice--success')
  ok.textContent = text
  box.appendChild(ok)
}

function showError(box, text) {
  const old = box.querySelector('.notice')
  if (old) old.remove()
  const err = el('div', 'notice notice--danger')
  err.textContent = text
  box.appendChild(err)
}

/* ------------------------------------------------------------------ */

function renderList(container, patients) {
  clear(container)

  if (patients.length === 0) {
    const empty = el('div', 'card')
    const inner = el('div', 'empty')
    inner.appendChild(el('div', 'empty-icon', '☰'))
    inner.appendChild(el('span', 'empty-text', '没有匹配的患者'))
    inner.appendChild(el('span', 'empty-hint', '点右上角「绑定患者」用绑定码建立关系'))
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
