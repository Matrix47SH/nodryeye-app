import { useState, useEffect, useCallback, useMemo } from 'react'
import Taro from '@tarojs/taro'
import { View, Text, Button, Input } from '@tarojs/components'
import QuickSlider from '../../components/QuickSlider/index'
import SymptomChips from '../../components/SymptomChips/index'
import InterventionChips from '../../components/InterventionChips/index'
import RewardFeedback from '../../components/RewardFeedback/index'
import { callCloud, handleCloudError } from '../../utils/cloud'
import { getSlot, getSlotLabel } from '../../utils/time'
import { SLOT_LIST, SYMPTOM_LIST, DEFAULT_SEVERITY } from '../../utils/constants'
import type { Slot, SymptomCode, UserSettings, DeployedWeapon } from '../../utils/types'
import { useFontScaleClass } from '../../utils/font-scale'
import './index.scss'

const SETTINGS_KEY = 'user_settings_cache'

export default function QuickLogPage() {
  const fontScaleClass = useFontScaleClass()
  const [slot, setSlot] = useState<Slot>(1)
  const [slotLabel, setSlotLabel] = useState('')
  const [severity, setSeverity] = useState(DEFAULT_SEVERITY)
  const [selectedCodes, setSelectedCodes] = useState<Set<SymptomCode>>(new Set())
  const [severities, setSeverities] = useState<Record<SymptomCode, number>>(() => {
    const init = {} as Record<SymptomCode, number>
    SYMPTOM_LIST.forEach((s) => {
      init[s.code] = DEFAULT_SEVERITY
    })
    return init
  })
  const [interventions, setInterventions] = useState<Set<string>>(new Set())
  const [interventionCategories, setInterventionCategories] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState<null | {
    earned: number
    streak: number
    trigger: number
    milestoneDays: number
    deployed: DeployedWeapon[]
  }>(null)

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

  /** 整体滑块变化时，未单独微调的症状跟随 */
  const handleSeverityChange = useCallback((value: number) => {
    setSeverity(value)
    setSeverities((prev) => {
      const next = { ...prev }
      SYMPTOM_LIST.forEach((s) => {
        next[s.code] = value
      })
      return next
    })
  }, [])

  const toggleSymptom = useCallback(
    (code: SymptomCode) => {
      setSelectedCodes((prev) => {
        const next = new Set(prev)
        if (next.has(code)) {
          next.delete(code)
        } else {
          next.add(code)
          setSeverities((s) => ({ ...s, [code]: severity }))
        }
        return next
      })
    },
    [severity],
  )

  const changeSymptomSeverity = useCallback((code: SymptomCode, value: number) => {
    setSeverities((prev) => ({ ...prev, [code]: value }))
  }, [])

  const toggleIntervention = useCallback((name: string, category: string) => {
    setInterventions((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
    setInterventionCategories((prev) => ({ ...prev, [name]: category }))
  }, [])

  const symptoms = useMemo(
    () =>
      Array.from(selectedCodes).map((code) => ({
        code,
        label: SYMPTOM_LIST.find((s) => s.code === code)!.label,
        severity: severities[code],
      })),
    [selectedCodes, severities],
  )

  const interventionList = useMemo(
    () =>
      Array.from(interventions).map((name) => ({
        category: interventionCategories[name] || 'self',
        item_name: name,
        custom: false,
        count: 1,
      })),
    [interventions, interventionCategories],
  )

  const hasContent = selectedCodes.size > 0 || interventions.size > 0

  const handleSubmit = async () => {
    if (!hasContent || submitting) return
    setSubmitting(true)

    try {
      const res = (await callCloud('patient', {
        action: 'submitRecord',
        payload: {
          slot,
          symptoms,
          interventions: interventionList,
          note: note.trim().slice(0, 100),
          source: 'realtime',
        },
      })) as {
        ok: boolean
        message?: string
        data?: { earned: number; streak: number; milestoneDays?: number; deployed?: DeployedWeapon[] }
      }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '提交失败'), '提交失败，请重试')
        return
      }

      setDone({
        earned: res.data?.earned || 0,
        streak: res.data?.streak || 0,
        trigger: Date.now(),
        milestoneDays: res.data?.milestoneDays || 0,
        deployed: res.data?.deployed || [],
      })
    } catch (err) {
      handleCloudError(err, '提交失败，请重试')
    } finally {
      setSubmitting(false)
    }
  }

  const handleMore = () => Taro.navigateTo({ url: '/pages/intervention/index' })

  if (done) {
    const maxSev = symptoms.length > 0 ? Math.max(...symptoms.map((s) => s.severity)) : 3
    return (
      <View className={`page ql ql--done ${fontScaleClass}`}>
        <View className='ql-done'>
          <RewardFeedback
            earned={done.earned}
            streak={done.streak}
            severity={maxSev}
            trigger={done.trigger}
            milestoneDays={done.milestoneDays}
            deployed={done.deployed}
          />

          <Text className='t-eyebrow'>RECORDED · {slotLabel}</Text>
          <Text className='t-display ql-done-title'>已记录</Text>
          <Text className='t-body ql-done-sub'>
            {done.earned > 0 ? '本次记录已入库' : '今天的记录已齐'}
          </Text>

          <View className='ql-done-actions'>
            <Button className='btn btn-primary btn-block' onClick={() => Taro.navigateBack()}>
              完成
            </Button>
            <Button
              className='btn btn-ghost btn-block'
              onClick={() => {
                setDone(null)
                setSelectedCodes(new Set())
                setInterventions(new Set())
                setNote('')
              }}
            >
              再记一条
            </Button>
          </View>
        </View>
      </View>
    )
  }

  return (
    <View className={`page ql ${fontScaleClass}`}>
      {/* 头部 */}
      <View className='ql-head'>
        <Text className='t-eyebrow'>QUICK LOG</Text>
        <Text className='t-title ql-title'>记录此刻</Text>
      </View>

      {/* 时段 pill */}
      <View className='ql-slots'>
        {SLOT_LIST.map((s) => (
          <View
            key={s.slot}
            className={`ql-slot ${slot === s.slot ? 'ql-slot--active' : ''}`}
            onClick={() => setSlot(s.slot)}
          >
            <Text className='ql-slot-text'>{s.label}</Text>
          </View>
        ))}
      </View>

      {/* 整体严重度 */}
      <QuickSlider value={severity} onChange={handleSeverityChange} />

      {/* 症状 chip */}
      <SymptomChips
        selected={selectedCodes}
        severities={severities}
        baseSeverity={severity}
        onToggle={toggleSymptom}
        onSeverityChange={changeSymptomSeverity}
      />

      {/* 干预 chip */}
      <InterventionChips
        selected={interventions}
        onToggle={toggleIntervention}
        onMore={handleMore}
      />

      {/* 备注 */}
      <View className='card ql-note'>
        <Text className='ql-note-label'>想补充一句？</Text>
        <Input
          className='ql-note-input'
          value={note}
          maxlength={100}
          placeholder='选填'
          onInput={(e) => setNote((e.detail.value as string).slice(0, 100))}
        />
      </View>

      {/* 底部主 CTA */}
      <View className='action-bar'>
        <Button
          className='btn btn-primary btn-block'
          disabled={!hasContent}
          loading={submitting}
          onClick={handleSubmit}
        >
          {submitting ? '保存中' : '保存这次观察'}
        </Button>
      </View>
    </View>
  )
}
