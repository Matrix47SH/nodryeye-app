import { useState, useCallback } from 'react'
import Taro from '@tarojs/taro'
import { callCloud } from '../utils/cloud'
import { getTodayStr } from '../utils/time'
import { setFontScale } from '../utils/font-scale'
import { DEFAULT_REMINDER_TIME, DEFAULT_WAKE_TIME } from '../utils/constants'
import type { UserSettings } from '../utils/types'

const SETTINGS_KEY = 'user_settings_cache'

/** 获取默认设置 */
function getDefaultSettings(): UserSettings {
  return {
    wake_time: DEFAULT_WAKE_TIME,
    font_scale: 'standard',
    reminder_time: DEFAULT_REMINDER_TIME,
    consent_at: null,
    onboarding_done: false,
  }
}

/**
 * 全局设置 Hook
 * 本地缓存优先，后台从云端同步（服务端按 _openid upsert，避免并发覆盖）
 */
export function useSettings() {
  const [settings, setSettingsState] = useState<UserSettings>(() => {
    try {
      const cached = Taro.getStorageSync(SETTINGS_KEY)
      if (cached) return JSON.parse(cached) as UserSettings
    } catch {}
    return getDefaultSettings()
  })
  const [loading, setLoading] = useState(false)

  /** 从云端加载设置 */
  const loadFromCloud = useCallback(async () => {
    setLoading(true)
    try {
      const res = (await callCloud('patient', { action: 'getSettings' })) as {
        ok: boolean
        data?: { settings: UserSettings }
      }
      if (res?.ok && res.data?.settings) {
        const cloudSettings = res.data.settings
        setSettingsState(cloudSettings)
        Taro.setStorageSync(SETTINGS_KEY, JSON.stringify(cloudSettings))
        if (cloudSettings.font_scale) setFontScale(cloudSettings.font_scale)
      }
    } catch (err) {
      console.error('加载设置失败', err)
    } finally {
      setLoading(false)
    }
  }, [])

  /** 更新设置（本地立即生效 + 云端 upsert） */
  const updateSettings = useCallback(
    async (partial: Partial<UserSettings>) => {
      const newSettings = { ...settings, ...partial }
      setSettingsState(newSettings)
      Taro.setStorageSync(SETTINGS_KEY, JSON.stringify(newSettings))

      // 字号变更同步到全局订阅者，让所有页面即时生效
      if (partial.font_scale) setFontScale(partial.font_scale)

      try {
        await callCloud('patient', {
          action: 'saveSettings',
          payload: partial,
        })
      } catch (err) {
        console.error('保存设置失败', err)
      }
    },
    [settings],
  )

  return { settings, loading, loadFromCloud, updateSettings }
}

/** 获取今日积分 */
export function getTodayPoints(): number {
  try {
    const data = Taro.getStorageSync('today_points')
    if (data) {
      const parsed = JSON.parse(data)
      // 本地时区归日：UTC 会让凌晨 8 点前的记录归到前一天
      if (parsed.date === getTodayStr()) return parsed.points
    }
  } catch {}
  return 0
}

/** 设置今日积分 */
export function setTodayPoints(points: number) {
  Taro.setStorageSync('today_points', JSON.stringify({ date: getTodayStr(), points }))
}

/** 获取累计积分 */
export function getTotalPoints(): number {
  try {
    return Taro.getStorageSync('total_points') || 0
  } catch {}
  return 0
}

/** 设置累计积分 */
export function setTotalPoints(points: number) {
  Taro.setStorageSync('total_points', points)
}