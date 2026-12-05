/**
 * 主要属性归类的展示与表单控件（产品 / 干预项目共用）
 *
 * 字典单一来源在云函数 _shared/attributes.js，由列表接口下发后
 * setAttributes() 灌进来 —— 前端不自带副本，避免两处漂移。
 *
 * 游戏化定位（为「泪膜护盾」数值计算预留）：
 *   每件产品/干预是打向干眼某个病因侧的「武器」，属性 = 攻击面，
 *   能力值 1-5 = 火力；本期只做归类与徽章展示，战力计算留到下一期。
 */
import { el } from '/lib/api.js'

/** 属性字典（[{key, label, game_tag, desc}]），列表接口下发 */
let ATTRIBUTES = []

export function setAttributes(list) {
  ATTRIBUTES = Array.isArray(list) ? list : []
}

export function getAttributes() {
  return ATTRIBUTES
}

/** key → 中文标签；未知/空 → '' */
export function attrLabel(key) {
  const hit = ATTRIBUTES.find((a) => a.key === key)
  return hit ? hit.label : ''
}

/**
 * 属性徽章 + 能力值星（列表列用）
 *
 * 未归类显示灰色「未归类」—— 不编造归类结果。
 */
export function buildAttrBadge(row) {
  const wrap = el('div', 'attr-cell')

  const key = (row && row.attribute_key) || ''
  const label = attrLabel(key)
  if (!label) {
    wrap.appendChild(el('span', 'attr-badge attr-badge--none', '未归类'))
    return wrap
  }

  const badge = el('span', `attr-badge attr-badge--${key}`, label)
  wrap.appendChild(badge)

  const power = Number(row.attribute_power) || 0
  if (power > 0) {
    wrap.appendChild(el('span', 'attr-stars', '★'.repeat(power) + '☆'.repeat(5 - power)))
  }
  return wrap
}

/**
 * 属性表单三件套（新建 / 编辑产品与干预项共用）
 *
 * @param {object|null} row 编辑对象（null = 新建）
 * @returns {{ wrap: HTMLElement, values: () => object }}
 *          values() 返回 { attribute_key, attribute_power, attribute_note }
 */
export function buildAttrFields(row) {
  const wrap = el('div', 'field attr-fields')
  wrap.appendChild(el('label', 'field-label', '主要属性归类（干眼病因侧 · 游戏化「武器」定位）'))

  const controls = el('div', 'attr-controls')

  // 主要属性下拉（含游戏化定位提示）
  const keySelect = el('select', 'field-input attr-select')
  const noneOpt = el('option', '', '不归类')
  noneOpt.value = ''
  keySelect.appendChild(noneOpt)
  ATTRIBUTES.forEach((a) => {
    const opt = el('option', '', `${a.label}${a.game_tag ? ` · ${a.game_tag}` : ''}`)
    opt.value = a.key
    keySelect.appendChild(opt)
  })
  keySelect.value = (row && row.attribute_key) || ''
  controls.appendChild(keySelect)

  // 能力值 1-5（0 = 未评）
  const powerSelect = el('select', 'field-input attr-select')
  for (let i = 0; i <= 5; i += 1) {
    const opt = el('option', '', i === 0 ? '能力值：未评' : `能力值：${i} ${'★'.repeat(i)}`)
    opt.value = String(i)
    powerSelect.appendChild(opt)
  }
  powerSelect.value = String((row && Number(row.attribute_power)) || 0)
  controls.appendChild(powerSelect)

  wrap.appendChild(controls)

  // 该条的属性描述（机制说明，选填）
  const noteInput = el('input', 'field-input')
  noteInput.placeholder = '属性描述（选填）：这条干预/产品对该属性的作用机制'
  noteInput.maxLength = 120
  noteInput.value = (row && row.attribute_note) || ''
  wrap.appendChild(noteInput)

  // 选中属性的字典描述（帮助归类人理解该属性的边界）
  const hint = el('div', 'attr-hint')
  const updateHint = () => {
    const hit = ATTRIBUTES.find((a) => a.key === keySelect.value)
    hint.textContent = hit ? `${hit.label}（${hit.game_tag}）：${hit.desc}` : ''
  }
  keySelect.addEventListener('change', updateHint)
  updateHint()
  wrap.appendChild(hint)

  return {
    wrap,
    values: () => ({
      attribute_key: keySelect.value,
      attribute_power: Number(powerSelect.value) || 0,
      attribute_note: noteInput.value.trim(),
    }),
  }
}
