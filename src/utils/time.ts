import { SLOT_LIST } from './constants'
import type { Slot } from './types'

/**
 * 根据当前时间和起床时间，自动归档时段
 * 若用户设置了起床时间，晨起段起始点动态平移
 */
export function getSlot(wakeTime?: string | null): Slot {
  const now = new Date()
  const hour = now.getHours() + now.getMinutes() / 60

  // 计算晨起段起始点
  let morningStart = 4
  if (wakeTime) {
    const [h, m] = wakeTime.split(':').map(Number)
    morningStart = h + m / 60
  }

  // 夜间段特殊处理：20:00-04:00（跨日）
  if (hour >= 20 || hour < morningStart) {
    return 5
  }
  if (hour >= morningStart && hour < 9) {
    return 1
  }
  if (hour >= 9 && hour < 12) {
    return 2
  }
  if (hour >= 12 && hour < 16.5) {
    return 3
  }
  return 4
}

/** 获取时段标签 */
export function getSlotLabel(slot: Slot): string {
  const found = SLOT_LIST.find((s) => s.slot === slot)
  return found ? found.label : ''
}

/** 获取当前时间的 HH:mm 字符串 */
export function getCurrentTimeStr(): string {
  const now = new Date()
  const h = String(now.getHours()).padStart(2, '0')
  const m = String(now.getMinutes()).padStart(2, '0')
  return `${h}:${m}`
}

/** 获取今天的 YYYY-MM-DD */
export function getTodayStr(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 获取 N 天前的 YYYY-MM-DD */
export function getDaysAgoStr(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 获取本周一的 YYYY-MM-DD */
export function getWeekStartStr(): string {
  const d = new Date()
  const dayOfWeek = d.getDay() || 7 // 周日=7
  d.setDate(d.getDate() - dayOfWeek + 1)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 获取上周一和上周日的日期 */
export function getLastWeekRange(): { start: string; end: string } {
  const d = new Date()
  const dayOfWeek = d.getDay() || 7
  // 本周一
  const thisMonday = new Date(d)
  thisMonday.setDate(d.getDate() - dayOfWeek + 1)
  // 上周一
  const lastMonday = new Date(thisMonday)
  lastMonday.setDate(thisMonday.getDate() - 7)
  // 上周日
  const lastSunday = new Date(thisMonday)
  lastSunday.setDate(thisMonday.getDate() - 1)

  const fmt = (date: Date) => {
    const y = date.getFullYear()
    const m = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${y}-${m}-${day}`
  }

  return { start: fmt(lastMonday), end: fmt(lastSunday) }
}

/** 格式化日期为 M/D */
export function formatShortDate(dateStr: string): string {
  const [, m, d] = dateStr.split('-')
  return `${parseInt(m)}/${parseInt(d)}`
}

/** 格式化日期为 M月D日 */
export function formatChineseDate(dateStr: string): string {
  const [, m, d] = dateStr.split('-')
  return `${parseInt(m)}月${parseInt(d)}日`
}

/** 判断是否为今天 */
export function isToday(dateStr: string): boolean {
  return dateStr === getTodayStr()
}

/** 获取两个日期之间的天数列表（含首尾，倒序） */
export function getDateRange(startDate: string, endDate: string): string[] {
  const dates: string[] = []
  const end = new Date(endDate)
  const current = new Date(startDate)

  while (current <= end) {
    const y = current.getFullYear()
    const m = String(current.getMonth() + 1).padStart(2, '0')
    const d = String(current.getDate()).padStart(2, '0')
    dates.push(`${y}-${m}-${d}`)
    current.setDate(current.getDate() + 1)
  }

  return dates.reverse()
}