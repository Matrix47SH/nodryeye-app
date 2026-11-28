/**
 * 共享层：热力图数据聚合与配色
 *
 * 小程序（src/utils/heatmap.ts）与网页（web/lib/heatmap.js）共用同一套规则，
 * 保证患者端与医生端看到完全一致的视觉语言。
 *
 * 颜色语义（沿用 PRD 约定）：
 *   重度 8-10  → 深红
 *   中度 5-7   → 红
 *   轻度 3-4   → 黄
 *   轻微 1-2   → 浅绿
 *   无症状     → 绿
 *   未记录     → 浅灰
 */

/** 症状严重度配色 */
const SEVERITY_COLORS = {
  SEVERE: '#B85C5C',  // 8-10 深红
  MODERATE: '#D88B6B', // 5-7  红
  MILD: '#E5C77B',    // 3-4  黄
  TRIVIAL: '#C9D9A1',  // 1-2  浅绿
  NONE: '#9CBE8E',    // 无症状 绿
  MISSING: '#E8E8E3',  // 未记录 浅灰
  DAY_GAP: '#FFD666',  // 当天有症状但该时段未记录 黄
}

/** 干预横条配色：药品 / 器械 / 居家 / 自护理 */
const INTERVENTION_COLORS = {
  drug: '#8A8A8A',     // 灰
  device: '#A8BFB6',   // 浅绿
  home: '#8B6F4E',     // 棕
  self: '#5C7A6F',     // 藤绿
}

/** 干预分类中文名 */
const INTERVENTION_LABELS = {
  drug: '药品',
  device: '器械',
  home: '居家',
  self: '自护理',
}

/** 时段定义 */
const SLOT_LIST = [
  { slot: 1, label: '晨起段', start: 4, end: 9 },
  { slot: 2, label: '上午段', start: 9, end: 12 },
  { slot: 3, label: '下午段', start: 12, end: 16.5 },
  { slot: 4, label: '傍晚段', start: 16.5, end: 20 },
  { slot: 5, label: '夜间段', start: 20, end: 28 },
]

/**
 * 根据严重度取色
 */
function getSeverityColor(severity) {
  if (severity >= 8) return SEVERITY_COLORS.SEVERE
  if (severity >= 5) return SEVERITY_COLORS.MODERATE
  if (severity >= 3) return SEVERITY_COLORS.MILD
  if (severity >= 1) return SEVERITY_COLORS.TRIVIAL
  return SEVERITY_COLORS.NONE
}

/**
 * 单元格配色
 * @param {object} cell SlotCell
 */
function getCellColor(cell) {
  if (cell.hasSymptom) {
    return getSeverityColor(cell.peakSev || 0)
  }
  // 无症状：当天有记录 → 绿；当天无记录 → 浅灰
  if (cell.dayStatus === 'has_record' || cell.dayStatus === 'no_symptom') {
    return SEVERITY_COLORS.NONE
  }
  return SEVERITY_COLORS.MISSING
}

/**
 * 单元格严重度分级文案
 */
function getSeverityLabel(severity) {
  if (severity >= 8) return '重度'
  if (severity >= 5) return '中度'
  if (severity >= 3) return '轻度'
  if (severity >= 1) return '轻微'
  return '无症状'
}

/**
 * 取干预横条
 */
function getInterventionBars(cell) {
  const bars = []
  if (!cell.hasIntervention) return bars
  if (cell.hasIntervention.drug) bars.push({ key: 'drug', color: INTERVENTION_COLORS.drug })
  if (cell.hasIntervention.device) bars.push({ key: 'device', color: INTERVENTION_COLORS.device })
  if (cell.hasIntervention.home) bars.push({ key: 'home', color: INTERVENTION_COLORS.home })
  if (cell.hasIntervention.self) bars.push({ key: 'self', color: INTERVENTION_COLORS.self })
  return bars
}

/**
 * 创建空白单元格
 */
function createCell(date, slot, dayStatus = 'missing') {
  return {
    date,
    slot,
    peakSev: 0,
    avgSev: 0,
    symptomCount: 0,
    hasIntervention: { drug: false, device: false, home: false, self: false },
    hasSymptom: false,
    dayStatus,
  }
}

/**
 * 把原始记录聚合成热力图单元格
 *
 * @param {object} options
 *   dates       日期字符串数组（升序）
 *   symptoms    症状记录数组
 *   interventions 干预记录数组
 *   dayStatuses 日期状态记录数组
 * @returns {Array} SlotCell 数组
 */
function aggregateCells({ dates, symptoms = [], interventions = [], dayStatuses = [] }) {
  const statusMap = new Map()
  dayStatuses.forEach((r) => {
    if (r && r.date) statusMap.set(r.date, r.status || 'missing')
  })

  const cellMap = new Map()
  dates.forEach((date) => {
    for (let s = 1; s <= 5; s++) {
      cellMap.set(`${date}_${s}`, createCell(date, s, statusMap.get(date) || 'missing'))
    }
  })

  symptoms.forEach((r) => {
    const date = toDateStr(r.created_at)
    if (!date) return
    const cell = cellMap.get(`${date}_${r.slot}`)
    if (!cell) return
    const list = r.symptoms || []
    list.forEach((s) => {
      const sev = Number(s.severity) || 0
      cell.peakSev = Math.max(cell.peakSev, sev)
      cell.avgSev += sev
      cell.symptomCount += 1
      cell.hasSymptom = true
    })
    if (cell.symptomCount > 0) {
      cell.avgSev = Math.round((cell.avgSev / cell.symptomCount) * 10) / 10
    }
  })

  interventions.forEach((r) => {
    const date = toDateStr(r.created_at)
    if (!date) return
    const cell = cellMap.get(`${date}_${r.slot}`)
    if (!cell) return
    if (r.category && cell.hasIntervention[r.category] !== undefined) {
      cell.hasIntervention[r.category] = true
    }
  })

  return Array.from(cellMap.values())
}

/**
 * 时间戳 → YYYY-MM-DD（本地时区）
 */
function toDateStr(timestamp) {
  if (!timestamp) return null
  const d = new Date(timestamp)
  if (Number.isNaN(d.getTime())) return null
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * 汇总统计
 */
function computeStats(cells, dates) {
  let withSymptom = 0
  let withIntervention = 0
  let avgPeakSum = 0
  const severeDates = new Set()
  const recordedDates = new Set()

  cells.forEach((c) => {
    if (c.hasSymptom) {
      withSymptom++
      avgPeakSum += c.peakSev
      if (c.peakSev >= 7) severeDates.add(c.date)
    }
    if (c.hasIntervention && Object.values(c.hasIntervention).some(Boolean)) {
      withIntervention++
    }
    if (c.hasSymptom || (c.hasIntervention && Object.values(c.hasIntervention).some(Boolean))) {
      recordedDates.add(c.date)
    }
  })

  return {
    totalCells: cells.length,
    symptomCells: withSymptom,
    interventionCells: withIntervention,
    avgPeak: withSymptom > 0 ? Math.round((avgPeakSum / withSymptom) * 10) / 10 : 0,
    severeDays: severeDates.size,
    recordedDays: recordedDates.size,
    totalDays: dates.length,
  }
}

/**
 * 按日期分组（时段升序）
 */
function groupByDate(cells) {
  const map = new Map()
  cells.forEach((c) => {
    if (!map.has(c.date)) map.set(c.date, [])
    map.get(c.date).push(c)
  })
  map.forEach((list) => list.sort((a, b) => a.slot - b.slot))
  return map
}

module.exports = {
  SEVERITY_COLORS,
  INTERVENTION_COLORS,
  INTERVENTION_LABELS,
  SLOT_LIST,
  getSeverityColor,
  getCellColor,
  getSeverityLabel,
  getInterventionBars,
  createCell,
  aggregateCells,
  computeStats,
  groupByDate,
  toDateStr,
}
