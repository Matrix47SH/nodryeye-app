import { useState, useEffect, useCallback } from 'react'
import Taro from '@tarojs/taro'
import { View, Text, Button, Slider } from '@tarojs/components'
import { callCloud, handleCloudError } from '../../utils/cloud'
import AsyncState from '../../components/AsyncState/index'
import { getDaysAgoStr, formatChineseDate } from '../../utils/time'
import { SLOT_LIST, SYMPTOM_LIST, DEFAULT_SEVERITY, BACKFILL_MAX_DAYS, EDITABLE_DAYS } from '../../utils/constants'
import type { Slot, SymptomCode, SymptomItem } from '../../utils/types'
import { useFontScaleClass } from '../../utils/font-scale'
import './index.scss'

interface MissingDay {
  date: string
  status: 'missing'
}

interface BackfillForm {
  date: string
  slot: Slot
  symptoms: Map<SymptomCode, number>
}

export default function BackfillPage() {
  const fontScaleClass = useFontScaleClass()
  const [missingDays, setMissingDays] = useState<MissingDay[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [processing, setProcessing] = useState(false)
  const [processedDates, setProcessedDates] = useState<Set<string>>(new Set())
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<BackfillForm | null>(null)

  /** 加载缺记录日期 */
  const loadMissingDays = useCallback(async () => {
    setLoading(true)
    const earliestDate = getDaysAgoStr(BACKFILL_MAX_DAYS)

    try {
      const res = (await callCloud('patient', {
        action: 'listMissingDays',
        payload: { earliestDate },
      })) as { ok: boolean; message?: string; data?: { missingDays: string[] } }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '加载失败'), '加载失败')
      setError(res?.message || '加载失败')
      return
      }

      const days: MissingDay[] = (res.data?.missingDays || []).map((date) => ({ date, status: 'missing' }))
      setMissingDays(days)
    } catch (err) {
      handleCloudError(err, '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadMissingDays()
  }, [loadMissingDays])

  /** 一键全部无症状 */
  const handleAllNoSymptom = async () => {
    if (missingDays.length === 0 || processing) return

    // 用户取消时不执行任何标记
    const confirmRes = await Taro.showModal({
      title: '确认',
      content: `将标记 ${missingDays.length} 天为"无症状"，确定？`,
      confirmColor: '#12B886',
    }).catch(() => ({ confirm: false }))
    if (!confirmRes.confirm) return

    setProcessing(true)
    const newProcessed = new Set(processedDates)

    try {
      for (const day of missingDays) {
        if (processedDates.has(day.date)) continue
        try {
          await callCloud('patient', {
            action: 'markNoSymptom',
            payload: { date: day.date },
          })
          newProcessed.add(day.date)
        } catch (err) {
          console.error(`标记 ${day.date} 失败`, err)
        }
      }

      setProcessedDates(new Set(newProcessed))
      Taro.showToast({ title: '已标记完成', icon: 'success' })
    } catch (err) {
      handleCloudError(err, '操作失败')
    } finally {
      setProcessing(false)
    }
  }

  /** 单条无症状 */
  const handleNoSymptom = async (date: string) => {
    if (processedDates.has(date)) return
    setProcessing(true)

    try {
      await callCloud('patient', {
        action: 'markNoSymptom',
        payload: { date },
      })

      setProcessedDates((prev) => new Set(prev).add(date))
      Taro.showToast({ title: '已标记', icon: 'success', duration: 1500 })
    } catch (err) {
      handleCloudError(err, '操作失败')
    } finally {
      setProcessing(false)
    }
  }

  /** 打开补记表单 */
  const handleOpenForm = (date: string) => {
    const symptomMap = new Map<SymptomCode, number>()
    SYMPTOM_LIST.forEach((s) => symptomMap.set(s.code, DEFAULT_SEVERITY))
    setForm({ date, slot: 1, symptoms: symptomMap })
    setShowForm(true)
  }

  /** 切换表单中症状选中 */
  const toggleFormSymptom = useCallback((code: SymptomCode) => {
    setForm((prev) => {
      if (!prev) return prev
      const next = new Map(prev.symptoms)
      if (next.has(code)) {
        next.delete(code)
      } else {
        next.set(code, DEFAULT_SEVERITY)
      }
      return { ...prev, symptoms: next }
    })
  }, [])

  /** 表单严重程度变更 */
  const changeFormSeverity = useCallback((code: SymptomCode, value: number) => {
    setForm((prev) => {
      if (!prev) return prev
      const next = new Map(prev.symptoms)
      next.set(code, value)
      return { ...prev, symptoms: next }
    })
  }, [])

  /** 提交补记 */
  const handleSubmitBackfill = async () => {
    if (!form || processing) return
    if (form.symptoms.size === 0) {
      Taro.showToast({ title: '请选择至少一项症状', icon: 'none' })
      return
    }

    setProcessing(true)

    const symptoms: SymptomItem[] = Array.from(form.symptoms.entries()).map(([code, severity]) => ({
      code,
      label: SYMPTOM_LIST.find((s) => s.code === code)!.label,
      severity,
    }))

    try {
      // 单次云函数调用：补录记录 + day_status + 补录积分 一次写入
      const res = (await callCloud('patient', {
        action: 'submitBackfill',
        payload: {
          date: form.date,
          slot: form.slot,
          symptoms,
          interventions: [],
          note: `补录自 ${formatChineseDate(form.date)}`,
        },
      })) as { ok: boolean; message?: string }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '补录失败'), '补录失败')
        return
      }

      setProcessedDates((prev) => new Set(prev).add(form.date))
      setShowForm(false)
      setForm(null)
      Taro.showToast({ title: '补录成功', icon: 'success' })
    } catch (err) {
      handleCloudError(err, '补录失败')
    } finally {
      setProcessing(false)
    }
  }

  /** 日期是否在可编辑范围内 */
  const isEditable = (date: string): boolean => {
    const cutoff = getDaysAgoStr(EDITABLE_DAYS)
    return date >= cutoff
  }

  const pendingCount = missingDays.filter((d) => !processedDates.has(d.date)).length

  return (
    <View className={`bf ${fontScaleClass}`}>
      {/* 页首徽标 */}
      <View className='bf-header'>
        <View className='bf-badge'>
          <Text className='bf-badge-num'>{pendingCount}</Text>
          <Text className='bf-badge-label'>天待补录</Text>
        </View>
        {pendingCount > 0 && (
          <Button
            className='btn btn-ghost bf-all-btn'
            loading={processing}
            onClick={handleAllNoSymptom}
          >
            一键全部无症状
          </Button>
        )}
      </View>

      {/* 缺记录日期列表 */}
      {loading ? (
        <AsyncState loading rows={3} />
      ) : error ? (
        <AsyncState error={error} onRetry={loadMissingDays} />
      ) : missingDays.length === 0 ? (
        <AsyncState emptyText='没有需要补录的日期' emptyHint='保持连续记录，数据更有参考价值' />
      ) : (
        <View className='bf-list'>
          {missingDays.map((day) => {
            const isDone = processedDates.has(day.date)
            const editable = isEditable(day.date)

            return (
              <View key={day.date} className={`bf-row ${isDone ? 'bf-row--done' : ''}`}>
                <View className='bf-row-left'>
                  <Text className='bf-row-date'>{formatChineseDate(day.date)}</Text>
                  {isDone && (
                    <View className='badge'>
                      <Text className='badge-text'>已处理</Text>
                    </View>
                  )}
                </View>
                {!isDone && (
                  <View className='bf-row-actions'>
                    <View
                      className='bf-action bf-action--ghost'
                      onClick={() => handleNoSymptom(day.date)}
                    >
                      <Text className='bf-action-text'>无症状</Text>
                    </View>
                    <View
                      className={`bf-action bf-action--primary ${!editable ? 'bf-action--disabled' : ''}`}
                      onClick={() => editable && handleOpenForm(day.date)}
                    >
                      <Text className='bf-action-text'>补记</Text>
                    </View>
                  </View>
                )}
              </View>
            )
          })}
        </View>
      )}

      {/* 补记底部弹出表单 */}
      {showForm && form && (
        <View className='bf-mask' onClick={() => setShowForm(false)}>
          <View className='bf-sheet' onClick={(e) => e.stopPropagation()}>
            <View className='bf-sheet-header'>
              <Text className='bf-sheet-title'>
                补录 {formatChineseDate(form.date)}
              </Text>
              <View className='bf-sheet-close' onClick={() => setShowForm(false)}>
                <Text className='bf-sheet-close-text'>✕</Text>
              </View>
            </View>

            {/* 时段选择 */}
            <View className='bf-form-section'>
              <Text className='bf-form-label'>时段</Text>
              <View className='bf-form-slots'>
                {SLOT_LIST.map((s) => (
                  <View
                    key={s.slot}
                    className={`bf-form-slot ${form.slot === s.slot ? 'bf-form-slot--active' : ''}`}
                    onClick={() => setForm({ ...form, slot: s.slot as Slot })}
                  >
                    <Text className='bf-form-slot-text'>{s.label}</Text>
                  </View>
                ))}
              </View>
            </View>

            {/* 症状选择 + 程度 */}
            <View className='bf-form-section'>
              <Text className='bf-form-label'>症状及大致程度</Text>
              <View className='bf-form-symptoms'>
                {SYMPTOM_LIST.map((item) => {
                  const isActive = form.symptoms.has(item.code)
                  return (
                    <View key={item.code} className='bf-form-symp-row'>
                      <View
                        className={`bf-form-symp-pill ${isActive ? 'bf-form-symp-pill--active' : ''}`}
                        onClick={() => toggleFormSymptom(item.code)}
                      >
                        <Text className='bf-form-symp-text'>{item.label}</Text>
                      </View>
                      {isActive && (
                        <View className='bf-form-symp-severity'>
                          <Slider
                            className='bf-form-slider'
                            min={0}
                            max={10}
                            step={1}
                            value={form.symptoms.get(item.code) || DEFAULT_SEVERITY}
                            activeColor='#12B886'
                            backgroundColor='#D5E0DD'
                            blockColor='#12B886'
                            blockSize={20}
                            onChange={(e) =>
                              changeFormSeverity(item.code, e.detail.value as number)
                            }
                          />
                          <Text className='bf-form-severity-val'>
                            {form.symptoms.get(item.code) || DEFAULT_SEVERITY}
                          </Text>
                        </View>
                      )}
                    </View>
                  )
                })}
              </View>
            </View>

            {/* 提交 */}
            <Button
              className='btn btn-primary bf-sheet-submit'
              loading={processing}
              disabled={form.symptoms.size === 0}
              onClick={handleSubmitBackfill}
            >
              提交补录
            </Button>
          </View>
        </View>
      )}
    </View>
  )
}