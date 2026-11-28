import { View, Text } from '@tarojs/components'
import './index.scss'

interface Props {
  /** 加载中 */
  loading?: boolean
  /** 加载失败 */
  error?: string | null
  /** 重试回调 */
  onRetry?: () => void
  /** 骨架屏行数 */
  rows?: number
  /** 空状态文案 */
  emptyText?: string
  /** 空状态补充说明 */
  emptyHint?: string
}

const SKELETON_ROWS = 3

/**
 * 统一的异步状态容器
 *
 * - loading → 骨架屏（比 spinner 更符合 iOS 观感，且不跳动）
 * - error   → 明确文案 + 重试按钮
 * - empty   → 引导文案
 */
export default function AsyncState({
  loading = false,
  error = null,
  onRetry,
  rows = SKELETON_ROWS,
  emptyText,
  emptyHint,
}: Props) {
  if (loading) {
    return (
      <View className='as'>
        {Array.from({ length: rows }).map((_, i) => (
          <View key={i} className='as-skeleton'>
            <View className='as-skeleton-line as-skeleton-line--title' />
            <View className='as-skeleton-line' />
            <View className='as-skeleton-line as-skeleton-line--short' />
          </View>
        ))}
      </View>
    )
  }

  if (error) {
    return (
      <View className='as as--error'>
        <Text className='as-error-icon'>⚠️</Text>
        <Text className='as-error-text'>{error}</Text>
        {onRetry && (
          <View className='as-retry' onClick={onRetry}>
            <Text className='as-retry-text'>重试</Text>
          </View>
        )}
      </View>
    )
  }

  if (emptyText) {
    return (
      <View className='as as--empty'>
        <Text className='as-empty-text'>{emptyText}</Text>
        {emptyHint && <Text className='as-empty-hint'>{emptyHint}</Text>}
      </View>
    )
  }

  return null
}
