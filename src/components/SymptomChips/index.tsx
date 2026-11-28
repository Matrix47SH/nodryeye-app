import { useState } from 'react'
import { View, Text, ScrollView, Slider } from '@tarojs/components'
import { SYMPTOM_LIST } from '../../utils/constants'
import { getSeverityLevel } from '../../utils/heatmap'
import type { SymptomCode } from '../../utils/types'
import './index.scss'

interface Props {
  selected: Set<SymptomCode>
  /** 选中的症状继承整体滑块值；可单独微调 */
  severities: Record<SymptomCode, number>
  baseSeverity: number
  onToggle: (code: SymptomCode) => void
  onSeverityChange: (code: SymptomCode, value: number) => void
}

/**
 * 症状 chip 横滑列表
 *
 * 选中项继承 QuickSlider 的整体滑块值，展开后可单独微调。
 */
export default function SymptomChips({
  selected,
  severities,
  baseSeverity,
  onToggle,
  onSeverityChange,
}: Props) {
  const activeCount = selected.size
  const [expanded, setExpanded] = useState(false)

  return (
    <View className='card sc'>
      <View className='sc-head' onClick={() => setExpanded((v) => !v)}>
        <Text className='t-eyebrow'>症状</Text>
        <View className='sc-head-right'>
          <Text className='t-caption'>{activeCount > 0 ? `已选 ${activeCount} 项` : '可多选'}</Text>
          <Text className={`sc-caret ${expanded ? 'sc-caret--open' : ''}`}>▾</Text>
        </View>
      </View>

      {/* 收起态：只露已选摘要，点标题展开 */}
      {!expanded && activeCount > 0 && (
        <View className='sc-brief'>
          {Array.from(selected).map((code) => {
            const item = SYMPTOM_LIST.find((s) => s.code === code)!
            const level = getSeverityLevel(severities[code])
            return (
              <Text key={code} className='sc-brief-item' style={{ color: level.color }}>
                {item.label} {severities[code]}
              </Text>
            )
          })}
        </View>
      )}

      {expanded && (
        <ScrollView className='sc-scroll' scrollX enhanced showScrollbar={false}>
        <View className='sc-row'>
          {SYMPTOM_LIST.map((item) => {
            const isActive = selected.has(item.code)
            const sev = isActive ? severities[item.code] : baseSeverity
            const level = getSeverityLevel(sev)
            return (
              <View
                key={item.code}
                className={`sc-chip ${isActive ? 'sc-chip--active' : ''}`}
                style={isActive ? { background: level.color } : undefined}
                onClick={() => onToggle(item.code)}
              >
                <Text className='sc-chip-text' style={isActive ? { color: '#FFFFFF' } : undefined}>
                  {item.label}
                </Text>
                {isActive && <Text className='sc-chip-sev'>{sev}</Text>}
              </View>
            )
          })}
        </View>
      </ScrollView>
      )}

      {expanded && activeCount > 0 && (
        <View className='sc-detail'>
          {Array.from(selected).map((code) => {
            const item = SYMPTOM_LIST.find((s) => s.code === code)!
            const sev = severities[code]
            const level = getSeverityLevel(sev)
            return (
              <View key={code} className='sc-detail-row'>
                <View className='sc-detail-tag' style={{ background: level.color }}>
                  <Text className='sc-detail-tag-text'>{item.label}</Text>
                </View>
                <Text className='sc-detail-value' style={{ color: level.color }}>
                  {sev}
                </Text>
                <View className='sc-detail-slider'>
                  <Slider
                    min={0}
                    max={10}
                    step={1}
                    value={sev}
                    activeColor={level.color}
                    backgroundColor='#E5E5EA'
                    blockColor={level.color}
                    blockSize={20}
                    onChange={(e) => onSeverityChange(code, e.detail.value as number)}
                  />
                </View>
              </View>
            )
          })}
        </View>
      )}
    </View>
  )
}
