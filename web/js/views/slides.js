import { api, el, clear, showError } from '/lib/api.js'
import { chooseAndUpload } from '/lib/upload.js'

/**
 * Admin：开屏 Hero 图文管理
 *
 * 图文 = 小程序启动时的开屏轮播页（最多 10 屏，患者右滑进入首页）。
 * 内容分三类：
 *   brand   产品定位（这是什么、给谁用）
 *   feature 功能引导（记录此刻 / 趋势 / 周报 / 咨询）
 *   tip     干眼健康小知识（眼表养护技巧）
 *
 * 排序规则：order 升序 → 后建的排后面。
 * 启停优先于删除：停用后患者端立即看不到，删了就找不回来了。
 *
 * 图片三种来源：直接上传（分片，见 web/lib/upload.js）/ https 链接 / cloud:// 文件 ID。
 *    无图时会按 theme 上对应的渐变兜底，所以「先上文案、后补图」是可用的路径。
 */

const THEMES = [
  { key: 'brand', label: '品牌绿' },
  { key: 'moss', label: '苔绿' },
  { key: 'warm', label: '暖橙' },
  { key: 'night', label: '深墨' },
]

const KINDS = [
  { key: 'brand', label: '产品定位' },
  { key: 'feature', label: '功能引导' },
  { key: 'tip', label: '健康小知识' },
]

/** 排序主题色（与小程序端 .splash-bg--<theme> 一致） */
const THEME_GRADIENT = {
  brand: 'linear-gradient(160deg, #0A5C44 0%, #063D2E 100%)',
  moss: 'linear-gradient(160deg, #3D6B57 0%, #294A3C 100%)',
  warm: 'linear-gradient(160deg, #FF9500 0%, #C2410C 100%)',
  night: 'linear-gradient(160deg, #1F2933 0%, #0B1220 100%)',
}

let listBody = null
/** 当前展开的编辑行（同一时间只展开一行） */
let openEditRow = null

export async function renderSlides(container) {
  clear(container)
  container.appendChild(buildHead())

  const formWrap = el('div')
  container.appendChild(buildToolbar(formWrap))
  container.appendChild(buildHint())

  const body = el('div')
  container.appendChild(body)
  listBody = body
  await loadList(body)

  // 新建表单放在列表下方：先看已有内容，需要时再往下展开录入区
  container.appendChild(formWrap)
}

/* ------------------------------------------------------------------ */
/* 头部与工具条                                                        */
/* ------------------------------------------------------------------ */

function buildHead() {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'ONBOARDING · 开屏图文'))
  head.appendChild(el('h1', 't-title page-title', '开屏 Hero 图文'))
  head.appendChild(
    el(
      'p',
      't-sub page-sub',
      '小程序启动时展示的轮播图文，患者右滑进入首页；最多 10 屏，停用后患者端立即不再展示'
    )
  )
  return head
}

function buildToolbar(formWrap) {
  const toolbar = el('div', 'toolbar')
  const btn = el('button', 'btn btn--primary', '新建图文')
  btn.addEventListener('click', () => {
    if (formWrap.firstChild) {
      clear(formWrap)
      return
    }
    formWrap.appendChild(buildSlideForm(formWrap, null))
  })
  toolbar.appendChild(btn)
  return toolbar
}

/** 图片来源说明 */
function buildHint() {
  const box = el('div', 'notice')
  box.appendChild(
    el(
      'span',
      '',
      '图片支持直接上传（JPG / PNG / WEBP / GIF，单个不超过 5MB），也可填 https:// 图片链接；' +
        '留空则按配色主题用渐变兜底。'
    )
  )
  return box
}

/* ------------------------------------------------------------------ */
/* 列表                                                                */
/* ------------------------------------------------------------------ */

async function loadList(body) {
  openEditRow = null
  body.appendChild(el('div', 'loading', '加载中…'))

  let data
  try {
    data = await api.adminSlides()
  } catch (err) {
    showError(body, `加载失败：${err.message}`)
    return
  }

  clear(body)

  const slides = data.slides || []
  if (slides.length === 0) {
    body.appendChild(el('div', 'empty', '还没有开屏图文，点击「新建图文」创建'))
    return
  }

  body.appendChild(el('h2', 't-section', `共 ${data.total ?? slides.length} 屏（患者端最多展示 10 屏）`))
  const previewMap = await resolvePreviewUrls(slides)
  body.appendChild(buildTable(slides, previewMap))
}

/**
 * cloud:// 文件 ID → 临时预览链接
 *
 * 浏览器 <img> 不认 cloud:// 协议，批量换临时链接后再渲染缩略图。
 * 解析失败不影响列表主功能（缩略图退回主题渐变占位）。
 */
async function resolvePreviewUrls(slides) {
  const ids = [...new Set(
    slides.map((s) => s.image_url || '').filter((u) => u.startsWith('cloud://'))
  )]
  const map = new Map()
  if (ids.length === 0) return map
  try {
    const res = await api.fileUrls(ids)
    ;(res.files || []).forEach((f) => {
      if (f.tempUrl) map.set(f.fileId, f.tempUrl)
    })
  } catch {
    // 预览解析失败不阻断列表
  }
  return map
}

async function reloadList() {
  clear(listBody)
  await loadList(listBody)
}

function statusTag(enabled) {
  return enabled
    ? el('span', 'tag tag--brand', '展示中')
    : el('span', 'tag tag--danger', '已停用')
}

function kindLabel(key) {
  const hit = KINDS.find((k) => k.key === key)
  return hit ? hit.label : key
}

/** 表格列数（编辑行 td.colSpan 对齐用） */
const COL_COUNT = 7

function buildTable(slides, previewMap = new Map()) {
  const table = el('table', 'table')
  table.innerHTML = `
    <thead>
      <tr>
        <th>顺序</th>
        <th>标题</th>
        <th>副标题</th>
        <th>类型</th>
        <th>配色</th>
        <th>状态</th>
        <th>操作</th>
      </tr>
    </thead>
    <tbody></tbody>
  `
  const tbody = table.querySelector('tbody')

  slides.forEach((slide) => {
    const tr = el('tr')
    tr.appendChild(el('td', '', String(slide.order ?? 0)))

    // 标题列带缩略预览：没图时用主题渐变占位，与小程序端观感一致
    const titleTd = el('td')
    const wrap = el('div', 'slide-cell')
    const thumb = el('div', 'slide-thumb')
    thumb.style.background = THEME_GRADIENT[slide.theme] || THEME_GRADIENT.brand
    if (slide.image_url) {
      // cloud:// 走临时链接；https:// 直接用
      const src = slide.image_url.startsWith('cloud://')
        ? previewMap.get(slide.image_url) || ''
        : slide.image_url
      if (src) {
        const img = el('img', 'slide-thumb-img')
        img.src = src
        img.alt = slide.title || ''
        img.loading = 'lazy'
        thumb.appendChild(img)
      }
    }
    wrap.appendChild(thumb)
    const titleText = el('div', 'slide-title-text', slide.title || '—')
    wrap.appendChild(titleText)
    titleTd.appendChild(wrap)
    tr.appendChild(titleTd)

    tr.appendChild(el('td', '', slide.subtitle || '—'))
    tr.appendChild(el('td', '', kindLabel(slide.kind)))
    tr.appendChild(el('td', '', themeLabel(slide.theme)))

    const tdStatus = el('td')
    tdStatus.appendChild(statusTag(slide.enabled))
    tr.appendChild(tdStatus)

    tr.appendChild(buildActions(slide, tr))
    tbody.appendChild(tr)
  })

  return table
}

function themeLabel(key) {
  const hit = THEMES.find((t) => t.key === key)
  return hit ? hit.label : key
}

function buildActions(slide, tr) {
  const td = el('td')

  const editBtn = el('button', 'btn btn--ghost', '编辑')
  editBtn.addEventListener('click', () => toggleEdit(slide, tr))
  td.appendChild(editBtn)

  if (slide.enabled) {
    const btn = el('button', 'btn btn--ghost', '停用')
    btn.addEventListener('click', () => handleToggle(slide, false))
    td.appendChild(btn)
  } else {
    const btn = el('button', 'btn btn--primary', '启用')
    btn.addEventListener('click', () => handleToggle(slide, true))
    td.appendChild(btn)
  }

  const del = el('button', 'btn btn--ghost', '删除')
  del.addEventListener('click', () => handleDelete(slide))
  td.appendChild(del)

  return td
}

/* ------------------------------------------------------------------ */
/* 新建 / 行内编辑                                                    */
/* ------------------------------------------------------------------ */

/**
 * 图文表单（新建 / 编辑共用）
 *
 * @param {HTMLElement} formWrap 表单外层容器
 * @param {object|null} slide 待编辑的图文（null 表示新建）
 * @param {Function} [onCancel] 取消回调（编辑行场景下收起整行）
 */
function buildSlideForm(formWrap, slide, onCancel) {
  const form = el('div', 'card card-pad')
  form.appendChild(el('h2', 't-section', slide ? '编辑图文' : '新建图文'))

  const titleField = el('div', 'field')
  titleField.appendChild(el('label', 'field-label', '标题'))
  const titleInput = el('input', 'field-input')
  titleInput.placeholder = '如：每天 30 秒，看见眼睛的变化'
  titleInput.maxLength = 30
  titleInput.value = slide ? slide.title || '' : ''
  titleField.appendChild(titleInput)

  const subtitleField = el('div', 'field')
  subtitleField.appendChild(el('label', 'field-label', '副标题（选填）'))
  const subtitleInput = el('input', 'field-input')
  subtitleInput.placeholder = '如：把「今天眼睛什么感觉」变成可对比的数据'
  subtitleInput.maxLength = 60
  subtitleInput.value = slide ? slide.subtitle || '' : ''
  subtitleField.appendChild(subtitleInput)

  // 正文：非空时患者端点开进阅读页看完整内容（干眼小知识用）
  const bodyField = el('div', 'field')
  bodyField.appendChild(el('label', 'field-label', '正文（选填 · 填了患者可点开看详情）'))
  const bodyInput = el('textarea', 'field-input')
  bodyInput.rows = 6
  bodyInput.placeholder = '如：\n睑缘需要的是持续温热感，不是高温刺激。\n\n做法：\n1. 热敷眼罩 40-42℃\n2. 每次 10-15 分钟\n3. 每天 1-2 次'
  bodyInput.maxLength = 2000
  bodyInput.value = slide ? slide.body || '' : ''
  bodyField.appendChild(bodyInput)

  const imageField = el('div', 'field')
  imageField.appendChild(el('label', 'field-label', '图片（选填 · 可直接上传）'))
  const imageInput = el('input', 'field-input')
  imageInput.placeholder = '上传后自动填入，或粘贴 https:// / cloud:// 链接'
  imageInput.maxLength = 500
  imageInput.value = slide ? slide.image_url || '' : ''
  imageField.appendChild(imageInput)

  // 直接上传：分片传完回填 cloud:// 文件 ID
  const uploadRow = el('div', 'chip')
  const uploadBtn = el('button', 'btn btn--ghost', '选择图片上传')
  const uploadStatus = el('span', 't-sub', '')
  uploadBtn.addEventListener('click', async () => {
    uploadBtn.disabled = true
    try {
      const uploaded = await chooseAndUpload({
        accept: 'image/*',
        onStatus: (text) => {
          uploadStatus.textContent = text
        },
      })
      imageInput.value = uploaded.fileId
    } catch {
      // 失败原因已由 onStatus 显示
    } finally {
      uploadBtn.disabled = false
    }
  })
  uploadRow.appendChild(uploadBtn)
  uploadRow.appendChild(uploadStatus)
  imageField.appendChild(uploadRow)

  const linkField = el('div', 'field')
  linkField.appendChild(el('label', 'field-label', '点击跳转（选填）'))
  const linkInput = el('input', 'field-input')
  linkInput.placeholder = '/pages/trend/index（仅站内页面）'
  linkInput.maxLength = 100
  linkInput.value = slide ? slide.link || '' : ''
  linkField.appendChild(linkInput)

  const kindField = el('div', 'field')
  kindField.appendChild(el('label', 'field-label', '内容类型'))
  kindField.appendChild(buildSelect(KINDS, slide ? slide.kind : 'feature'))

  const themeField = el('div', 'field')
  themeField.appendChild(el('label', 'field-label', '配色主题（无图时用作渐变底）'))
  themeField.appendChild(buildSelect(THEMES, slide ? slide.theme : 'brand'))

  const orderField = el('div', 'field')
  orderField.appendChild(el('label', 'field-label', '顺序号（小的在前）'))
  const orderInput = el('input', 'field-input')
  orderInput.type = 'number'
  orderInput.min = '0'
  orderInput.max = '999'
  orderInput.value = slide && typeof slide.order === 'number' ? String(slide.order) : '0'
  orderField.appendChild(orderInput)

  const error = el('div', 'notice notice--danger')
  error.hidden = true

  const actions = el('div', 'chip')
  const saveBtn = el('button', 'btn btn--primary', slide ? '保存' : '创建')
  saveBtn.addEventListener('click', async () => {
    error.hidden = true

    const title = titleInput.value.trim()
    if (!title) {
      error.textContent = '请填写标题'
      error.hidden = false
      return
    }

    const payload = {
      title,
      subtitle: subtitleInput.value.trim(),
      body: bodyInput.value.trim(),
      image_url: imageInput.value.trim(),
      link: linkInput.value.trim(),
      kind: kindSelect.value,
      theme: themeSelect.value,
      order: Number(orderInput.value) || 0,
    }

    saveBtn.disabled = true
    try {
      if (slide) {
        await api.updateSlide(slide.id, payload)
      } else {
        await api.createSlide(payload)
      }
      clear(formWrap)
      await reloadList()
    } catch (err) {
      error.textContent = `保存失败：${err.message}`
      error.hidden = false
      saveBtn.disabled = false
    }
  })

  const cancelBtn = el('button', 'btn btn--ghost', '取消')
  cancelBtn.addEventListener('click', () => {
    if (slide && openEditRow) openEditRow = null
    if (onCancel) {
      onCancel()
      return
    }
    clear(formWrap)
  })

  actions.appendChild(saveBtn)
  actions.appendChild(cancelBtn)

  form.appendChild(titleField)
  form.appendChild(subtitleField)
  form.appendChild(bodyField)
  form.appendChild(imageField)
  form.appendChild(linkField)
  form.appendChild(kindField)
  form.appendChild(themeField)
  form.appendChild(orderField)
  form.appendChild(error)
  form.appendChild(actions)
  return form
}

/**
 * 下拉选择（返回字段容器，值挂在 .value 上）
 */
function buildSelect(options, current) {
  const wrap = el('div')
  const select = el('select', 'field-input')
  options.forEach((opt) => {
    const option = el('option', '', opt.label)
    option.value = opt.key
    if (opt.key === current) option.selected = true
    select.appendChild(option)
  })
  wrap.appendChild(select)
  wrap.value = current
  // select 的 value 由 DOM 自身维护，这里把初始值写回容器便于读取
  select.addEventListener('change', () => {
    wrap.value = select.value
  })
  return wrap
}

/** 展开 / 收起某行的编辑表单（同一时间只展开一行） */
function toggleEdit(slide, anchorTr) {
  if (openEditRow) {
    const prev = openEditRow
    const prevId = prev.dataset.slideId
    openEditRow = null
    prev.remove()
    if (prevId === slide.id) return // 同一行再点 = 收起
  }

  const editRow = buildEditRow(slide)
  editRow.dataset.slideId = slide.id
  openEditRow = editRow
  anchorTr.after(editRow)
}

function buildEditRow(slide) {
  const tr = el('tr')
  const td = el('td')
  td.colSpan = COL_COUNT
  const formWrap = el('div')
  formWrap.appendChild(buildSlideForm(formWrap, slide, () => tr.remove()))
  td.appendChild(formWrap)
  tr.appendChild(td)
  return tr
}

/* ------------------------------------------------------------------ */
/* 启停 / 删除                                                         */
/* ------------------------------------------------------------------ */

async function handleToggle(slide, enabled) {
  const label = enabled ? '启用' : '停用'
  if (!confirm(`确认${label}「${slide.title}」？`)) return

  try {
    await api.setSlideStatus(slide.id, enabled)
  } catch (err) {
    alert(`${label}失败：${err.message}`)
    return
  }

  await reloadList()
}

async function handleDelete(slide) {
  if (!confirm(`确认删除「${slide.title}」？删除后不可恢复（如果只是暂时不上线，请改用「停用」）。`)) {
    return
  }

  try {
    await api.deleteSlide(slide.id)
  } catch (err) {
    alert(`删除失败：${err.message}`)
    return
  }

  await reloadList()
}
