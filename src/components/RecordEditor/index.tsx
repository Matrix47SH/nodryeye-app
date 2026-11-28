import { useState, useMemo, useCallback, useEffect } from 'react'
import { View, Text, Button, Slider } from '@tarojs/components'
import { SYMPTOM_LIST } from '../../utils/constants'
import type { SymptomCode } from '../../utils/types'
import './index.scss'

/** 待编辑的症状项 */
export interface EditableSymptom {
  code: SymptomCode
  label: string
  severity: number
}

interface Props {
  /** 弹层可见 */
  visible: boolean
  /** 日期文案 */
  dateLabel: string
  /** 记录时间文案 */
  timeLabel?: string
  /** 原始症状列表 */
  symptoms: EditableSymptom[]
  /** 保存（提交新症状数组） */
  onSave: (symptoms: EditableSymptom[]) => void
  /** 删除整条记录 */
  onDelete: () => void
  /** 关闭 */
  onClose: () => void
  /** 提交中 */
  submitting?: boolean
}

export default function RecordEditor({
  visible,
  dateLabel,
  timeLabel,
  symptoms,
  onSave,
  onDelete,
  onClose,
  submitting = false,
}: Props) {
  const [selected, setSelected] = useState<Set<SymptomCode>>(new Set())
  const [severities, setSeverities] = useState<Record<string, number>>({})

  // 每次打开时用传入的原始值重置本地编辑态
  const [lastKey, setLastKey] = useState('')
  const key = `${dateLabel}|${timeLabel || ''}|${symptoms.map((s) => s.code).join(',')}`

  useEffect(() => {
    if (!visible || key === lastKey) return
    setLastKey(key)
    setSelected(new Set(symptoms.map((s) => s.code)))
    const init: Record<string, number> = {}
    symptoms.forEach((s) => {
      init[s.code] = s.severity
    })
    setSeverities(init)
  }, [visible, key, lastKey, symptoms])

  const toggle = useCallback((code: SymptomCode) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(code)) next.delete(code)
      else next.add(code)
      return next
    })
  }, [])

  const changeSeverity = useCallback((code: SymptomCode, value: number) => {
    setSeverities((prev) => ({ ...prev, [code]: value }))
  }, [])

  const selectedList = useMemo(
    () =>
      Array.from(selected).map((code) => ({
        code,
        label: SYMPTOM_LIST.find((s) => s.code === code)?.label || code,
        severity: severities[code] ?? 3,
      })),
    [selected, severities],
  )

  if (!visible) return null

  return (
    <View className='re-mask' onClick={onClose}>
      <View className='re-sheet' onClick={(e) => e.stopPropagation()}>
        <View className='re-header'>
          <View className='re-header-text'>
            <Text className='re-title'>编辑记录</Text>
            <Text className='re-sub'>
              {dateLabel}
              {timeLabel ? ` · ${timeLabel}` : ''}
            </Text>
          </View>
          <View className='re-close' onClick={onClose}>
            <Text className='re-close-text'>✕</Text>
          </View>
        </View>

        {/* 症状选择 */}
        <View className='re-section'>
          <Text className='re-label'>症状</Text>
          <View className='re-chips'>
            {SYMPTOM_LIST.map((item) => {
              const isOn = selected.has(item.code)
              return (
                <View
                  key={item.code}
                  className={`re-chip ${isOn ? 're-chip--on' : ''}`}
                  onClick={() => toggle(item.code)}
                >
                  <Text className='re-chip-text'>{item.label}</Text>
                </View>
              )
            })}
          </View>
        </View>

        {/* 程度调节 */}
        {selectedList.length > 0 && (
          <View className='re-section'>
            <Text className='re-label'>程度（0 最轻 · 10 最重）</Text>
            {selectedList.map((s) => (
              <View key={s.code} className='re-sev'>
                <View className='re-sev-head'>
                  <Text className='re-sev-name'>{s.label}</Text>
                  <Text className='re-sev-value'>{s.severity}/10</Text>
                </View>
                <Slider
                  className='re-slider'
                  min={0}
                  max={10}
                  step={1}
                  value={s.severity}
                  activeColor='#0A5C44'
                  backgroundColor='#E5E5EA'
                  blockColor='#0A5C44'
                  blockSize={18}
                  onChange={(e) => changeSeverity(s.code, e.detail.value as number)}
                  onChanging={(e) => changeSeverity(s.code, e.detail.value as number)}
                />
              </View>
            ))}
          </View>
        )}

        {/* 操作 */}
        <View className='re-actions'>
          <Button className='btn btn-ghost re-action' onClick={onDelete} disabled={submitting}>
            删除
          </Button>
          <Button
            className='btn btn-primary re-action'
            disabled={selectedList.length === 0 || submitting}
            loading={submitting}
            onClick={() => onSave(selectedList)}
          >
            保存
          </Button>
        </View>
      </View>
    </View>
  )
}
