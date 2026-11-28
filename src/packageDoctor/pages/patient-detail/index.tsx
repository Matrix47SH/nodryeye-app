import { useState, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import HeatmapGrid from '../../../components/HeatmapGrid/index'
import AsyncState from '../../../components/AsyncState/index'
import { useFontScaleClass } from '../../../utils/font-scale'
import { callDoctor } from '../../utils/auth'
import { formatShortDate, formatChineseDate, getSlotLabel } from '../../../utils/time'
import type { SlotCell } from '../../../utils/heatmap'
import './index.scss'

/** 详情数据 */
interface DetailData {
  patientId: string
  userCode: string
  nickname: string
  dates: string[]
  cells: SlotCell[]
  stats: {
    totalCells: number
    symptomCells: number
    interventionCells: number
    avgPeak: number
    severeDays: number
    recordedDays: number
    totalDays: number
  }
  records: Record<string, DetailRecord[]>
  plans: CarePlan[]
}

/** 单条记录 */
interface DetailRecord {
  time: string
  slot: number
  symptoms: string
  interventions?: string
  source: string
  recordId: string
  collection: string
}

/** 护理方案 */
interface CarePlan {
  _id: string
  title: string
  items: {
    category: string
    item_name: string
    instruction: string
    freq_per_day: number
    duration_days: number
  }[]
  start_date: string
  end_date: string
  status: string
}

type RangeDays = 7 | 30 | 90

export default function PatientDetailPage() {
  const fontScaleClass = useFontScaleClass()
  /**
   * 路由参数惰性初始化
   *
   * useEffect + setState 会与 useDidShow 竞态：首次触发时 patientId 仍为空，
   * 详情数据加载不出来。
   */
  const [patientId] = useState(() => {
    const params = (Taro.getCurrentInstance() as any)?.router?.params || {}
    return params.patientId || ''
  })
  const [range, setRange] = useState<RangeDays>(30)
  const [data, setData] = useState<DetailData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [expandedDate, setExpandedDate] = useState<string | null>(null)

  /** 加载详情 */
  const loadDetail = useCallback(async () => {
    if (!patientId) return
    setLoading(true)
    setError(null)

    try {
      const res = await callDoctor('getPatientDetail', { patientId, range })
      if (!res || !res.ok) {
        setError(res?.message || '加载失败')
        return
      }
      setData(res.data)
    } catch (err) {
      setError('加载失败，请检查网络')
    } finally {
      setLoading(false)
    }
  }, [patientId, range])

  useDidShow(() => {
    loadDetail()
  })

  const openPlan = () => {
    Taro.navigateTo({
      url: `/packageDoctor/pages/plan/index?patientId=${patientId}&userCode=${data?.userCode || ''}`,
    })
  }

  const openChat = () => {
    Taro.navigateTo({ url: '/packageDoctor/pages/threads/index' })
  }

  const toggleDate = (date: string) => {
    setExpandedDate(expandedDate === date ? null : date)
  }

  return (
    <View className={`dd ${fontScaleClass}`}>
      {/* 头部 */}
      <View className='dd-head'>
        <Text className='t-eyebrow'>PATIENT · 患者详情</Text>
        <Text className='t-title dd-title'>{data?.userCode || '—'}</Text>
        {data && (
          <Text className='dd-sub'>
            近 {data.stats.totalDays} 天记录 {data.stats.recordedDays} 天 ·
            重度 {data.stats.severeDays} 天
          </Text>
        )}
      </View>

      {loading && <AsyncState loading rows={5} />}

      {!loading && error && <AsyncState error={error} onRetry={loadDetail} />}

      {!loading && !error && data && (
        <>
          {/* 范围切换 */}
          <View className='dd-range'>
            {([7, 30, 90] as RangeDays[]).map((d) => (
              <View
                key={d}
                className={`dd-range-tab ${range === d ? 'dd-range-tab--active' : ''}`}
                onClick={() => setRange(d)}
              >
                <Text className='dd-range-text'>{d} 天</Text>
              </View>
            ))}
          </View>

          {/* 热力图 */}
          <View className='dd-card'>
            <Text className='dd-card-title'>症状热力图</Text>
            <View className='dd-heat'>
              <HeatmapGrid
                cells={data.cells}
                dates={data.dates}
                cellSize={range === 7 ? 44 : range === 30 ? 24 : 16}
                cellGap={range === 7 ? 6 : range === 30 ? 3 : 2}
                formatDate={formatShortDate}
              />
            </View>
          </View>

          {/* 操作 */}
          <View className='dd-actions'>
            <View className='dd-action' onClick={openPlan}>
              <Text className='dd-action-icon'>📋</Text>
              <Text className='dd-action-text'>开护理方案</Text>
            </View>
            <View className='dd-action' onClick={openChat}>
              <Text className='dd-action-icon'>💬</Text>
              <Text className='dd-action-text'>咨询消息</Text>
            </View>
          </View>

          {/* 护理方案 */}
          {data.plans.length > 0 && (
            <View className='dd-card'>
              <Text className='dd-card-title'>护理方案</Text>
              {data.plans.map((plan) => (
                <View key={plan._id} className='dd-plan'>
                  <View className='dd-plan-head'>
                    <Text className='dd-plan-title'>{plan.title}</Text>
                    <View
                      className={`dd-plan-status ${plan.status === 'active' ? 'dd-plan-status--active' : ''}`}
                    >
                      <Text className='dd-plan-status-text'>
                        {plan.status === 'active' ? '生效中' : '已结束'}
                      </Text>
                    </View>
                  </View>
                  {plan.items.map((item, i) => (
                    <View key={i} className='dd-plan-item'>
                      <View className='dd-plan-dot' />
                      <Text className='dd-plan-name'>{item.item_name}</Text>
                      <Text className='dd-plan-freq'>
                        每日 {item.freq_per_day} 次 · {item.duration_days} 天
                      </Text>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          )}

          {/* 每日记录 */}
          <View className='dd-card'>
            <Text className='dd-card-title'>每日记录</Text>
            <Text className='dd-card-sub'>点击日期展开当日明细</Text>

            <View className='dd-records'>
              {data.dates
                .slice()
                .reverse()
                .map((date) => {
                  const list = data.records[date] || []
                  if (list.length === 0) return null
                  const isExpanded = expandedDate === date
                  return (
                    <View key={date} className='dd-record'>
                      <View
                        className='dd-record-head'
                        onClick={() => toggleDate(date)}
                      >
                        <Text className='dd-record-date'>
                          {formatChineseDate(date)}
                        </Text>
                        <Text className='dd-record-count'>{list.length} 条</Text>
                      </View>

                      {isExpanded && (
                        <View className='dd-record-list'>
                          {list.map((r, i) => (
                            <View key={`${r.recordId}-${i}`} className='dd-record-item'>
                              <View className='dd-record-item-top'>
                                <Text className='dd-record-slot'>
                                  {getSlotLabel(r.slot as any)}
                                </Text>
                                <Text className='dd-record-time'>{r.time}</Text>
                                {r.source === 'backfill' && (
                                  <Text className='dd-record-backfill'>补录</Text>
                                )}
                              </View>
                              {r.symptoms && (
                                <Text className='dd-record-text'>{r.symptoms}</Text>
                              )}
                              {r.interventions && (
                                <Text className='dd-record-text'>{r.interventions}</Text>
                              )}
                            </View>
                          ))}
                        </View>
                      )}
                    </View>
                  )
                })}
            </View>
          </View>
        </>
      )}
    </View>
  )
}
