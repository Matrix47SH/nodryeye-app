/**
 * 大字模式（全局）
 *
 * 小程序逻辑层没有 DOM，不能用 document.querySelector 改 class。
 * 方案：模块内维护当前值 + 订阅者，页面根节点绑定 class 名，
 * CSS 变量（--fs-*）在 .font-scale-large 上重定义，由 CSS 变量继承向下生效。
 */

import { useEffect, useState } from 'react'
import Taro from '@tarojs/taro'

export type FontScale = 'standard' | 'large'

const FONT_SCALE_KEY = 'font_scale'

type Listener = (value: FontScale) => void

const listeners = new Set<Listener>()

/** 从本地缓存读取当前字号档位 */
function readCache(): FontScale {
  try {
    const raw = Taro.getStorageSync(FONT_SCALE_KEY)
    if (raw === 'large' || raw === 'standard') return raw
  } catch {}
  return 'standard'
}

let current: FontScale = readCache()

/** 当前字号档位的 CSS class 名（standard 时返回空串） */
export function getFontScaleClass(): string {
  return current === 'large' ? 'font-scale-large' : ''
}

/** 设置字号档位：写缓存 + 通知所有订阅页面 */
export function setFontScale(value: FontScale): void {
  current = value
  try {
    Taro.setStorageSync(FONT_SCALE_KEY, value)
  } catch {}
  listeners.forEach((cb) => cb(value))
}

/**
 * 订阅字号变化
 *
 * 返回当前档位对应的 class 名，直接绑到页面根节点。
 */
export function useFontScaleClass(): string {
  const [scale, setScale] = useState<FontScale>(current)

  useEffect(() => {
    const listener: Listener = (value) => setScale(value)
    listeners.add(listener)
    // 首次订阅时同步一次最新值，避免其他页面已改而本页还是旧值
    setScale(current)
    return () => {
      listeners.delete(listener)
    }
  }, [])

  return scale === 'large' ? 'font-scale-large' : ''
}
