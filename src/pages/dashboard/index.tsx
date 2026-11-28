import { useState, useEffect, useCallback, useRef } from 'react'
import Taro from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import HeatmapGrid from '../../components/HeatmapGrid/index'
import { callCloud, handleCloudError } from '../../utils/cloud'
import { formatShortDate, formatChineseDate } from '../../utils/time'
import { getInterventionBars, INTERVENTION_LABELS, INTERVENTION_COLORS } from '../../utils/heatmap'
import type { SlotCell } from '../../utils/heatmap'
import type { InterventionCategory } from '../../utils/types'
import { useFontScaleClass } from '../../utils/font-scale'
import './index.scss'

type RangeDays = 7 | 30 | 90

interface HeatmapStats {
  totalCells: number
  symptomCells: number
  interventionCells: number
  avgPeak: number
  severeDays: number
  recordedDays: number
  totalDays: number
}

export default function DashboardPage() {
  const fontScaleClass = useFontScaleClass()
  const [range, setRange] = useState<RangeDays>(30)
  const [cells, setCells] = useState<SlotCell[]>([])
  const [dates, setDates] = useState<string[]>([])
  const [stats, setStats] = useState<HeatmapStats>({
    totalCells: 0,
    symptomCells: 0,
    interventionCells: 0,
    avgPeak: 0,
    severeDays: 0,
    recordedDays: 0,
    totalDays: 0,
  })
  const [hoverDate, setHoverDate] = useState<string | null>(null)
  const hoverTimer = useRef<number | null>(null)

  /**
   * 聚合在服务端做（避免客户端 UTC 时区算错日期，且减少网络往返）
   */
  const loadData = useCallback(async () => {
    try {
      const res = (await callCloud('patient', {
        action: 'getHeatmap',
        payload: { range },
      })) as {
        ok: boolean
        message?: string
        data?: { dates: string[]; cells: SlotCell[]; stats: HeatmapStats }
      }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '加载失败'), '加载 dashboard 数据失败')
        return
      }

      setDates(res.data?.dates || [])
      setCells(res.data?.cells || [])
      if (res.data?.stats) setStats(res.data.stats)
    } catch (err) {
      handleCloudError(err, '加载 dashboard 数据失败')
    }
  }, [range])

  useEffect(() => {
    loadData()
  }, [loadData])

  /** 点击单元格 - 高亮当日 */
  const handleCellTap = useCallback((cell: SlotCell) => {
    setHoverDate(cell.date)
    if (hoverTimer.current !== null) {
      clearTimeout(hoverTimer.current)
    }
    hoverTimer.current = setTimeout(() => setHoverDate(null), 8000) as unknown as number
  }, [])

  /** 长按单元格 - 显示当日详情 */
  const handleCellLongPress = useCallback((cell: SlotCell) => {
    const slotLabel = SLOT_LABELS[cell.slot]
    const bars = getInterventionBars(cell)
    const intvText = bars.length > 0
      ? bars.map((b) => INTERVENTION_LABELS[b.key as InterventionCategory]).join('、')
      : '无'
    const sevText = cell.hasSymptom ? `峰值 ${cell.peakSev}/10，均值 ${cell.avgSev.toFixed(1)}` : '无症状'
    Taro.showModal({
      title: `${formatChineseDate(cell.date)} · ${slotLabel}`,
      content: `${sevText}\n干预：${intvText}`,
      showCancel: false,
      confirmText: '知道了',
    })
  }, [])

  // 自适应单元格大小：列数（天数）越多，单元格越小
  const cellSize = range === 7 ? 64 : range === 30 ? 38 : 22
  const cellGap = range === 7 ? 6 : range === 30 ? 4 : 2

  return (
    <View className={`page dashboard ${fontScaleClass}`}>
      {/* 标题区 */}
      <View className='db-head'>
        <Text className='db-eyebrow'>DASHBOARD</Text>
        <Text className='db-title t-title'>症状热力图</Text>
        <Text className='db-sub'>
          {stats.totalDays} 天 · {stats.symptomCells} 个症状格 · {stats.interventionCells} 次干预
        </Text>
      </View>

      {/* 范围切换 */}
      <View className='db-range-tabs'>
        {([7, 30, 90] as RangeDays[]).map((d) => (
          <View
            key={d}
            className={`db-range-tab ${range === d ? 'db-range-tab--active' : ''}`}
            onClick={() => setRange(d)}
          >
            <Text className='db-range-tab-text'>{d} 天</Text>
          </View>
        ))}
      </View>

      {/* 热力图 */}
      <View className='db-heat'>
        <HeatmapGrid
          cells={cells}
          dates={dates}
          cellSize={cellSize}
          cellGap={cellGap}
          formatDate={formatShortDate}
          hoverDate={hoverDate}
          onCellTap={handleCellTap}
          onCellLongPress={handleCellLongPress}
        />
      </View>

      {/* 统计 */}
      <View className='db-stats'>
        <View className='db-stat'>
          <Text className='db-stat-num'>{stats.recordedDays}</Text>
          <Text className='db-stat-label'>记录天数</Text>
        </View>
        <View className='db-stat-sep' />
        <View className='db-stat'>
          <Text className='db-stat-num'>{stats.avgPeak}</Text>
          <Text className='db-stat-label'>平均峰值</Text>
        </View>
        <View className='db-stat-sep' />
        <View className='db-stat'>
          <Text className='db-stat-num'>{stats.severeDays}</Text>
          <Text className='db-stat-label'>重度天数</Text>
        </View>
      </View>

      {/* 图例 */}
      <View className='db-legend'>
        <Text className='db-legend-title'>症状程度</Text>
        <View className='db-legend-grid'>
          {[
            { c: '#B85C5C', t: '重度 8-10' },
            { c: '#D88B6B', t: '中度 5-7' },
            { c: '#E5C77B', t: '轻度 3-4' },
            { c: '#C9D9A1', t: '轻微 1-2' },
            { c: '#9CBE8E', t: '无症状' },
            { c: '#E8E8E3', t: '未记录' },
          ].map((l) => (
            <View key={l.t} className='db-legend-item'>
              <View className='db-legend-dot' style={{ background: l.c }} />
              <Text className='db-legend-text'>{l.t}</Text>
            </View>
          ))}
        </View>

        <View className='db-divider' />

        <Text className='db-legend-title'>干预类型</Text>
        <View className='db-legend-grid'>
          {(Object.keys(INTERVENTION_LABELS) as InterventionCategory[]).map((key) => (
            <View key={key} className='db-legend-item'>
              <View className='db-legend-bar' style={{ background: INTERVENTION_COLORS[key] }} />
              <Text className='db-legend-text'>{INTERVENTION_LABELS[key]}</Text>
            </View>
          ))}
        </View>
      </View>

      <Text className='db-hint'>点击高亮某天 · 长按查看该时段详情</Text>
    </View>
  )
}

/** 时段中文名 */
const SLOT_LABELS: Record<number, string> = {
  1: '晨起段',
  2: '上午段',
  3: '下午段',
  4: '傍晚段',
  5: '夜间段',
}
