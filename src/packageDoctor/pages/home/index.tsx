import { useState, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import AsyncState from '../../../components/AsyncState/index'
import { useFontScaleClass } from '../../../utils/font-scale'
import DoctorNav from '../../components/DoctorNav/index'
import { callDoctor, getProfile } from '../../utils/auth'
import { SLOT_LIST } from '../../../utils/constants'
import './index.scss'

/** 看板数据 */
interface Dashboard {
  pendingMessages: number
  patientCount: number
  activeCount7d: number
  adherence: { zero: number; low: number; high: number }
  peakSlots: { slot: number; count: number }[]
  medianResponseMinutes: number
  planCount: number
}

export default function DoctorHomePage() {
  const fontScaleClass = useFontScaleClass()
  const profile = getProfile()
  const [data, setData] = useState<Dashboard | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  /** 加载看板 */
  const loadData = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const res = await callDoctor('getDashboard')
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
  }, [])

  useDidShow(() => {
    loadData()
  })

  const goPatients = () => Taro.navigateTo({ url: '/packageDoctor/pages/patients/index' })
  const goThreads = () => Taro.navigateTo({ url: '/packageDoctor/pages/threads/index' })
  const goProfile = () => Taro.navigateTo({ url: '/packageDoctor/pages/profile/index' })

  /** 依从性分布百分比 */
  const adherencePct = (count: number) => {
    const total = (data?.adherence.zero || 0) + (data?.adherence.low || 0) + (data?.adherence.high || 0)
    return total > 0 ? Math.round((count / total) * 100) : 0
  }

  const slotLabel = (slot: number) => {
    const found = SLOT_LIST.find((s) => s.slot === slot)
    return found ? found.label : ''
  }

  return (
    <View className={`dh ${fontScaleClass}`}>
      {/* 头部 */}
      <View className='dh-head'>
        <View className='dh-head-left'>
          <Text className='dh-eyebrow'>DED · 工作台</Text>
          <Text className='dh-greeting'>
            {profile?.name ? `${profile.name}，你好` : '你好'}
          </Text>
          <Text className='dh-sub'>
            {profile?.title ? `${profile.title} · ${profile.hospital}` : '干眼护理服务'}
          </Text>
        </View>
        <View className='dh-avatar' onClick={goProfile}>
          <Text className='dh-avatar-text'>{(profile?.name || '医').slice(0, 1)}</Text>
        </View>
      </View>

      {loading && <AsyncState loading rows={4} />}

      {!loading && error && <AsyncState error={error} onRetry={loadData} />}

      {!loading && !error && data && (
        <>
          {/* 关键指标 */}
          <View className='dh-metrics'>
            <View className='dh-metric dh-metric--accent' onClick={goThreads}>
              <Text className='dh-metric-num'>{data.pendingMessages}</Text>
              <Text className='dh-metric-label'>待回复消息</Text>
            </View>
            <View className='dh-metric' onClick={goPatients}>
              <Text className='dh-metric-num'>{data.patientCount}</Text>
              <Text className='dh-metric-label'>我的患者</Text>
            </View>
          </View>

          <View className='dh-metrics'>
            <View className='dh-metric'>
              <Text className='dh-metric-num'>{data.activeCount7d}</Text>
              <Text className='dh-metric-label'>近 7 天活跃</Text>
            </View>
            <View className='dh-metric'>
              <Text className='dh-metric-num'>{data.medianResponseMinutes}</Text>
              <Text className='dh-metric-label'>响应中位（分钟）</Text>
            </View>
          </View>

          {/* 依从性分布 */}
          <View className='dh-card'>
            <Text className='dh-card-title'>近 7 天依从性分布</Text>
            <Text className='dh-card-sub'>按患者记录天数分档</Text>

            <View className='dh-adherence'>
              {[
                { key: 'high', label: '4-7 天', count: data.adherence.high, color: '#34C759' },
                { key: 'low', label: '1-3 天', count: data.adherence.low, color: '#FF9500' },
                { key: 'zero', label: '0 天', count: data.adherence.zero, color: '#C7C7CC' },
              ].map((item) => (
                <View key={item.key} className='dh-adherence-row'>
                  <View className='dh-adherence-label-wrap'>
                    <View className='dh-adherence-dot' style={{ background: item.color }} />
                    <Text className='dh-adherence-label'>{item.label}</Text>
                  </View>
                  <View className='dh-adherence-bar-bg'>
                    <View
                      className='dh-adherence-bar'
                      style={{
                        width: `${adherencePct(item.count)}%`,
                        background: item.color,
                      }}
                    />
                  </View>
                  <Text className='dh-adherence-count'>{item.count}</Text>
                </View>
              ))}
            </View>
          </View>

          {/* 高发时段 */}
          {data.peakSlots.length > 0 && (
            <View className='dh-card'>
              <Text className='dh-card-title'>患者高发时段</Text>
              <Text className='dh-card-sub'>近 30 天症状记录分布</Text>

              <View className='dh-slots'>
                {data.peakSlots.map((s) => {
                  const max = data.peakSlots[0].count || 1
                  return (
                    <View key={s.slot} className='dh-slot'>
                      <View className='dh-slot-bar-bg'>
                        <View
                          className='dh-slot-bar'
                          style={{ height: `${Math.max(12, (s.count / max) * 100)}%` }}
                        />
                      </View>
                      <Text className='dh-slot-count'>{s.count}</Text>
                      <Text className='dh-slot-label'>{slotLabel(s.slot)}</Text>
                    </View>
                  )
                })}
              </View>
            </View>
          )}

          {/* 快捷入口 */}
          <View className='dh-card'>
            <Text className='dh-card-title'>快捷入口</Text>
            <View className='dh-actions'>
              <View className='dh-action' onClick={goThreads}>
                <Text className='dh-action-icon'>💬</Text>
                <Text className='dh-action-text'>消息工作台</Text>
                <Text className='dh-action-arrow'>›</Text>
              </View>
              <View className='dh-action' onClick={goPatients}>
                <Text className='dh-action-icon'>👥</Text>
                <Text className='dh-action-text'>患者列表</Text>
                <Text className='dh-action-arrow'>›</Text>
              </View>
              <View className='dh-action' onClick={goProfile}>
                <Text className='dh-action-icon'>⚙️</Text>
                <Text className='dh-action-text'>个人中心</Text>
                <Text className='dh-action-arrow'>›</Text>
              </View>
            </View>
          </View>

          <View className='dh-plan'>
            <Text className='dh-plan-num'>{data.planCount}</Text>
            <Text className='dh-plan-label'>份生效中的护理方案</Text>
          </View>
        </>
      )}

      <DoctorNav active='home' />
    </View>

  )
}
