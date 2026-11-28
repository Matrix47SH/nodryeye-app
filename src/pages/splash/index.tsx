import { useState, useEffect, useCallback } from 'react'
import Taro from '@tarojs/taro'
import { View, Text, Swiper, SwiperItem, Image } from '@tarojs/components'
import { callCloud } from '../../utils/cloud'
import './index.scss'

/** 开屏引导 slide（onboarding_slide 集合） */
interface Slide {
  image_url: string
  title: string
  subtitle: string
  link: string
  order: number
}

export default function SplashPage() {
  const [slides, setSlides] = useState<Slide[]>([])
  const [current, setCurrent] = useState(0)

  /** 加载运营配置的引导页；没有配置则直接进首页 */
  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        const res = (await callCloud('patient', { action: 'getOnboardingSlides' })) as {
          ok: boolean
          message?: string
          data?: { slides: Slide[] }
        }
        const list = (res && res.ok && res.data && res.data.slides) || []
        if (cancelled) return
        if (list.length === 0) {
          Taro.reLaunch({ url: '/pages/index/index' })
          return
        }
        setSlides(list)
      } catch (err) {
        console.error('加载引导页失败', err)
        if (!cancelled) Taro.reLaunch({ url: '/pages/index/index' })
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [])

  /** 开始使用 → 进入首页 */
  const handleStart = useCallback(() => {
    Taro.reLaunch({ url: '/pages/index/index' })
  }, [])

  /** 点击 slide 里配置的跳转链接 */
  const handleSlideTap = useCallback((slide: Slide) => {
    if (slide.link && slide.link.startsWith('/')) {
      Taro.navigateTo({ url: slide.link }).catch(() => {
        // 链接无法打开时忽略，不打断引导流程
      })
    }
  }, [])

  // slide 未加载完（或加载后已跳走）：品牌占位，避免白屏闪烁
  if (slides.length === 0) {
    return (
      <View className='splash splash--loading'>
        <Text className='splash-brand'>不干眼星球</Text>
      </View>
    )
  }

  return (
    <View className='splash'>
      <Swiper
        className='splash-swiper'
        current={current}
        onChange={(e) => setCurrent(Number(e.detail.current))}
        indicatorDots={slides.length > 1}
        indicatorColor='rgba(255, 255, 255, 0.4)'
        indicatorActiveColor='#FFFFFF'
      >
        {slides.map((slide, i) => (
          <SwiperItem key={i}>
            <View className='splash-slide' onClick={() => handleSlideTap(slide)}>
              {slide.image_url ? (
                <Image className='splash-bg' src={slide.image_url} mode='aspectFill' />
              ) : (
                <View className='splash-bg splash-bg--fallback' />
              )}
              <View className='splash-mask' />
              <View className='splash-text'>
                <Text className='splash-title'>{slide.title}</Text>
                {slide.subtitle ? <Text className='splash-subtitle'>{slide.subtitle}</Text> : null}
              </View>
            </View>
          </SwiperItem>
        ))}
      </Swiper>

      {/* 最后一屏显示「开始使用」 */}
      {current === slides.length - 1 && (
        <View className='splash-cta'>
          <View className='btn btn-primary splash-cta-btn tap' onClick={handleStart}>
            <Text className='splash-cta-text'>开始使用</Text>
          </View>
        </View>
      )}
    </View>
  )
}
