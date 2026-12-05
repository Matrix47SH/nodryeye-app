/**
 * 共享层：主要属性字典（产品 / 干预对干眼病因侧的归类）
 *
 * 为什么要有这层（游戏化底座）：
 *   干眼是多因素疾病，不同产品/干预打的是不同侧面的病因 ——
 *   炎症控制打慢性炎症损伤、泪膜稳态补护盾、眼睑系统守防线……
 *   把每件「武器」按攻击面归类并给 1-5 能力值，未来就能把一份护理方案
 *   算成对各病因侧的「火力」，泪膜就是星球防护护盾。
 *
 * 本期只做归类底座（字段 + 属性徽章），不算战力 —— 数值计算引擎留到下一期。
 *
 * 归类口径（用户拍板 2026-12-05）：
 *   - 存量产品/干预留空待专业归类，不预置（医学归类由专业人员填）
 *   - 能力值 0 = 未评；1-5 由归类人按作用强度打分
 */

/** 5 个主要属性（key 稳定不可改，label/desc 可调文案） */
const ATTRIBUTES = [
  {
    key: 'inflammation',
    label: '炎症控制',
    game_tag: '攻击',
    desc: '对慢性炎症损伤的控制能力（抗炎类干预与产品）',
  },
  {
    key: 'tear_film',
    label: '泪膜稳态',
    game_tag: '护盾',
    desc: '维持泪膜水液 / 脂质 / 黏蛋白稳定的防御增强',
  },
  {
    key: 'symptom',
    label: '症状控制',
    game_tag: 'Buff',
    desc: '缓解干涩、异物感等主观症状的即时增益',
  },
  {
    key: 'nerve',
    label: '神经感觉异常',
    game_tag: 'Buff',
    desc: '针对眼表神经感觉异常（痛觉过敏等）的调节',
  },
  {
    key: 'eyelid',
    label: '眼睑系统',
    game_tag: '防御',
    desc: '睑缘与睑板腺的清洁、疏通与功能维护',
  },
]

const ATTRIBUTE_KEYS = new Set(ATTRIBUTES.map((a) => a.key))

/** 能力值上限（1-5 分制，0 = 未评） */
const POWER_MAX = 5

/** 归类备注长度上限 */
const NOTE_LIMIT = 120

/**
 * 与 db.js fail() 完全同形
 *
 * 这里刻意不 require ./db —— db.js 顶层依赖 wx-server-sdk，
 * 引了会把 progress.js 的纯计算单测一起拖进 stub 依赖里。
 */
function fail(message, statusCode = 400) {
  return { ok: false, message, statusCode }
}

/**
 * 解析并校验请求里的属性字段
 *
 * payload: { attribute_key?, attribute_power?, attribute_note? }
 *
 * @returns {{ data: object } | { error: object }} error 为 fail() 响应
 */
function parseAttributeFields(payload) {
  const key = String((payload && payload.attribute_key) || '').trim()
  if (key && !ATTRIBUTE_KEYS.has(key)) {
    return { error: fail('主要属性取值无效') }
  }

  const rawPower = payload && payload.attribute_power !== undefined ? Number(payload.attribute_power) : 0
  const power = Number.isFinite(rawPower) ? Math.floor(rawPower) : NaN
  if (!(power >= 0 && power <= POWER_MAX)) {
    return { error: fail(`能力值需在 0-${POWER_MAX} 之间`) }
  }

  const note = String((payload && payload.attribute_note) || '').trim().slice(0, NOTE_LIMIT)

  return {
    data: {
      attribute_key: key,
      attribute_power: power,
      attribute_note: note,
    },
  }
}

/**
 * 行 → 输出结构（存量数据没有这些字段时给默认值，不让前端炸）
 */
function toAttributeOut(row) {
  return {
    attribute_key: row.attribute_key || '',
    attribute_power: Number(row.attribute_power) || 0,
    attribute_note: row.attribute_note || '',
  }
}

module.exports = {
  ATTRIBUTES,
  ATTRIBUTE_KEYS,
  POWER_MAX,
  NOTE_LIMIT,
  parseAttributeFields,
  toAttributeOut,
}
