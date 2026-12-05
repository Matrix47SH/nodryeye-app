import { api, el, clear, showError } from '/lib/api.js'
import { chooseAndUpload } from '/lib/upload.js'

/**
 * 终端上报（terminal）—— 门店服务留痕
 *
 * 为什么需要这个界面：
 *   全系统此前只有患者端能上传文件。终端（药店/网点）完全不能上传任何东西 ——
 *   而「门店给患者做了一份检查结果 / 护理指导单」恰恰是终端最刚性的场景。
 *
 * 安全边界（重要）：
 *   这里上传的是「门店服务记录」，不是患者的诊疗数据。
 *   终端无权读患者的症状 / 干预 / 检查报告 —— 那部分仍走患者授权机制。
 *
 * 上传：
 *   走 web/lib/upload.js 的分片上传（HTTP 网关请求体上限约 100KB，直传会 413），
 *   上传完成自动回填 cloud:// 文件 ID；也支持手工粘贴已有文件 ID。
 *
 * 状态流转：pending（待患者确认）→ confirmed（患者已确认）→ archived（归档）
 */

const STATUS_FILTERS = [
  { key: '', label: '全部' },
  { key: 'pending', label: '待确认' },
  { key: 'confirmed', label: '已确认' },
  { key: 'archived', label: '已归档' },
]

let currentStatus = ''
let listBody = null
let formWrap = null

export async function renderTerminalReports(container) {
  clear(container)
  container.appendChild(buildHead())

  formWrap = el('div')
  container.appendChild(buildToolbar())
  container.appendChild(buildUploadHint())

  listBody = el('div')
  container.appendChild(listBody)
  await loadList(listBody)

  container.appendChild(formWrap)
}

/* ------------------------------------------------------------------ */
/* 头部与工具条                                                        */
/* ------------------------------------------------------------------ */

function buildHead() {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'TERMINAL · 门店上报'))
  head.appendChild(el('h1', 't-title page-title', '门店服务记录'))
  head.appendChild(
    el(
      'p',
      't-sub page-sub',
      '门店把护理指导单、检查结果等留痕交给患者；患者确认后状态自动更新'
    )
  )
  return head
}

function buildToolbar() {
  const toolbar = el('div', 'toolbar')

  STATUS_FILTERS.forEach((f) => {
    const btn = el(
      'button',
      `btn btn--ghost${f.key === currentStatus ? ' btn--brand' : ''}`,
      f.label
    )
    btn.addEventListener('click', async () => {
      currentStatus = f.key
      toolbar.querySelectorAll('.btn').forEach((b) => b.classList.remove('btn--brand'))
      btn.classList.add('btn--brand')
      await reloadList()
    })
    toolbar.appendChild(btn)
  })

  const createBtn = el('button', 'btn btn--primary', '登记一条上报')
  createBtn.addEventListener('click', () => {
    if (formWrap.firstChild) {
      clear(formWrap)
      return
    }
    formWrap.appendChild(buildReportForm(formWrap))
  })
  toolbar.appendChild(createBtn)

  return toolbar
}

/** 上传说明 */
function buildUploadHint() {
  const box = el('div', 'notice')
  box.appendChild(
    el(
      'span',
      '',
      '附件支持直接上传（JPG / PNG / WEBP / GIF / PDF，单个不超过 5MB）；' +
        '已有云存储文件时，也可以直接粘贴 cloud:// 文件 ID。'
    )
  )
  return box
}

/* ------------------------------------------------------------------ */
/* 列表                                                                */
/* ------------------------------------------------------------------ */

async function reloadList() {
  clear(listBody)
  await loadList(listBody)
}

async function loadList(body) {
  body.appendChild(el('div', 'loading', '加载中…'))

  let data
  try {
    data = await api.terminalReports(currentStatus ? { status: currentStatus } : {})
  } catch (err) {
    showError(body, `加载失败：${err.message}`)
    return
  }

  clear(body)

  const list = data.reports || []
  if (list.length === 0) {
    body.appendChild(el('div', 'empty', '还没有上报记录，点击「登记一条上报」创建'))
    return
  }

  body.appendChild(el('h2', 't-section', `共 ${data.total ?? list.length} 条`))
  body.appendChild(buildTable(list))
}

function statusTag(status) {
  if (status === 'confirmed') return el('span', 'tag tag--brand', '患者已确认')
  if (status === 'archived') return el('span', 'tag tag--neutral', '已归档')
  return el('span', 'tag tag--warn', '待患者确认')
}

function timeText(ts) {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return '—'
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function buildTable(list) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>标题</th>
        <th>类型</th>
        <th>患者</th>
        <th>备注</th>
        <th>上报时间</th>
        <th>状态</th>
        <th>操作</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  list.forEach((r) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', r.name || '—'))
    tr.appendChild(el('td', '', r.type === 'pdf' ? 'PDF' : '图片'))

    const tdPatient = el('td')
    if (r.patient_id) {
      const link = el('a', '', '查看患者')
      link.href = `#/patients/${r.patient_id}`
      tdPatient.appendChild(link)
    } else {
      tdPatient.appendChild(el('span', '', '未建档'))
    }
    tr.appendChild(tdPatient)

    tr.appendChild(el('td', '', r.note || '—'))
    tr.appendChild(el('td', '', timeText(r.created_at)))

    const tdStatus = el('td')
    tdStatus.appendChild(statusTag(r.status))
    tr.appendChild(tdStatus)

    tr.appendChild(buildActions(r))
    tbody.appendChild(tr)
  })

  return table
}

function buildActions(r) {
  const td = el('td')

  if (r.status !== 'archived') {
    const btn = el('button', 'btn btn--ghost', '归档')
    btn.addEventListener('click', async () => {
      try {
        await api.setTerminalReportStatus(r.id, 'archived')
      } catch (err) {
        alert(`归档失败：${err.message}`)
        return
      }
      await reloadList()
    })
    td.appendChild(btn)
  }

  if (td.childElementCount === 0) {
    td.appendChild(el('span', 't-caption', '—'))
  }

  return td
}

/* ------------------------------------------------------------------ */
/* 登记上报                                                            */
/* ------------------------------------------------------------------ */

function buildReportForm(formWrap) {
  const form = el('div', 'card card-pad')
  form.appendChild(el('h2', 't-section', '登记门店上报'))

  const nameField = el('div', 'field')
  nameField.appendChild(el('label', 'field-label', '标题'))
  const nameInput = el('input', 'field-input')
  nameInput.placeholder = '如：干眼护理指导单（3 月 12 日）'
  nameInput.maxLength = 100
  nameField.appendChild(nameInput)

  const fileField = el('div', 'field')
  fileField.appendChild(el('label', 'field-label', '附件（上传后自动回填文件 ID）'))
  const fileInput = el('input', 'field-input')
  fileInput.placeholder = 'cloud://…'
  fileInput.maxLength = 300
  fileField.appendChild(fileInput)

  // 直接上传：分片传完回填 cloud:// 文件 ID，类型按 MIME 自动带出
  const uploadRow = el('div', 'chip')
  const uploadBtn = el('button', 'btn btn--ghost', '选择文件上传')
  const uploadStatus = el('span', 't-sub', '')
  uploadBtn.addEventListener('click', async () => {
    uploadBtn.disabled = true
    try {
      const uploaded = await chooseAndUpload({
        accept: 'image/*,application/pdf',
        onStatus: (text) => {
          uploadStatus.textContent = text
        },
      })
      fileInput.value = uploaded.fileId
      typeSelect.value = uploaded.mime === 'application/pdf' ? 'pdf' : 'image'
    } catch {
      // 失败原因已由 onStatus 显示，这里不再弹窗打扰
    } finally {
      uploadBtn.disabled = false
    }
  })
  uploadRow.appendChild(uploadBtn)
  uploadRow.appendChild(uploadStatus)
  fileField.appendChild(uploadRow)

  const typeField = el('div', 'field')
  typeField.appendChild(el('label', 'field-label', '类型'))
  const typeSelect = el('select', 'field-input')
  const imageOpt = el('option', '', '图片')
  imageOpt.value = 'image'
  const pdfOpt = el('option', '', 'PDF')
  pdfOpt.value = 'pdf'
  typeSelect.appendChild(imageOpt)
  typeSelect.appendChild(pdfOpt)
  typeField.appendChild(typeSelect)

  const noteField = el('div', 'field')
  noteField.appendChild(el('label', 'field-label', '给患者的说明（选填）'))
  const noteInput = el('input', 'field-input')
  noteInput.placeholder = '如：请按这份指导单上的方法做热敷'
  noteInput.maxLength = 300
  noteField.appendChild(noteInput)

  const error = el('div', 'notice notice--danger')
  error.hidden = true

  const actions = el('div', 'chip')
  const saveBtn = el('button', 'btn btn--primary', '登记')
  saveBtn.addEventListener('click', async () => {
    error.hidden = true

    const name = nameInput.value.trim()
    if (!name) {
      error.textContent = '请填写标题'
      error.hidden = false
      return
    }
    const fileId = fileInput.value.trim()
    if (!fileId) {
      error.textContent = '请填写云存储文件 ID'
      error.hidden = false
      return
    }
    if (!fileId.startsWith('cloud://')) {
      error.textContent = '文件 ID 需以 cloud:// 开头'
      error.hidden = false
      return
    }

    saveBtn.disabled = true
    try {
      await api.createTerminalReport({
        name,
        file_id: fileId,
        type: typeSelect.value,
        note: noteInput.value.trim(),
      })
      clear(formWrap)
      await reloadList()
    } catch (err) {
      error.textContent = `登记失败：${err.message}`
      error.hidden = false
      saveBtn.disabled = false
    }
  })

  const cancelBtn = el('button', 'btn btn--ghost', '取消')
  cancelBtn.addEventListener('click', () => clear(formWrap))

  actions.appendChild(saveBtn)
  actions.appendChild(cancelBtn)

  form.appendChild(nameField)
  form.appendChild(fileField)
  form.appendChild(typeField)
  form.appendChild(noteField)
  form.appendChild(error)
  form.appendChild(actions)
  return form
}
