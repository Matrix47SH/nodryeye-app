import { useState, useEffect, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text, Button, Canvas } from '@tarojs/components'
import HeatmapGrid from '../../components/HeatmapGrid/index'
import { callCloud, handleCloudError } from '../../utils/cloud'
import { getSlot, getSlotLabel, formatChineseDate } from '../../utils/time'
import { groupByDate } from '../../utils/heatmap'
import type { SlotCell } from '../../utils/heatmap'
import type { Slot, UserSettings, ShieldStatus } from '../../utils/types'
import { drawShieldRing, SHIELD_COLORS } from '../../utils/shield-ring'
import { useFontScaleClass } from '../../utils/font-scale'
import { consumePendingScene, isSceneBound, TERMINAL_BIND_PAGE } from '../../utils/terminal-scene'
import './index.scss'

const SETTINGS_KEY = 'user_settings_cache'

/** 上次记录摘要，用于「和上次一样」 */
interface LastRecord {
  slot: Slot
  symptoms: { code: string; label: string; severity: number }[]
  intervention: { category: string; item_name: string; count: number } | null
}

/** 进步数据（patient.getProgress 返回结构） */
interface ProgressData {
  severity: {
    sufficient: boolean
    prevAvg: number
    recentAvg: number
    change: number
    improved: boolean
  }
  adherence: { actual: number; planned: number; rate: number }
  streak: number
  milestones: { key: string; days: number; title: string; desc: string }[]
  milestone: {
    next: { key: string; days: number; title: string; desc: string } | null
    progress: number
    remaining: number
  }
  insight: { tone: 'up' | 'down' | 'flat' | 'pending'; headline: string; detail: string }
  /** 星球防护护盾（游戏化可视化） */
  shield: ShieldStatus
}

export default function IndexPage() {
  const fontScaleClass = useFontScaleClass()
  const [slotLabel, setSlotLabel] = useState('')
  const [todayDate, setTodayDate] = useState('')
  const [balance, setBalance] = useState(0)
  const [todayPoints, setTodayPoints] = useState(0)
  const [streak, setStreak] = useState(0)
  const [cells, setCells] = useState<SlotCell[]>([])
  const [dates, setDates] = useState<string[]>([])
  const [missingDays, setMissingDays] = useState<string[]>([])
  const [lastRecord, setLastRecord] = useState<LastRecord | null>(null)
  const [flashKeys, setFlashKeys] = useState<Set<string>>(new Set())
  const [ready, setReady] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  /** 进步数据（内在驱动：让患者看到坚持的改变） */
  const [progressData, setProgressData] = useState<ProgressData | null>(null)

  /** 今天日期（热力图最后一列），供动效定位使用 */
  const todayStr = dates[dates.length - 1] || ''

  const checkOnboarding = useCallback(() => {
    try {
      const cached = Taro.getStorageSync(SETTINGS_KEY)
      if (cached) {
        const settings = JSON.parse(cached) as UserSettings
        if (!settings.onboarding_done) {
          Taro.redirectTo({ url: '/pages/onboarding/index' })
          return false
        }
      } else {
        Taro.redirectTo({ url: '/pages/onboarding/index' })
        return false
      }
    } catch {
      Taro.redirectTo({ url: '/pages/onboarding/index' })
      return false
    }
    return true
  }, [])

  /** 单次云函数调用拿全首页数据（原来 5 次 DB 往返） */
  const loadHomeData = useCallback(async () => {
    try {
      const cached = Taro.getStorageSync(SETTINGS_KEY)
      let wakeTime: string | null = null
      if (cached) {
        const settings = JSON.parse(cached) as UserSettings
        wakeTime = settings.wake_time
      }
      setSlotLabel(getSlotLabel(getSlot(wakeTime)))
    } catch {
      setSlotLabel(getSlotLabel(getSlot()))
    }

    try {
      const res = (await callCloud('patient', { action: 'getHomeData' })) as {
        ok: boolean
        message?: string
        data?: {
          balance: number
          todayPoints: number
          streak: number
          cells: SlotCell[]
          dates: string[]
          missingDays: string[]
          lastRecord: LastRecord | null
        }
      }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '加载失败'), '加载失败')
        return
      }

      const d = res.data
      if (!d) return

      setBalance(d.balance || 0)
      setTodayPoints(d.todayPoints || 0)
      setStreak(d.streak || 0)
      setCells(d.cells || [])
      setDates(d.dates || [])
      setMissingDays(d.missingDays || [])
      setLastRecord(d.lastRecord || null)
      setTodayDate(formatChineseDate(d.dates?.[d.dates.length - 1] || ''))
    } catch (err) {
      handleCloudError(err, '加载失败')
    }
  }, [])

  /**
   * 拉取进步数据（不阻塞首页渲染）
   *
   * 单独一次调用 —— 失败时首页照常显示，不让「进步卡片」拖累主流程。
   */
  const loadProgress = useCallback(async () => {
    try {
      const res = (await callCloud('patient', { action: 'getProgress' })) as {
        ok: boolean
        data?: ProgressData
      }
      if (res?.ok && res.data) {
        setProgressData(res.data)
      }
    } catch (err) {
      console.error('加载进步数据失败', err)
    }
  }, [])

  /** 拉取消息未读总数（不阻塞首页渲染） */
  const loadUnread = useCallback(async () => {
    try {
      const res = (await callCloud('patient', { action: 'listThreads' })) as {
        ok: boolean
        data?: { threads: { unread?: number }[] }
      }
      if (res?.ok && res.data?.threads) {
        const total = res.data.threads.reduce((sum, t) => sum + (t.unread || 0), 0)
        setUnreadCount(total)
      }
    } catch (err) {
      // 未读数拉取失败不影响主流程，静默处理
      console.error('拉取未读消息失败', err)
    }
  }, [])

  useEffect(() => {
    if (!checkOnboarding()) return
    setReady(true)
  }, [checkOnboarding])

  /**
   * 扫码落地兜底：患者扫终端小程序码进来时，
   * 若落点是首页（小程序码未指定 page），把待处理的 scene 消费掉并跳到绑定页。
   * 已经绑定成功过的 scene 直接跳过，避免微信重放 query 把用户反复弹回绑定页。
   */
  const goPendingBind = useCallback(() => {
    const scene = consumePendingScene()
    if (!scene || isSceneBound(scene)) return
    Taro.redirectTo({ url: `${TERMINAL_BIND_PAGE}?scene=${encodeURIComponent(scene)}` })
  }, [])

  // 只用 useDidShow 拉数据：首次进入 + 每次切回 tab 都会触发，
  // 与 useEffect 叠加会打出双份云函数请求
  useDidShow(() => {
    if (!checkOnboarding()) return
    goPendingBind()
    loadHomeData()
    loadUnread()
    loadProgress()
  })

  const goMessages = () => Taro.navigateTo({ url: '/pages/message/index' })

  const goQuickLog = () => Taro.navigateTo({ url: '/pages/quick-log/index' })
  const goSymptom = () => Taro.navigateTo({ url: '/pages/symptom/index' })
  const goIntervention = () => Taro.navigateTo({ url: '/pages/intervention/index' })
  const goBackfill = () => Taro.navigateTo({ url: '/pages/backfill/index' })

  /** 一键复用上次记录（≤2 次点击完成打卡） */
  const handleReuseLast = async () => {
    if (!lastRecord || submitting) return
    setSubmitting(true)

    try {
      const res = (await callCloud('patient', {
        action: 'submitRecord',
        payload: {
          slot: lastRecord.slot,
          symptoms: lastRecord.symptoms,
          interventions: lastRecord.intervention
            ? [
                {
                  category: lastRecord.intervention.category,
                  item_name: lastRecord.intervention.item_name,
                  custom: false,
                  count: lastRecord.intervention.count || 1,
                },
              ]
            : [],
          source: 'realtime',
        },
      })) as { ok: boolean; message?: string; data?: { earned: number; streak: number } }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '提交失败'), '提交失败，请重试')
        return
      }

      const earned = res.data?.earned || 0
      Taro.showToast({
        title: earned > 0 ? `已记录 +${earned}` : '已记录',
        icon: 'success',
        duration: 1500,
      })

      // 标记刚写入的格子，加载后播放闪烁动效
      setFlashKeys(new Set([`${todayStr}_${lastRecord.slot}`]))
      loadHomeData()
    } catch (err) {
      handleCloudError(err, '提交失败，请重试')
    } finally {
      setSubmitting(false)
    }
  }

  /* 星球防护护盾（游戏化可视化，口径同「我的进步」）
     注意：这些派生值与下面的 useEffect 必须放在 `if (!ready) return null` 之前 ——
     Hook 写在早退之后就是条件 Hook，ready 翻转时 React 抛「hooks 数量不一致」，
     整页直接空白（2026-12-05 实测踩过）。 */
  const shield = progressData?.shield || null
  const shieldStateLabel = !shield
    ? ''
    : shield.state === 'thickening'
      ? `护盾增厚${shield.delta > 0 ? ` +${shield.delta}` : ''}`
      : shield.state === 'stable'
        ? '护盾稳固'
        : shield.state === 'damaged'
          ? `护盾受损 ${shield.delta}`
          : '记录还不够，先打卡点亮护盾'
  const shieldCenterLabel = !shield
    ? ''
    : shield.state === 'thickening'
      ? '护盾增厚'
      : shield.state === 'stable'
        ? '护盾稳固'
        : shield.state === 'damaged'
          ? '护盾受损'
          : '待点亮'

  /** 护盾数据就绪后画环（Canvas 2d，全平台一致） */
  useEffect(() => {
    if (!shield) return
    Taro.createSelectorQuery()
      .select('#shield-ring')
      .fields({ node: true, size: true })
      .exec((res: any[]) => {
        const field = res && res[0]
        if (!field || !field.node) return
        drawShieldRing(field.node, field.width, field.height, Taro.getSystemInfoSync().pixelRatio || 2, shield.segments, {
          value: shield.value,
          label: shieldCenterLabel,
        })
      })
    // shieldCenterLabel 随 shield 派生，不需要进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shield])

  if (!ready) return null

  const cellsByDate = groupByDate(cells)
  const todayCells = cellsByDate.get(todayStr) || []
  const hasRecordToday = todayCells.some(
    (c) => c.hasSymptom || Object.values(c.hasIntervention).some(Boolean),
  )

  const reuseLabel = lastRecord
    ? [
        lastRecord.symptoms.map((s) => s.label).join('、'),
        lastRecord.intervention?.item_name || '',
      ]
        .filter(Boolean)
        .join(' · ')
    : ''

  /* 进步数据的解构（默认值兜底，避免 undefined 访问） */
  const insight = progressData?.insight || null
  const severity = progressData?.severity || {
    sufficient: false,
    prevAvg: 0,
    recentAvg: 0,
    change: 0,
    improved: false,
  }
  const adherence = progressData?.adherence || { actual: 0, planned: 30, rate: 0 }
  const milestones = progressData?.milestones || []
  const milestone = progressData?.milestone || { next: null, progress: 0, remaining: 0 }

  return (
    <View className={`page idx ${fontScaleClass}`}>
      {/* 顶部问候 */}
      <View className='idx-header'>
        <View className='idx-header-text'>
          <Text className='idx-eyebrow'>{todayDate}</Text>
          <Text className='idx-greeting'>
            {hasRecordToday ? '今日已完成打卡' : `${slotLabel}，关注你的眼睛`}
          </Text>
        </View>
        <View className='idx-bell' onClick={goMessages}>
          <Text className='idx-bell-icon'>🔔</Text>
          {unreadCount > 0 && (
            <View className='idx-bell-badge'>
              <Text className='idx-bell-badge-text'>
                {unreadCount > 99 ? '99+' : unreadCount}
              </Text>
            </View>
          )}
        </View>
      </View>

      {/* Hero：7 天热力图 + 积分徽章 */}
      <View className='card-hero idx-hero'>
        <View className='idx-hero-top'>
          <View className='idx-hero-title-wrap'>
            <Text className='idx-hero-label'>近 7 天</Text>
            <Text className='idx-hero-streak'>
              连续 <Text className='idx-hero-streak-num motion-count'>{streak}</Text> 天
            </Text>
          </View>
          <View className='idx-hero-points'>
            <Text className='idx-hero-points-num motion-count'>{todayPoints}</Text>
            <Text className='idx-hero-points-label'>今日 · 共 {balance}</Text>
          </View>
        </View>

        {/* 7 天热力图 */}
        <View className='idx-heat'>
          <HeatmapGrid
            cells={cells}
            dates={dates}
            cellSize={44}
            cellGap={6}
            theme='hero'
            formatDate={(d) => d.slice(8)}
            flashKeys={flashKeys}
          />
        </View>

        {/* 图例 */}
        <View className='idx-legend'>
          {[
            { c: '#B85C5C', t: '重度' },
            { c: '#D88B6B', t: '中度' },
            { c: '#E5C77B', t: '轻度' },
            { c: '#9CBE8E', t: '无症状' },
            { c: '#E8E8E3', t: '未记录' },
          ].map((l) => (
            <View key={l.t} className='idx-legend-item'>
              <View className='idx-legend-dot' style={{ background: l.c }} />
              <Text className='idx-legend-text'>{l.t}</Text>
            </View>
          ))}
        </View>
      </View>

      {/* 我的进步 —— 让坚持的改变看得见（内在驱动的主展示位） */}
      {insight && (
        <View className={`card idx-progress idx-progress--${insight.tone}`}>
          <View className='idx-progress-head'>
            <Text className='idx-progress-eyebrow'>MY PROGRESS · 我的进步</Text>
            <Text className='idx-progress-headline'>{insight.headline}</Text>
            <Text className='idx-progress-detail'>{insight.detail}</Text>
          </View>

          {/* 症状改善：前后对比 */}
          {severity.sufficient && (
            <View className='idx-progress-compare'>
              <View className='idx-progress-compare-item'>
                <Text className='idx-progress-compare-label'>之前</Text>
                <Text className='idx-progress-compare-value'>{severity.prevAvg}</Text>
              </View>
              <Text className='idx-progress-compare-arrow'>
                {severity.improved ? '↓' : severity.change > 0 ? '↑' : '='}
              </Text>
              <View className='idx-progress-compare-item'>
                <Text className='idx-progress-compare-label'>近两周</Text>
                <Text className='idx-progress-compare-value idx-progress-compare-value--now'>
                  {severity.recentAvg}
                </Text>
              </View>
              <View className='idx-progress-compare-tag'>
                <Text className='idx-progress-compare-tag-text'>
                  {severity.improved ? '在变轻' : severity.change > 0 ? '有反复' : '稳定'}
                </Text>
              </View>
            </View>
          )}

          {/* 护理依从性 */}
          <View className='idx-progress-metrics'>
            <View className='idx-progress-metric'>
              <Text className='idx-progress-metric-num'>{adherence.actual}</Text>
              <Text className='idx-progress-metric-label'>
                近 30 天护理 {adherence.planned} 天计划
              </Text>
            </View>
            <View className='idx-progress-metric'>
              <Text className='idx-progress-metric-num'>{streak}</Text>
              <Text className='idx-progress-metric-label'>连续记录天数</Text>
            </View>
          </View>

          {/* 里程碑进度 —— 只用自己能掌控的维度 */}
          {milestone.next && (
            <View className='idx-progress-milestone'>
              <View className='idx-progress-milestone-head'>
                <Text className='idx-progress-milestone-title'>
                  下一个里程碑 · {milestone.next.title}
                </Text>
                <Text className='idx-progress-milestone-remain'>
                  还差 {milestone.remaining} 天
                </Text>
              </View>
              <View className='idx-progress-bar'>
                <View
                  className='idx-progress-bar-fill'
                  style={{ width: `${Math.round(milestone.progress * 100)}%` }}
                />
              </View>
            </View>
          )}

          {milestones.length > 0 && (
            <View className='idx-progress-badges'>
              {milestones.map((m) => (
                <View key={m.key} className='idx-progress-badge'>
                  <Text className='idx-progress-badge-text'>
                    {m.title} ✓
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>
      )}

      {/* 星球防护 —— 泪膜护盾的游戏化可视化（数据与「我的进步」同源） */}
      {shield && (
        <View className='card idx-shield'>
          <View className='idx-shield-head'>
            <Text className='idx-progress-eyebrow'>PLANET SHIELD · 星球防护</Text>
            <Text className='idx-shield-title'>{shieldStateLabel}</Text>
          </View>

          <View className='idx-shield-ring-wrap'>
            <Canvas type='2d' id='shield-ring' className='idx-shield-ring' />
          </View>

          {/* 5 段护盾 = 5 个病因侧的防御活跃度 */}
          <View className='idx-shield-legend'>
            {shield.segments.map((seg) => (
              <View key={seg.key} className='idx-shield-legend-row'>
                <View
                  className='idx-shield-dot'
                  style={{ background: SHIELD_COLORS[seg.key] || '#94A8A0' }}
                />
                <Text className='idx-shield-legend-name'>{seg.label}</Text>
                <Text className='idx-shield-legend-tag'>{seg.game_tag}</Text>
                <Text className='idx-shield-legend-pct'>{seg.pct}%</Text>
              </View>
            ))}
          </View>

          <Text className='idx-shield-foot'>
            护盾来自你的打卡记录（症状 + 干预武器的属性火力），仅供参考，不构成诊疗建议。
          </Text>
        </View>
      )}

      {/* 和上次一样 —— 一次点击完成打卡 */}
      {lastRecord && (lastRecord.symptoms.length > 0 || lastRecord.intervention) && (
        <View className='idx-reuse' onClick={handleReuseLast}>
          <View className='idx-reuse-icon'>↺</View>
          <View className='idx-reuse-body'>
            <Text className='idx-reuse-title'>和上次一样</Text>
            <Text className='idx-reuse-desc'>{reuseLabel}</Text>
          </View>
          <Text className='idx-reuse-action'>复制</Text>
        </View>
      )}

      {/* 次级入口：记录症状 / 记录干预（橙色强调，并列） */}
      <View className='idx-sub'>
        <View className='idx-sub-item' onClick={goSymptom}>
          <View className='idx-sub-icon'>
            <View className='idx-sub-icon-dot' />
          </View>
          <Text className='idx-sub-text'>记录症状</Text>
        </View>
        <View className='idx-sub-item' onClick={goIntervention}>
          <View className='idx-sub-icon'>
            <View className='idx-sub-icon-plus-h' />
            <View className='idx-sub-icon-plus-v' />
          </View>
          <Text className='idx-sub-text'>记录干预</Text>
        </View>
      </View>

      {/* 补录提示 */}
      {missingDays.length > 0 && (
        <View className='idx-backfill' onClick={goBackfill}>
          <View className='idx-backfill-icon'>📋</View>
          <View className='idx-backfill-body'>
            <Text className='idx-backfill-title'>{missingDays.length} 天未记录</Text>
            <Text className='idx-backfill-desc'>点击补全，让数据更完整</Text>
          </View>
          <Text className='idx-backfill-action'>›</Text>
        </View>
      )}

      {/* 底部单一主 CTA */}
      <View className='action-bar'>
        <Button className='btn btn-primary btn-block' onClick={goQuickLog}>
          记录此刻
        </Button>
      </View>
    </View>
  )
}
