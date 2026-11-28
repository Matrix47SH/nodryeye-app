import { useState, useEffect, useCallback } from 'react'
import Taro from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import { useFontScaleClass } from '../../../utils/font-scale'
import DoctorNav from '../../components/DoctorNav/index'
import { callDoctor, getProfile, clearSession } from '../../utils/auth'
import './index.scss'

/** 我的信息 */
interface Me {
  id: string
  name: string
  title: string
  hospital: string
  phone: string
  role: string
  orgId: string | null
  /** 是否已绑定收款账户 */
  openidBound: boolean
}

export default function DoctorProfilePage() {
  const fontScaleClass = useFontScaleClass()
  const cached = getProfile()
  const [me, setMe] = useState<Me | null>(null)
  const [binding, setBinding] = useState(false)

  /** 拉取最新信息 */
  const loadMe = useCallback(async () => {
    const res = await callDoctor('getMe')
    if (res?.ok) setMe(res.data)
  }, [])

  useEffect(() => {
    loadMe()
  }, [loadMe])

  /** 绑定收款账户（把当前小程序 openid 与 DED 账号绑定） */
  const handleBindAccount = useCallback(async () => {
    if (binding) return

    const confirmed = await Taro.showModal({
      title: '绑定收款账户',
      content: '绑定后，患者确认结算时服务费将划入你的账户。绑定的是当前登录的小程序账号。',
      confirmText: '绑定',
      confirmColor: '#0A5C44',
    }).catch(() => ({ confirm: false }))
    if (!confirmed.confirm) return

    setBinding(true)
    try {
      const res = await callDoctor('bindOpenid')
      if (!res || !res.ok) {
        Taro.showToast({ title: res?.message || '绑定失败', icon: 'none', duration: 2500 })
        return
      }
      Taro.showToast({ title: '收款账户已绑定', icon: 'success', duration: 2000 })
      loadMe()
    } catch (err) {
      Taro.showToast({ title: '网络异常，请重试', icon: 'none' })
    } finally {
      setBinding(false)
    }
  }, [binding, loadMe])

  const handleLogout = useCallback(async () => {
    const confirmed = await Taro.showModal({
      title: '退出登录',
      content: '退出后需重新输入手机号和密码。',
      confirmText: '退出',
      confirmColor: '#C92A2A',
    }).catch(() => ({ confirm: false }))
    if (!confirmed.confirm) return

    clearSession()
    Taro.redirectTo({ url: '/packageDoctor/pages/login/index' })
  }, [])

  const info = me || cached

  return (
    <View className={`dpr ${fontScaleClass}`}>
      {/* 头部 */}
      <View className='dpr-head'>
        <View className='dpr-avatar'>
          <Text className='dpr-avatar-text'>{(info?.name || '医').slice(0, 1)}</Text>
        </View>
        <Text className='dpr-name'>{info?.name || '医生'}</Text>
        <Text className='dpr-role'>
          {info?.title ? `${info.title} · ${info.hospital}` : 'DED'}
        </Text>
      </View>

      {/* 信息卡 */}
      <View className='dpr-card'>
        <View className='dpr-row'>
          <Text className='dpr-row-label'>手机号</Text>
          <Text className='dpr-row-value'>{info?.phone || '—'}</Text>
        </View>
        <View className='dpr-row'>
          <Text className='dpr-row-label'>职称</Text>
          <Text className='dpr-row-value'>{info?.title || '未填写'}</Text>
        </View>
        <View className='dpr-row'>
          <Text className='dpr-row-label'>所属机构</Text>
          <Text className='dpr-row-value'>{info?.hospital || '未填写'}</Text>
        </View>
        <View className='dpr-row'>
          <Text className='dpr-row-label'>账号角色</Text>
          <Text className='dpr-row-value'>DED</Text>
        </View>
      </View>

      {/* 退出 */}
      <View className='dpr-card'>
        <View className='dpr-row dpr-row--danger' onClick={handleLogout}>
          <Text className='dpr-row-label'>退出登录</Text>
          <Text className='dpr-row-arrow'>›</Text>
        </View>
      </View>

      {/* 收款账户 */}
      <View className='dpr-card'>
        <View className='dpr-row' onClick={handleBindAccount}>
          <View className='dpr-row-left'>
            <Text className='dpr-row-label'>绑定收款账户</Text>
            <Text className='dpr-row-desc'>
              {info?.openidBound ? '已绑定，可接收结算' : '绑定后才能接收结算积分'}
            </Text>
          </View>
          <Text className='dpr-row-arrow'>›</Text>
        </View>
      </View>

      {/* 声明 */}
      <View className='dpr-footer'>
        <Text className='dpr-footer-text'>
          不干眼星球 · 干眼护理服务{'\n'}
          本平台提供护理随访指导，不构成诊疗建议
        </Text>
      </View>

      <DoctorNav active='profile' />
    </View>

  )
}
