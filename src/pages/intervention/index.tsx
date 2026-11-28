import { useState, useEffect, useCallback, useMemo } from 'react'
import Taro from '@tarojs/taro'
import { View, Text, Button, Input } from '@tarojs/components'
import { callCloud, handleCloudError } from '../../utils/cloud'
import RewardFeedback from '../../components/RewardFeedback/index'
import VoiceInput from '../../components/VoiceInput/index'
import { getSlot, getSlotLabel } from '../../utils/time'
import { setTodayPoints, getTotalPoints, setTotalPoints } from '../../store'
import { INTERVENTION_CATEGORIES, PRESET_ITEMS } from '../../utils/constants'
import { useFontScaleClass } from '../../utils/font-scale'
import type {
  InterventionCategory,
  Slot,
  UserSettings,
} from '../../utils/types'
import './index.scss'

const SETTINGS_KEY = 'user_settings_cache'
const CUSTOM_ITEMS_KEY = 'custom_intervention_items'

interface CustomItem {
  name: string
  category: InterventionCategory
}

const CATEGORY_COLOR: Record<InterventionCategory, string> = {
  drug: '#8E8E93',     // 药品 - 灰
  device: '#5AC8FA',   // 器械 - 蓝
  home: '#AF52DE',     // 居家 - 紫
  self: '#34C759',     // 自护理 - 绿
}

const CATEGORY_ICON: Record<InterventionCategory, string> = {
  drug: '💊',
  device: '🔧',
  home: '🏠',
  self: '🌿',
}

function loadCustomItems(): CustomItem[] {
  try {
    const raw = Taro.getStorageSync(CUSTOM_ITEMS_KEY)
    if (raw) return JSON.parse(raw) as CustomItem[]
  } catch {}
  return []
}

function saveCustomItems(items: CustomItem[]) {
  Taro.setStorageSync(CUSTOM_ITEMS_KEY, JSON.stringify(items))
}

export default function InterventionPage() {
  const fontScaleClass = useFontScaleClass()
  const [slot, setSlot] = useState<Slot>(1)
  const [slotLabel, setSlotLabel] = useState('')
  const [activeCategory, setActiveCategory] = useState<InterventionCategory>('drug')
  const [selectedItem, setSelectedItem] = useState<string | null>(null)
  const [count, setCount] = useState(1)
  const [durationMin, setDurationMin] = useState<string>('')
  const [submitting, setSubmitting] = useState(false)
  const [customItems, setCustomItems] = useState<CustomItem[]>([])
  const [showCustomDialog, setShowCustomDialog] = useState(false)
  const [customName, setCustomName] = useState('')
  const [customCategory, setCustomCategory] = useState<string>('')       // 选中的类别 key，空 = 新建分类
  const [newCategoryLabel, setNewCategoryLabel] = useState('')           // 新建分类名
  const [note, setNote] = useState('')
  const [showDone, setShowDone] = useState(false)
  const [earnedPoints, setEarnedPoints] = useState(0)
  const [streak, setStreak] = useState(0)
  const [submittedAt, setSubmittedAt] = useState(0)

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
    setCustomItems(loadCustomItems())
  }, [])

  const currentItems = useMemo(() => {
    const preset = PRESET_ITEMS.filter((p) => p.category === activeCategory)
    const custom = customItems.filter((c) => c.category === activeCategory)
    const presetNames = new Set(preset.map((p) => p.name))
    const uniqueCustom = custom.filter((c) => !presetNames.has(c.name))
    return [...preset, ...uniqueCustom]
  }, [activeCategory, customItems])

  const handleCategoryChange = useCallback((cat: InterventionCategory) => {
    setActiveCategory(cat)
    setSelectedItem(null)
    setCount(1)
    setDurationMin('')
  }, [])

  const handleSelectItem = useCallback((name: string) => {
    setSelectedItem((prev) => (prev === name ? null : name))
    setCount(1)
    setDurationMin('')
  }, [])

  const handleCountDelta = useCallback((delta: number) => {
    setCount((prev) => {
      const next = prev + delta
      if (next < 1) return 1
      if (next > 99) return 99
      return next
    })
  }, [])

  const handleDurationInput = useCallback((e) => {
    const val = e.detail.value as string
    if (val === '') {
      setDurationMin('')
      return
    }
    const num = parseInt(val, 10)
    if (!isNaN(num) && num >= 0 && num <= 600) {
      setDurationMin(val)
    }
  }, [])

  const handleConfirmCustom = useCallback(async () => {
    const name = customName.trim()
    if (!name || name.length > 30) {
      Taro.showToast({ title: '名称1-30字', icon: 'none' })
      return
    }
    // 需求 5：类别由用户选择，可选已有分类或新建分类
    const isNewCategory = customCategory === ''
    const label = newCategoryLabel.trim()
    if (isNewCategory && !label) {
      Taro.showToast({ title: '请填写新分类名', icon: 'none' })
      return
    }

    try {
      // 需求 7：写云端，立即对自己生效，同时进 admin 待审批队列
      const res = (await callCloud('patient', {
        action: 'submitCustomItem',
        payload: {
          name,
          category_key: isNewCategory ? undefined : customCategory,
          new_category_label: isNewCategory ? label : undefined,
        },
      })) as { ok: boolean; message?: string; data?: { category?: string } }

      if (!res || !res.ok) {
        Taro.showToast({ title: res?.message || '添加失败', icon: 'none' })
        return
      }

      const catKey = res.data?.category || customCategory
      // 本地缓存一份作离线兜底
      const updated = [...customItems, { name, category: catKey } as CustomItem]
      setCustomItems(updated)
      saveCustomItems(updated)

      setActiveCategory(catKey as typeof activeCategory)
      setSelectedItem(name)
      setShowCustomDialog(false)
      setCustomName('')
      setNewCategoryLabel('')
      Taro.showToast({ title: '已添加，仅自己可见', icon: 'success', duration: 1800 })
    } catch (err) {
      handleCloudError(err, '添加失败')
    }
  }, [customName, customCategory, newCategoryLabel, customItems])

  const handleSubmit = async () => {
    if (!selectedItem || submitting) return
    setSubmitting(true)

    const isCustom = !PRESET_ITEMS.some((p) => p.category === activeCategory && p.name === selectedItem)
    const duration = durationMin ? parseInt(durationMin, 10) : null

    try {
      // 单次云函数调用：干预 + day_status + 积分 一次事务写入
      const res = (await callCloud('patient', {
        action: 'submitRecord',
        payload: {
          slot,
          symptoms: [],
          interventions: [
            {
              category: activeCategory,
              item_name: selectedItem,
              custom: isCustom,
              count,
              duration_min: duration,
              note: note.slice(0, 100),
            },
          ],
          source: 'realtime',
        },
      })) as {
        ok: boolean
        message?: string
        data?: { earned: number; balance: number; todayPoints: number; streak: number }
      }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '保存失败'), '保存失败，请重试')
        return
      }

      const { earned = 0, todayPoints = 0, streak: newStreak = 0 } = res.data || {}
      setEarnedPoints(earned)
      setStreak(newStreak)
      setSubmittedAt(Date.now())
      if (earned > 0) {
        setTodayPoints(todayPoints)
        setTotalPoints(getTotalPoints() + earned)
      }
      setShowDone(true)
    } catch (err) {
      handleCloudError(err, '保存失败，请重试')
    } finally {
      setSubmitting(false)
    }
  }

  const handleReset = () => {
    setSelectedItem(null)
    setCount(1)
    setDurationMin('')
    setShowDone(false)
    setEarnedPoints(0)
    setStreak(0)
  }

  const hasSelection = selectedItem !== null
  const activeCatLabel = INTERVENTION_CATEGORIES.find((c) => c.key === activeCategory)?.label
  const activeColor = CATEGORY_COLOR[activeCategory]

  if (showDone) {
    return (
      <View className={`page iv ${fontScaleClass}`}>
        <View className='iv-done'>
          <RewardFeedback
            earned={earnedPoints}
            streak={streak}
            severity={3}
            trigger={submittedAt}
          />

          <Text className='t-eyebrow'>RECORDED · {slotLabel}</Text>
          <Text className='t-display iv-done-title'>已记录</Text>

          <View className='card iv-done-card'>
            <View className='iv-done-row'>
              <Text className='t-eyebrow iv-done-label'>分类</Text>
              <Text className='iv-done-value'>{activeCatLabel}</Text>
            </View>
            <View className='iv-done-row'>
              <Text className='t-eyebrow iv-done-label'>项目</Text>
              <Text className='iv-done-value'>{selectedItem}</Text>
            </View>
            <View className='iv-done-row'>
              <Text className='t-eyebrow iv-done-label'>次数</Text>
              <Text className='iv-done-value'>{count}</Text>
            </View>
            {durationMin && (
              <View className='iv-done-row'>
                <Text className='t-eyebrow iv-done-label'>时长</Text>
                <Text className='iv-done-value'>{durationMin} 分钟</Text>
              </View>
            )}
          </View>

          <View className='iv-done-actions'>
            <Button className='btn btn-primary' onClick={handleReset}>再记一条</Button>
            <Button className='btn btn-ghost' onClick={() => Taro.navigateBack()}>返回</Button>
          </View>
        </View>
      </View>
    )
  }

  return (
    <View className={`page iv ${fontScaleClass}`}>
      {/* 顶部 */}
      <View className='iv-head'>
        <Text className='t-eyebrow iv-eyebrow'>RECORD · 干预打卡</Text>
        <Text className='t-title iv-title'>做了哪些护理</Text>
        <View className='iv-slot'>
          <View className='iv-slot-dot' />
          <Text className='iv-slot-text'>{slotLabel}</Text>
        </View>
      </View>

      {/* 分类选择 - 2x2 网格 + 彩色 */}
      <View className='card iv-card'>
        <View className='iv-card-head'>
          <Text className='t-eyebrow'>01 · 选择分类</Text>
        </View>
        <View className='iv-cats'>
          {INTERVENTION_CATEGORIES.map((cat) => {
            const isActive = activeCategory === cat.key
            const color = CATEGORY_COLOR[cat.key]
            return (
              <View
                key={cat.key}
                className={`iv-cat ${isActive ? 'iv-cat--active' : ''}`}
                onClick={() => handleCategoryChange(cat.key)}
                style={isActive ? { background: color, borderColor: color } : {}}
              >
                <Text className='iv-cat-icon'>{CATEGORY_ICON[cat.key]}</Text>
                <Text
                  className='iv-cat-label'
                  style={isActive ? { color: '#FFFFFF' } : { color }}
                >
                  {cat.label}
                </Text>
              </View>
            )
          })}
        </View>
      </View>

      {/* + 自定义（需求 4/5）：独立一行，突出显示，可新增分类或项目 */}
      <View className='iv-add-row' onClick={() => setShowCustomDialog(true)}>
        <View className='iv-add-icon'>
          <View className='iv-add-plus-h' />
          <View className='iv-add-plus-v' />
        </View>
        <View className='iv-add-body'>
          <Text className='iv-add-text'>+ 自定义</Text>
          <Text className='iv-add-sub'>新增分类或项目，仅自己可见，审核后对所有人生效</Text>
        </View>
      </View>

      {/* 项目选择 */}
      <View className='card iv-card'>
        <View className='iv-card-head'>
          <Text className='t-eyebrow'>02 · {activeCatLabel} 项目</Text>
        </View>
        <View className='iv-grid'>
          {currentItems.map((item) => {
            const isActive = selectedItem === item.name
            return (
              <View
                key={item.name}
                className={`iv-cell ${isActive ? 'iv-cell--active' : ''}`}
                onClick={() => handleSelectItem(item.name)}
                style={isActive ? { background: activeColor, borderColor: activeColor } : {}}
              >
                <Text
                  className='iv-cell-text'
                  style={isActive ? { color: '#FFFFFF' } : {}}
                >
                  {item.name}
                </Text>
                <View className={`iv-cell-mark ${isActive ? 'iv-cell-mark--on' : ''}`}>
                  {isActive && <Text className='iv-cell-mark-tick'>✓</Text>}
                </View>
              </View>
            )
          })}
        </View>
      </View>

      {/* 数量 + 时长 */}
      {hasSelection && (
        <View className='card iv-card'>
          <View className='iv-card-head'>
            <Text className='t-eyebrow'>03 · 数量 · 时长</Text>
          </View>

          <View className='iv-stepper-wrap'>
            <Text className='iv-stepper-label'>次数</Text>
            <View className='iv-stepper'>
              <View
                className={`iv-stepper-btn ${count <= 1 ? 'iv-stepper-btn--disabled' : ''}`}
                onClick={() => handleCountDelta(-1)}
              >
                <Text className='iv-stepper-sign'>−</Text>
              </View>
              <Text className='iv-stepper-value'>{count}</Text>
              <View
                className={`iv-stepper-btn ${count >= 99 ? 'iv-stepper-btn--disabled' : ''}`}
                onClick={() => handleCountDelta(1)}
              >
                <Text className='iv-stepper-sign'>+</Text>
              </View>
            </View>
          </View>

          <View className='iv-duration-wrap'>
            <Text className='iv-stepper-label'>时长 · 分钟</Text>
            <Input
              className='iv-duration-input'
              type='number'
              placeholder='可选'
              value={durationMin}
              onInput={handleDurationInput}
            />
          </View>
        </View>
      )}

      {/* 语音记录（需求 8）：转写结果填入备注 */}
      <View className='card iv-card'>
        <View className='iv-card-head'>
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
          {submitting ? '保存中' : '保存这次护理'}
        </Button>
      </View>

      {/* 自定义弹窗 */}
      {showCustomDialog && (
        <View className='iv-mask' onClick={() => setShowCustomDialog(false)}>
          <View className='iv-dialog' onClick={(e) => e.stopPropagation()}>
            <Text className='t-eyebrow'>NEW · 添加项目</Text>
            <Text className='t-title iv-dialog-title'>自定义项目</Text>

            {/* 类别选择（需求 5）：不默认当前分类，让用户自己选 */}
            <Text className='t-caption iv-dialog-cat'>选择类别</Text>
            <View className='iv-dialog-cats'>
              {INTERVENTION_CATEGORIES.map((c) => (
                <View
                  key={c.key}
                  className={`iv-dialog-cat-pill ${customCategory === c.key ? 'iv-dialog-cat-pill--on' : ''}`}
                  onClick={() => {
                    setCustomCategory(c.key)
                    setNewCategoryLabel('')
                  }}
                >
                  <Text className='iv-dialog-cat-pill-text'>{c.label}</Text>
                </View>
              ))}
              <View
                className={`iv-dialog-cat-pill ${customCategory === '' ? 'iv-dialog-cat-pill--on' : ''}`}
                onClick={() => setCustomCategory('')}
              >
                <Text className='iv-dialog-cat-pill-text'>+ 新建分类</Text>
              </View>
            </View>

            {/* 新建分类名 */}
            {customCategory === '' && (
              <Input
                className='iv-dialog-input'
                placeholder='新分类名，例如：中医理疗'
                maxlength={12}
                value={newCategoryLabel}
                onInput={(e) => setNewCategoryLabel(e.detail.value as string)}
              />
            )}

            <Input
              className='iv-dialog-input'
              placeholder='项目名，例如：热敷眼罩'
              maxlength={30}
              value={customName}
              onInput={(e) => setCustomName(e.detail.value as string)}
            />
            <View className='iv-dialog-actions'>
              <Button className='btn btn-ghost' onClick={() => setShowCustomDialog(false)}>取消</Button>
              <Button className='btn btn-primary' onClick={handleConfirmCustom}>确定</Button>
            </View>
          </View>
        </View>
      )}
    </View>
  )
}
