/**
 * 患者详情「打卡记录」数据形状归一化
 *
 * 为什么需要：同一个 getPatientDetail，live 与 mock 的 records 形状不一致 ——
 *   live 后端：records = { [date]: [{ time, slot, symptoms: '干 3、涩 2',
 *                                    interventions: '热敷 ×2', recordId, collection }] }
 *   mock / 渲染器：records = [{ date, slot, symptoms: [{code, severity}],
 *                              interventions: [{category, item_name}], note }]
 * 渲染器只按 mock 形状写死过，live 上 `records.forEach is not a function`
 * 直接把整个患者详情页打崩（2026-12-05 线上实测踩过）。
 *
 * 这里把两种形状抹平成渲染器期望的扁平数组；纯函数、无依赖，方便单测。
 */

/**
 * 归一化打卡记录
 *
 * @param {Array|object|null} records 后端/ mock 的 records 字段
 * @returns {Array<{date, slot, time, note, symptoms: Array, interventions: Array}>}
 */
export function normalizeRecords(records) {
  if (Array.isArray(records)) return records
  if (!records || typeof records !== 'object') return []

  const rows = []
  Object.entries(records).forEach(([date, list]) => {
    ;(Array.isArray(list) ? list : []).forEach((r) => {
      rows.push({
        date,
        slot: r.slot,
        time: r.time || '',
        note: r.note || '',
        symptoms: toEntries(r.symptoms, parseSymptomEntry),
        interventions: toEntries(r.interventions, parseInterventionEntry),
      })
    })
  })
  return rows
}

/** 已是数组原样返回；字符串按「、」拆开逐段解析 */
function toEntries(value, parseEntry) {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string' || !value.trim()) return []
  return value
    .split('、')
    .map(parseEntry)
    .filter(Boolean)
}

/** '干 3' → { label: '干', severity: 3 }；解析不了就整段当标签 */
function parseSymptomEntry(part) {
  const text = part.trim()
  if (!text) return null
  const m = text.match(/^(.+?)\s+(\d+)$/)
  return m ? { label: m[1].trim(), severity: Number(m[2]) } : { label: text, severity: '' }
}

/** '热敷 ×2' → { label: '热敷', count: 2 }；不带次数按 1 次 */
function parseInterventionEntry(part) {
  const text = part.trim()
  if (!text) return null
  const m = text.match(/^(.+?)\s+×(\d+)$/)
  return m ? { label: m[1].trim(), count: Number(m[2]) } : { label: text, count: 1 }
}
