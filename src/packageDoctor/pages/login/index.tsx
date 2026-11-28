import { useState, useCallback } from 'react'
import Taro from '@tarojs/taro'
import { View, Text, Input, Button } from '@tarojs/components'
import { useFontScaleClass } from '../../../utils/font-scale'
import { callDoctor, saveSession } from '../../utils/auth'
import './index.scss'

/** 表单模式 */
type Mode = 'login' | 'register'

export default function DoctorLoginPage() {
  const fontScaleClass = useFontScaleClass()
  const [mode, setMode] = useState<Mode>('login')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const isRegister = mode === 'register'

  /** 提交 */
  const handleSubmit = useCallback(async () => {
    if (submitting) return

    if (!/^1\d{10}$/.test(phone)) {
      Taro.showToast({ title: '请输入正确的手机号', icon: 'none' })
      return
    }
    if (!password) {
      Taro.showToast({ title: '请输入密码', icon: 'none' })
      return
    }
    if (isRegister && !name.trim()) {
      Taro.showToast({ title: '请填写姓名', icon: 'none' })
      return
    }
    if (isRegister && !inviteCode.trim()) {
      Taro.showToast({ title: '请输入邀请码', icon: 'none' })
      return
    }

    setSubmitting(true)
    try {
      const res = await callDoctor(isRegister ? 'register' : 'login', {
        phone,
        password,
        name: name.trim(),
        inviteCode: inviteCode.trim().toUpperCase(),
      })

      if (!res || !res.ok) {
        Taro.showToast({ title: res?.message || '操作失败', icon: 'none', duration: 2500 })
        return
      }

      saveSession(res.data.token, {
        id: res.data.name ? '' : '',
        name: res.data.name || '',
        title: res.data.title || '',
        hospital: res.data.hospital || '',
        phone,
        role: res.data.role || 'doctor',
        orgId: res.data.orgId || null,
      })

      Taro.showToast({ title: isRegister ? '注册成功' : '登录成功', icon: 'success' })
      setTimeout(() => {
        Taro.redirectTo({ url: '/packageDoctor/pages/home/index' })
      }, 600)
    } catch (err) {
      Taro.showToast({ title: '网络异常，请重试', icon: 'none' })
    } finally {
      setSubmitting(false)
    }
  }, [phone, password, name, inviteCode, isRegister, submitting])

  const toggleMode = useCallback(() => {
    setMode(isRegister ? 'login' : 'register')
  }, [isRegister])

  return (
    <View className={`dlg ${fontScaleClass}`}>
      {/* 顶部品牌 */}
      <View className='dlg-brand'>
        <View className='dlg-logo'>
          <Text className='dlg-logo-text'>🩺</Text>
        </View>
        <Text className='t-eyebrow dlg-eyebrow'>DED · 干眼护理</Text>
        <Text className='dlg-title'>{isRegister ? '创建账号' : '医生端登录'}</Text>
        <Text className='dlg-sub'>
          {isRegister ? '使用机构发放的邀请码注册' : '管理您的患者与咨询消息'}
        </Text>
      </View>

      {/* 表单 */}
      <View className='dlg-form'>
        {isRegister && (
          <View className='dlg-field'>
            <Text className='dlg-label'>姓名</Text>
            <Input
              className='dlg-input'
              value={name}
              maxlength={20}
              placeholder='请输入真实姓名'
              placeholderClass='dlg-placeholder'
              onInput={(e) => setName(e.detail.value)}
            />
          </View>
        )}

        <View className='dlg-field'>
          <Text className='dlg-label'>手机号</Text>
          <Input
            className='dlg-input'
            type='number'
            value={phone}
            maxlength={11}
            placeholder='11 位手机号'
            placeholderClass='dlg-placeholder'
            onInput={(e) => setPhone(e.detail.value.replace(/\D/g, ''))}
          />
        </View>

        <View className='dlg-field'>
          <Text className='dlg-label'>密码</Text>
          <Input
            className='dlg-input'
            password
            value={password}
            maxlength={64}
            placeholder={isRegister ? '至少 8 位' : '请输入密码'}
            placeholderClass='dlg-placeholder'
            onInput={(e) => setPassword(e.detail.value)}
          />
        </View>

        {isRegister && (
          <View className='dlg-field'>
            <Text className='dlg-label'>邀请码</Text>
            <Input
              className='dlg-input dlg-input--code'
              value={inviteCode}
              maxlength={12}
              placeholder='机构发放的邀请码'
              placeholderClass='dlg-placeholder'
              onInput={(e) => setInviteCode(e.detail.value.toUpperCase())}
            />
          </View>
        )}

        <Button
          className='btn btn-primary btn-block dlg-submit'
          loading={submitting}
          onClick={handleSubmit}
        >
          {submitting ? '处理中' : isRegister ? '注册并进入' : '登录'}
        </Button>

        <View className='dlg-switch' onClick={toggleMode}>
          <Text className='dlg-switch-text'>
            {isRegister ? '已有账号？去登录' : '还没有账号？用邀请码注册'}
          </Text>
        </View>
      </View>

      {/* 底部说明 */}
      <View className='dlg-footer'>
        <Text className='dlg-footer-text'>
          本服务提供干眼护理随访指导，不构成诊疗建议
        </Text>
      </View>
    </View>
  )
}
