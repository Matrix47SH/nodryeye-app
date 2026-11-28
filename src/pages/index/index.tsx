import { useState, useEffect, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text, Button } from '@tarojs/components'
import HeatmapGrid from '../../components/HeatmapGrid/index'
import { callCloud, handleCloudError } from '../../utils/cloud'
import { getSlot, getSlotLabel, formatChineseDate } from '../../utils/time'
import { groupByDate } from '../../utils/heatmap'
import type { SlotCell } from '../../utils/heatmap'
import type { Slot, UserSettings } from '../../utils/types'
import { useFontScaleClass } from '../../utils/font-scale'
import './index.scss'

const SETTINGS_KEY = 'user_settings_cache'

/** 上次记录摘要，用于「和上次一样」 */
interface LastRecord {
  slot: Slot
  symptoms: { code: string; label: string; severity: number }[]
  intervention: { category: string; item_name: string; count: number } | null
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

  // 只用 useDidShow 拉数据：首次进入 + 每次切回 tab 都会触发，
  // 与 useEffect 叠加会打出双份云函数请求
  useDidShow(() => {
    if (!checkOnboarding()) return
    loadHomeData()
    loadUnread()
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

  if (!ready) return null

  const cellsByDate = groupByDate(cells)
  const todayCells = cellsByDate.get(todayStr) || []
  const hasRecordToday = todayCells.some(
    (c) => c.hasSymptom || Object.values(c.hasIntervention).some(Boolean),
  )

  const reuseLabel = lastRecord
    ? [
        lastRecord.symptoms.map((s) => s.label).join('+'),
        lastRecord.intervention?.item_name || '',
      ]
        .filter(Boolean)
        .join(' · ')
    : ''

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
