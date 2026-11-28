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
  created_at: number
}

/** 患者-终端关联（多对多，一个患者可属多个终端） */
export interface PatientTerminal {
  _id?: string
  patient_id: string
  terminal_id: string
  created_at: number
}

/** 医患会话 */
export interface MessageThread {
  _id?: string
  doctor_id: string
  patient_id: string
  patient_openid: string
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
  from_role: 'patient' | 'doctor' | 'agent'
  from_id: string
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

/** 产品 */
export interface Product {
  _id?: string
  name: string
  brand: string
  category: string
  spec: string
  duration_days: number
  price: number
  org_id: string | null
  status: 'active' | 'disabled'
  /** 录入时间，用于列表稳定排序 */
  created_at?: number
}

/** 患者产品使用与复购 */
export interface PatientProductUsage {
  _id?: string
  patient_id: string
  patient_openid: string
  product_id: string
  product_name: string
  doctor_id: string | null
  org_id: string | null
  start_date: string
  expected_cycle_days: number
  next_purchase_date: string | null
  repurchase_count: number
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