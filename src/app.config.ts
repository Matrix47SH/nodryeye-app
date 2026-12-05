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
    // 图文详情（干眼知识 / 功能说明正文）
    'pages/knowledge/index',
    // 我的收藏（患者收藏的图文卡片，内驱沉淀）
    'pages/favorites/index',
    // 患者数据授权管理 / 我的用药记录（需求 13）
    'pages/access/index',
    'pages/prescription/index',
    // 扫码绑定药店（终端小程序码落地页，scene = tb_<qr_token>）
    'pages/terminal-bind/index',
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
  //
  // 微信同声传译插件（WechatSI）：先用它的「语音输入」能力做语音转文字。
  // 添加步骤（mp 后台）：
  //   设置 → 第三方设置 → 插件管理 → 添加插件 → 搜「同声传译」→ 申请
  // 添加后把下面这段取消注释再重新上传（版本号以 mp 后台实际可用版本为准）。
  //
  // 未添加时：语音按钮点下去提示「需先在小程序后台添加「微信同声传译」插件」，
  //           其余打卡流程不受影响。
  //
  // 注意：插件的识别管理器自己负责录音（不接受外部音频文件），
  //      识别结果在 onStop 的 result 字段 —— 见 components/VoiceInput。
  // plugins: {
  //   WechatSI: {
  //     version: '0.0.7',
  //     provider: 'wx069ba97219f66d99',
  //   },
  // },
  permission: {
    'scope.record': {
      desc: '用于语音记录症状与干预，转成文字帮你快速打卡',
    },
  },
})
