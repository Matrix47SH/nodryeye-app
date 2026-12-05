import { useState, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text, Image } from '@tarojs/components'
import { callCloud, handleCloudError } from '../../utils/cloud'
import { useFontScaleClass } from '../../utils/font-scale'
import './index.scss'

/**
 * 我的收藏（患者收藏的图文卡片）
 *
 * 收藏是内驱动作的沉淀位：患者在开屏图文 / 知识页把「对自己有用」的
 * 干眼护理知识收进来，这里就是那份收集 —— 不计分、不排行，
 * 让「我攒下来的东西」本身成为坚持的理由。
 */

interface FavSlide {
  id: string
  title: string
  subtitle: string
  body: string
  link: string
  image_url: string
  theme: string
  kind: string
  favorited_at?: number
}

const KIND_LABEL: Record<string, string> = {
  brand: '不干眼星球',
  feature: '怎么用',
  tip: '干眼小知识',
}

const THEME_GRADIENT: Record<string, string> = {
  brand: 'linear-gradient(160deg, #0A5C44 0%, #063D2E 100%)',
  moss: 'linear-gradient(160deg, #3D6B57 0%, #294A3C 100%)',
  warm: 'linear-gradient(160deg, #FF9500 0%, #C2410C 100%)',
  night: 'linear-gradient(160deg, #1F2933 0%, #0B1220 100%)',
}

/** 时间戳 → M/D（收藏时间展示） */
function formatDay(ts?: number) {
  if (!ts) return ''
  const d = new Date(ts)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

export default function FavoritesPage() {
  const fontScaleClass = useFontScaleClass()
  const [slides, setSlides] = useState<FavSlide[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      const res = (await callCloud('patient', {
        action: 'listMySlideFavorites',
      })) as {
        ok: boolean
        message?: string
        data?: { slides: FavSlide[] }
      }
      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '加载失败'), '加载失败')
        return
      }
      setSlides(res.data?.slides || [])
    } catch (err) {
      handleCloudError(err, '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useDidShow(() => {
    // 从知识页返回时刷新（可能刚取消了收藏）
    load()
  })

  /** 点收藏卡片：有正文进阅读页，没正文走配置的跳转（口径同开屏） */
  const handleTap = useCallback((slide: FavSlide) => {
    if (slide.body && slide.body.trim()) {
      Taro.navigateTo({
        url: `/pages/knowledge/index?id=${encodeURIComponent(slide.id)}`,
      }).catch(() => {})
      return
    }
    if (slide.link && slide.link.startsWith('/')) {
      Taro.navigateTo({ url: slide.link }).catch(() => {})
    }
  }, [])

  if (loading) {
    return (
      <View className={`page favs ${fontScaleClass}`}>
        <View className='favs-loading'>加载中…</View>
      </View>
    )
  }

  return (
    <View className={`page favs ${fontScaleClass}`}>
      <View className='favs-head'>
        <Text className='t-title favs-title'>我的收藏</Text>
        <Text className='t-caption favs-sub'>
          你沉淀下来的干眼护理知识{slides.length > 0 ? ` · 共 ${slides.length} 张` : ''}
        </Text>
      </View>

      {slides.length === 0 ? (
        <View className='favs-empty'>
          <Text className='favs-empty-icon'>♡</Text>
          <Text className='favs-empty-title'>还没有收藏</Text>
          <Text className='favs-empty-hint'>
            在开屏图文或知识页点「收藏」，把有用的干眼护理知识存下来
          </Text>
          <View
            className='btn btn-primary favs-empty-btn'
            onClick={() => Taro.reLaunch({ url: '/pages/splash/index' })}
          >
            <Text>去看看图文</Text>
          </View>
        </View>
      ) : (
        <View className='favs-list'>
          {slides.map((slide) => (
            <View key={slide.id} className='fav-card tap' onClick={() => handleTap(slide)}>
              <View
                className='fav-thumb'
                style={{ background: THEME_GRADIENT[slide.theme] || THEME_GRADIENT.brand }}
              >
                {slide.image_url ? (
                  <Image className='fav-thumb-img' src={slide.image_url} mode='aspectFill' />
                ) : null}
              </View>
              <View className='fav-main'>
                {slide.kind && KIND_LABEL[slide.kind] ? (
                  <Text className='fav-kind'>{KIND_LABEL[slide.kind]}</Text>
                ) : null}
                <Text className='fav-title'>{slide.title}</Text>
                {slide.subtitle ? <Text className='fav-subtitle'>{slide.subtitle}</Text> : null}
              </View>
              <View className='fav-side'>
                <Text className='fav-day'>{formatDay(slide.favorited_at)}</Text>
                <Text className='fav-arrow'>›</Text>
              </View>
            </View>
          ))}
        </View>
      )}
    </View>
  )
}
