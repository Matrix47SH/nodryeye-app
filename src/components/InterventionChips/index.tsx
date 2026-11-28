import { useState } from 'react'
import { View, Text, ScrollView } from '@tarojs/components'
import { INTERVENTION_LABELS, INTERVENTION_COLORS } from '../../utils/heatmap'
import type { InterventionCategory } from '../../utils/types'
import './index.scss'

/** 快捷干预项：只放最常用的 4 个，其余走「更多」 */
export const QUICK_INTERVENTIONS: { name: string; category: InterventionCategory }[] = [
  { name: '热敷', category: 'home' },
  { name: '玻璃酸钠滴眼液', category: 'drug' },
  { name: '有意识眨眼', category: 'self' },
  { name: '20-20-20 休息', category: 'self' },
]

interface Props {
  selected: Set<string>
  onToggle: (name: string, category: InterventionCategory) => void
  onMore: () => void
}

/**
 * 干预 chip 横滑列表
 *
 * 只展示 4 个高频项，其余走「更多」跳转详细页。
 */
export default function InterventionChips({ selected, onToggle, onMore }: Props) {
  const [expanded, setExpanded] = useState(false)

  return (
    <View className='card ic'>
      <View className='ic-head' onClick={() => setExpanded((v) => !v)}>
        <Text className='t-eyebrow'>做了什么干预</Text>
        <View className='ic-head-right'>
          <Text className='t-caption'>{selected.size > 0 ? `已选 ${selected.size} 项` : '可多选'}</Text>
          <Text className={`ic-caret ${expanded ? 'ic-caret--open' : ''}`}>▾</Text>
        </View>
      </View>

      {/* 收起态：只露已选摘要，点标题展开 */}
      {!expanded && selected.size > 0 && (
        <View className='ic-brief'>
          {Array.from(selected).map((name) => {
            const item = QUICK_INTERVENTIONS.find((q) => q.name === name)
            const label = item ? INTERVENTION_LABELS[item.category] : ''
            return (
              <Text key={name} className='ic-brief-item'>
                {name}
                {label ? ` · ${label}` : ''}
              </Text>
            )
          })}
        </View>
      )}

      {expanded && (
      <ScrollView className='ic-scroll' scrollX enhanced showScrollbar={false}>
        <View className='ic-row'>
          {QUICK_INTERVENTIONS.map((item) => {
            const isActive = selected.has(item.name)
            const color = INTERVENTION_COLORS[item.category]
            return (
              <View
                key={item.name}
                className={`ic-chip ${isActive ? 'ic-chip--active' : ''}`}
                style={isActive ? { background: color } : undefined}
                onClick={() => onToggle(item.name, item.category)}
              >
                <Text className='ic-chip-text' style={isActive ? { color: '#FFFFFF' } : undefined}>
                  {item.name}
                </Text>
              </View>
            )
          })}
          <View className='ic-chip ic-chip--more' onClick={onMore}>
            <Text className='ic-chip-text'>更多</Text>
            <Text className='ic-chip-arrow'>›</Text>
          </View>
        </View>
      </ScrollView>
      )}

      {expanded && selected.size > 0 && (
        <View className='ic-summary'>
          {Array.from(selected).map((name) => {
            const item = QUICK_INTERVENTIONS.find((q) => q.name === name)
            const label = item ? INTERVENTION_LABELS[item.category] : ''
            return (
              <View key={name} className='ic-summary-tag'>
                <Text className='ic-summary-text'>
                  {name}
                  {label ? ` · ${label}` : ''}
                </Text>
              </View>
            )
          })}
        </View>
      )}
    </View>
  )
}
