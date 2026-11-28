import { useState, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text, Input } from '@tarojs/components'
import AsyncState from '../../../components/AsyncState/index'
import { useFontScaleClass } from '../../../utils/font-scale'
import DoctorNav from '../../components/DoctorNav/index'
import { callDoctor } from '../../utils/auth'
import './index.scss'

/** 患者项 */
interface PatientItem {
  patientId: string
  userCode: string
  nickname: string
  boundAt: number
  channel: string
  recordDays7d: number
  unread: number
  hasPlan: boolean
}

export default function DoctorPatientsPage() {
  const fontScaleClass = useFontScaleClass()
  const [patients, setPatients] = useState<PatientItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [keyword, setKeyword] = useState('')

  /** 加载患者列表 */
  const loadPatients = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const res = await callDoctor('listPatients')
      if (!res || !res.ok) {
        setError(res?.message || '加载失败')
        return
      }
      setPatients(res.data?.patients || [])
    } catch (err) {
      setError('加载失败，请检查网络')
    } finally {
      setLoading(false)
    }
  }, [])

  useDidShow(() => {
    loadPatients()
  })

  /** 按绑定码或昵称过滤 */
  const filtered = patients.filter((p) => {
    const kw = keyword.trim().toLowerCase()
    if (!kw) return true
    return (
      p.userCode.toLowerCase().includes(kw) ||
      p.nickname.toLowerCase().includes(kw)
    )
  })

  const openDetail = (p: PatientItem) => {
    Taro.navigateTo({
      url: `/packageDoctor/pages/patient-detail/index?patientId=${p.patientId}&userCode=${p.userCode}`,
    })
  }

  /** 去绑定患者 */
  const goBind = useCallback(() => {
    Taro.navigateTo({ url: '/packageDoctor/pages/bind-patient/index' })
  }, [])

  /** 依从性色 */
  const adherenceColor = (days: number) => {
    if (days >= 4) return '#34C759'
    if (days >= 1) return '#FF9500'
    return '#C7C7CC'
  }

  return (
    <View className={`dp ${fontScaleClass}`}>
      {/* 头部 */}
      <View className='dp-head'>
        <Text className='t-eyebrow'>PATIENTS · 我的患者</Text>
        <View className='dp-head-row'>
          <Text className='t-title dp-title'>
            共 {patients.length} 位
          </Text>
          <View className='dp-add' onClick={goBind}>
            <Text className='dp-add-text'>绑定患者</Text>
          </View>
        </View>
      </View>

      {/* 搜索 */}
      {!loading && patients.length > 0 && (
        <View className='dp-search'>
          <Text className='dp-search-icon'>🔍</Text>
          <Input
            className='dp-search-input'
            value={keyword}
            placeholder='按绑定码或昵称搜索'
            placeholderClass='dp-search-placeholder'
            onInput={(e) => setKeyword(e.detail.value)}
          />
        </View>
      )}

      {loading && <AsyncState loading rows={4} />}

      {!loading && error && <AsyncState error={error} onRetry={loadPatients} />}

      {!loading && !error && patients.length === 0 && (
        <AsyncState
          emptyText='还没有患者'
          emptyHint='患者在小程序出示绑定码后，会出现在这里'
        />
      )}

      {!loading && !error && patients.length > 0 && filtered.length === 0 && (
        <AsyncState emptyText='没有匹配的患者' emptyHint='换个关键词试试' />
      )}

      {/* 列表 */}
      {!loading && !error && filtered.length > 0 && (
        <View className='dp-list'>
          {filtered.map((p) => (
            <View key={p.patientId} className='dp-item' onClick={() => openDetail(p)}>
              <View className='dp-item-left'>
                <View className='dp-code-row'>
                  <Text className='dp-code'>{p.userCode || '未绑定'}</Text>
                  {p.unread > 0 && (
                    <View className='dp-unread'>
                      <Text className='dp-unread-text'>{p.unread}</Text>
                    </View>
                  )}
                </View>
                <View className='dp-meta'>
                  <View className='dp-dot' style={{ background: adherenceColor(p.recordDays7d) }} />
                  <Text className='dp-meta-text'>近 7 天记录 {p.recordDays7d} 天</Text>
                  {p.hasPlan && (
                    <View className='dp-plan-tag'>
                      <Text className='dp-plan-tag-text'>有方案</Text>
                    </View>
                  )}
                </View>
              </View>
              <Text className='dp-arrow'>›</Text>
            </View>
          ))}
        </View>
      )}

      <DoctorNav active='patients' />
    </View>

  )
}
