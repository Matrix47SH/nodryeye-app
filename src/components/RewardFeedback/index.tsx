import { View, Text } from '@tarojs/components'
import './index.scss'

interface Props {
  /** 本次获得积分 */
  earned: number
  /** 连续打卡天数 */
  streak: number
  /** 触发的动效 key，每次变化会重新播放 */
  trigger: number
  /** 严重度 0-10，决定对勾颜色 */
  severity?: number
  /** 本次是否刚好达成里程碑（达成的那个里程碑天数） */
  milestoneDays?: number
}

/**
 * 打卡完成反馈
 *
 * 四个动效叠加：
 *   1. 对勾描边生长（stroke-dasharray）
 *   2. 圆圈 scale 回弹
 *   3. 积分数字向上飞入淡出
 *   4. 连续天数徽章落下
 *
 * 文案取向（内在驱动，不是外部激励）：
 *   主体是「你今天为眼睛做了什么」，积分退居次要位置。
 *   连续天数达到里程碑时额外给一句「你做到了 X 天」——
 *   这是用户自己能完全掌控的事，不依赖他人比较。
 */
export default function RewardFeedback({
  earned,
  streak,
  trigger,
  severity = 3,
  milestoneDays = 0,
}: Props) {
  const color =
    severity >= 8 ? '#B85C5C' : severity >= 5 ? '#D88B6B' : severity >= 3 ? '#E5C77B' : '#C9D9A1'

  /** 里程碑达成文案（只在刚好达成时给） */
  const milestoneText = (() => {
    if (!milestoneDays) return ''
    if (milestoneDays >= 100) return '100 天，你没有间断过'
    if (milestoneDays >= 30) return '一个月了，这是实打实的坚持'
    if (milestoneDays >= 14) return '两周连续记录，做到了'
    if (milestoneDays >= 7) return '连续一周，很稳'
    if (milestoneDays >= 3) return '连续 3 天，习惯开始形成'
    return '第一次记录，开始了'
  })()

  return (
    <View className='rwd' key={trigger}>
      {/* 对勾圆圈 */}
      <View className='rwd-mark motion-pop'>
        <View className='rwd-circle' style={{ borderColor: color }}>
          <View className='rwd-tick motion-tick' style={{ borderColor: color }} />
        </View>
      </View>

      {/* 主反馈：记录本身（内在驱动的主体） */}
      <View className='rwd-main'>
        <Text className='rwd-main-title'>今天记下了</Text>
        <Text className='rwd-main-desc'>每一次记录，都是眼睛变好的证据</Text>
      </View>

      {/* 里程碑达成 */}
      {milestoneText && (
        <View className='rwd-milestone motion-badge'>
          <Text className='rwd-milestone-text'>{milestoneText}</Text>
        </View>
      )}

      {/* 积分飞入 */}
      {earned > 0 && (
        <View className='rwd-points'>
          <Text className='rwd-points-num' style={{ color }}>
            +{earned}
          </Text>
          <Text className='rwd-points-label'>积分</Text>
        </View>
      )}

      {/* 连续天数徽章 */}
      {streak >= 2 && (
        <View className='rwd-streak motion-badge'>
          <Text className='rwd-streak-num'>{streak}</Text>
          <Text className='rwd-streak-label'>连续天数</Text>
        </View>
      )}
    </View>
  )
}
