import { useState, useCallback } from 'react'
import { useDidShow } from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import { callCloud, handleCloudError } from '../../utils/cloud'
import AsyncState from '../../components/AsyncState/index'
import { formatChineseDate } from '../../utils/time'
import { useFontScaleClass } from '../../utils/font-scale'
import './index.scss'

/** 症状对比项 */
interface SymptomChange {
  label: string
  current: number
  previous: number
}

/** 干预完成项 */
interface CompletionItem {
  item: string
  days: number
  total: number
}

export default function WeeklyPage() {
  const fontScaleClass = useFontScaleClass()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [weekRange, setWeekRange] = useState({ start: '', end: '' })
  const [symptomChanges, setSymptomChanges] = useState<SymptomChange[]>([])
  const [completionItems, setCompletionItems] = useState<CompletionItem[]>([])
  const [peakSlot, setPeakSlot] = useState('')
  const [recordDays, setRecordDays] = useState(0)
  const [summary, setSummary] = useState('')

  /** 加载周报（聚合在服务端，避免客户端 UTC 归日算错） */
  const loadWeeklyData = useCallback(async () => {
    setLoading(true)

    try {
      const res = (await callCloud('patient', { action: 'getWeekly' })) as {
        ok: boolean
        message?: string
        data?: {
          weekStart: string
          weekEnd: string
          recordDays: number
          symptomChanges: SymptomChange[]
          completionItems: CompletionItem[]
          peakSlot: string
          summary: string
        }
      }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '加载失败'), '加载周报数据失败')
        setError(res?.message || '加载周报数据失败')
        return
      }

      const d = res.data
      if (!d) return

      setWeekRange({ start: d.weekStart, end: d.weekEnd })
      setRecordDays(d.recordDays || 0)
      setSymptomChanges(d.symptomChanges || [])
      setCompletionItems(d.completionItems || [])
      setPeakSlot(d.peakSlot || '')
      setSummary(d.summary || '')
    } catch (err) {
      handleCloudError(err, '加载周报数据失败')
    } finally {
      setLoading(false)
    }
  }, [])

  // 只用 useDidShow：首次进入 + 每次切回 tab 都会触发，避免与 useEffect 叠加成双请求
  useDidShow(() => {
    loadWeeklyData()
  })

  /** 获取差值趋势方向 */
  const getTrendClass = (current: number, previous: number): string => {
    if (previous === 0) return ''
    if (current < previous) return 'weekly-symptom-trend--down'
    if (current > previous) return 'weekly-symptom-trend--up'
    return 'weekly-symptom-trend--flat'
  }

  /** 计算进度条百分比 */
  const getProgressPct = (days: number, total: number): number => {
    return Math.round((days / total) * 100)
  }

  return (
    <View className={`weekly ${fontScaleClass}`}>
      {loading && (
        <AsyncState loading rows={4} />
      )}

      {!loading && error && (
        <AsyncState error={error} onRetry={loadWeeklyData} />
      )}

      {/* 记录不足 3 天 → 空状态 */}
      {!loading && !error && recordDays < 3 && (
        <AsyncState
          emptyText='记录不足 3 天，暂无法生成周报'
          emptyHint='每天打卡记录，周报会更完整'
        />
      )}

      {/* 周报内容 */}
      {!loading && recordDays >= 3 && (
        <View className='weekly-content'>
          {/* 统计区间 */}
          <View className='weekly-header'>
            <Text className='weekly-header-label'>统计区间</Text>
            <Text className='weekly-header-range'>
              {formatChineseDate(weekRange.start)} - {formatChineseDate(weekRange.end)}
            </Text>
          </View>

          {/* 症状对比卡片 */}
          <View className='weekly-card'>
            <Text className='weekly-card-title'>症状日均对比</Text>
            {symptomChanges.length === 0 ? (
              <Text className='weekly-card-empty'>上周无症状记录</Text>
            ) : (
              <View className='weekly-symptom-list'>
                {symptomChanges.map((item) => (
                  <View key={item.label} className='weekly-symptom-row'>
                    <Text className='weekly-symptom-label'>{item.label}</Text>
                    <View className='weekly-symptom-values'>
                      <Text className='weekly-symptom-prev'>
                        {item.previous > 0 ? item.previous.toFixed(1) : '-'}
                      </Text>
                      <Text className='weekly-symptom-arrow'>→</Text>
                      <Text className={`weekly-symptom-current ${getTrendClass(item.current, item.previous)}`}>
                        {item.current.toFixed(1)}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>

          {/* 护理完成卡片 */}
          {completionItems.length > 0 && (
            <View className='weekly-card'>
              <Text className='weekly-card-title'>护理完成情况</Text>
              <View className='weekly-completion-list'>
                {completionItems.map((item) => (
                  <View key={item.item} className='weekly-completion-row'>
                    <View className='weekly-completion-top'>
                      <Text className='weekly-completion-name'>{item.item}</Text>
                      <Text className='weekly-completion-count'>
                        {item.days}/{item.total} 天
                      </Text>
                    </View>
                    <View className='weekly-completion-bar-bg'>
                      <View
                        className='weekly-completion-bar-fill'
                        style={{ width: `${getProgressPct(item.days, item.total)}%` }}
                      />
                    </View>
                  </View>
                ))}
              </View>
            </View>
          )}

          {/* 高发时段 */}
          {peakSlot && (
            <View className='weekly-card'>
              <Text className='weekly-card-title'>高发时段</Text>
              <Text className='weekly-peak-slot'>{peakSlot}</Text>
            </View>
          )}

          {/* 数据陈述 */}
          <View className='weekly-summary'>
            <Text className='weekly-summary-text'>{summary}</Text>
          </View>

          {/* 就医提示 */}
          <View className='weekly-footer'>
            <Text className='weekly-footer-text'>症状持续加重请及时到眼科就诊。</Text>
          </View>
        </View>
      )}
    </View>
  )
}
