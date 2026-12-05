import { useState, useEffect, useCallback } from 'react'
import Taro, { useDidShow, useRouter } from '@tarojs/taro'
import { View, Text, Image } from '@tarojs/components'
import { callCloud, handleCloudError } from '../../utils/cloud'
import { useFontScaleClass } from '../../utils/font-scale'
import './index.scss'

/**
 * 图文详情页（干眼知识 / 功能说明）
 *
 * 从开屏 Hero 图文点进来：slide 有正文（body）时展示完整内容，
 * 没正文的 slide 走原来的 link 跳转，不进本页。
 *
 * 只读页面 —— 不做评论、不做分享激励，
 * 知识页的价值在于「读完知道该怎么做」，不是制造互动。
 */

interface Slide {
  id: string
  title: string
  subtitle: string
  body: string
  image_url: string
  theme: string
  kind: string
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

export default function KnowledgePage() {
  const fontScaleClass = useFontScaleClass()
  const router = useRouter()
  const [slide, setSlide] = useState<Slide | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    const id = router.params && router.params.id
    if (!id) {
      setLoading(false)
      return
    }
    try {
      const res = (await callCloud('patient', {
        action: 'getSlide',
        payload: { id },
      })) as {
        ok: boolean
        message?: string
        data?: { slide: Slide | null }
      }
      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '加载失败'), '加载失败')
        return
      }
      setSlide(res.data?.slide || null)
    } catch (err) {
      handleCloudError(err, '加载失败')
    } finally {
      setLoading(false)
    }
  }, [router.params])

  useEffect(() => {
    load()
  }, [load])

  useDidShow(() => {
    // 返回本页时若 id 变了重新拉（本页不缓存）
  })

  // 加载中
  if (loading) {
    return (
      <View className={`page knl ${fontScaleClass}`}>
        <View className='knl-loading'>加载中…</View>
      </View>
    )
  }

  // 内容已下线 / 找不到
  if (!slide) {
    return (
      <View className={`page knl ${fontScaleClass}`}>
        <View className='knl-empty'>
          <Text className='knl-empty-title'>内容已下线</Text>
          <Text className='knl-empty-sub'>这份内容暂时不可查看</Text>
          <View
            className='btn btn-primary knl-back'
            onClick={() => Taro.navigateBack()}
          >
            <Text>返回</Text>
          </View>
        </View>
      </View>
    )
  }

  const gradient = THEME_GRADIENT[slide.theme] || THEME_GRADIENT.brand

  return (
    <View className={`page knl ${fontScaleClass}`}>
      {/* 头图区：有图用图，无图用主题渐变 */}
      <View className='knl-hero'>
        {slide.image_url ? (
          <Image className='knl-hero-img' src={slide.image_url} mode='aspectFill' />
        ) : (
          <View className='knl-hero-fallback' style={{ background: gradient }} />
        )}
        <View className='knl-hero-mask' />
        <View className='knl-hero-text'>
          {slide.kind && KIND_LABEL[slide.kind] ? (
            <View className='knl-kind'>
              <Text className='knl-kind-text'>{KIND_LABEL[slide.kind]}</Text>
            </View>
          ) : null}
          <Text className='knl-title'>{slide.title}</Text>
          {slide.subtitle ? <Text className='knl-subtitle'>{slide.subtitle}</Text> : null}
        </View>
      </View>

      {/* 正文 */}
      <View className='knl-body'>
        {(slide.body || '')
          .split('\n')
          .map((para, i) => para.trim())
          .filter(Boolean)
          .map((para, i) => (
            <Text key={i} className='knl-para'>
              {para}
            </Text>
          ))}
      </View>

      {/* 底部说明：知识不替代诊断 */}
      <View className='knl-footer-note'>
        <Text className='knl-footer-text'>
          以上是日常护理常识，不构成诊疗建议。如有不适，请咨询眼科医生。
        </Text>
      </View>
    </View>
  )
}
