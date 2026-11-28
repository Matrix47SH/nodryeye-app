import { useState, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import HeatmapGrid from '../../components/HeatmapGrid/index'
import AsyncState from '../../components/AsyncState/index'
import RecordEditor from '../../components/RecordEditor/index'
import { callCloud, handleCloudError } from '../../utils/cloud'
import { getDaysAgoStr, formatShortDate, formatChineseDate, getSlotLabel } from '../../utils/time'
import { SLOT_LIST, EDITABLE_DAYS } from '../../utils/constants'
import type { Slot, SymptomCode, DayAggregate } from '../../utils/types'
import type { SlotCell } from '../../utils/heatmap'
import { useFontScaleClass } from '../../utils/font-scale'
import './index.scss'

/** 视图模式 */
type ViewMode = 'avg' | 'peak'

/** 天数范围 */
type RangeDays = 7 | 14 | 30

/** 日期行记录摘要 */
interface DayRecordSummary {
  time: string
  slot: Slot
  symptoms: string
  /** 原始症状数组（编辑用） */
  symptomsDetail: { code: SymptomCode; label: string; severity: number }[]
  interventions: string
  source: 'realtime' | 'backfill'
  recordId: string
  collection: 'symptom' | 'intervention'
  /** 近 7 天可编辑 */
  editable: boolean
}

export default function TrendPage() {
  const fontScaleClass = useFontScaleClass()
  const [mode, setMode] = useState<ViewMode>('avg')
  const [range, setRange] = useState<RangeDays>(7)
  const [aggregates, setAggregates] = useState<DayAggregate[]>([])
  const [dateRange, setDateRange] = useState<string[]>([])
  const [dayRecordsMap, setDayRecordsMap] = useState<Map<string, DayRecordSummary[]>>(new Map())
  const [expandedDate, setExpandedDate] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [heatCells, setHeatCells] = useState<SlotCell[]>([])
  const [heatDates, setHeatDates] = useState<string[]>([])
  const [editing, setEditing] = useState<{ date: string; record: DayRecordSummary } | null>(null)
  const [editingSubmitting, setEditingSubmitting] = useState(false)

  /**
   * 聚合在服务端做（客户端算日期会踩 UTC 时区坑）
   * 一次调用同时取趋势聚合 + 30 天热力图
   */
  const loadTrendData = useCallback(async () => {
    setLoading(true)

    try {
      const [trendRes, heatRes] = await Promise.all([
        callCloud('patient', { action: 'getTrend', payload: { range } }),
        callCloud('patient', { action: 'getHeatmap', payload: { range: 30 } }),
      ]) as [any, any]

      if (!trendRes || !trendRes.ok) {
        handleCloudError(new Error(trendRes?.message || '加载失败'), '加载趋势数据失败')
        setError(trendRes?.message || '加载趋势数据失败')
        return
      }

      const d = trendRes.data || {}
      setDateRange(d.dates || [])
      setAggregates(d.aggregates || [])

      const recordsMap = new Map<string, DayRecordSummary[]>()
      Object.entries(d.records || {}).forEach(([date, list]) => {
        recordsMap.set(date, list as DayRecordSummary[])
      })
      setDayRecordsMap(recordsMap)

      if (heatRes?.ok && heatRes.data) {
        setHeatCells(heatRes.data.cells || [])
        setHeatDates(heatRes.data.dates || [])
      }
    } catch (err) {
      handleCloudError(err, '加载趋势数据失败')
    } finally {
      setLoading(false)
    }
  }, [range])

  // 只用 useDidShow：首次进入 + 每次切回 tab 都会触发，避免与 useEffect 叠加成双请求
  useDidShow(() => {
    loadTrendData()
  })

  const getDisplayValue = (agg: DayAggregate): string => {
    if (mode === 'avg') {
      return agg.avgSeverity > 0 ? agg.avgSeverity.toFixed(1) : '0'
    }
    return agg.peakSeverity > 0 ? String(agg.peakSeverity) : '0'
  }

  const getSegmentWidths = (agg: DayAggregate): number[] => {
    const breakdown = agg.slotBreakdown
    const total = Object.values(breakdown).reduce((a, b) => a + b, 0)
    if (total === 0) return [0, 0, 0, 0, 0]
    return ([1, 2, 3, 4, 5] as Slot[]).map((s) => Math.round((breakdown[s] / total) * 100))
  }

  const isEditable = (date: string): boolean => {
    const cutoff = getDaysAgoStr(EDITABLE_DAYS)
    return date >= cutoff
  }

  const toggleExpand = (date: string) => {
    setExpandedDate(expandedDate === date ? null : date)
  }

  /** 打开编辑弹层 */
  const openEditor = useCallback((date: string, record: DayRecordSummary) => {
    if (!record.editable) return
    setEditing({ date, record })
  }, [])

  /** 保存编辑 */
  const handleSaveEdit = useCallback(
    async (symptoms: { code: SymptomCode; label: string; severity: number }[]) => {
      if (!editing || editingSubmitting) return
      setEditingSubmitting(true)

      try {
        const res = (await callCloud('patient', {
          action: 'updateRecord',
          payload: { recordId: editing.record.recordId, symptoms },
        })) as { ok: boolean; message?: string }

        if (!res || !res.ok) {
          handleCloudError(new Error(res?.message || '保存失败'), '保存失败')
          return
        }

        setEditing(null)
        Taro.showToast({ title: '已保存', icon: 'success', duration: 1200 })
        loadTrendData()
      } catch (err) {
        handleCloudError(err, '保存失败')
      } finally {
        setEditingSubmitting(false)
      }
    },
    [editing, editingSubmitting, loadTrendData]
  )

  /** 删除记录 */
  const handleDeleteEdit = useCallback(async () => {
    if (!editing || editingSubmitting) return

    const confirmed = await Taro.showModal({
      title: '删除记录',
      content: '删除后该时段的数据会从趋势中移除，确定？',
      confirmText: '删除',
      confirmColor: '#C92A2A',
    }).catch(() => ({ confirm: false }))
    if (!confirmed.confirm) return

    setEditingSubmitting(true)

    try {
      const res = (await callCloud('patient', {
        action: 'deleteRecord',
        payload: {
          recordId: editing.record.recordId,
          collection: editing.record.collection,
        },
      })) as { ok: boolean; message?: string }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '删除失败'), '删除失败')
        return
      }

      setEditing(null)
      Taro.showToast({ title: '已删除', icon: 'success', duration: 1200 })
      loadTrendData()
    } catch (err) {
      handleCloudError(err, '删除失败')
    } finally {
      setEditingSubmitting(false)
    }
  }, [editing, editingSubmitting, loadTrendData])

  /** 跳转 dashboard 详情 */
  const goDashboard = () => {
    Taro.navigateTo({ url: '/pages/dashboard/index' })
  }

  const recordedDays = aggregates.filter((a) => a.status === 'has_record').length

  return (
    <View className={`page trend ${fontScaleClass}`}>
      {/* 视图切换 + 天数 */}
      <View className='trend-header'>
        <View className='trend-mode-tabs'>
          <View
            className={`trend-mode-tab ${mode === 'avg' ? 'trend-mode-tab--active' : ''}`}
            onClick={() => setMode('avg')}
          >
            <Text className='trend-mode-tab-text'>日均</Text>
          </View>
          <View
            className={`trend-mode-tab ${mode === 'peak' ? 'trend-mode-tab--active' : ''}`}
            onClick={() => setMode('peak')}
          >
            <Text className='trend-mode-tab-text'>峰值</Text>
          </View>
        </View>
        <View className='trend-range-tabs'>
          {([7, 14, 30] as RangeDays[]).map((d) => (
            <View
              key={d}
              className={`trend-range-tab ${range === d ? 'trend-range-tab--active' : ''}`}
              onClick={() => setRange(d)}
            >
              <Text className='trend-range-tab-text'>{d}天</Text>
            </View>
          ))}
        </View>
      </View>

      {/* 30 天热力图入口 */}
      {!loading && heatDates.length > 0 && (
        <View className='trend-dash' onClick={goDashboard}>
          <View className='trend-dash-head'>
            <View className='trend-dash-head-left'>
              <Text className='trend-dash-eyebrow'>DASHBOARD</Text>
              <Text className='trend-dash-title'>症状热力图</Text>
            </View>
            <View className='trend-dash-head-right'>
              <Text className='trend-dash-period'>近 30 天</Text>
              <Text className='trend-dash-arrow'>↗</Text>
            </View>
          </View>

          <View className='trend-dash-heat'>
            <HeatmapGrid
              cells={heatCells}
              dates={heatDates}
              cellSize={14}
              cellGap={3}
              showSlotLabels={false}
              showDateHeader={false}
            />
          </View>

          <View className='trend-dash-footer'>
            <View className='trend-dash-legend'>
              {[
                { c: '#B85C5C', t: '重' },
                { c: '#E5C77B', t: '中' },
                { c: '#9CBE8E', t: '无' },
                { c: '#E8E8E3', t: '缺' },
              ].map((l) => (
                <View key={l.t} className='trend-dash-legend-item'>
                  <View className='trend-dash-legend-dot' style={{ background: l.c }} />
                  <Text className='trend-dash-legend-text'>{l.t}</Text>
                </View>
              ))}
              <View className='trend-dash-legend-item'>
                <View className='trend-dash-legend-bar' style={{ background: '#8B6F4E' }} />
                <Text className='trend-dash-legend-text'>护理</Text>
              </View>
            </View>
            <Text className='trend-dash-hint'>点击展开 →</Text>
          </View>
        </View>
      )}

      {/* 空状态 */}
      {!loading && !error && recordedDays < 3 && (
        <AsyncState
          emptyText='记录 3 天后这里会出现趋势'
          emptyHint='每天打卡，数据会越来越好看'
        />
      )}

      {/* 色彩图例 */}
      {!loading && recordedDays >= 3 && (
        <View className='trend-legend'>
          {SLOT_LIST.map((s) => (
            <View key={s.slot} className='trend-legend-item'>
              <View className={`trend-legend-dot trend-seg--${s.slot}`} />
              <Text className='trend-legend-label'>{s.label}</Text>
            </View>
          ))}
        </View>
      )}

      {/* 日序列图 */}
      {!loading && recordedDays >= 3 && (
        <View className='trend-chart'>
          {dateRange.map((date) => {
            const agg = aggregates.find((a) => a.date === date)
            if (!agg) return null

            const isMissing = agg.status === 'missing'
            const isNoSymptom = agg.status === 'no_symptom'
            const hasRecord = agg.status === 'has_record'
            const isExpanded = expandedDate === date
            const editable = isEditable(date)
            const records = dayRecordsMap.get(date) || []
            const widths = getSegmentWidths(agg)

            return (
              <View key={date}>
                <View
                  className={`trend-row ${hasRecord || isNoSymptom ? 'trend-row--expandable' : ''} ${isMissing ? 'trend-row--missing' : ''}`}
                  onClick={() => (hasRecord || isNoSymptom) && toggleExpand(date)}
                >
                  <Text className='trend-row-date'>{formatShortDate(date)}</Text>

                  {isMissing ? (
                    <View className='trend-row-missing-dot' />
                  ) : (
                    <View className='trend-row-bar-wrap'>
                      {hasRecord && widths.map((w, i) => (
                        <View
                          key={i}
                          className={`trend-row-segment trend-seg--${(i + 1) as Slot} ${agg.hasBackfill ? 'trend-seg--backfill' : ''}`}
                          style={{ width: `${w}%` }}
                        />
                      ))}
                      {isNoSymptom && (
                        <View
                          className='trend-row-segment'
                          style={{ width: '2%', background: 'var(--ink-disabled)' }}
                        />
                      )}
                    </View>
                  )}

                  {hasRecord ? (
                    <Text className={`trend-row-value ${getDisplayValue(agg) === '0' ? 'trend-row-value--zero' : ''}`}>
                      {getDisplayValue(agg)}
                    </Text>
                  ) : isNoSymptom ? (
                    <Text className='trend-row-value trend-row-value--zero'>0</Text>
                  ) : (
                    <View style={{ flex: '0 0 80rpx' }} />
                  )}
                </View>

                {isExpanded && (
                  <View className='trend-expand'>
                    <View className='trend-expand-header'>
                      <Text className='trend-expand-date'>{formatChineseDate(date)}</Text>
                      {editable ? (
                        <Text className='trend-expand-readonly'>可编辑</Text>
                      ) : (
                        <Text className='trend-expand-readonly'>超过 7 天，只读</Text>
                      )}
                    </View>

                    {records.length === 0 ? (
                      <Text className='trend-expand-empty'>暂无详细记录</Text>
                    ) : (
                      records.map((r, idx) => (
                        <View key={`${r.recordId}-${idx}`} className='trend-record'>
                          <View className='trend-record-top'>
                            <Text className='trend-record-slot'>{getSlotLabel(r.slot)}</Text>
                            <Text className='trend-record-time'>{r.time}</Text>
                            {r.source === 'backfill' && (
                              <Text className='trend-record-source'>补录</Text>
                            )}
                            {editable && (
                              <View
                                className='trend-record-edit'
                                onClick={() => openEditor(date, r)}
                              >
                                <Text className='trend-record-edit-text'>编辑</Text>
                              </View>
                            )}
                          </View>
                          {r.symptoms && (
                            <View className='trend-record-symptoms'>
                              {r.symptoms.split('、').map((s, i) => (
                                <Text key={i} className='trend-symptom-tag'>{s}</Text>
                              ))}
                            </View>
                          )}
                          {r.interventions && (
                            <View className='trend-record-interventions'>
                              <Text className='trend-intervention-tag'>{r.interventions}</Text>
                            </View>
                          )}
                        </View>
                      ))
                    )}
                  </View>
                )}
              </View>
            )
          })}
        </View>
      )}

      {loading && (
        <AsyncState loading rows={4} />
      )}

      {!loading && error && (
        <AsyncState error={error} onRetry={loadTrendData} />
      )}

      <RecordEditor
        visible={editing !== null}
        dateLabel={editing ? formatChineseDate(editing.date) : ''}
        timeLabel={editing?.record.time}
        symptoms={editing?.record.symptomsDetail || []}
        submitting={editingSubmitting}
        onSave={handleSaveEdit}
        onDelete={handleDeleteEdit}
        onClose={() => setEditing(null)}
      />
    </View>
  )
}
