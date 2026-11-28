import { useState, useCallback } from 'react'
import Taro from '@tarojs/taro'
import { View, Text, Input } from '@tarojs/components'
import { useFontScaleClass } from '../../../utils/font-scale'
import { callDoctor } from '../../utils/auth'
import './index.scss'

export default function DoctorBindPatientPage() {
  const fontScaleClass = useFontScaleClass()
  const [code, setCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)

  /** 提交绑定 */
  const handleBind = useCallback(async () => {
    if (submitting) return

    const value = code.trim().toUpperCase()
    if (!value) {
      Taro.showToast({ title: '请输入患者绑定码', icon: 'none' })
      return
    }
    if (!/^[A-Z0-9]{6}$/.test(value)) {
      Taro.showToast({ title: '绑定码为 6 位字母数字', icon: 'none' })
      return
    }

    setSubmitting(true)
    setResult(null)
    try {
      const res = await callDoctor('bindPatient', { userCode: value })
      if (!res || !res.ok) {
        const msg = res?.message || '绑定失败'
        setResult({ ok: false, message: msg })
        Taro.showToast({ title: msg, icon: 'none', duration: 2500 })
        return
      }

      setResult({ ok: true, message: res.data?.message || '绑定成功' })
      Taro.showToast({
        title: res.data?.message || '绑定成功',
        icon: 'success',
        duration: 2000,
      })
      setCode('')
    } catch (err) {
      setResult({ ok: false, message: '网络异常，请重试' })
    } finally {
      setSubmitting(false)
    }
  }, [code, submitting])

  return (
    <View className={`dbp ${fontScaleClass}`}>
      {/* 头部 */}
      <View className='dbp-head'>
        <Text className='t-eyebrow'>BIND · 绑定患者</Text>
        <Text className='t-title dbp-title'>添加患者</Text>
        <Text className='dbp-sub'>
          请患者在小程序「我的」页出示绑定码，输入即可建立医患关系。
        </Text>
      </View>

      {/* 输入 */}
      <View className='dbp-card'>
        <Text className='dbp-label'>患者绑定码</Text>
        <Input
          className='dbp-input'
          value={code}
          maxlength={6}
          placeholder='6 位字母数字'
          placeholderClass='dbp-placeholder'
          onInput={(e) => setCode(e.detail.value.toUpperCase())}
          onConfirm={handleBind}
        />

        <View
          className={`dbp-submit ${submitting ? 'dbp-submit--busy' : ''}`}
          onClick={handleBind}
        >
          <Text className='dbp-submit-text'>
            {submitting ? '绑定中' : '确认绑定'}
          </Text>
        </View>

        {result && (
          <View
            className={`dbp-result ${result.ok ? 'dbp-result--ok' : 'dbp-result--err'}`}
          >
            <Text className='dbp-result-text'>{result.message}</Text>
          </View>
        )}
      </View>

      {/* 说明 */}
      <View className='dbp-note'>
        <Text className='dbp-note-text'>
          绑定后该患者的热力图、每日记录与护理方案将出现在你的工作台与患者列表中。
        </Text>
      </View>
    </View>
  )
}
