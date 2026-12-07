import { useState, useEffect } from 'react'
import Taro from '@tarojs/taro'
import { View, Text, Canvas } from '@tarojs/components'
import { callCloud } from '../../utils/cloud'
import type { ShieldStatus, DeployedWeapon } from '../../utils/types'
import { animateShieldRing, shieldStateText, shieldCenterText, shieldAdvice } from '../../utils/shield-ring'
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
  /** 今日武器部署清单（submitRecord 返回的 deployed） */
  deployed?: DeployedWeapon[]
}

/**
 * 打卡完成反馈
 *
 * 动效叠加：
 *   1. 对勾描边生长（stroke-dasharray）
 *   2. 圆圈 scale 回弹
 *   3. 积分数字向上飞入淡出
 *   4. 连续天数徽章落下
 *   5. 星球护盾注入（段渐长 + 护盾值跳动，星球防护 P2）
 *
 * 文案取向（内在驱动，不是外部激励）：
 *   主体是「你今天为眼睛做了什么」，积分退居次要位置。
 *   连续天数达到里程碑时额外给一句「你做到了 X 天」——
 *   这是用户自己能完全掌控的事，不依赖他人比较。
 *
 * 护盾数据自取（getProgress）：护盾口径与「我的进步」/首页护盾环完全同源，
 * 三个打卡页不用各自再拉一次。
 */
export default function RewardFeedback({
  earned,
  streak,
  trigger,
  severity = 3,
  milestoneDays = 0,
  deployed = [],
}: Props) {
  const [shield, setShield] = useState<ShieldStatus | null>(null)
  const [expanded, setExpanded] = useState(-1)

  /** 结算后拉一次护盾状态（异步，不阻塞主反馈） */
  useEffect(() => {
    let cancelled = false
    setShield(null)
    callCloud('patient', { action: 'getProgress' })
      .then((res: any) => {
        if (cancelled) return
        if (res && res.ok && res.data && res.data.shield) setShield(res.data.shield)
      })
      .catch(() => {
        // 护盾拉不到不影响结算反馈主功能
      })
    return () => {
      cancelled = true
    }
  }, [trigger])

  /** 护盾就绪 → 播放「注入」动效（段渐长 + 护盾值跳动） */
  useEffect(() => {
    if (!shield) return
    Taro.createSelectorQuery()
      .select('#rwd-shield-ring')
      .fields({ node: true, size: true })
      .exec((res: any[]) => {
        const field = res && res[0]
        if (!field || !field.node) return
        animateShieldRing(
          field.node,
          field.width,
          field.height,
          Taro.getSystemInfoSync().pixelRatio || 2,
          shield.segments,
          {
            value: shield.value,
            label: shieldCenterText(shield.state),
            state: shield.state,
          },
          800
        )
      })
  }, [shield])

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

      {/* 星球护盾注入（游戏化结算） */}
      {shield && (
        <View className='rwd-shield'>
          <View className='rwd-shield-ring-wrap'>
            <Canvas type='2d' id='rwd-shield-ring' className='rwd-shield-ring' />
          </View>
          <Text className='rwd-shield-state'>{shieldStateText(shield.state, shield.delta)}</Text>
          <Text className='rwd-shield-advice'>{shieldAdvice(shield.state)}</Text>
        </View>
      )}

      {/* 今日武器部署清单 */}
      {deployed.length > 0 && (
        <View className='rwd-weapons'>
          <Text className='rwd-weapons-title'>今日武器部署 · {deployed.length} 件</Text>
          {deployed.map((w, i) => (
            <View
              key={`${w.item_name}-${i}`}
              className='rwd-weapon'
              onClick={() => setExpanded(expanded === i ? -1 : i)}
            >
              <View className='rwd-weapon-row'>
                <Text className='rwd-weapon-name'>
                  {w.count > 1 ? `${w.item_name} ×${w.count}` : w.item_name}
                </Text>
                {w.attribute_key ? (
                  <Text className={`rwd-weapon-badge rwd-weapon-badge--${w.attribute_key}`}>
                    {w.attribute_label}
                    {w.game_tag ? ` · ${w.game_tag}` : ''}
                  </Text>
                ) : (
                  <Text className='rwd-weapon-badge rwd-weapon-badge--none'>未归类</Text>
                )}
                <Text className='rwd-weapon-stars'>
                  {w.attribute_power > 0
                    ? `${'★'.repeat(w.attribute_power)}${'☆'.repeat(5 - w.attribute_power)}`
                    : '待评分'}
                </Text>
              </View>
              {expanded === i && (
                <Text className='rwd-weapon-detail'>
                  {w.attribute_desc ||
                    '这件武器还没归类 —— 归类后这里会显示它打的是哪个病因侧'}
                  {w.attribute_note ? ` · ${w.attribute_note}` : ''}
                </Text>
              )}
            </View>
          ))}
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
