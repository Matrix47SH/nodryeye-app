import { View, Text, ScrollView } from '@tarojs/components'
import { SLOT_LIST } from '../../utils/constants'
import { getCellColor, getInterventionBars, groupByDate } from '../../utils/heatmap'
import type { SlotCell } from '../../utils/heatmap'
import './index.scss'

interface Props {
  cells: SlotCell[]
  dates: string[]
  /** 单元格尺寸（rpx） */
  cellSize?: number
  /** 单元格间距（rpx） */
  cellGap?: number
  /** 显示时段标签列 */
  showSlotLabels?: boolean
  /** 显示日期头 */
  showDateHeader?: boolean
  /** 日期头格式 */
  formatDate?: (date: string) => string
  /** 主题：hero（白字浅底）用于首页深色卡片，plain 用于普通页面 */
  theme?: 'hero' | 'plain'
  /** 点击单元格 */
  onCellTap?: (cell: SlotCell) => void
  /** 长按单元格 */
  onCellLongPress?: (cell: SlotCell) => void
  /** 高亮日期 */
  hoverDate?: string | null
  /** 需要播放「更新闪烁」动效的格子 key 集合（`${date}_${slot}`） */
  flashKeys?: Set<string>
}

/**
 * 5 时段热力图网格
 *
 * 首页（7 天）与 dashboard（7/30/90 天）共用同一组件，
 * 患者端与医生端未来也复用这一套 → 同一套视觉语言。
 */
export default function HeatmapGrid({
  cells,
  dates,
  cellSize = 44,
  cellGap = 6,
  showSlotLabels = true,
  showDateHeader = true,
  formatDate,
  theme = 'plain',
  onCellTap,
  onCellLongPress,
  hoverDate = null,
  flashKeys,
}: Props) {
  const cellsByDate = groupByDate(cells)
  const fmt = formatDate || ((d: string) => d.slice(5))

  return (
    <View className={`hm hm--${theme}`}>
      {showSlotLabels && (
        <View className='hm-labels' style={{ width: `${56}rpx` }}>
          <View style={{ height: `${cellSize}rpx` }} />
          {SLOT_LIST.map((s) => (
            <View
              key={s.slot}
              className='hm-label'
              style={{ height: `${cellSize}rpx`, marginBottom: `${cellGap}rpx` }}
            >
              <Text className='hm-label-text'>{s.label.replace('段', '')}</Text>
            </View>
          ))}
        </View>
      )}

      <ScrollView className='hm-scroll' scrollX enhanced showScrollbar={false}>
        <View className='hm-row'>
          {dates.map((date) => {
            const dayCells = cellsByDate.get(date) || []
            const isHover = hoverDate === date
            return (
              <View key={date} className={`hm-col ${isHover ? 'hm-col--hover' : ''}`}>
                {showDateHeader && (
                  <View
                    className='hm-date'
                    style={{ height: `${cellSize}rpx`, marginBottom: `${cellGap}rpx` }}
                  >
                    <Text className='hm-date-text'>{fmt(date)}</Text>
                  </View>
                )}

                {SLOT_LIST.map((s) => {
                  const cell = dayCells.find((c) => c.slot === s.slot)
                  const bars = cell ? getInterventionBars(cell) : []
                  const shouldFlash = !!flashKeys && flashKeys.has(`${date}_${s.slot}`)
                  return (
                    <View
                      key={s.slot}
                      className='hm-cell-wrap'
                      style={{ height: `${cellSize}rpx`, marginBottom: `${cellGap}rpx` }}
                      onClick={() => cell && onCellTap && onCellTap(cell)}
                      onLongPress={() => cell && onCellLongPress && onCellLongPress(cell)}
                    >
                      <View
                        className={`hm-cell ${shouldFlash ? 'motion-cell' : ''}`}
                        style={{
                          width: `${cellSize}rpx`,
                          height: `${cellSize}rpx`,
                          background: cell ? getCellColor(cell) : '#E8E8E3',
                        }}
                      >
                        {bars.length > 0 && (
                          <View className='hm-bars'>
                            {bars.map((b) => (
                              <View key={b.key} className='hm-bar' style={{ background: b.color }} />
                            ))}
                          </View>
                        )}
                      </View>
                    </View>
                  )
                })}
              </View>
            )
          })}
        </View>
      </ScrollView>
    </View>
  )
}
