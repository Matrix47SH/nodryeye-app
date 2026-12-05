import { useState, useCallback, useRef } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text, Input, ScrollView } from '@tarojs/components'
import MessageBubble from '../../../components/MessageBubble/index'
import AsyncState from '../../../components/AsyncState/index'
import { useFontScaleClass } from '../../../utils/font-scale'
import { callDoctor } from '../../utils/auth'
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

/** DED 回复的服务费（与服务端 POINTS.MESSAGE_REPLY 一致） */
const REPLY_COST = 5

export default function DoctorChatPage() {
  const fontScaleClass = useFontScaleClass()

  /**
   * 路由参数用惰性初始化读取
   *
   * 不能用 useEffect + setState：useDidShow 首次触发时 state 还是空串，
   * 会导致消息永远加载不出来（真实竞态缺陷）。
   * Taro 在首次 render 前已注入 router.params，惰性初始化可直接取到。
   */
  const [threadId] = useState(() => {
    const params = (Taro.getCurrentInstance() as any)?.router?.params || {}
    return params.threadId || ''
  })
  const [userCode, setUserCode] = useState(() => {
    const params = (Taro.getCurrentInstance() as any)?.router?.params || {}
    return params.userCode ? decodeURIComponent(params.userCode) : ''
  })
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [resolved, setResolved] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [patientBalance, setPatientBalance] = useState<number | null>(null)
  const [pendingAmount, setPendingAmount] = useState(0)
  const [settlementStatus, setSettlementStatus] = useState<SettlementStatus>('none')

  const scrollToId = useRef<string>('')

  /** 加载消息 */
  const loadMessages = useCallback(async () => {
    if (!threadId) return
    setLoading(true)
    setError(null)

    try {
      const res = await callDoctor('getMessages', { threadId })
      if (!res || !res.ok) {
        setError(res?.message || '加载失败')
        return
      }
      setMessages(res.data?.messages || [])
      setResolved(res.data?.resolved === true)
      if (res.data?.userCode) setUserCode(res.data.userCode)
      setPendingAmount(res.data?.pendingAmount || 0)
      setSettlementStatus(res.data?.settlementStatus || 'none')
    } catch (err) {
      setError('加载失败，请检查网络')
    } finally {
      setLoading(false)
    }
  }, [threadId])

  useDidShow(() => {
    loadMessages()
  })

  /** 发送回复（产生待结算服务费） */
  const handleSend = useCallback(async () => {
    const content = input.trim()
    if (!content || sending) return
    setSending(true)

    try {
      const res = await callDoctor('replyMessage', { threadId, content })
      if (!res || !res.ok) {
        const msg = res?.message || '发送失败'
        if (msg.includes('积分不足')) {
          Taro.showToast({
            title: '患者积分不足，无法回复',
            icon: 'none',
            duration: 2500,
          })
        } else {
          Taro.showToast({ title: msg, icon: 'none', duration: 2000 })
        }
        return
      }

      const now = Date.now()
      const localId = `local_${now}`
      setMessages((prev) => [
        ...prev,
        {
          id: localId,
          fromRole: 'doctor',
          content,
          costPoints: res.data?.costPoints || REPLY_COST,
          createdAt: now,
        },
      ])
      setInput('')
      if (typeof res.data?.patientBalance === 'number') {
        setPatientBalance(res.data.patientBalance)
      }
      if (typeof res.data?.pendingAmount === 'number') {
        setPendingAmount(res.data.pendingAmount)
      }
      scrollToId.current = localId
    } catch (err) {
      Taro.showToast({ title: '网络异常', icon: 'none' })
    } finally {
      setSending(false)
    }
  }, [input, sending, threadId])

  /** 提交结算 → 等患者确认 */
  const handleRequestSettlement = useCallback(async () => {
    if (sending) return

    const confirmed = await Taro.showModal({
      title: '提交结算',
      content: `本次服务费 ${pendingAmount} 积分将提交给患者确认。患者确认后从其余额扣除并划入您的账户。`,
      confirmText: '提交结算',
      confirmColor: '#0A5C44',
    }).catch(() => ({ confirm: false }))
    if (!confirmed.confirm) return

    setSending(true)
    try {
      const res = await callDoctor('requestSettlement', { threadId })
      if (!res || !res.ok) {
        Taro.showToast({ title: res?.message || '操作失败', icon: 'none', duration: 2500 })
        return
      }
      setSettlementStatus('awaiting_patient')
      Taro.showToast({ title: '已提交，等待患者确认', icon: 'success', duration: 2000 })
      loadMessages()
    } catch (err) {
      Taro.showToast({ title: '网络异常', icon: 'none' })
    } finally {
      setSending(false)
    }
  }, [sending, threadId, pendingAmount, loadMessages])

  /** 消息列表（医生视角：自己右、对方左） */
  const renderMessages = () => {
    const out: React.ReactNode[] = []
    messages.forEach((m, i) => {
      const showTime = i % TIME_SEPARATOR_INTERVAL === 0
      const isMine = m.fromRole === 'doctor'
      out.push(
        <MessageBubble
          key={m.id}
          anchorId={`msg-${m.id}`}
          role={m.fromRole}
          align={isMine ? 'right' : 'left'}
          tone={isMine ? 'brand' : 'neutral'}
          text={m.content}
          time={m.createdAt}
          showTime={showTime}
          costPoints={isMine ? m.costPoints : 0}
        />,
      )
    })
    return out
  }

  const canSend = input.trim().length > 0 && !sending && !resolved

  /** 是否可提交结算 */
  const canRequestSettlement = pendingAmount > 0 && !resolved && settlementStatus !== 'awaiting_patient'

  /** 结算状态文案 */
  const settlementLabel = () => {
    if (resolved) return '咨询已结算'
    if (settlementStatus === 'awaiting_patient') return '待患者确认结算'
    if (settlementStatus === 'declined') return '患者暂未结算'
    return '咨询进行中'
  }

  return (
    <View className={`dc ${fontScaleClass}`}>
      {/* 顶部 */}
      <View className='dc-head'>
        <View className='dc-head-avatar'>
          <Text className='dc-head-avatar-text'>{userCode.slice(0, 1) || '患'}</Text>
        </View>
        <View className='dc-head-info'>
          <Text className='dc-head-name'>{userCode || '患者'}</Text>
          <Text className='dc-head-sub'>{settlementLabel()}</Text>
        </View>
        {canRequestSettlement && (
          <View className='dc-resolve' onClick={handleRequestSettlement}>
            <Text className='dc-resolve-text'>提交结算</Text>
          </View>
        )}
        {settlementStatus === 'awaiting_patient' && (
          <View className='dc-resolve dc-resolve--pending'>
            <Text className='dc-resolve-text'>待确认</Text>
          </View>
        )}
      </View>

      {loading ? (
        <AsyncState loading rows={5} />
      ) : error ? (
        <AsyncState error={error} onRetry={loadMessages} />
      ) : messages.length === 0 ? (
        <AsyncState
          emptyText='还没有消息'
          emptyHint='患者发起咨询后会显示在这里'
        />
      ) : (
        <ScrollView
          className='dc-scroll'
          scrollY
          scrollIntoView={scrollToId.current}
          scrollWithAnimation
        >
          <View className='dc-messages'>{renderMessages()}</View>
        </ScrollView>
      )}

      {/* 底部输入区 */}
      {!loading && !error && !resolved && (
        <View className='dc-input-bar'>
          <View className='dc-cost-bar'>
            <Text className='dc-cost-text'>
              {pendingAmount > 0
                ? `待结算 ${pendingAmount} 积分（每次回复 ${REPLY_COST} 分）`
                : `本次回复服务费 ${REPLY_COST} 积分`}
              {patientBalance !== null ? `，患者余额 ${patientBalance}` : ''}
            </Text>
          </View>

          <View className='dc-input-row'>
            <Input
              className='dc-input'
              value={input}
              maxlength={500}
              placeholder='输入护理指导...'
              placeholderClass='dc-input-placeholder'
              confirmType='send'
              onInput={(e) => setInput((e.detail.value as string).slice(0, 500))}
              onConfirm={handleSend}
            />

            <View
              className={`dc-send ${canSend ? 'dc-send--active' : ''}`}
              onClick={canSend ? handleSend : undefined}
            >
              <Text className='dc-send-text'>回复</Text>
            </View>
          </View>

          <Text className='dc-disclaimer'>
            回复内容仅提供干眼护理指导，不构成诊疗建议
          </Text>
        </View>
      )}
    </View>
  )
}
