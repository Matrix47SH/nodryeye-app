import { api, el, clear } from '/lib/api.js'

/**
 * 患者数据授权申请入口（需求 13）—— 终端 / 经销商共用
 *
 * 「申请查看医疗数据」按钮 → 轻量弹层：选数据范围（检查报告 / 用药记录）
 * + 选授权期限（1周/1月/3月/6月/12个月）→ 提交申请。
 * 患者在小程序端批准后，授权期限内才可见对应数据；到期自动失效，患者可随时撤销。
 *
 * 「申请沟通权限」按钮（需求 11）—— 经销商专用：申请「派专人与患者沟通」，
 * 不是医疗数据授权。患者批准后经销商才能对该患者发起会话，默认关闭。
 *
 * 弹层内部一律复用 theme.css 既有 class（card / field / btn / notice），
 * 只有遮罩定位用内联样式，不往样式表里塞一次性规则。
 */

/** 可申请的数据范围（终端 / 经销商只可申请这两项） */
const RANGE_OPTIONS = [
  { key: 'medical_report', label: '检查报告' },
  { key: 'prescription', label: '用药记录' },
]

/** 可选授权期限（1周/1月/3月/6月/12个月） */
const DURATION_OPTIONS = [
  { days: 7, label: '1 周' },
  { days: 30, label: '1 个月' },
  { days: 90, label: '3 个月' },
  { days: 180, label: '6 个月' },
  { days: 365, label: '12 个月' },
]

/**
 * 「申请查看医疗数据」按钮（终端患者表 / 经销商匹配关系行共用）
 *
 * @param {string} patientId 患者 id（patient_profile._id）
 * @param {string} [label] 按钮文案
 * @returns {HTMLElement}
 */
export function buildAccessRequestButton(patientId, label = '申请查看医疗数据') {
  const btn = el('button', 'btn btn--ghost', label)
  btn.addEventListener('click', () => openAccessRequestDialog(patientId))
  return btn
}

/**
 * 「申请沟通权限」按钮（经销商匹配关系行，需求 11）
 *
 * 申请「派专人与患者沟通」资格（范围 communication）——患者批准后
 * 经销商才能对该患者发起会话；到期自动失效，患者可随时撤销。
 *
 * @param {string} patientId 患者 id（patient_profile._id）
 * @param {string} [label] 按钮文案
 * @returns {HTMLElement}
 */
export function buildCommunicationRequestButton(patientId, label = '申请沟通权限') {
  const btn = el('button', 'btn btn--ghost', label)
  btn.addEventListener('click', () => openCommunicationRequestDialog(patientId))
  return btn
}

/**
 * 申请弹层：选范围 + 期限 → 提交
 *
 * 按钮重复点击用 disabled 防抖；提交成功后弹层内显示结果，不自动关闭，
 * 让操作者明确看到「已发送，等待患者同意」。
 */
function openAccessRequestDialog(patientId) {
  const overlay = el('div')
  overlay.style.cssText =
    'position:fixed;inset:0;background:rgba(15,30,25,0.45);display:flex;' +
    'align-items:center;justify-content:center;z-index:60;padding:16px;'

  const dialog = el('div', 'card')
  dialog.style.cssText = 'width:min(420px,100%);max-height:86vh;overflow:auto;padding:20px;'

  const close = () => {
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay)
  }
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close()
  })

  dialog.appendChild(el('h2', 't-section', '申请查看医疗数据'))
  dialog.appendChild(
    el(
      'p',
      't-sub',
      '提交后需患者同意才可见对应数据；授权期限内有效，到期自动失效，患者可随时撤销。'
    )
  )

  /* --- 数据范围（多选，默认全选） --- */
  const rangeBox = el('div', 'field')
  rangeBox.appendChild(el('label', 'field-label', '申请范围'))
  const rangeChecks = RANGE_OPTIONS.map((opt) => {
    const row = el('div')
    row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 0;'
    const input = el('input')
    input.type = 'checkbox'
    input.checked = true
    input.value = opt.key
    input.style.cssText = 'width:16px;height:16px;'
    row.appendChild(input)
    row.appendChild(el('span', '', opt.label))
    rangeBox.appendChild(row)
    return input
  })
  dialog.appendChild(rangeBox)

  /* --- 授权期限（单选，默认 1 个月） --- */
  const durationBox = el('div', 'field')
  durationBox.appendChild(el('label', 'field-label', '申请期限'))
  const select = el('select', 'field-input')
  DURATION_OPTIONS.forEach((opt) => {
    const option = el('option', '', opt.label)
    option.value = String(opt.days)
    if (opt.days === 30) option.selected = true
    select.appendChild(option)
  })
  durationBox.appendChild(select)
  dialog.appendChild(durationBox)

  /* --- 提交结果提示 --- */
  const notice = el('div', 'notice')
  notice.hidden = true
  dialog.appendChild(notice)

  /* --- 提交 / 取消 --- */
  const actions = el('div', 'chip-row')
  actions.style.cssText = 'margin-top:12px;'
  const submitBtn = el('button', 'btn btn--primary', '提交申请')
  const cancelBtn = el('button', 'btn btn--ghost', '取消')
  actions.appendChild(submitBtn)
  actions.appendChild(cancelBtn)
  dialog.appendChild(actions)

  cancelBtn.addEventListener('click', close)

  submitBtn.addEventListener('click', async () => {
    const ranges = rangeChecks.filter((c) => c.checked).map((c) => c.value)
    if (ranges.length === 0) {
      notice.className = 'notice notice--danger'
      notice.textContent = '请至少选择一项申请范围'
      notice.hidden = false
      return
    }

    const durationDays = Number(select.value)
    submitBtn.disabled = true
    submitBtn.textContent = '提交中…'
    try {
      await api.requestPatientAccess(patientId, ranges, durationDays)
      clear(dialog)
      dialog.appendChild(el('h2', 't-section', '申请已发送'))
      dialog.appendChild(
        el('p', 't-sub', '等待患者在小程序端同意。患者批准后，授权期限内可在患者详情查看所选数据。')
      )
      const doneBox = el('div', 'chip-row')
      doneBox.style.cssText = 'margin-top:12px;'
      const doneBtn = el('button', 'btn btn--primary', '知道了')
      doneBtn.addEventListener('click', close)
      doneBox.appendChild(doneBtn)
      dialog.appendChild(doneBox)
    } catch (err) {
      notice.className = 'notice notice--danger'
      notice.textContent = `申请失败：${err.message}`
      notice.hidden = false
      submitBtn.disabled = false
      submitBtn.textContent = '提交申请'
    }
  })

  overlay.appendChild(dialog)
  document.body.appendChild(overlay)
}

/**
 * 沟通权限申请弹层（需求 11）：说明 + 期限 → 提交
 *
 * 与医疗数据弹层分开：沟通权限不涉及任何健康数据，范围固定 communication，
 * 只需选期限。提交成功后弹层内显示结果，不自动关闭。
 */
function openCommunicationRequestDialog(patientId) {
  const overlay = el('div')
  overlay.style.cssText =
    'position:fixed;inset:0;background:rgba(15,30,25,0.45);display:flex;' +
    'align-items:center;justify-content:center;z-index:60;padding:16px;'

  const dialog = el('div', 'card')
  dialog.style.cssText = 'width:min(420px,100%);max-height:86vh;overflow:auto;padding:20px;'

  const close = () => {
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay)
  }
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close()
  })

  dialog.appendChild(el('h2', 't-section', '申请派专人与患者沟通'))
  dialog.appendChild(
    el(
      'p',
      't-sub',
      '申请后需患者同意；批准后可派专员与该患者沟通、叮嘱使用方法。此权限不含任何医疗数据，到期自动失效，患者可随时撤销。'
    )
  )

  /* --- 授权期限（单选，默认 1 个月） --- */
  const durationBox = el('div', 'field')
  durationBox.appendChild(el('label', 'field-label', '申请期限'))
  const select = el('select', 'field-input')
  DURATION_OPTIONS.forEach((opt) => {
    const option = el('option', '', opt.label)
    option.value = String(opt.days)
    if (opt.days === 30) option.selected = true
    select.appendChild(option)
  })
  durationBox.appendChild(select)
  dialog.appendChild(durationBox)

  /* --- 提交结果提示 --- */
  const notice = el('div', 'notice')
  notice.hidden = true
  dialog.appendChild(notice)

  /* --- 提交 / 取消 --- */
  const actions = el('div', 'chip-row')
  actions.style.cssText = 'margin-top:12px;'
  const submitBtn = el('button', 'btn btn--primary', '提交申请')
  const cancelBtn = el('button', 'btn btn--ghost', '取消')
  actions.appendChild(submitBtn)
  actions.appendChild(cancelBtn)
  dialog.appendChild(actions)

  cancelBtn.addEventListener('click', close)

  submitBtn.addEventListener('click', async () => {
    const durationDays = Number(select.value)
    submitBtn.disabled = true
    submitBtn.textContent = '提交中…'
    try {
      await api.requestCommunicationAccess(patientId, durationDays)
      clear(dialog)
      dialog.appendChild(el('h2', 't-section', '申请已发送'))
      dialog.appendChild(
        el('p', 't-sub', '等待患者在小程序端同意。患者批准后，授权期限内可对该患者发起会话。')
      )
      const doneBox = el('div', 'chip-row')
      doneBox.style.cssText = 'margin-top:12px;'
      const doneBtn = el('button', 'btn btn--primary', '知道了')
      doneBtn.addEventListener('click', close)
      doneBox.appendChild(doneBtn)
      dialog.appendChild(doneBox)
    } catch (err) {
      notice.className = 'notice notice--danger'
      notice.textContent = `申请失败：${err.message}`
      notice.hidden = false
      submitBtn.disabled = false
      submitBtn.textContent = '提交申请'
    }
  })

  overlay.appendChild(dialog)
  document.body.appendChild(overlay)
}
