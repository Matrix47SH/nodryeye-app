import { useState, useEffect } from 'react'
import Taro from '@tarojs/taro'
import { View, Text, Button } from '@tarojs/components'
import { callCloud } from '../../utils/cloud'
import { DEFAULT_REMINDER_TIME, DEFAULT_WAKE_TIME } from '../../utils/constants'
import type { UserSettings } from '../../utils/types'
import { useFontScaleClass } from '../../utils/font-scale'
import './index.scss'

const SETTINGS_KEY = 'user_settings_cache'

const FEATURES = [
  { icon: '👁', color: '#0A5C44', title: '症状打卡', desc: '30 秒记录当日感受' },
  { icon: '💧', color: '#FF9500', title: '干预追踪', desc: '滴眼药、热敷、护理一目了然' },
  { icon: '📊', color: '#34C759', title: '趋势洞察', desc: '自动生成可视化周报' },
]

export default function Onboarding() {
  const fontScaleClass = useFontScaleClass()
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [consentChecked, setConsentChecked] = useState(false)
  const [fontScale, setFontScale] = useState<'standard' | 'large'>('standard')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    try {
      const cached = Taro.getStorageSync(SETTINGS_KEY)
      if (cached) {
        const settings = JSON.parse(cached) as UserSettings
        if (settings.onboarding_done) {
          Taro.switchTab({ url: '/pages/index/index' })
        }
      }
    } catch {}
  }, [])

  const handleStart = () => setStep(2)
  const handleDecline = () => Taro.exitMiniProgram()

  /**
   * 同步微信侧的隐私同意状态
   *
   * 微信要求：后台声明了隐私接口后，用户必须对隐私政策点过「同意」，
   * 否则 chooseMedia / 录音 这些接口会被拒绝。
   * 官方组件 <Button open-type="agreePrivacyAuthorization"> 在用户点击时
   * 才会把同意状态同步给微信 —— 回调里再放行后续操作。
   *
   * ⚠️ 两个回调都走这里：onClick 保证「勾了就能继续」（老基础库没有隐私
   * 组件回调时也能走通），onAgreeprivacyauthorization 保证「微信侧状态已同步」。
   * 两者都幂等 —— 重复调 setStep(3) 无副作用。
   */
  const handleConsent = () => {
    if (!consentChecked) return
    setStep(3)
  }

  const handleSave = async () => {
    if (saving) return
    setSaving(true)

    const now = Date.now()
    const settings: UserSettings = {
      wake_time: DEFAULT_WAKE_TIME,
      font_scale: fontScale,
      reminder_time: DEFAULT_REMINDER_TIME,
      consent_at: now,
      onboarding_done: true,
    }

    try {
      Taro.setStorageSync(SETTINGS_KEY, JSON.stringify(settings))
    } catch (err) {
      console.error('本地缓存写入失败', err)
    }

    try {
      await callCloud('patient', {
        action: 'saveSettings',
        payload: {
          font_scale: fontScale,
          consent_at: now,
          onboarding_done: true,
        },
      })
    } catch (err) {
      console.error('云端设置保存失败', err)
    }

    setSaving(false)
    Taro.switchTab({ url: '/pages/index/index' })
  }

  return (
    <View className={`page onboarding ${fontScaleClass}`}>
      {/* 进度条 */}
      <View className='onb-progress'>
        <View className={`onb-progress-dot ${step >= 1 ? 'onb-progress-dot--on' : ''}`} />
        <View className={`onb-progress-line ${step >= 2 ? 'onb-progress-line--on' : ''}`} />
        <View className={`onb-progress-dot ${step >= 2 ? 'onb-progress-dot--on' : ''}`} />
        <View className={`onb-progress-line ${step >= 3 ? 'onb-progress-line--on' : ''}`} />
        <View className={`onb-progress-dot ${step >= 3 ? 'onb-progress-dot--on' : ''}`} />
      </View>

      {/* Step 1 - 介绍 */}
      {step === 1 && (
        <View className='onb-step'>
          <View className='onb-hero'>
            <View className='onb-logo'>
              <Text className='onb-logo-emoji'>👁</Text>
            </View>
            <Text className='t-eyebrow onb-eyebrow'>EYE CARE · 干眼护理</Text>
            <Text className='t-display onb-title'>不干眼</Text>
            <Text className='t-display onb-title onb-title--alt'>星球</Text>
            <Text className='t-body onb-sub'>
              为干眼患者而生的每日观察 · 让数据替代回忆
            </Text>
          </View>

          <View className='onb-features'>
            {FEATURES.map((f) => (
              <View key={f.title} className='onb-feature'>
                <View
                  className='onb-feature-icon'
                  style={{ background: f.color }}
                >
                  <Text className='onb-feature-emoji'>{f.icon}</Text>
                </View>
                <View className='onb-feature-body'>
                  <Text className='onb-feature-title'>{f.title}</Text>
                  <Text className='t-caption onb-feature-desc'>{f.desc}</Text>
                </View>
              </View>
            ))}
          </View>

          <View className='onb-footer'>
            <Button className='btn btn-primary' onClick={handleStart}>
              开始使用
            </Button>
          </View>
        </View>
      )}

      {/* Step 2 - 同意 */}
      {step === 2 && (
        <View className='onb-step'>
          <View className='onb-consent'>
            <Text className='t-eyebrow onb-eyebrow'>DATA · 数据授权</Text>
            <Text className='t-title onb-consent-title'>我们需要您的同意</Text>

            <View className='card onb-consent-card'>
              <Text className='onb-consent-lead'>
                我们仅收集与干眼护理相关的内容
              </Text>
              <View className='onb-consent-list'>
                <View className='onb-consent-item'>
                  <View className='onb-consent-dot' style={{ background: '#0A5C44' }} />
                  <Text className='onb-consent-text'>症状与干预记录</Text>
                </View>
                <View className='onb-consent-item'>
                  <View className='onb-consent-dot' style={{ background: '#5AC8FA' }} />
                  <Text className='onb-consent-text'>记录时间与时段信息</Text>
                </View>
                <View className='onb-consent-item'>
                  <View className='onb-consent-dot' style={{ background: '#34C759' }} />
                  <Text className='onb-consent-text'>个人健康偏好</Text>
                </View>
              </View>
              <View className='onb-consent-note'>
                <Text className='t-caption'>
                  数据加密存储于本应用的云开发环境，仅用于生成您的趋势与周报报告；在您主动发起咨询并建立关联后，相关的咨询记录会向该服务人员开放。
                </Text>
              </View>
            </View>

            <View
              className='onb-consent-toggle'
              onClick={() => setConsentChecked(!consentChecked)}
            >
              <View className={`onb-consent-check ${consentChecked ? 'onb-consent-check--on' : ''}`}>
                {consentChecked && <Text className='onb-consent-check-mark'>✓</Text>}
              </View>
              <Text className='onb-consent-toggle-label'>我已阅读并同意</Text>
              <Text
                className='onb-consent-link'
                onClick={(e) => {
                  e.stopPropagation()
                  Taro.navigateTo({ url: '/pages/agreement/index?type=privacy' })
                }}
              >
                《隐私政策》
              </Text>
              <Text
                className='onb-consent-link'
                onClick={(e) => {
                  e.stopPropagation()
                  Taro.navigateTo({ url: '/pages/agreement/index?type=terms' })
                }}
              >
                《用户协议》
              </Text>
            </View>

            <View className='onb-footer'>
              {/*
                open-type="agreePrivacyAuthorization"：
                微信官方隐私同意按钮。用户点击时，微信才会把「已同意隐私政策」
                这个状态同步到后台 —— 之后 chooseMedia / 录音这些接口才会被放行。

                不用官方弹窗组件的原因：官方样式固定，无法融入品牌视觉；
                这里复用 onboarding 已有的隐私勾选框，体验连贯。

                ⚠️ 事件名是全小写（微信的 bindagreeprivacyauthorization），
                Taro 里用 onAgreeprivacyauthorization 对应。
              */}
              <Button
                className='btn btn-primary'
                disabled={!consentChecked}
                open-type='agreePrivacyAuthorization'
                onAgreeprivacyauthorization={handleConsent}
                onClick={handleConsent}
              >
                同意并继续
              </Button>
              <View className='onb-decline' onClick={handleDecline}>
                <Text className='onb-decline-text'>暂不使用</Text>
              </View>
            </View>
          </View>
        </View>
      )}

      {/* Step 3 - 字号 */}
      {step === 3 && (
        <View className='onb-step'>
          <View className='onb-font'>
            <Text className='t-eyebrow onb-eyebrow'>READING · 阅读偏好</Text>
            <Text className='t-title onb-font-title'>选择舒适的字号</Text>
            <Text className='t-caption onb-font-sub'>您随时可以在「我的」里调整</Text>

            <View className='onb-font-cards'>
              <View
                className={`onb-font-card ${fontScale === 'standard' ? 'onb-font-card--active' : ''}`}
                onClick={() => setFontScale('standard')}
              >
                <View className='onb-font-card-body'>
                  <Text className='onb-font-card-aa'>Aa</Text>
                  <View className='onb-font-card-info'>
                    <Text className='onb-font-card-name'>标准</Text>
                    <Text className='onb-font-card-sample'>今天眼睛有点干涩</Text>
                  </View>
                </View>
                <View className={`onb-font-check ${fontScale === 'standard' ? 'onb-font-check--on' : ''}`} />
              </View>

              <View
                className={`onb-font-card ${fontScale === 'large' ? 'onb-font-card--active' : ''}`}
                onClick={() => setFontScale('large')}
              >
                <View className='onb-font-card-body'>
                  <Text className='onb-font-card-aa onb-font-card-aa--lg'>Aa</Text>
                  <View className='onb-font-card-info'>
                    <Text className='onb-font-card-name'>大字</Text>
                    <Text className='onb-font-card-sample onb-font-card-sample--lg'>今天眼睛有点干涩</Text>
                  </View>
                </View>
                <View className={`onb-font-check ${fontScale === 'large' ? 'onb-font-check--on' : ''}`} />
              </View>
            </View>

            <View className='onb-footer'>
              <Button
                className='btn btn-primary'
                loading={saving}
                onClick={handleSave}
              >
                {saving ? '保存中' : '进入'}
              </Button>
            </View>
          </View>
        </View>
      )}
    </View>
  )
}
