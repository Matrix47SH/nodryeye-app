/**
 * 热力图与严重度配色（小程序端）
 *
 * 与 cloud/functions/_shared/heatmap.js 保持同一套规则，
 * 保证患者端与医生端看到完全一致的视觉语言。
 * 修改任一侧必须同步另一侧。
 */

import type { Slot, DayStatus, InterventionCategory } from './types'

/** 症状严重度配色 */
export const SEVERITY_COLORS = {
  SEVERE: '#B85C5C',   // 8-10 深红
  MODERATE: '#D88B6B', // 5-7  红
  MILD: '#E5C77B',     // 3-4  黄
  TRIVIAL: '#C9D9A1',  // 1-2  浅绿
  NONE: '#9CBE8E',     // 无症状 绿
  MISSING: '#E8E8E3',  // 未记录 浅灰
} as const

/** 干预横条配色：药品 / 器械 / 居家 / 自护理 */
export const INTERVENTION_COLORS: Record<InterventionCategory, string> = {
  drug: '#8A8A8A',   // 灰
  device: '#A8BFB6', // 浅绿
  home: '#8B6F4E',   // 棕
  self: '#5C7A6F',   // 藤绿
}

/** 干预分类中文名 */
export const INTERVENTION_LABELS: Record<InterventionCategory, string> = {
  drug: '药品',
  device: '器械',
  home: '居家',
  self: '自护理',
}

/** 热力图单元格 */
export interface SlotCell {
  date: string
  slot: Slot
  /** 该时段最大症状严重度（0 表示无记录） */
  peakSev: number
  /** 该时段平均症状严重度 */
  avgSev: number
  /** 该时段症状记录次数 */
  symptomCount: number
  hasIntervention: Record<InterventionCategory, boolean>
  hasSymptom: boolean
  dayStatus: DayStatus
}

/**
 * 根据严重度取色
 */
export function getSeverityColor(severity: number): string {
  if (severity >= 8) return SEVERITY_COLORS.SEVERE
  if (severity >= 5) return SEVERITY_COLORS.MODERATE
  if (severity >= 3) return SEVERITY_COLORS.MILD
  if (severity >= 1) return SEVERITY_COLORS.TRIVIAL
  return SEVERITY_COLORS.NONE
}

/**
 * 单元格配色
 */
export function getCellColor(cell: SlotCell): string {
  if (cell.hasSymptom) return getSeverityColor(cell.peakSev)
  if (cell.dayStatus === 'has_record' || cell.dayStatus === 'no_symptom') {
    return SEVERITY_COLORS.NONE
  }
  return SEVERITY_COLORS.MISSING
}

/**
 * 单元格严重度分级文案
 */
export function getSeverityLabel(severity: number): string {
  if (severity >= 8) return '重度'
  if (severity >= 5) return '中度'
  if (severity >= 3) return '轻度'
  if (severity >= 1) return '轻微'
  return '无症状'
}

/**
 * 取干预横条（固定顺序，保证视觉一致）
 */
export function getInterventionBars(cell: SlotCell): { key: InterventionCategory; color: string }[] {
  const bars: { key: InterventionCategory; color: string }[] = []
  if (!cell.hasIntervention) return bars
  const order: InterventionCategory[] = ['drug', 'device', 'home', 'self']
  order.forEach((key) => {
    if (cell.hasIntervention[key]) bars.push({ key, color: INTERVENTION_COLORS[key] })
  })
  return bars
}

/**
 * 创建空白单元格
 */
export function createCell(date: string, slot: Slot, dayStatus: DayStatus = 'missing'): SlotCell {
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
 * 时间戳 → YYYY-MM-DD（本地时区）
 */
export function toDateStr(timestamp: number): string | null {
  if (!timestamp) return null
  const d = new Date(timestamp)
  if (Number.isNaN(d.getTime())) return null
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * 按日期分组（时段升序）
 */
export function groupByDate(cells: SlotCell[]): Map<string, SlotCell[]> {
  const map = new Map<string, SlotCell[]>()
  cells.forEach((c) => {
    if (!map.has(c.date)) map.set(c.date, [])
    map.get(c.date)!.push(c)
  })
  map.forEach((list) => list.sort((a, b) => a.slot - b.slot))
  return map
}

/** 快捷打卡用的严重度档位 */
export const SEVERITY_PRESETS = [
  { value: 0, label: '无', color: '#9CBE8E' },
  { value: 2, label: '轻', color: '#C9D9A1' },
  { value: 4, label: '中', color: '#E5C77B' },
  { value: 7, label: '重', color: '#D88B6B' },
  { value: 9, label: '剧', color: '#B85C5C' },
] as const

/**
 * 严重度 → 分级信息（标签 + 颜色）
 */
export function getSeverityLevel(severity: number): { level: number; label: string; color: string } {
  if (severity >= 8) return { level: 1, label: '重度', color: '#B85C5C' }
  if (severity >= 5) return { level: 2, label: '中度', color: '#D88B6B' }
  if (severity >= 3) return { level: 3, label: '轻度', color: '#E5C77B' }
  return { level: 4, label: '轻微', color: '#C9D9A1' }
}
