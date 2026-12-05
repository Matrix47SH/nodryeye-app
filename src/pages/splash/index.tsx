import { useState, useEffect, useCallback, useRef } from 'react'
import Taro from '@tarojs/taro'
import { View, Text, Swiper, SwiperItem, Image } from '@tarojs/components'
import { callCloud } from '../../utils/cloud'
import './index.scss'

/** 开屏 Hero 图文（onboarding_slide 集合） */
interface Slide {
  id: string
  image_url: string
  title: string
  subtitle: string
  body: string
  link: string
  theme: string
  kind: string
  order: number
  /** 当前患者是否已收藏（后端按 openid 标注） */
  favorited?: boolean
}

/** 内容类型的眉标（与 admin 后台「内容类型」一一对应） */
const KIND_LABEL: Record<string, string> = {
  brand: '不干眼星球',
  feature: '怎么用',
  tip: '干眼小知识',
}

/** 无图时的兜底配色主题 */
const THEME_GRADIENT: Record<string, string> = {
  brand: 'linear-gradient(160deg, #0A5C44 0%, #063D2E 100%)',
  moss: 'linear-gradient(160deg, #3D6B57 0%, #294A3C 100%)',
  warm: 'linear-gradient(160deg, #FF9500 0%, #C2410C 100%)',
  night: 'linear-gradient(160deg, #1F2933 0%, #0B1220 100%)',
}

export default function SplashPage() {
  const [slides, setSlides] = useState<Slide[]>([])
  const [current, setCurrent] = useState(0)
  /** 触摸起点横坐标（判断「在最后一屏继续滑动」这个手势） */
  const touchStartX = useRef(0)

  /** 加载运营配置的图文；没有配置则直接进首页 */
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
        console.error('加载开屏图文失败', err)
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

  /**
   * 点击 slide：有正文进阅读页，没正文走配置的跳转链接
   *
   * 为什么正文优先：干眼小知识这类内容，标题下往往还有一段「具体怎么做」——
   * 只跳一个页面入口等于把最有用的那段内容丢了。
   */
  const handleSlideTap = useCallback((slide: Slide) => {
    if (slide.body && slide.body.trim()) {
      Taro.navigateTo({
        url: `/pages/knowledge/index?id=${encodeURIComponent(slide.id)}`,
      }).catch(() => {})
      return
    }
    if (slide.link && slide.link.startsWith('/')) {
      Taro.navigateTo({ url: slide.link }).catch(() => {
        // 链接无法打开时忽略，不打断引导流程
      })
    }
  }, [])

  /**
   * 收藏 / 取消收藏（内驱沉淀，不挂积分）
   *
   * 收藏的卡片进「我的收藏」—— 玩家主动收集对自己有用的干眼知识，
   * 这份「我攒下来的东西」本身就是坚持的动力。
   */
  const handleFavorite = useCallback(async (slide: Slide, index: number) => {
    try {
      const res = (await callCloud('patient', {
        action: 'toggleSlideFavorite',
        payload: { id: slide.id },
      })) as { ok: boolean; data?: { favorited: boolean } }
      if (!res || !res.ok) return
      const favorited = !!(res.data && res.data.favorited)
      setSlides((prev) => prev.map((s, i) => (i === index ? { ...s, favorited } : s)))
      Taro.showToast({
        title: favorited ? '已收藏，在「我的」里查看' : '已取消收藏',
        icon: 'none',
      })
    } catch {
      // 收藏失败不打断开屏引导
    }
  }, [])

  const handleTouchStart = useCallback((e: TouchEvent) => {
    const t = e.touches[0]
    if (t) touchStartX.current = t.clientX
  }, [])

  /**
   * 最后一屏继续向前滑 → 直接进首页
   *
   * Swiper 到最后一屏就没有「下一页」了，此时继续同方向滑动是明确的「我看完了」信号 ——
   * 不用再点一次按钮。阈值 50px 避免误触（普通翻页手势不会触发）。
   */
  const handleTouchEnd = useCallback(
    (e: TouchEvent) => {
      const t = e.changedTouches[0]
      if (!t) return
      const delta = t.clientX - touchStartX.current
      const isLast = current === slides.length - 1
      if (isLast && delta < -50) {
        handleStart()
      }
    },
    [current, slides.length, handleStart],
  )

  // slide 未加载完（或加载后已跳走）：品牌占位，避免白屏闪烁
  if (slides.length === 0) {
    return (
      <View className='splash splash--loading'>
        <Text className='splash-brand'>不干眼星球</Text>
      </View>
    )
  }

  const isLast = current === slides.length - 1

  return (
    <View
      className='splash'
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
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
                <View
                  className='splash-bg splash-bg--fallback'
                  style={{ background: THEME_GRADIENT[slide.theme] || THEME_GRADIENT.brand }}
                />
              )}
              <View className='splash-mask' />
              {/* 收藏按钮：点它不进详情（stopPropagation），只做收藏 */}
              <View
                className={`splash-fav tap${slide.favorited ? ' splash-fav--on' : ''}`}
                onClick={(e: any) => {
                  e.stopPropagation()
                  handleFavorite(slide, i)
                }}
              >
                <Text className='splash-fav-icon'>{slide.favorited ? '♥' : '♡'}</Text>
              </View>
              <View className='splash-text'>
                {slide.kind && KIND_LABEL[slide.kind] ? (
                  <View className='splash-kind'>
                    <Text className='splash-kind-text'>{KIND_LABEL[slide.kind]}</Text>
                  </View>
                ) : null}
                <Text className='splash-title'>{slide.title}</Text>
                {slide.subtitle ? <Text className='splash-subtitle'>{slide.subtitle}</Text> : null}
                {slide.body && slide.body.trim() ? (
                  <Text className='splash-more'>点开看详情 ›</Text>
                ) : null}
              </View>
            </View>
          </SwiperItem>
        ))}
      </Swiper>

      {/* 最后一屏显示「开始使用」；其余屏提示右滑 */}
      <View className='splash-cta'>
        {isLast ? (
          <View className='btn btn-primary splash-cta-btn tap' onClick={handleStart}>
            <Text className='splash-cta-text'>开始使用</Text>
          </View>
        ) : (
          <View className='splash-hint'>
            <Text className='splash-hint-text'>右滑继续 · 共 {slides.length} 屏</Text>
          </View>
        )}
      </View>
    </View>
  )
}
