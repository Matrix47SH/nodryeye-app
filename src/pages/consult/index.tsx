import { useState, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import AsyncState from '../../components/AsyncState/index'
import { useFontScaleClass } from '../../utils/font-scale'
import { callCloud, handleCloudError } from '../../utils/cloud'
import './index.scss'

/** 会话项（patient.listThreads 返回结构） */
interface ThreadItem {
  id: string
  doctorId: string
  doctorName: string
  lastPreview: string
  lastMessageAt: number
  unread: number
  needsHuman: boolean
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

/** 会话列表最多展示条数 */
const MAX_THREADS = 5

export default function ConsultPage() {
  const fontScaleClass = useFontScaleClass()
  const [threads, setThreads] = useState<ThreadItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  /** 加载我的医生会话 */
  const loadThreads = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const res = (await callCloud('patient', { action: 'listThreads' })) as {
        ok: boolean
        message?: string
        data?: { threads: ThreadItem[] }
      }

      if (!res || !res.ok) {
        setError(res?.message || '加载失败')
        handleCloudError(new Error(res?.message || '加载失败'), '加载会话失败')
        return
      }

      setThreads(res.data?.threads || [])
    } catch (err) {
      setError('加载失败，请检查网络')
      handleCloudError(err, '加载会话失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useDidShow(() => {
    loadThreads()
  })

  /** AI 问诊入口 */
  const goAiChat = useCallback(() => {
    Taro.navigateTo({ url: '/pages/chat/index' })
  }, [])

  /** 进入我的咨询（会话列表页） */
  const goMessages = useCallback(() => {
    Taro.navigateTo({ url: '/pages/message/index' })
  }, [])

  return (
    <View className={`page consult ${fontScaleClass}`}>
      {/* 页头 */}
      <View className='page-header'>
        <Text className='page-header-title'>专业咨询</Text>
      </View>

      {/* AI 问诊入口卡 */}
      <View className='consult-ai tap' onClick={goAiChat}>
        <View className='consult-ai-icon'>
          <Text className='consult-ai-icon-text'>💬</Text>
        </View>
        <View className='consult-ai-body'>
          <Text className='consult-ai-title'>AI 问诊</Text>
          <Text className='consult-ai-desc'>描述你的症状感受，智能助手先帮你梳理</Text>
        </View>
        <Text className='consult-arrow'>›</Text>
      </View>

      {/* 我的医生会话 */}
      <View className='consult-section'>
        <View className='consult-section-head'>
          <Text className='consult-section-title'>我的医生会话</Text>
          {threads.length > 0 && (
            <View className='consult-more tap' onClick={goMessages}>
              <Text className='consult-more-text'>全部</Text>
              <Text className='consult-arrow'>›</Text>
            </View>
          )}
        </View>

        {loading && <AsyncState loading rows={2} />}

        {!loading && error && <AsyncState error={error} onRetry={loadThreads} />}

        {!loading && !error && threads.length === 0 && (
          <AsyncState emptyText='还没有医生会话' emptyHint='绑定 DED 后即可发起咨询' />
        )}

        {!loading && !error && threads.length > 0 && (
          <View className='consult-list'>
            {threads.slice(0, MAX_THREADS).map((t) => (
              <View key={t.id} className='consult-item tap' onClick={goMessages}>
                <View className='consult-item-avatar'>
                  <Text className='consult-item-avatar-text'>{t.doctorName.slice(0, 1)}</Text>
                </View>
                <View className='consult-item-body'>
                  <View className='consult-item-top'>
                    <Text className='consult-item-name'>{t.doctorName}</Text>
                    <Text className='consult-item-time'>{formatRelative(t.lastMessageAt)}</Text>
                  </View>
                  <View className='consult-item-bottom'>
                    <Text className='consult-item-preview'>{t.lastPreview || '开始对话'}</Text>
                    {t.unread > 0 && (
                      <View className='consult-item-unread'>
                        <Text className='consult-item-unread-text'>
                          {t.unread > 99 ? '99+' : t.unread}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              </View>
            ))}
          </View>
        )}
      </View>
    </View>
  )
}
