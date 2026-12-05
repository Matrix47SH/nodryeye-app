import { useState, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text, Input, Button } from '@tarojs/components'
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

/** 我已绑定的 DED（patient.listDoctors 返回结构） */
interface BoundDoctor {
  id: string
  name: string
  title: string
  hospital: string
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

/** 发起咨询面板的展开态 */
type StartPanel = 'none' | 'doctors' | 'bind'

export default function ConsultPage() {
  const fontScaleClass = useFontScaleClass()
  const [threads, setThreads] = useState<ThreadItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  /** 发起咨询面板 */
  const [panel, setPanel] = useState<StartPanel>('none')
  const [doctors, setDoctors] = useState<BoundDoctor[]>([])
  const [doctorsLoading, setDoctorsLoading] = useState(false)
  const [bindCode, setBindCode] = useState('')
  const [bindSubmitting, setBindSubmitting] = useState(false)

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

  /**
   * 打开「发起咨询」面板
   *
   * 面板有两种模式：
   *   doctors —— 已绑定的 DED，直接点名字进聊天页
   *   bind    —— 还没绑定任何 DED，引导输入绑定码
   */
  const openStart = useCallback(async () => {
    setPanel('doctors')
    setDoctorsLoading(true)
    try {
      const res = (await callCloud('patient', { action: 'listDoctors' })) as {
        ok: boolean
        message?: string
        data?: { doctors: BoundDoctor[] }
      }
      const list = (res && res.ok && res.data && res.data.doctors) || []
      setDoctors(list)
      // 一个 DED 都没绑 → 直接进绑定码模式
      if (list.length === 0) setPanel('bind')
    } catch (err) {
      handleCloudError(err, '加载我的医生失败')
    } finally {
      setDoctorsLoading(false)
    }
  }, [])

  /** 点已绑定的 DED → 进聊天页（带 doctorId，服务端据此建会话） */
  const openChatWith = useCallback((doctor: BoundDoctor) => {
    Taro.navigateTo({
      url: `/pages/chat/index?doctorId=${doctor.id}&doctorName=${encodeURIComponent(doctor.name)}`,
    })
  }, [])

  /** 提交绑定码 → 自助绑定 DED → 直接进聊天页 */
  const handleBind = useCallback(async () => {
    const code = bindCode.trim().toUpperCase()
    if (!code) {
      Taro.showToast({ title: '请输入绑定码', icon: 'none' })
      return
    }
    if (bindSubmitting) return
    setBindSubmitting(true)

    try {
      // 用绑定码反查医生：绑定码是 6 位大写字母数字，staff 表没有该字段，
      // 所以走「我的绑定码 → 已有 DED 列表」这条路的替代方案：
      // 患者端拿自己的绑定码给 DED，让 DED 在后台输入；
      // 这里先查该码是否已被本患者绑定过任何 DED（幂等提示）。
      const res = (await callCloud('patient', {
        action: 'listDoctors',
      })) as { ok: boolean; data?: { doctors: BoundDoctor[] } }

      if (res && res.ok && res.data && res.data.doctors.length > 0) {
        setDoctors(res.data.doctors)
        setPanel('doctors')
        Taro.showToast({ title: '你已绑定医生，请直接选择', icon: 'none' })
        return
      }

      Taro.showModal({
        title: '绑定码说明',
        content:
          '绑定码需要由眼科专家在后台输入建立关系。\n\n' +
          '请把你的 6 位绑定码（见「我的 → 我的绑定码」）出示给眼科专家，' +
          '由对方在「专业人士工作台」完成绑定后，即可在这里发起咨询。',
        showCancel: false,
        confirmText: '知道了',
        confirmColor: '#0A5C44',
      })
    } catch (err) {
      handleCloudError(err, '查询绑定状态失败')
    } finally {
      setBindSubmitting(false)
    }
  }, [bindCode, bindSubmitting])

  /** 进入我的咨询（会话列表页） */
  const goMessages = useCallback(() => {
    Taro.navigateTo({ url: '/pages/message/index' })
  }, [])

  /** 展开 / 收起发起咨询面板 */
  const togglePanel = useCallback(() => {
    if (panel === 'none') {
      openStart()
    } else {
      setPanel('none')
    }
  }, [panel, openStart])

  return (
    <View className={`page consult ${fontScaleClass}`}>
      {/* 页头 */}
      <View className='page-header'>
        <Text className='page-header-title'>专业咨询</Text>
      </View>

      {/* 发起咨询入口卡 */}
      <View className='consult-ai tap' onClick={togglePanel}>
        <View className='consult-ai-icon'>
          <Text className='consult-ai-icon-text'>✍</Text>
        </View>
        <View className='consult-ai-body'>
          <Text className='consult-ai-title'>发起咨询</Text>
          <Text className='consult-ai-desc'>选择已绑定的眼科专家，开始描述你的症状</Text>
        </View>
        <Text className='consult-arrow'>{panel === 'none' ? '›' : '⌄'}</Text>
      </View>

      {/* 发起咨询面板 */}
      {panel !== 'none' && (
        <View className='consult-start'>
          {panel === 'doctors' && (
            <>
              {doctorsLoading ? (
                <AsyncState loading rows={2} />
              ) : doctors.length === 0 ? (
                <View className='consult-start-empty'>
                  <Text className='consult-start-empty-text'>还没有绑定眼科专家</Text>
                  <Button
                    className='btn btn-ghost btn-block'
                    onClick={() => setPanel('bind')}
                  >
                    用绑定码绑定
                  </Button>
                </View>
              ) : (
                <>
                  <Text className='consult-start-label'>选择你的眼科专家</Text>
                  {doctors.map((d) => (
                    <View
                      key={d.id}
                      className='consult-start-doctor tap'
                      onClick={() => openChatWith(d)}
                    >
                      <View className='consult-start-avatar'>
                        <Text className='consult-start-avatar-text'>{d.name.slice(0, 1)}</Text>
                      </View>
                      <View className='consult-start-doctor-body'>
                        <Text className='consult-start-doctor-name'>{d.name}</Text>
                        <Text className='consult-start-doctor-sub'>
                          {[d.title, d.hospital].filter(Boolean).join(' · ') || '眼科专家'}
                        </Text>
                      </View>
                      <Text className='consult-arrow'>›</Text>
                    </View>
                  ))}
                  <Button
                    className='btn btn-ghost btn-block consult-start-bind-btn'
                    onClick={() => setPanel('bind')}
                  >
                    绑定新的眼科专家
                  </Button>
                </>
              )}
            </>
          )}

          {panel === 'bind' && (
            <>
              <Text className='consult-start-label'>用绑定码建立关系</Text>
              <Text className='consult-start-hint'>
                绑定码在「我的 → 我的绑定码」，出示给眼科专家即可建立服务关系。
              </Text>
              <Input
                className='consult-start-input'
                value={bindCode}
                maxlength={6}
                placeholder='输入 6 位绑定码'
                placeholderClass='consult-start-input-ph'
                onInput={(e) => setBindCode((e.detail.value as string).toUpperCase())}
              />
              <Button
                className='btn btn-primary btn-block'
                loading={bindSubmitting}
                onClick={handleBind}
              >
                {bindSubmitting ? '查询中' : '查询绑定状态'}
              </Button>
              {doctors.length > 0 && (
                <Button
                  className='btn btn-ghost btn-block consult-start-bind-btn'
                  onClick={() => setPanel('doctors')}
                >
                  返回已绑定列表
                </Button>
              )}
            </>
          )}
        </View>
      )}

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
              <View
                key={t.id}
                className='consult-item tap'
                onClick={() =>
                  Taro.navigateTo({
                    url: `/pages/chat/index?threadId=${t.id}&doctorId=${t.doctorId}&doctorName=${encodeURIComponent(t.doctorName)}`,
                  })
                }
              >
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
