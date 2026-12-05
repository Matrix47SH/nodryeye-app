/** 症状编码 */
export type SymptomCode =
  | 'dry'        // 干
  | 'gritty'     // 涩
  | 'foreign'    // 异物感
  | 'itchy'      // 痒
  | 'burning'    // 灼烧
  | 'stinging'   // 刺痛
  | 'pain'       // 疼痛
  | 'red'        // 红
  | 'swollen'    // 肿

/** 时段编号 1-5 */
export type Slot = 1 | 2 | 3 | 4 | 5

/** 记录来源 */
export type RecordSource = 'realtime' | 'backfill'

/** 干预分类 */
export type InterventionCategory = 'drug' | 'device' | 'home' | 'self'

/** 日期状态 */
export type DayStatus = 'has_record' | 'no_symptom' | 'missing'

/** 症状条目 */
export interface SymptomItem {
  code: SymptomCode
  label: string
  severity: number // 0-10
}

/** 症状记录 */
export interface SymptomRecord {
  _id?: string
  _openid?: string
  created_at: number
  source: RecordSource
  slot: Slot
  symptoms: SymptomItem[]
  note: string
}

/** 干预记录 */
export interface InterventionRecord {
  _id?: string
  _openid?: string
  created_at: number
  source: RecordSource
  slot: Slot
  category: InterventionCategory
  item_name: string
  custom: boolean
  count: number
  duration_min: number | null
  note: string
  /** 关联护理方案 ID */
  plan_id?: string | null
  /** 关联护理方案条目 */
  plan_item?: string | null
  /** 关联干预项目 ID（intervention_item._id） */
  item_id?: string
  /** 关联产品 ID（intervention_item.product_id 的冗余快照） */
  product_id?: string
}

/** 日期状态记录 */
export interface DayStatusRecord {
  _id?: string
  _openid?: string
  date: string // YYYY-MM-DD
  status: DayStatus
  backfill: boolean
  updated_at: number
}

/** 用户设置 */
export interface UserSettings {
  _id?: string
  _openid?: string
  org_id?: string
  wake_time: string | null  // HH:mm
  font_scale: 'standard' | 'large'
  reminder_time: string     // HH:mm, 默认 21:00
  consent_at: number | null
  onboarding_done: boolean
}

/** 平台角色 */
export type PlatformRole = 'patient' | 'doctor' | 'distributor' | 'terminal' | 'admin'

/** 积分流水类型 */
export type PointsLogType =
  | 'login'
  | 'symptom'
  | 'intervention'
  | 'backfill'
  | 'streak'
  | 'message'
  | 'message_reply'
  | 'agent_reply'
  | 'doctor_income'
  | 'grant'

/** 积分日志 */
export interface PointsLog {
  _id?: string
  _openid?: string
  date: string // YYYY-MM-DD
  type: PointsLogType
  points: number
  created_at: number
  /** 变动后余额，用于对账 */
  balance_after?: number
  /** 业务关联 ID（消息 ID、会话 ID 等） */
  ref_id?: string | null
  /** 对方角色 ID（划拨场景） */
  counterparty_id?: string | null
  /** 对方角色 */
  counterparty_role?: PlatformRole | null
  note?: string
}

/** 积分账户（服务端权威） */
export interface PointsAccount {
  _id?: string
  _openid?: string
  role: 'patient' | 'doctor'
  balance: number
  today_points: number
  today_date: string
  /** 乐观锁版本号 */
  version: number
}

/** 机构（连锁药房总部 / 经销商 / 医院 / 平台；type=pharmacy 表示连锁药房总部，枚举值保留） */
export interface Organization {
  _id?: string
  name: string
  type: 'distributor' | 'hospital' | 'platform' | 'pharmacy'
  contact_phone: string
  status: 'active' | 'disabled'
  /** 法人 / 负责人 */
  legal_name?: string
  /** 统一社会信用代码（非空时唯一） */
  credit_code?: string
  /** 联系人 */
  contact_name?: string
  province?: string
  city?: string
  address?: string
  /** 执业许可证号 */
  license_no?: string
  /** 经营范围 */
  business_scope?: string
  /** 客户等级（如 A / B / C） */
  customer_level?: string
  /** 客户来源（如 地推 / 转介绍 / 线上） */
  source?: string
  notes?: string
}

/** 员工账号（DED / DEO / 终端 / admin） */
export interface StaffAccount {
  _id?: string
  role: 'doctor' | 'distributor' | 'terminal' | 'admin'
  phone: string
  password_hash: string
  password_salt: string
  /** 密码版本，改密后立即踢出所有会话 */
  password_version: number
  name: string
  title: string
  hospital: string
  org_id: string | null
  /** 所属终端（terminal._id，仅终端角色；空表示未关联） */
  terminal_id: string | null
  /** 负责区域（经销商按区域过滤数据；空表示不限区域） */
  province: string | null
  city: string | null
  invite_code: string | null
  status: 'active' | 'disabled'
  last_login_at: number | null
  /** 小程序端登录后的 OPENID（可空） */
  openid: string | null
  created_at: number
}

/** 邀请码 */
export interface InviteCode {
  _id?: string
  code: string
  role: 'doctor' | 'distributor' | 'terminal' | 'admin'
  org_id: string | null
  /** 邀请码绑定的终端（role=terminal 时使用） */
  terminal_id: string | null
  issued_by: string | null
  used_by: string | null
  used_at: number | null
  expires_at: number | null
  status: 'unused' | 'used' | 'expired'
}

/** 患者档案（DEP） */
export interface PatientProfile {
  _id?: string
  openid: string
  /** 6 位绑定码 */
  user_code: string
  org_id: string | null
  /** 主 DED（保留兼容；多医生见 doctor_patient_binding） */
  doctor_id: string | null
  /** 区域属性（经销商按区域过滤数据，可空） */
  province: string | null
  city: string | null
  nickname: string
  created_at: number
}

/** 医患绑定关系 */
export interface DoctorPatientBinding {
  _id?: string
  doctor_id: string
  patient_id: string
  /** 云函数 admin SDK 不写 _openid，必须显式存一份 */
  patient_openid: string
  channel: 'scan' | 'assign'
  bound_by: string | null
  bound_at: number
  status: 'active' | 'released'
}

/** 终端（连锁 organization 下属的药店/商业网点，一个药店 = 一个 terminal） */
export interface Terminal {
  _id?: string
  /** 所属连锁（organization._id） */
  org_id: string
  name: string
  /** 区域属性（经销商按区域过滤数据，可空） */
  province: string | null
  city: string | null
  status: 'active' | 'disabled'
  /**
   * 扫码绑定用的二维码令牌（12 位 base62 随机串）
   *
   * scene = 'tb_' + qr_token，患者扫小程序码进小程序后由服务端反查终端并绑定。
   * 轮换二维码即重置此字段（旧码立即失效）。
   */
  qr_token?: string | null
  /** qr_token 最近一次生成时间戳 */
  qr_token_updated_at?: number | null
  created_at: number
}

/** 患者-终端关联（多对多，一个患者可属多个终端） */
export interface PatientTerminal {
  _id?: string
  patient_id: string
  terminal_id: string
  /** 绑定来源：scan 患者扫码自动绑定 / manual 终端手动关联（历史数据可能缺失） */
  source?: 'scan' | 'manual'
  created_at: number
}

/** 会话参与方角色 */
export type ThreadRole = 'doctor' | 'terminal' | 'distributor' | 'patient'

/** 会话类型（决定唯一键口径与结算语义） */
export type ThreadType = 'doctor' | 'terminal' | 'distributor'

/**
 * 会话参与方
 *
 * 会话不再固定「医生 + 患者」两个位置，而是参与方数组：
 * 医生、终端（药店）、经销商都可以作为服务方与患者对话。
 */
export interface ThreadParticipant {
  /** 参与方角色 */
  role: ThreadRole
  /** 参与方 id：员工侧 = staff_account._id；患者侧 = patient_profile._id */
  id: string
  /** id 的来源类型 */
  type: 'staff' | 'patient'
  /** 展示名（冗余存一份，避免列表页每次都回查） */
  name: string
  /** 终端参与方的终端 id（terminal._id） */
  terminal_id?: string | null
  /** 参与方所属机构 id（organization._id） */
  org_id?: string | null
}

/** 医患会话 */
export interface MessageThread {
  _id?: string
  /** 冗余字段：医生参与方 id（保留老查询与索引不破） */
  doctor_id: string
  /** 冗余字段：患者 id */
  patient_id: string
  /** 冗余字段：患者 openid */
  patient_openid: string
  /** 会话参与方（新代码以此为准） */
  participants: ThreadParticipant[]
  /** 会话类型：doctor / terminal / distributor */
  thread_type: ThreadType
  /** 数据结构版本，2 = participants 模型 */
  schema_version: number
  last_message_at: number
  last_preview: string
  patient_unread: number
  doctor_unread: number
  /** 是否已使用 Agent 自动回复 */
  agent_used: boolean
  /** 是否需要人工介入 */
  needs_human: boolean
  created_at: number
}

/** 会话消息 */
export interface Message {
  _id?: string
  thread_id: string
  from_role: 'patient' | 'doctor' | 'terminal' | 'distributor' | 'agent'
  /**
   * 发送方 id
   *
   * 语义随 from_role 变化：
   *   - patient  → 患者 openid（历史语义，小程序端依赖，勿改）
   *   - doctor / terminal / distributor → staff_account._id
   *   - agent → 'agent'
   */
  from_id: string
  /** from_id 的类型：openid / staff / agent */
  from_id_type?: 'openid' | 'staff' | 'agent'
  content: string
  cost_points: number
  created_at: number
  read_at: number | null
}

/** 护理方案条目 */
export interface CarePlanItem {
  category: InterventionCategory
  item_name: string
  instruction: string
  freq_per_day: number
  duration_days: number
}

/** 护理方案（DED 开具） */
export interface CarePlan {
  _id?: string
  doctor_id: string
  patient_id: string
  patient_openid: string
  title: string
  items: CarePlanItem[]
  start_date: string
  end_date: string | null
  status: 'active' | 'completed' | 'stopped'
  created_at: number
}

/** 产品（只管可购买实体；不再从属于任何机构） */
/**
 * 主要属性归类（产品 / 干预对干眼病因侧的归类，游戏化「武器」底座）
 *
 * attribute_key：inflammation 炎症控制 / tear_film 泪膜稳态 / symptom 症状控制 /
 *                nerve 神经感觉异常 / eyelid 眼睑系统；空 = 未归类
 * attribute_power：能力值 0-5（0 = 未评），为未来的「泪膜护盾」数值计算预留
 */
export interface AttributeFields {
  attribute_key?: string
  attribute_power?: number
  attribute_note?: string
}

/**
 * 星球防护护盾（patient.getProgress 返回的 shield 字段）
 *
 * value = (1 - 近 7 天症状均值/3) × 100；null = 数据不足
 * segments = 5 个属性段的火力完整度（近 7 天每日火力均值 ÷ 5）
 */
export interface ShieldStatus {
  value: number | null
  delta: number
  state: 'thickening' | 'stable' | 'damaged' | 'unknown'
  segments: { key: string; label: string; game_tag: string; pct: number }[]
  windowDays: number
}

/**
 * 今日武器部署清单（submitRecord 返回的 deployed 字段）
 *
 * 当天全量干预按主要属性归类 + 能力值；未归类如实标记（不冒充）。
 */
export interface DeployedWeapon {
  item_name: string
  count: number
  attribute_key: string
  attribute_label: string
  game_tag: string
  /** 属性字典描述（该属性是什么） */
  attribute_desc: string
  /** 能力值 0-5（0 = 未评） */
  attribute_power: number
  /** 该条干预自己的属性描述（机制说明） */
  attribute_note: string
}

export interface Product extends AttributeFields {
  _id?: string
  name: string
  brand: string
  category: string
  spec: string
  duration_days: number
  price: number
  /** 注册证号（医疗器械注册证 / 备案凭证号），选填 */
  registration_no?: string
  status: 'active' | 'disabled'
  /** 录入时间，用于列表稳定排序 */
  created_at?: number
}

/**
 * 干预项目（所有可勾选的干预项：行为类 + 商品类）
 *
 * 与 Product 的关系：product_id 非空表示该干预由某个产品实现，
 * 患者打卡后自动写入 patient_product_usage，形成复购统计。
 */
export interface InterventionItem extends AttributeFields {
  _id?: string
  name: string
  category_key: InterventionCategory
  /** 关联的可购买产品（行为类干预为 null） */
  product_id: string | null
  /** 每次使用消耗的数量 */
  qty_per_use: number
  /** 预计消耗周期（天），用于推算下次复购日期 */
  cycle_days: number
  /** 来源：preset（预置）/ admin（后台新建）/ doctor（医生自建）/ patient（患者提交）/ user（旧数据） */
  source: 'preset' | 'admin' | 'doctor' | 'patient' | 'user'
  /** 生效范围：global（全局）/ personal（仅创建者） */
  scope: 'global' | 'personal'
  /** 审批状态 */
  status: 'pending' | 'approved' | 'rejected'
  created_by: string | null
  created_at: number
  approved_by: string | null
  approved_at: number | null
  rejected_reason: string | null
}

/** 患者产品使用与复购 */
export interface PatientProductUsage {
  _id?: string
  patient_id: string
  patient_openid: string
  product_id: string
  product_name: string
  /** 品牌（product.brand 冗余快照） */
  brand?: string
  doctor_id: string | null
  org_id: string | null
  start_date: string
  expected_cycle_days: number
  next_purchase_date: string | null
  repurchase_count: number
  /** 本次购买 / 使用数量 */
  purchase_qty?: number
  /** 最近一次购买日期 */
  last_purchase_date?: string
  /** 记录来源：checkin（打卡自动写入）/ manual（人工录入） */
  source?: 'checkin' | 'manual'
  status: 'active' | 'completed' | 'paused'
  created_at: number
}

/** 操作审计 */
export interface AuditLog {
  _id?: string
  actor_id: string
  actor_role: PlatformRole
  action: string
  target_type: string
  target_id: string
  detail: string
  created_at: number
}

/** 反馈 */
export interface Feedback {
  _id?: string
  _openid?: string
  created_at: number
  type: 'suggestion' | 'issue' | 'praise'
  content: string
  contact: string
  status: 'pending' | 'replied' | 'adopted'
}

/** 需求投票 */
export interface FeatureRequest {
  _id?: string
  feature_id: string
  title: string
  desc: string
  status: 'candidate' | 'developing' | 'launched'
  vote_count: number
  voted_users: string[]
}

/** 时段信息 */
export interface SlotInfo {
  slot: Slot
  label: string
  start: number // 小时
  end: number
}

/** 预置干预项目 */
export interface PresetItem {
  name: string
  category: InterventionCategory
}

/**
 * 预置干预项目（目录版）
 *
 * 与 PresetItem 的区别：这里带 product_id 映射与消耗周期，
 * 用于写入 intervention_item 集合（小程序离线时用 PRESET_ITEMS 兜底）。
 */
export interface PresetInterventionItem {
  name: string
  category_key: InterventionCategory
  /**
   * 关联产品 ID（intervention_item.product_id）
   * 预置清单里一律为 null —— 实际 ID 由 seed 脚本按 product_name 关联后写库。
   */
  product_id: string | null
  /**
   * 商品类干预对应的产品名（seed 脚本按此名在 product 表中查找）
   * 行为类干预为 null。
   */
  product_name: string | null
  /** 每次使用消耗数量 */
  qty_per_use: number
  /** 预计消耗周期（天），用于推算下次复购日期 */
  cycle_days: number
}

/** 日聚合数据 */
export interface DayAggregate {
  date: string
  avgSeverity: number
  peakSeverity: number
  slotBreakdown: Record<Slot, number>
  recordCount: number
  hasBackfill: boolean
  status: DayStatus
}

/** 周报数据 */
export interface WeeklyReport {
  weekStart: string
  weekEnd: string
  symptomChanges: { label: string; current: number; previous: number }[]
  completionRates: { item: string; days: number; total: number }[]
  peakSlot: string
  recordDays: number
  summary: string
}