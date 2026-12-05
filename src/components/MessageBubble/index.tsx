import { View, Text } from '@tarojs/components'
import './index.scss'

/** 消息来源角色 */
export type MessageRole = 'patient' | 'doctor' | 'terminal' | 'agent'

/**
 * 气泡配色
 *
 * - accent  患者端「我」的发言（品牌橙）
 * - brand   医生端「我」的发言（品牌绿）
 * - neutral 对方发言（中性灰）
 * - agent   星球助手（居中浅灰）
 */
export type MessageTone = 'accent' | 'brand' | 'neutral' | 'agent'

/** 对齐方向 */
export type MessageAlign = 'left' | 'right' | 'center'

interface Props {
  /** 发送方 */
  role: MessageRole
  /** 消息内容 */
  text: string
  /** 时间戳（毫秒） */
  time?: number
  /** 是否展示时间分隔 */
  showTime?: boolean
  /** 消耗积分（显示在气泡右下角） */
  costPoints?: number
  /** 锚点 id（供 ScrollView scroll-into-view 使用） */
  anchorId?: string
  /**
   * 对齐方向
   *
   * 不传时按 role 推导：患者右 / 医生左 / 助手居中。
   * 医生端需要镜像视角（自己右、对方左），用这个字段表达，
   * 避免把 role 伪装成别的角色。
   */
  align?: MessageAlign
  /**
   * 气泡配色
   *
   * 不传时按 role 推导：患者 accent / 医生 neutral / 助手 agent。
   */
  tone?: MessageTone
}

/** 角色展示名 */
const ROLE_LABELS: Record<MessageRole, string> = {
  patient: '',
  doctor: 'DED',
  terminal: '终端',
  agent: '星球助手',
}

/** role → 默认对齐方向 */
const DEFAULT_ALIGN: Record<MessageRole, MessageAlign> = {
  patient: 'right',
  doctor: 'left',
  terminal: 'left',
  agent: 'center',
}

/** role → 默认配色 */
const DEFAULT_TONE: Record<MessageRole, MessageTone> = {
  patient: 'accent',
  doctor: 'neutral',
  terminal: 'neutral',
  agent: 'agent',
}

/** 格式化时间 HH:mm */
function formatTime(ts: number): string {
  const d = new Date(ts)
  const h = String(d.getHours()).padStart(2, '0')
  const m = String(d.getMinutes()).padStart(2, '0')
  return `${h}:${m}`
}

/**
 * 消息气泡（患者端与医生端共用）
 *
 * 位置（align）与配色（tone）解耦：
 * 患者端 患者 accent+right / 医生 neutral+left
 * 医生端 医生 brand+right / 患者 neutral+left（镜像视角）
 */
export default function MessageBubble({
  role,
  text,
  time,
  showTime = true,
  costPoints,
  anchorId,
  align,
  tone,
}: Props) {
  const side = align || DEFAULT_ALIGN[role]
  const color = tone || DEFAULT_TONE[role]

  return (
    <View className={`mb mb--${side}`} id={anchorId}>
      {showTime && time && (
        <View className='mb-time'>
          <Text className='mb-time-text'>{formatTime(time)}</Text>
        </View>
      )}

      <View className={`mb-row mb-row--${side}`}>
        {role === 'agent' && (
          <View className='mb-agent-badge'>
            <Text className='mb-agent-badge-text'>{ROLE_LABELS.agent}</Text>
          </View>
        )}

        <View className={`mb-bubble mb-bubble--${side} mb-bubble--${color}`}>
          <Text className='mb-text'>{text}</Text>
          {costPoints ? <Text className='mb-cost'>-{costPoints} 分</Text> : null}
        </View>
      </View>
    </View>
  )
}
