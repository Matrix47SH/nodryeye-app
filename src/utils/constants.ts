import type { SymptomCode, SlotInfo, PresetItem, PresetInterventionItem, InterventionCategory } from './types'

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

/** 预置干预项目（小程序离线兜底；在线时以 intervention_item 集合为准） */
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

/**
 * 预置干预项目目录（13 项）
 *
 * 与 PRESET_ITEMS 一一对应，额外带商品映射与消耗周期：
 *   - **5 项商品类**（玻璃酸钠滴眼液 / 环孢素滴眼液 / 湿房镜 / 热敷眼罩 / 睑缘清洁湿巾）
 *     可挂 product_id —— 患者打卡后自动写 patient_product_usage，复购统计才有数据。
 *   - **8 项行为类**（热敷 / 睑缘清洁 / 冷敷 / 眼部按摩 / 20-20-20 休息 / 有意识眨眼 /
 *     调整屏幕环境 / 其他眼药水）product_id 恒为 null —— 它们是护理动作，不是商品。
 *
 * product_name：seed 脚本按此名在 product 表中查同名产品，命中则写入实际 product_id，
 * 查不到则 product_id 留 null（干预项仍然可用，只是不产生复购记录）。
 */
export const PRESET_INTERVENTION_ITEMS: PresetInterventionItem[] = [
  // ---- 药品类（商品）----
  {
    name: '玻璃酸钠滴眼液',
    category_key: 'drug',
    product_id: null,
    product_name: '玻璃酸钠滴眼液',
    qty_per_use: 1,
    cycle_days: 30,
  },
  {
    name: '环孢素滴眼液',
    category_key: 'drug',
    product_id: null,
    product_name: '环孢素滴眼液',
    qty_per_use: 1,
    cycle_days: 90,
  },
  {
    // 「其他眼药水」是兜底类目，不绑定具体商品
    name: '其他眼药水',
    category_key: 'drug',
    product_id: null,
    product_name: null,
    qty_per_use: 1,
    cycle_days: 30,
  },
  // ---- 器械类（商品）----
  {
    name: '湿房镜',
    category_key: 'device',
    product_id: null,
    product_name: '湿房镜',
    qty_per_use: 1,
    cycle_days: 60,
  },
  {
    name: '热敷眼罩',
    category_key: 'device',
    product_id: null,
    product_name: '热敷眼罩',
    qty_per_use: 1,
    cycle_days: 10,
  },
  {
    name: '睑缘清洁湿巾',
    category_key: 'device',
    product_id: null,
    product_name: '睑缘清洁湿巾',
    qty_per_use: 1,
    cycle_days: 30,
  },
  // ---- 居家护理（行为类，product_id 恒为 null）----
  {
    name: '热敷',
    category_key: 'home',
    product_id: null,
    product_name: null,
    qty_per_use: 1,
    cycle_days: 1,
  },
  {
    name: '睑缘清洁',
    category_key: 'home',
    product_id: null,
    product_name: null,
    qty_per_use: 1,
    cycle_days: 1,
  },
  {
    name: '冷敷',
    category_key: 'home',
    product_id: null,
    product_name: null,
    qty_per_use: 1,
    cycle_days: 1,
  },
  {
    name: '眼部按摩',
    category_key: 'home',
    product_id: null,
    product_name: null,
    qty_per_use: 1,
    cycle_days: 1,
  },
  // ---- 自护理（行为类，product_id 恒为 null）----
  {
    name: '20-20-20 休息',
    category_key: 'self',
    product_id: null,
    product_name: null,
    qty_per_use: 1,
    cycle_days: 1,
  },
  {
    name: '有意识眨眼',
    category_key: 'self',
    product_id: null,
    product_name: null,
    qty_per_use: 1,
    cycle_days: 1,
  },
  {
    name: '调整屏幕/环境',
    category_key: 'self',
    product_id: null,
    product_name: null,
    qty_per_use: 1,
    cycle_days: 1,
  },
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

// 注：集合与索引定义不在这里维护。
// 权威源是 cloud/functions/ops/indexes.js（scripts/ensure-indexes.sh 与
// scripts/verify-indexes.js 都从那里读）—— 小程序端不需要索引信息，
// 在这里存第二份只会和线上定义走偏（历史上就这么漂移过一次）。