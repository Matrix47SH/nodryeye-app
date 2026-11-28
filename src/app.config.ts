export default defineAppConfig({
  pages: [
    'pages/splash/index',
    'pages/index/index',
    'pages/onboarding/index',
    'pages/quick-log/index',
    'pages/symptom/index',
    'pages/intervention/index',
    'pages/backfill/index',
    'pages/trend/index',
    'pages/weekly/index',
    'pages/mine/index',
    'pages/consult/index',
    'pages/feedback/index',
    'pages/agreement/index',
    'pages/dashboard/index',
    'pages/message/index',
    'pages/chat/index',
  ],
  // 医生端分包（主包体积不变，微信限制主包 2MB）
  subPackages: [
    {
      root: 'packageDoctor/',
      pages: [
        'pages/login/index',
        'pages/home/index',
        'pages/patients/index',
        'pages/patient-detail/index',
        'pages/threads/index',
        'pages/chat/index',
        'pages/plan/index',
        'pages/profile/index',
        'pages/bind-patient/index',
      ],
    },
  ],
  tabBar: {
    color: '#61706C',
    selectedColor: '#0A5C44',
    backgroundColor: '#F4F8F7',
    borderStyle: 'white',
    list: [
      {
        pagePath: 'pages/index/index',
        text: '今日',
        iconPath: 'assets/tab-today.png',
        selectedIconPath: 'assets/tab-today-active.png',
      },
      {
        pagePath: 'pages/trend/index',
        text: '趋势',
        iconPath: 'assets/tab-trend.png',
        selectedIconPath: 'assets/tab-trend-active.png',
      },
      {
        pagePath: 'pages/weekly/index',
        text: '周报',
        iconPath: 'assets/tab-weekly.png',
        selectedIconPath: 'assets/tab-weekly-active.png',
      },
      {
        pagePath: 'pages/mine/index',
        text: '我的',
        iconPath: 'assets/tab-mine.png',
        selectedIconPath: 'assets/tab-mine-active.png',
      },
      {
        pagePath: 'pages/consult/index',
        text: '专业咨询',
        iconPath: 'assets/tab-consult.png',
        selectedIconPath: 'assets/tab-consult-active.png',
      },
    ],
  },
  window: {
    backgroundTextStyle: 'light',
    navigationBarBackgroundColor: '#F4F8F7',
    navigationBarTitleText: '不干眼星球',
    navigationBarTextStyle: 'black',
  },

  // 语音记录转文字（需求 8）
  // 注意：必须先在微信公众平台「设置-第三方设置-插件管理」添加「微信同声传译」，
  // 否则小程序编译/预览会报「插件不存在」。provider 与 version 以插件详情页显示为准，
  // 若与此处不一致请照实替换。
  plugins: {
    WechatSI: {
      version: '0.3.6',
      provider: 'wx069ba97219f66d99',
    },
  },
  permission: {
    'scope.record': {
      desc: '用于语音记录症状与干预，转成文字帮你快速打卡',
    },
  },
})
