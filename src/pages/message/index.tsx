import { useState, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import AsyncState from '../../components/AsyncState/index'
import { useFontScaleClass } from '../../utils/font-scale'
import { callCloud, handleCloudError } from '../../utils/cloud'
import './index.scss'

/** 会话项（服务端返回结构） */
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

export default function MessagePage() {
  const fontScaleClass = useFontScaleClass()
  const [threads, setThreads] = useState<ThreadItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  /** 加载会话列表 */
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

  /** 进入聊天页 */
  const openChat = useCallback((thread: ThreadItem) => {
    Taro.navigateTo({
      url: `/pages/chat/index?threadId=${thread.id}&doctorId=${thread.doctorId}&doctorName=${encodeURIComponent(thread.doctorName)}`,
    })
  }, [])

  const totalUnread = threads.reduce((sum, t) => sum + (t.unread || 0), 0)

  return (
    <View className={`page msg ${fontScaleClass}`}>
      {/* 头部 */}
      <View className='msg-head'>
        <Text className='t-eyebrow'>MESSAGES · 咨询</Text>
        <Text className='t-title msg-title'>
          我的咨询
          {totalUnread > 0 && <Text className='msg-title-badge'>{totalUnread}</Text>}
        </Text>
      </View>

      {/* 加载中 */}
      {loading && <AsyncState loading rows={4} />}

      {/* 加载失败 */}
      {!loading && error && <AsyncState error={error} onRetry={loadThreads} />}

      {/* 空状态 */}
      {!loading && !error && threads.length === 0 && (
        <AsyncState
          emptyText='还没有咨询记录'
          emptyHint='绑定 DED 后即可发起咨询'
        />
      )}

      {/* 会话列表 */}
      {!loading && !error && threads.length > 0 && (
        <View className='msg-list'>
          {threads.map((t) => (
            <View key={t.id} className='msg-item' onClick={() => openChat(t)}>
              <View className='msg-avatar'>
                <Text className='msg-avatar-text'>{t.doctorName.slice(0, 1)}</Text>
              </View>

              <View className='msg-item-body'>
                <View className='msg-item-top'>
                  <Text className='msg-item-name'>{t.doctorName}</Text>
                  <Text className='msg-item-time'>{formatRelative(t.lastMessageAt)}</Text>
                </View>
                <View className='msg-item-bottom'>
                  <Text className='msg-item-preview'>{t.lastPreview || '开始对话'}</Text>
                  {t.needsHuman && (
                    <View className='msg-item-flag'>
                      <Text className='msg-item-flag-text'>待 DED 回复</Text>
                    </View>
                  )}
                </View>
              </View>

              {t.unread > 0 && (
                <View className='msg-unread'>
                  <Text className='msg-unread-text'>{t.unread > 99 ? '99+' : t.unread}</Text>
                </View>
              )}
            </View>
          ))}
        </View>
      )}
    </View>
  )
}
