import { View, Text } from '@tarojs/components'
import Taro from '@tarojs/taro'
import './index.scss'

/** 导航项 */
interface NavItem {
  key: string
  label: string
  icon: string
  url: string
}

interface Props {
  /** 当前激活项 */
  active: string
}

const ITEMS: NavItem[] = [
  { key: 'home', label: '工作台', icon: '📊', url: '/packageDoctor/pages/home/index' },
  { key: 'patients', label: '患者', icon: '👥', url: '/packageDoctor/pages/patients/index' },
  { key: 'threads', label: '消息', icon: '💬', url: '/packageDoctor/pages/threads/index' },
  { key: 'profile', label: '我的', icon: '⚙️', url: '/packageDoctor/pages/profile/index' },
]

/**
 * 医生端底部导航
 *
 * 分包页面不能使用原生 tabBar（微信只支持主包一个），用自绘导航。
 */
export default function DoctorNav({ active }: Props) {
  const go = (item: NavItem) => {
    if (item.key === active) return
    Taro.redirectTo({ url: item.url })
  }

  return (
    <View className='dn'>
      {ITEMS.map((item) => (
        <View
          key={item.key}
          className={`dn-item ${active === item.key ? 'dn-item--active' : ''}`}
          onClick={() => go(item)}
        >
          <Text className='dn-icon'>{item.icon}</Text>
          <Text className='dn-label'>{item.label}</Text>
        </View>
      ))}
    </View>
  )
}
