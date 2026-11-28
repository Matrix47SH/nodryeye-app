import { View, Text, Slider } from '@tarojs/components'
import { SEVERITY_PRESETS, getSeverityLevel } from '../../utils/heatmap'
import './index.scss'

interface Props {
  value: number
  onChange: (value: number) => void
}

/**
 * 快捷严重度滑块
 *
 * 一个滑块定基调 + 5 档快捷按钮，把原来 9 个滑块压缩为 1 个。
 * 触控目标 ≥88rpx，符合 iOS HIG。
 */
export default function QuickSlider({ value, onChange }: Props) {
  const level = getSeverityLevel(value)

  return (
    <View className='card qs'>
      <View className='qs-head'>
        <Text className='t-eyebrow'>此刻的感觉</Text>
        <Text className='qs-head-value' style={{ color: level.color }}>
          {value}
        </Text>
      </View>

      <View className='qs-slider-row'>
        <Text className='qs-scale'>无</Text>
        <Slider
          className='qs-slider'
          min={0}
          max={10}
          step={1}
          value={value}
          activeColor={level.color}
          backgroundColor='#E5E5EA'
          blockColor={level.color}
          blockSize={28}
          onChange={(e) => onChange(e.detail.value as number)}
          onChanging={(e) => onChange(e.detail.value as number)}
        />
        <Text className='qs-scale'>重</Text>
      </View>

      <View className='qs-presets'>
        {SEVERITY_PRESETS.map((p) => (
          <View
            key={p.value}
            className={`qs-preset ${value === p.value ? 'qs-preset--active' : ''}`}
            onClick={() => onChange(p.value)}
          >
            <View className='qs-preset-dot' style={{ background: p.color }} />
            <Text className='qs-preset-text' style={value === p.value ? { color: p.color } : undefined}>
              {p.label}
            </Text>
          </View>
        ))}
      </View>
    </View>
  )
}
