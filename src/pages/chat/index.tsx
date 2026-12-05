import { useState, useCallback, useRef } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text, Input, ScrollView } from '@tarojs/components'
import MessageBubble from '../../components/MessageBubble/index'
import AsyncState from '../../components/AsyncState/index'
import { useFontScaleClass } from '../../utils/font-scale'
import { callCloud, handleCloudError } from '../../utils/cloud'
import { setTotalPoints } from '../../store'
import { POINTS } from '../../utils/constants'
import './index.scss'

/** 消息项 */
interface ChatMessage {
  id: string
  fromRole: 'patient' | 'doctor' | 'terminal' | 'agent'
  content: string
  costPoints: number
  createdAt: number
}

/** 结算状态 */
type SettlementStatus = 'none' | 'awaiting_patient' | 'settled' | 'declined'

/** 每 5 条显示一次时间分隔 */
const TIME_SEPARATOR_INTERVAL = 5

export default function ChatPage() {
  const fontScaleClass = useFontScaleClass()

  /**
   * 路由参数用惰性初始化读取
   *
   * 不能用 useEffect + setState：useDidShow 首次触发时 state 还是空串，
   * 会导致消息永远加载不出来（真实竞态缺陷）。
   *
   * threadId 可写：只带 doctorId 进入时是「发起新咨询」，
   * 首次发送成功后服务端返回真实 threadId，要回写进去，
   * 否则后续 getMessages / 结算确认都拿不到会话标识。
   */
  const [threadId, setThreadId] = useState(() => {
    const params = (Taro.getCurrentInstance() as any)?.router?.params || {}
    return params.threadId || ''
  })
  const [doctorId] = useState(() => {
    const params = (Taro.getCurrentInstance() as any)?.router?.params || {}
    return params.doctorId || ''
  })
  const [doctorName, setDoctorName] = useState(() => {
    const params = (Taro.getCurrentInstance() as any)?.router?.params || {}
    return params.doctorName ? decodeURIComponent(params.doctorName) : 'DED'
  })
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [balance, setBalance] = useState(0)
  const [settlementStatus, setSettlementStatus] = useState<SettlementStatus>('none')
  const [pendingAmount, setPendingAmount] = useState(0)

  /** 发送一条消息需要的积分（与服务端 POINTS.MESSAGE 一致） */
  const costPoints = POINTS.MESSAGE

  /** 需要滚动到的消息 id（发送后触发一次） */
  const scrollToId = useRef<string>('')

  /**
   * 加载消息
   *
   * 两种进入方式：
   *   - 带 threadId：从已有会话进入，拉历史消息
   *   - 只带 doctorId：新发起咨询，没有历史，直接进空态
   */
  const loadMessages = useCallback(async () => {
    if (!threadId) {
      // 新会话：没有历史消息，直接进输入态
      setLoading(false)
      setMessages([])
      return
    }
    setLoading(true)
    setError(null)

    try {
      const res = (await callCloud('patient', {
        action: 'getMessages',
        payload: { threadId },
      })) as {
        ok: boolean
        message?: string
        data?: {
          doctorName: string
          messages: ChatMessage[]
          settlementStatus?: SettlementStatus
          pendingAmount?: number
        }
      }

      if (!res || !res.ok) {
        setError(res?.message || '加载失败')
        handleCloudError(new Error(res?.message || '加载失败'), '加载消息失败')
        return
      }

      setMessages(res.data?.messages || [])
      if (res.data?.doctorName) setDoctorName(res.data.doctorName)
      if (res.data?.settlementStatus) setSettlementStatus(res.data.settlementStatus)
      setPendingAmount(res.data?.pendingAmount || 0)
    } catch (err) {
      setError('加载失败，请检查网络')
      handleCloudError(err, '加载消息失败')
    } finally {
      setLoading(false)
    }
  }, [threadId])

  useDidShow(() => {
    loadMessages()
  })

  /** 确认结算：服务费从余额扣除并划给医生 */
  const handleConfirmSettlement = useCallback(async () => {
    if (sending) return

    const confirmed = await Taro.showModal({
      title: '确认结算',
      content: `本次护理服务费 ${pendingAmount} 积分将从你的余额扣除并划入服务方账户。确认已完成本次咨询？`,
      confirmText: '确认划转',
      confirmColor: '#0A5C44',
    }).catch(() => ({ confirm: false }))
    if (!confirmed.confirm) return

    setSending(true)
    try {
      const res = (await callCloud('patient', {
        action: 'confirmSettlement',
        payload: { threadId },
      })) as { ok: boolean; message?: string; data?: { amount: number; balance: number } }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '结算失败'), '结算失败')
        return
      }

      setSettlementStatus('settled')
      setPendingAmount(0)
      if (typeof res.data?.balance === 'number') {
        setBalance(res.data.balance)
        setTotalPoints(res.data.balance)
      }
      Taro.showToast({
        title: `已支付 ${res.data?.amount || pendingAmount} 积分`,
        icon: 'success',
        duration: 2000,
      })
    } catch (err) {
      handleCloudError(err, '结算失败')
    } finally {
      setSending(false)
    }
  }, [sending, threadId, pendingAmount])

  /** 暂不结算：保留待结算金额，医生可继续回复 */
  const handleDeclineSettlement = useCallback(async () => {
    if (sending) return

    const confirmed = await Taro.showModal({
      title: '暂不结算',
      content: '本次服务费将保留，你可以继续与医生沟通。确定暂不结算？',
      confirmText: '暂不结算',
      confirmColor: '#0A5C44',
    }).catch(() => ({ confirm: false }))
    if (!confirmed.confirm) return

    setSending(true)
    try {
      const res = (await callCloud('patient', {
        action: 'declineSettlement',
        payload: { threadId },
      })) as { ok: boolean; message?: string }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '操作失败'), '操作失败')
        return
      }

      setSettlementStatus('declined')
      Taro.showToast({ title: '已标记为暂不结算', icon: 'none', duration: 1800 })
    } catch (err) {
      handleCloudError(err, '操作失败')
    } finally {
      setSending(false)
    }
  }, [sending, threadId])

  /** 发送消息 */
  const handleSend = useCallback(async () => {
    const content = input.trim()
    if (!content || sending) return
    setSending(true)

    try {
      const res = (await callCloud('patient', {
        action: 'sendMessage',
        payload: { doctorId, content },
      })) as {
        ok: boolean
        message?: string
        code?: string
        data?: {
          threadId: string
          costPoints: number
          balance: number
          agentReply?: string | null
        }
      }

      if (!res || !res.ok) {
        const msg = res?.message || '发送失败'
        // 优先按 errorCode 判断（服务端 err.code），字符串匹配仅作旧版兜底
        if (res?.code === 'INSUFFICIENT_POINTS' || msg.includes('积分不足')) {
          Taro.showToast({ title: '积分不足，每日打卡可积累', icon: 'none', duration: 2500 })
        } else {
          handleCloudError(new Error(msg), '发送失败')
        }
        return
      }

      // 本地先插入，秒回体验；服务端数据随后由 loadMessages 校准
      const now = Date.now()
      const localId = `local_${now}`

      // 新会话：把服务端返回的 threadId 回写，后续结算 / 历史消息才有会话标识
      const newThreadId = res.data?.threadId
      if (newThreadId && newThreadId !== threadId) {
        setThreadId(newThreadId)
      }

      setMessages((prev) => [
        ...prev,
        {
          id: localId,
          fromRole: 'patient',
          content,
          costPoints: res.data?.costPoints || costPoints,
          createdAt: now,
        },
      ])
      setInput('')

      // Agent 自动回复：立即插入，避免患者要等刷新才看到回应
      const agentReply = res.data?.agentReply
      if (agentReply) {
        setMessages((prev) => [
          ...prev,
          {
            id: `agent_${now}`,
            fromRole: 'agent',
            content: agentReply,
            costPoints: 0,
            createdAt: now + 1,
          },
        ])
        // 滚到最后一条消息（Agent 回复），而不是患者刚发的那条
        scrollToId.current = `agent_${now}`
      } else {
        scrollToId.current = localId
      }

      const newBalance = res.data?.balance
      if (typeof newBalance === 'number') {
        setBalance(newBalance)
        setTotalPoints(newBalance)
      }
    } catch (err) {
      handleCloudError(err, '发送失败')
    } finally {
      setSending(false)
    }
  }, [input, sending, doctorId, costPoints, threadId])

  /** 消息列表：每 5 条插一条时间分隔 */
  const renderMessages = () => {
    const out: React.ReactNode[] = []
    messages.forEach((m, i) => {
      const showTime = i % TIME_SEPARATOR_INTERVAL === 0
      out.push(
        <MessageBubble
          key={m.id}
          anchorId={`msg-${m.id}`}
          role={m.fromRole}
          text={m.content}
          time={m.createdAt}
          showTime={showTime}
          costPoints={m.fromRole === 'patient' ? m.costPoints : 0}
        />,
      )
    })
    return out
  }

  const canSend = input.trim().length > 0 && !sending

  /** 是否显示待确认结算卡片 */
  const showSettlement =
    settlementStatus === 'awaiting_patient' && pendingAmount > 0

  return (
    <View className={`chat ${fontScaleClass}`}>
      {/* 顶部：对方信息 */}
      <View className='chat-head'>
        <View className='chat-head-avatar'>
          <Text className='chat-head-avatar-text'>{doctorName.slice(0, 1)}</Text>
        </View>
        <View className='chat-head-info'>
          <Text className='chat-head-name'>{doctorName}</Text>
          <Text className='chat-head-sub'>
            {settlementStatus === 'settled' ? '咨询已结算' : '干眼护理咨询'}
          </Text>
        </View>
      </View>

      {/* 消息区 */}
      {loading ? (
        <AsyncState loading rows={5} />
      ) : error ? (
        <AsyncState error={error} onRetry={loadMessages} />
      ) : messages.length === 0 ? (
        <AsyncState
          emptyText={threadId ? '还没有消息' : '开始你的咨询'}
          emptyHint={
            threadId
              ? '描述你的症状感受，DED 会给出护理建议'
              : '描述你的症状感受、想问的问题，发送后眼科专家会收到'
          }
        />
      ) : (
        <ScrollView
          className='chat-scroll'
          scrollY
          scrollIntoView={scrollToId.current}
          scrollWithAnimation
        >
          <View className='chat-messages'>
            {/* 结算确认卡片 */}
            {showSettlement && (
              <View className='chat-settle'>
                <View className='chat-settle-head'>
                  <Text className='chat-settle-title'>待结算服务费</Text>
                  <Text className='chat-settle-amount'>{pendingAmount} 分</Text>
                </View>
                <Text className='chat-settle-desc'>
                  医生已给出护理指导。确认后本次服务费从你的余额扣除并划入服务方账户。
                </Text>
                <View className='chat-settle-actions'>
                  <View
                    className='chat-settle-btn chat-settle-btn--ghost'
                    onClick={handleDeclineSettlement}
                  >
                    <Text className='chat-settle-btn-text chat-settle-btn-text--ghost'>
                      暂不结算
                    </Text>
                  </View>
                  <View
                    className='chat-settle-btn chat-settle-btn--primary'
                    onClick={handleConfirmSettlement}
                  >
                    <Text className='chat-settle-btn-text'>确认支付</Text>
                  </View>
                </View>
              </View>
            )}

            {renderMessages()}
          </View>

          {/* 免责声明：咨询内容不构成诊疗建议（合规要求） */}
          <View className='chat-disclaimer'>
            <Text className='chat-disclaimer-text'>
              咨询内容不构成诊疗建议。如有紧急症状请及时就医。
            </Text>
          </View>
        </ScrollView>
      )}

      {/* 底部输入区 */}
      {!loading && !error && (
        <View className='chat-input-bar'>
          {/* 积分提示行 */}
          <View className='chat-cost-bar'>
            <Text className='chat-cost-text'>
              {showSettlement
                ? `待结算 ${pendingAmount} 积分，确认后从余额扣除`
                : `本次发送消耗 ${costPoints} 积分${balance > 0 ? `，余额 ${balance}` : ''}`}
            </Text>
          </View>

          <View className='chat-input-row'>
            <View className='chat-input-plus'>
              <Text className='chat-input-plus-text'>+</Text>
            </View>

            <Input
              className='chat-input'
              value={input}
              maxlength={500}
              placeholder={messages.length === 0 ? '描述你的症状感受...' : '继续对话'}
              placeholderClass='chat-input-placeholder'
              confirmType='send'
              onInput={(e) => setInput((e.detail.value as string).slice(0, 500))}
              onConfirm={handleSend}
            />

            <View
              className={`chat-send ${canSend ? 'chat-send--active' : ''}`}
              onClick={canSend ? handleSend : undefined}
            >
              <Text className='chat-send-text'>发送</Text>
            </View>
          </View>
        </View>
      )}
    </View>
  )
}
