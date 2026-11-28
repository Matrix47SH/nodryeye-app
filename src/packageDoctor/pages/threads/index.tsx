import { useState, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import AsyncState from '../../../components/AsyncState/index'
import { useFontScaleClass } from '../../../utils/font-scale'
import DoctorNav from '../../components/DoctorNav/index'
import { callDoctor } from '../../utils/auth'
import './index.scss'

/** 医生视角的会话 */
interface ThreadItem {
  id: string
  patientId: string
  userCode: string
  nickname: string
  lastPreview: string
  lastMessageAt: number
  unread: number
  needsHuman: boolean
  agentUsed: boolean
  resolved: boolean
  settlementStatus: string
  pendingAmount: number
}

/** 相对时间 */
function formatRelative(ts: number): string {
  if (!ts) return ''
  const diff = Date.now() - ts
  const min = Math.floor(diff / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const hour = Math.floor(min / 60)
  if (hour < 24) return `${hour} 小时前`
  const day = Math.floor(hour / 24)
  if (day < 7) return `${day} 天前`
  const d = new Date(ts)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

export default function DoctorThreadsPage() {
  const fontScaleClass = useFontScaleClass()
  const [threads, setThreads] = useState<ThreadItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  /** 加载会话 */
  const loadThreads = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const res = await callDoctor('listThreads')
      if (!res || !res.ok) {
        setError(res?.message || '加载失败')
        return
      }
      setThreads(res.data?.threads || [])
    } catch (err) {
      setError('加载失败，请检查网络')
    } finally {
      setLoading(false)
    }
  }, [])

  useDidShow(() => {
    loadThreads()
  })

  const openChat = (t: ThreadItem) => {
    Taro.navigateTo({
      url: `/packageDoctor/pages/chat/index?threadId=${t.id}&userCode=${t.userCode}`,
    })
  }

  return (
    <View className={`dt ${fontScaleClass}`}>
      {/* 头部 */}
      <View className='dt-head'>
        <Text className='t-eyebrow'>INBOX · 咨询消息</Text>
        <Text className='t-title dt-title'>
          {threads.length > 0 ? `${threads.length} 个会话` : '消息工作台'}
        </Text>
      </View>

      {loading && <AsyncState loading rows={4} />}

      {!loading && error && <AsyncState error={error} onRetry={loadThreads} />}

      {!loading && !error && threads.length === 0 && (
        <AsyncState
          emptyText='还没有咨询消息'
          emptyHint='患者发起咨询后会出现在这里'
        />
      )}

      {/* 列表 */}
      {!loading && !error && threads.length > 0 && (
        <View className='dt-list'>
          {threads.map((t) => (
            <View
              key={t.id}
              className={`dt-item ${t.resolved ? 'dt-item--resolved' : ''}`}
              onClick={() => openChat(t)}
            >
              <View className='dt-avatar'>
                <Text className='dt-avatar-text'>{t.userCode.slice(0, 1) || '患'}</Text>
              </View>

              <View className='dt-item-body'>
                <View className='dt-item-top'>
                  <Text className='dt-item-code'>{t.userCode || '未绑定'}</Text>
                  {t.resolved && (
                    <View className='dt-tag dt-tag--resolved'>
                      <Text className='dt-tag-text'>已结算</Text>
                    </View>
                  )}
                  {t.settlementStatus === 'awaiting_patient' && (
                    <View className='dt-tag dt-tag--settle'>
                      <Text className='dt-tag-text'>待确认 {t.pendingAmount} 分</Text>
                    </View>
                  )}
                  {!t.resolved && t.needsHuman && (
                    <View className='dt-tag dt-tag--urgent'>
                      <Text className='dt-tag-text'>待处理</Text>
                    </View>
                  )}
                  <Text className='dt-item-time'>{formatRelative(t.lastMessageAt)}</Text>
                </View>

                <Text className='dt-item-preview'>{t.lastPreview || '开始对话'}</Text>
              </View>

              {t.unread > 0 && (
                <View className='dt-unread'>
                  <Text className='dt-unread-text'>{t.unread > 99 ? '99+' : t.unread}</Text>
                </View>
              )}
            </View>
          ))}
        </View>
      )}

      <DoctorNav active='threads' />
    </View>

  )
}
