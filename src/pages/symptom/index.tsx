import { useState, useEffect, useCallback } from 'react'
import Taro from '@tarojs/taro'
import { View, Text, Button, Textarea, Slider } from '@tarojs/components'
import { callCloud, handleCloudError } from '../../utils/cloud'
import RewardFeedback from '../../components/RewardFeedback/index'
import VoiceInput from '../../components/VoiceInput/index'
import { getSlot, getSlotLabel } from '../../utils/time'
import { setTodayPoints, getTotalPoints, setTotalPoints } from '../../store'
import { SYMPTOM_LIST, DEFAULT_SEVERITY } from '../../utils/constants'
import type { DeployedWeapon } from '../../utils/types'
import type { SymptomCode, Slot, SymptomItem, UserSettings } from '../../utils/types'
import { useFontScaleClass } from '../../utils/font-scale'
import './index.scss'

const SETTINGS_KEY = 'user_settings_cache'

/** 严重度 → 健康度等级 + 颜色 */
function getSeverityLevel(sev: number): { level: number; label: string; color: string } {
  if (sev >= 8) return { level: 1, label: '严重', color: '#FF3B30' }
  if (sev >= 5) return { level: 2, label: '中度', color: '#FF9500' }
  if (sev >= 3) return { level: 3, label: '轻度', color: '#FFCC00' }
  return { level: 4, label: '轻微', color: '#34C759' }
}

export default function SymptomPage() {
  const fontScaleClass = useFontScaleClass()
  const [slot, setSlot] = useState<Slot>(1)
  const [slotLabel, setSlotLabel] = useState('')
  const [selectedCodes, setSelectedCodes] = useState<Set<SymptomCode>>(new Set())
  const [severities, setSeverities] = useState<Record<SymptomCode, number>>(() => {
    const init = {} as Record<SymptomCode, number>
    SYMPTOM_LIST.forEach((s) => {
      init[s.code] = DEFAULT_SEVERITY
    })
    return init
  })
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [earnedPoints, setEarnedPoints] = useState(0)
  const [streak, setStreak] = useState(0)
  const [submittedAt, setSubmittedAt] = useState(0)
  const [submittedSymptoms, setSubmittedSymptoms] = useState<SymptomItem[]>([])
  const [milestoneDays, setMilestoneDays] = useState(0)
  /** 今日武器部署清单（星球防护 P2） */
  const [deployed, setDeployed] = useState<DeployedWeapon[]>([])

  useEffect(() => {
    let wakeTime: string | null = null
    try {
      const cached = Taro.getStorageSync(SETTINGS_KEY)
      if (cached) {
        const settings = JSON.parse(cached) as UserSettings
        wakeTime = settings.wake_time
      }
    } catch {}
    const currentSlot = getSlot(wakeTime)
    setSlot(currentSlot)
    setSlotLabel(getSlotLabel(currentSlot))
  }, [])

  const toggleSymptom = useCallback((code: SymptomCode) => {
    setSelectedCodes((prev) => {
      const next = new Set(prev)
      if (next.has(code)) next.delete(code)
      else next.add(code)
      return next
    })
  }, [])

  const changeSeverity = useCallback((code: SymptomCode, value: number) => {
    setSeverities((prev) => ({ ...prev, [code]: value }))
  }, [])

  const handleSubmit = async () => {
    if (selectedCodes.size === 0 || submitting) return
    setSubmitting(true)

    const symptoms: SymptomItem[] = Array.from(selectedCodes).map((code) => ({
      code,
      label: SYMPTOM_LIST.find((s) => s.code === code)!.label,
      severity: severities[code],
    }))

    try {
      // 单次云函数调用：症状 + day_status + 积分 一次事务写入
      // 网络往返从 6 次降到 1 次
      const res = (await callCloud('patient', {
        action: 'submitRecord',
        payload: {
          slot,
          symptoms,
          interventions: [],
          note: note.trim().slice(0, 100),
          source: 'realtime',
        },
      })) as {
        ok: boolean
        message?: string
        data?: {
          earned: number
          balance: number
          todayPoints: number
          streak: number
          milestoneDays?: number
          deployed?: DeployedWeapon[]
        }
      }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '提交失败'), '提交失败，请重试')
        return
      }

      const { earned = 0, todayPoints = 0, streak: newStreak = 0, milestoneDays: msDays = 0, deployed: weapons = [] } = res.data || {}
      setEarnedPoints(earned)
      setStreak(newStreak)
      setMilestoneDays(msDays)
      setDeployed(weapons)
      setSubmittedAt(Date.now())
      if (earned > 0) {
        setTodayPoints(todayPoints)
        setTotalPoints(getTotalPoints() + earned)
      }
      setSubmittedSymptoms(symptoms)
      setSubmitted(true)
    } catch (err) {
      handleCloudError(err, '提交失败，请重试')
    } finally {
      setSubmitting(false)
    }
  }

  const handleReset = () => {
    setSelectedCodes(new Set())
    setSeverities(() => {
      const init = {} as Record<SymptomCode, number>
      SYMPTOM_LIST.forEach((s) => {
        init[s.code] = DEFAULT_SEVERITY
      })
      return init
    })
    setNote('')
    setSubmitted(false)
    setEarnedPoints(0)
    setStreak(0)
    setMilestoneDays(0)
    setSubmittedSymptoms([])
  }

  const handleNoteInput = (e) => {
    const val = e.detail.value as string
    if (val.length <= 100) setNote(val)
  }

  if (submitted) {
    const maxSev = Math.max(...submittedSymptoms.map((s) => s.severity))
    return (
      <View className={`page symp ${fontScaleClass}`}>
        <View className='symp-done'>
          <RewardFeedback
            earned={earnedPoints}
            streak={streak}
            severity={maxSev}
            trigger={submittedAt}
            milestoneDays={milestoneDays}
            deployed={deployed}
          />

          <Text className='t-eyebrow'>RECORDED · {slotLabel}</Text>
          <Text className='t-display symp-done-title'>已记录</Text>

          <View className='card symp-done-card'>
            <Text className='t-eyebrow'>症状</Text>
            <View className='symp-done-tags'>
              {submittedSymptoms.map((s) => {
                const l = getSeverityLevel(s.severity)
                return (
                  <View key={s.code} className='symp-done-tag'>
                    <View className='symp-done-tag-dot' style={{ background: l.color }} />
                    <Text className='symp-done-tag-label'>{s.label}</Text>
                    <Text className='symp-done-tag-sev'>{s.severity}/10</Text>
                  </View>
                )
              })}
            </View>
          </View>

          <View className='symp-done-actions'>
            <Button className='btn btn-primary' onClick={handleReset}>再记一条</Button>
            <Button className='btn btn-ghost' onClick={() => Taro.navigateBack()}>返回</Button>
          </View>
        </View>
      </View>
    )
  }

  const hasSelection = selectedCodes.size > 0

  return (
    <View className={`page symp ${fontScaleClass}`}>
      {/* 顶部 */}
      <View className='symp-head'>
        <Text className='t-eyebrow symp-eyebrow'>RECORD · 症状打卡</Text>
        <Text className='t-title symp-title'>眼睛此刻的感觉</Text>
        <View className='symp-slot'>
          <View className='symp-slot-dot' />
          <Text className='symp-slot-text'>{slotLabel}</Text>
        </View>
      </View>

      {/* 症状选择 - 9 个网格 */}
      <View className='card symp-card'>
        <View className='symp-card-head'>
          <Text className='t-eyebrow'>01 · 选择症状</Text>
          <Text className='t-caption'>可多选</Text>
        </View>
        <View className='symp-grid'>
          {SYMPTOM_LIST.map((item) => {
            const isActive = selectedCodes.has(item.code)
            return (
              <View
                key={item.code}
                className={`symp-cell ${isActive ? 'symp-cell--active' : ''}`}
                onClick={() => toggleSymptom(item.code)}
              >
                <Text className='symp-cell-text'>{item.label}</Text>
                <View className={`symp-cell-mark ${isActive ? 'symp-cell-mark--on' : ''}`}>
                  {isActive && <Text className='symp-cell-mark-tick'>✓</Text>}
                </View>
              </View>
            )
          })}
        </View>
      </View>

      {/* 严重度 - 大滑块卡片 */}
      {hasSelection && (
        <View className='card symp-card'>
          <View className='symp-card-head'>
            <Text className='t-eyebrow'>02 · 严重程度</Text>
            <Text className='t-caption'>0 无 ~ 10 重</Text>
          </View>

          {Array.from(selectedCodes).map((code) => {
            const item = SYMPTOM_LIST.find((s) => s.code === code)!
            const sev = severities[code]
            const lvl = getSeverityLevel(sev)
            return (
              <View key={code} className='symp-slider'>
                <View className='symp-slider-head'>
                  <Text className='symp-slider-label'>{item.label}</Text>
                  <View className='symp-slider-tag' style={{ background: lvl.color }}>
                    <Text className='symp-slider-tag-text'>{lvl.label}</Text>
                  </View>
                </View>
                <View className='symp-slider-row'>
                  <Text className='symp-slider-value' style={{ color: lvl.color }}>{sev}</Text>
                  <Slider
                    className='symp-slider-track'
                    min={0}
                    max={10}
                    step={1}
                    value={sev}
                    activeColor={lvl.color}
                    backgroundColor='#E2E8E5'
                    blockColor={lvl.color}
                    blockSize={20}
                    onChange={(e) => changeSeverity(code, e.detail.value as number)}
                  />
                </View>
              </View>
            )
          })}
        </View>
      )}

      {/* 备注 */}
      <View className='card symp-card'>
        <View className='symp-card-head'>
          <Text className='t-eyebrow'>03 · 备注</Text>
          <Text className='t-caption'>选填</Text>
        </View>
        <Textarea
          className='symp-note-input'
          placeholder='补充一些感受，让记录更完整'
          value={note}
          maxlength={100}
          onInput={handleNoteInput}
          autoHeight
        />
        <Text className='symp-note-count'>{note.length}/100</Text>
      </View>

      {/* 语音记录（需求 8）：转写结果填入备注 */}
      <View className='card symp-card'>
        <View className='symp-card-head'>
          <Text className='t-eyebrow'>04 · 语音记录</Text>
          <Text className='t-caption'>转成文字填入备注</Text>
        </View>
        <VoiceInput
          onText={(text) => {
            setNote((prev) => (prev ? `${prev} ${text}` : text).slice(0, 100))
          }}
        />
      </View>

      {/* 底部固定操作栏 */}
      <View className='action-bar'>
        <Button
          className='btn btn-primary btn-block'
          disabled={!hasSelection}
          loading={submitting}
          onClick={handleSubmit}
        >
          {submitting ? '记录中' : '保存这次观察'}
        </Button>
      </View>
    </View>
  )
}
