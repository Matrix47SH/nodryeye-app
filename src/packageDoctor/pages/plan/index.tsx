import { useState, useCallback } from 'react'
import Taro from '@tarojs/taro'
import { View, Text, Input, Button } from '@tarojs/components'
import { useFontScaleClass } from '../../../utils/font-scale'
import { callDoctor } from '../../utils/auth'
import { INTERVENTION_CATEGORIES, PRESET_ITEMS } from '../../../utils/constants'
import './index.scss'

/** 方案条目 */
interface PlanItem {
  category: string
  item_name: string
  instruction: string
  freq_per_day: number
  duration_days: number
}

export default function DoctorPlanPage() {
  const fontScaleClass = useFontScaleClass()
  /** 路由参数惰性初始化（useEffect + setState 会与提交时的读取竞态） */
  const [patientId] = useState(() => {
    const params = (Taro.getCurrentInstance() as any)?.router?.params || {}
    return params.patientId || ''
  })
  const [userCode] = useState(() => {
    const params = (Taro.getCurrentInstance() as any)?.router?.params || {}
    return params.userCode ? decodeURIComponent(params.userCode) : ''
  })
  const [title, setTitle] = useState('')
  const [items, setItems] = useState<PlanItem[]>([])
  const [category, setCategory] = useState('drug')
  const [submitting, setSubmitting] = useState(false)

  /** 加一个预置项目 */
  const addPreset = useCallback(
    (name: string) => {
      if (items.some((i) => i.item_name === name)) {
        Taro.showToast({ title: '已添加', icon: 'none' })
        return
      }
      setItems((prev) => [
        ...prev,
        {
          category,
          item_name: name,
          instruction: '',
          freq_per_day: 2,
          duration_days: 30,
        },
      ])
    },
    [items, category]
  )

  /** 移除条目 */
  const removeItem = useCallback((idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx))
  }, [])

  /** 修改条目 */
  const updateItem = useCallback((idx: number, patch: Partial<PlanItem>) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)))
  }, [])

  /** 提交方案 */
  const handleSubmit = useCallback(async () => {
    if (submitting) return
    if (!title.trim()) {
      Taro.showToast({ title: '请填写方案名称', icon: 'none' })
      return
    }
    if (items.length === 0) {
      Taro.showToast({ title: '请至少添加一项护理内容', icon: 'none' })
      return
    }

    setSubmitting(true)
    try {
      const res = await callDoctor('createCarePlan', {
        patientId,
        title: title.trim(),
        items,
      })
      if (!res || !res.ok) {
        Taro.showToast({ title: res?.message || '提交失败', icon: 'none', duration: 2500 })
        return
      }
      Taro.showToast({ title: '方案已生效', icon: 'success' })
      setTimeout(() => Taro.navigateBack(), 800)
    } catch (err) {
      Taro.showToast({ title: '网络异常', icon: 'none' })
    } finally {
      setSubmitting(false)
    }
  }, [title, items, patientId, submitting])

  const presetForCategory = PRESET_ITEMS.filter((p) => p.category === category)

  return (
    <View className={`dpl ${fontScaleClass}`}>
      {/* 头部 */}
      <View className='dpl-head'>
        <Text className='t-eyebrow'>CARE PLAN · 开护理方案</Text>
        <Text className='t-title dpl-title'>{userCode || '患者'}</Text>
      </View>

      {/* 方案名称 */}
      <View className='dpl-section'>
        <Text className='dpl-label'>方案名称</Text>
        <Input
          className='dpl-input'
          value={title}
          maxlength={50}
          placeholder='如：干眼急性期护理方案'
          placeholderClass='dpl-placeholder'
          onInput={(e) => setTitle(e.detail.value)}
        />
      </View>

      {/* 选择分类 */}
      <View className='dpl-section'>
        <Text className='dpl-label'>选择护理分类</Text>
        <View className='dpl-cats'>
          {INTERVENTION_CATEGORIES.map((c) => (
            <View
              key={c.key}
              className={`dpl-cat ${category === c.key ? 'dpl-cat--active' : ''}`}
              onClick={() => setCategory(c.key)}
            >
              <Text
                className={`dpl-cat-text ${category === c.key ? 'dpl-cat-text--active' : ''}`}
              >
                {c.label}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {/* 预置项目 */}
      <View className='dpl-section'>
        <Text className='dpl-label'>点击添加</Text>
        <View className='dpl-presets'>
          {presetForCategory.map((p) => (
            <View key={p.name} className='dpl-preset' onClick={() => addPreset(p.name)}>
              <Text className='dpl-preset-text'>+ {p.name}</Text>
            </View>
          ))}
        </View>
      </View>

      {/* 已选条目 */}
      <View className='dpl-section'>
        <Text className='dpl-label'>方案内容（{items.length}）</Text>
        {items.length === 0 ? (
          <View className='dpl-empty'>
            <Text className='dpl-empty-text'>还没有添加护理内容</Text>
          </View>
        ) : (
          <View className='dpl-items'>
            {items.map((item, idx) => (
              <View key={`${item.item_name}-${idx}`} className='dpl-item'>
                <View className='dpl-item-head'>
                  <Text className='dpl-item-name'>{item.item_name}</Text>
                  <View className='dpl-item-remove' onClick={() => removeItem(idx)}>
                    <Text className='dpl-item-remove-text'>移除</Text>
                  </View>
                </View>

                <Input
                  className='dpl-item-input'
                  value={item.instruction}
                  maxlength={100}
                  placeholder='护理说明（选填）'
                  placeholderClass='dpl-placeholder'
                  onInput={(e) => updateItem(idx, { instruction: e.detail.value })}
                />

                <View className='dpl-item-params'>
                  <View className='dpl-param'>
                    <Text className='dpl-param-label'>每日次数</Text>
                    <View className='dpl-stepper'>
                      <View
                        className='dpl-step'
                        onClick={() =>
                          updateItem(idx, {
                            freq_per_day: Math.max(1, item.freq_per_day - 1),
                          })
                        }
                      >
                        <Text className='dpl-step-text'>−</Text>
                      </View>
                      <Text className='dpl-step-value'>{item.freq_per_day}</Text>
                      <View
                        className='dpl-step'
                        onClick={() =>
                          updateItem(idx, {
                            freq_per_day: Math.min(10, item.freq_per_day + 1),
                          })
                        }
                      >
                        <Text className='dpl-step-text'>+</Text>
                      </View>
                    </View>
                  </View>

                  <View className='dpl-param'>
                    <Text className='dpl-param-label'>持续天数</Text>
                    <View className='dpl-stepper'>
                      <View
                        className='dpl-step'
                        onClick={() =>
                          updateItem(idx, {
                            duration_days: Math.max(1, item.duration_days - 7),
                          })
                        }
                      >
                        <Text className='dpl-step-text'>−</Text>
                      </View>
                      <Text className='dpl-step-value'>{item.duration_days}</Text>
                      <View
                        className='dpl-step'
                        onClick={() =>
                          updateItem(idx, {
                            duration_days: Math.min(365, item.duration_days + 7),
                          })
                        }
                      >
                        <Text className='dpl-step-text'>+</Text>
                      </View>
                    </View>
                  </View>
                </View>
              </View>
            ))}
          </View>
        )}
      </View>

      {/* 提交 */}
      <View className='action-bar'>
        <Button
          className='btn btn-primary btn-block'
          loading={submitting}
          disabled={items.length === 0 || !title.trim()}
          onClick={handleSubmit}
        >
          {submitting ? '提交中' : '发布方案'}
        </Button>
      </View>
    </View>
  )
}
