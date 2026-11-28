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
}

/**
 * 打卡完成反馈
 *
 * 三个动效叠加：
 *   1. 对勾描边生长（stroke-dasharray）
 *   2. 圆圈 scale 回弹
 *   3. 积分数字向上飞入淡出
 *   4. 连续天数徽章落下
 */
export default function RewardFeedback({ earned, streak, trigger, severity = 3 }: Props) {
  const color =
    severity >= 8 ? '#B85C5C' : severity >= 5 ? '#D88B6B' : severity >= 3 ? '#E5C77B' : '#C9D9A1'

  return (
    <View className='rwd' key={trigger}>
      {/* 对勾圆圈 */}
      <View className='rwd-mark motion-pop'>
        <View className='rwd-circle' style={{ borderColor: color }}>
          <View className='rwd-tick motion-tick' style={{ borderColor: color }} />
        </View>
      </View>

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
