import type { SymptomCode, SlotInfo, PresetItem, InterventionCategory } from './types'

/** 9 项固定症状 */
export const SYMPTOM_LIST: { code: SymptomCode; label: string }[] = [
  { code: 'dry', label: '干' },
  { code: 'gritty', label: '涩' },
  { code: 'foreign', label: '异物感' },
  { code: 'itchy', label: '痒' },
  { code: 'burning', label: '灼烧' },
  { code: 'stinging', label: '刺痛' },
  { code: 'pain', label: '疼痛' },
  { code: 'red', label: '红' },
  { code: 'swollen', label: '肿' },
]

/** 症状默认程度 */
export const DEFAULT_SEVERITY = 3

/** 5 个时段定义 */
export const SLOT_LIST: SlotInfo[] = [
  { slot: 1, label: '晨起段', start: 4, end: 9 },
  { slot: 2, label: '上午段', start: 9, end: 12 },
  { slot: 3, label: '下午段', start: 12, end: 16.5 },
  { slot: 4, label: '傍晚段', start: 16.5, end: 20 },
  { slot: 5, label: '夜间段', start: 20, end: 28 }, // 28 = 次日 4:00
]

/** 干预分类 */
export const INTERVENTION_CATEGORIES: { key: InterventionCategory; label: string }[] = [
  { key: 'drug', label: '药品' },
  { key: 'device', label: '器械' },
  { key: 'home', label: '居家护理' },
  { key: 'self', label: '自护理' },
]

/** 预置干预项目 */
export const PRESET_ITEMS: PresetItem[] = [
  // 药品
  { name: '玻璃酸钠滴眼液', category: 'drug' },
  { name: '环孢素滴眼液', category: 'drug' },
  { name: '其他眼药水', category: 'drug' },
  // 器械
  { name: '湿房镜', category: 'device' },
  { name: '热敷眼罩', category: 'device' },
  { name: '睑缘清洁湿巾', category: 'device' },
  // 居家护理
  { name: '热敷', category: 'home' },
  { name: '睑缘清洁', category: 'home' },
  { name: '冷敷', category: 'home' },
  { name: '眼部按摩', category: 'home' },
  // 自护理
  { name: '20-20-20 休息', category: 'self' },
  { name: '有意识眨眼', category: 'self' },
  { name: '调整屏幕/环境', category: 'self' },
]

/** 积分规则（权威定义在云函数 patient/index.js 的 POINTS，改动需同步） */
export const POINTS = {
  LOGIN: 1,
  SYMPTOM: 5,
  INTERVENTION: 5,
  BACKFILL: 3,
  DAILY_MAX: 11,
  /** 患者发起咨询 */
  MESSAGE: 10,
  /** DED 回复扣分（患者确认满意后划拨给 DED） */
  MESSAGE_REPLY: 5,
  /** 语音记录转文字（需求 8） */
  VOICE: 2,
} as const

/** 补录最远天数 */
export const BACKFILL_MAX_DAYS = 365

/** 可编辑天数 */
export const EDITABLE_DAYS = 7

/** 云环境 ID */
export const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

/** 默认提醒时间 */
export const DEFAULT_REMINDER_TIME = '21:00'

/** 默认起床时间 */
export const DEFAULT_WAKE_TIME = '06:30'

/** 角色代号（避免「医生/患者」敏感词触发审核） */
export const ROLE_LABELS = {
  patient: 'DEP',
  doctor: 'DED',
  distributor: 'DEO',
  admin: 'Admin',
} as const

/** 角色中文名（内部用，UI 文案走 ROLE_LABELS） */
export const ROLE_NAMES = {
  patient: '干眼会员',
  doctor: '眼科专家',
  distributor: '服务运营',
  admin: '平台管理',
} as const

/** 集合定义（含索引声明，用于一键建表） */
export const COLLECTIONS = [
  {
    name: 'organization',
    description: '机构（连锁药房总部/经销商/医院/平台）',
    indexes: [{ name: 'type_status', keys: [{ field: 'type', order: 'asc' }, { field: 'status', order: 'asc' }] }],
  },
  {
    name: 'staff_account',
    description: '员工账号（DED/DEO/admin）',
    indexes: [
      { name: 'phone_unique', keys: [{ field: 'phone', order: 'asc' }], unique: true },
      { name: 'role_org_status', keys: [{ field: 'role', order: 'asc' }, { field: 'org_id', order: 'asc' }, { field: 'status', order: 'asc' }] },
    ],
  },
  {
    name: 'invite_code',
    description: '邀请码',
    indexes: [
      { name: 'code_unique', keys: [{ field: 'code', order: 'asc' }], unique: true },
      { name: 'org_status', keys: [{ field: 'org_id', order: 'asc' }, { field: 'status', order: 'asc' }] },
    ],
  },
  {
    name: 'patient_profile',
    description: '患者档案（DEP）',
    indexes: [
      { name: 'openid_unique', keys: [{ field: 'openid', order: 'asc' }], unique: true },
      { name: 'user_code_unique', keys: [{ field: 'user_code', order: 'asc' }], unique: true },
      { name: 'org_id', keys: [{ field: 'org_id', order: 'asc' }] },
      { name: 'doctor_id', keys: [{ field: 'doctor_id', order: 'asc' }] },
    ],
  },
  {
    name: 'doctor_patient_binding',
    description: '医患绑定关系',
    indexes: [
      { name: 'doctor_status', keys: [{ field: 'doctor_id', order: 'asc' }, { field: 'status', order: 'asc' }] },
      { name: 'patient_status', keys: [{ field: 'patient_id', order: 'asc' }, { field: 'status', order: 'asc' }] },
    ],
  },
  {
    name: 'message_thread',
    description: '医患会话',
    indexes: [
      { name: 'doctor_last', keys: [{ field: 'doctor_id', order: 'asc' }, { field: 'last_message_at', order: 'desc' }] },
      { name: 'patient_last', keys: [{ field: 'patient_id', order: 'asc' }, { field: 'last_message_at', order: 'desc' }] },
    ],
  },
  {
    name: 'message',
    description: '会话消息',
    indexes: [{ name: 'thread_created', keys: [{ field: 'thread_id', order: 'asc' }, { field: 'created_at', order: 'asc' }] }],
  },
  {
    name: 'care_plan',
    description: '护理方案',
    indexes: [
      { name: 'patient_status', keys: [{ field: 'patient_id', order: 'asc' }, { field: 'status', order: 'asc' }] },
      { name: 'doctor_id', keys: [{ field: 'doctor_id', order: 'asc' }] },
    ],
  },
  {
    name: 'product',
    description: '产品',
    indexes: [{ name: 'org_status', keys: [{ field: 'org_id', order: 'asc' }, { field: 'status', order: 'asc' }] }],
  },
  {
    name: 'patient_product_usage',
    description: '患者产品使用与复购',
    indexes: [
      { name: 'org_status', keys: [{ field: 'org_id', order: 'asc' }, { field: 'status', order: 'asc' }] },
      { name: 'patient_id', keys: [{ field: 'patient_id', order: 'asc' }] },
      { name: 'next_purchase_date', keys: [{ field: 'next_purchase_date', order: 'asc' }] },
    ],
  },
  {
    name: 'audit_log',
    description: '操作审计',
    indexes: [{ name: 'actor_created', keys: [{ field: 'actor_id', order: 'asc' }, { field: 'created_at', order: 'desc' }] }],
  },
  {
    name: 'points_account',
    description: '积分账户（服务端权威）',
    indexes: [{ name: 'openid_unique', keys: [{ field: '_openid', order: 'asc' }], unique: true }],
  },
  {
    name: 'categories',
    description: '干预分类字典（预置 4 类在代码里，用户新增的进此表待审批）',
    indexes: [
      { name: 'key_unique', keys: [{ field: 'key', order: 'asc' }], unique: true },
      { name: 'status_created', keys: [{ field: 'status', order: 'asc' }, { field: 'created_at', order: 'asc' }] },
    ],
  },
  {
    name: 'custom_items',
    description: '自定义干预项目（scope=personal 仅自己可用，审批通过后转 global 全局生效）',
    indexes: [
      { name: 'status_created', keys: [{ field: 'status', order: 'asc' }, { field: 'created_at', order: 'asc' }] },
      { name: 'creator_status', keys: [{ field: 'created_by', order: 'asc' }, { field: 'status', order: 'asc' }] },
    ],
  },
  {
    name: 'medical_report',
    description: '检查报告（图片元数据，文件本体在云存储 medical-reports/ 目录）',
    indexes: [
      { name: 'openid_created', keys: [{ field: '_openid', order: 'asc' }, { field: 'created_at', order: 'desc' }] },
    ],
  },
  {
    name: 'onboarding_slide',
    description: '开屏图文引导页 slide（{image_url, title, subtitle, link, order, enabled}）',
    indexes: [
      { name: 'enabled_order', keys: [{ field: 'enabled', order: 'asc' }, { field: 'order', order: 'asc' }] },
    ],
  },
  {
    name: 'terminal',
    description: '终端（连锁 organization 下属的药店/商业网点）',
    indexes: [
      { name: 'org_id', keys: [{ field: 'org_id', order: 'asc' }] },
      { name: 'province_city', keys: [{ field: 'province', order: 'asc' }, { field: 'city', order: 'asc' }] },
    ],
  },
  {
    name: 'patient_terminal',
    description: '患者-终端关联（多对多）',
    indexes: [
      { name: 'patient_id', keys: [{ field: 'patient_id', order: 'asc' }] },
      { name: 'terminal_id', keys: [{ field: 'terminal_id', order: 'asc' }] },
    ],
  },
] as const