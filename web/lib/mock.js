/**
 * 专业人士网页 · mock 数据
 *
 * 返回结构与云函数 doctor action 完全一致，
 * 这样本地 mock 与线上 live 走同一套渲染代码，切换零成本。
 */

import { getProfile, setProfile, setToken } from './api.js'

/* ------------------------------------------------------------------ */
/* 基础数据                                                            */
/* ------------------------------------------------------------------ */

const NOW = Date.now()
const DAY = 24 * 60 * 60 * 1000

function dateStr(offsetDays) {
  const d = new Date(NOW - offsetDays * DAY)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const MOCK_PROFILE = {
  id: 'mock_staff_001',
  name: '林医生',
  title: '主治医师',
  hospital: '恩颂眼科中心',
  phone: '13900000001',
  role: 'doctor',
  orgId: 'mock_org_001',
  openidBound: true,
}

/**
 * 本地开发按手机号切角色（便于验证角色分流）：
 *   13900000001 医生 / 13900000002 经销商 / 13900000003 admin / 13900000004 终端（单店）
 *   13900000005 连锁总部（terminal 角色、terminalId 为空、orgId 有值）
 * 其他手机号一律按医生兜底。
 */
const MOCK_PROFILES_BY_PHONE = {
  '13900000001': MOCK_PROFILE,
  '13900000002': {
    id: 'mock_staff_002',
    name: '周经理',
    title: '区域经理',
    hospital: '明视医疗器械经销',
    phone: '13900000002',
    role: 'distributor',
    orgId: 'mock_org_002',
    // 负责区域留空 = 不限区域（matching-graph 返回 scopeAll 全量）
    province: '',
    city: '',
    openidBound: false,
  },
  '13900000003': {
    id: 'mock_staff_003',
    name: '平台管理员',
    title: '系统管理员',
    hospital: '恩颂',
    phone: '13900000003',
    role: 'admin',
    orgId: 'mock_org_000',
    openidBound: true,
  },
  '13900000004': {
    id: 'mock_staff_004',
    name: '何药师',
    title: '执业药师',
    hospital: '康明大药房',
    phone: '13900000004',
    role: 'terminal',
    orgId: 'mock_org_003',
    terminalId: 'mock_term_001',
    province: '浙江省',
    city: '杭州市',
    openidBound: false,
  },
  '13900000005': {
    id: 'mock_staff_006',
    name: '钱总监',
    title: '连锁运营总监',
    hospital: '康明大药房连锁',
    phone: '13900000005',
    role: 'terminal',
    orgId: 'mock_org_003',
    // terminalId 为空 = 连锁总部（看旗下全部网点）；单店账号才带 terminalId
    terminalId: null,
    province: '浙江省',
    city: '杭州市',
    openidBound: false,
  },
}

/* --- Admin 管理：机构 / 员工（可变，便于本地点启用/停用、新建机构） --- */

const MOCK_ORGS = [
  { id: 'mock_org_000', name: '恩颂平台', type: 'platform', status: 'active', contactPhone: '13900000000', createdAt: NOW - 200 * DAY },
  { id: 'mock_org_001', name: '恩颂眼科中心', type: 'hospital', status: 'active', contactPhone: '13900000010', createdAt: NOW - 120 * DAY },
  { id: 'mock_org_002', name: '明视医疗器械经销', type: 'distributor', status: 'active', contactPhone: '13900000020', createdAt: NOW - 60 * DAY },
  { id: 'mock_org_003', name: '康明大药房', type: 'pharmacy', status: 'active', contactPhone: '13900000030', createdAt: NOW - 30 * DAY },
]

/* --- Admin 管理：产品（可变，便于本地新建 / 编辑 / 启停） --- */

/** 产品（字段口径同 src/utils/types.ts Product；org_id 可空） */
const MOCK_PRODUCTS = [
  { id: 'mock_prod_001', name: '玻璃酸钠滴眼液', brand: '恩颂', category: '药品', spec: '10ml:5mg', duration_days: 30, price: 68, org_id: 'mock_org_001', status: 'active', created_at: 1764200000000 },
  { id: 'mock_prod_002', name: '人工泪液（单支装）', brand: '明视', category: '药品', spec: '0.4ml × 30 支', duration_days: 30, price: 98, org_id: 'mock_org_001', status: 'active', created_at: 1764100000000 },
  { id: 'mock_prod_003', name: '睑板腺热敷眼罩', brand: '恩颂', category: '器械', spec: '10 片/盒', duration_days: 10, price: 58, org_id: 'mock_org_003', status: 'active', created_at: 1764000000000 },
  { id: 'mock_prod_004', name: 'Omega-3 软胶囊', brand: '朗清', category: '营养补充', spec: '60 粒/瓶', duration_days: 60, price: 218, org_id: 'mock_org_002', status: 'active', created_at: 1763900000000 },
  { id: 'mock_prod_005', name: '眼部清洁湿巾', brand: '视安', category: '清洁护理', spec: '30 片/盒', duration_days: 30, price: 45, org_id: null, status: 'active', created_at: 1763800000000 },
  { id: 'mock_prod_006', name: '环孢素滴眼液', brand: '康明', category: '药品', spec: '0.05% × 30 支', duration_days: 90, price: 328, org_id: 'mock_org_003', status: 'disabled', created_at: 1763700000000 },
  { id: 'mock_prod_007', name: '蒸汽眼罩（无香型）', brand: '恩颂', category: '器械', spec: '7 片/盒', duration_days: 7, price: 39, org_id: 'mock_org_003', status: 'active', created_at: 1763600000000 },
]

const MOCK_STAFF = [
  { id: 'mock_staff_001', name: '林医生', phone: '13900000001', role: 'doctor', orgId: 'mock_org_001', orgName: '恩颂眼科中心', terminalId: null, province: '', city: '', status: 'active', lastLoginAt: NOW - 2 * 60 * 60 * 1000, createdAt: NOW - 120 * DAY },
  { id: 'mock_staff_002', name: '周经理', phone: '13900000002', role: 'distributor', orgId: 'mock_org_002', orgName: '明视医疗器械经销', terminalId: null, province: '浙江省', city: '杭州市', status: 'active', lastLoginAt: NOW - 26 * 60 * 60 * 1000, createdAt: NOW - 60 * DAY },
  { id: 'mock_staff_003', name: '平台管理员', phone: '13900000003', role: 'admin', orgId: 'mock_org_000', orgName: '恩颂平台', terminalId: null, province: '', city: '', status: 'active', lastLoginAt: NOW - 30 * 60 * 1000, createdAt: NOW - 200 * DAY },
  { id: 'mock_staff_004', name: '何药师', phone: '13900000004', role: 'terminal', orgId: 'mock_org_003', orgName: '康明大药房', terminalId: 'mock_term_001', province: '浙江省', city: '杭州市', status: 'active', lastLoginAt: NOW - 3 * DAY, createdAt: NOW - 30 * DAY },
  { id: 'mock_staff_005', name: '赵医生', phone: '13900000006', role: 'doctor', orgId: 'mock_org_001', orgName: '恩颂眼科中心', terminalId: null, province: '', city: '', status: 'disabled', lastLoginAt: NOW - 20 * DAY, createdAt: NOW - 90 * DAY },
  // 连锁总部账号（terminal 角色、terminal_id 空）：登录手机号 13900000005
  { id: 'mock_staff_006', name: '钱总监', phone: '13900000005', role: 'terminal', orgId: 'mock_org_003', orgName: '康明大药房', terminalId: null, province: '浙江省', city: '杭州市', status: 'active', lastLoginAt: NOW - 1 * DAY, createdAt: NOW - 28 * DAY },
]

const MOCK_PATIENTS = [
  {
    patientId: 'mock_p_001',
    userCode: 'A1B2C3',
    nickname: '张女士',
    province: '浙江省',
    city: '杭州市',
    recordDays7d: 6,
    unread: 2,
    hasPlan: true,
    lastActiveAt: NOW - 2 * 60 * 60 * 1000,
  },
  {
    patientId: 'mock_p_002',
    userCode: 'D4E5F6',
    nickname: '李先生',
    province: '浙江省',
    city: '杭州市',
    recordDays7d: 3,
    unread: 0,
    hasPlan: false,
    lastActiveAt: NOW - 26 * 60 * 60 * 1000,
  },
  {
    patientId: 'mock_p_003',
    userCode: 'G7H8J9',
    nickname: '王小姐',
    province: '江苏省',
    city: '南京市',
    recordDays7d: 0,
    unread: 1,
    hasPlan: true,
    lastActiveAt: NOW - 5 * DAY,
  },
  {
    patientId: 'mock_p_004',
    userCode: 'K1M2N3',
    nickname: '陈先生',
    province: '浙江省',
    city: '宁波市',
    recordDays7d: 4,
    unread: 0,
    hasPlan: false,
    lastActiveAt: NOW - 3 * 60 * 60 * 1000,
  },
  // 连锁各网点患者（连锁总部下钻演示）
  {
    patientId: 'mock_p_005',
    userCode: 'N4P5Q6',
    nickname: '刘女士',
    province: '浙江省',
    city: '宁波市',
    recordDays7d: 5,
    unread: 0,
    hasPlan: true,
    lastActiveAt: NOW - 5 * 60 * 60 * 1000,
  },
  {
    patientId: 'mock_p_006',
    userCode: 'R7S8T9',
    nickname: '孙先生',
    province: '江苏省',
    city: '南京市',
    recordDays7d: 2,
    unread: 1,
    hasPlan: false,
    lastActiveAt: NOW - 28 * 60 * 60 * 1000,
  },
  {
    patientId: 'mock_p_007',
    userCode: 'U0V1W2',
    nickname: '周女士',
    province: '江苏省',
    city: '南京市',
    recordDays7d: 4,
    unread: 0,
    hasPlan: true,
    lastActiveAt: NOW - 8 * 60 * 60 * 1000,
  },
  {
    patientId: 'mock_p_008',
    userCode: 'X3Y4Z5',
    nickname: '吴先生',
    province: '江苏省',
    city: '苏州市',
    recordDays7d: 0,
    unread: 0,
    hasPlan: false,
    lastActiveAt: NOW - 6 * DAY,
  },
  {
    patientId: 'mock_p_009',
    userCode: 'A6B7C8',
    nickname: '郑女士',
    province: '安徽省',
    city: '合肥市',
    recordDays7d: 3,
    unread: 2,
    hasPlan: true,
    lastActiveAt: NOW - 20 * 60 * 60 * 1000,
  },
  {
    patientId: 'mock_p_010',
    userCode: 'D9E0F1',
    nickname: '冯先生',
    province: '浙江省',
    city: '杭州市',
    recordDays7d: 6,
    unread: 0,
    hasPlan: false,
    lastActiveAt: NOW - 90 * 60 * 1000,
  },
]

/** 9 项症状标签 */
const SYMPTOM_LABELS = {
  dry: '干', gritty: '涩', foreign: '异物感', itchy: '痒',
  burning: '灼烧', stinging: '刺痛', pain: '疼痛', red: '红', swollen: '肿',
}

/** 5 时段 */
const SLOTS = [1, 2, 3, 4, 5]

/* ------------------------------------------------------------------ */
/* Mock 数据生成                                                        */
/* ------------------------------------------------------------------ */

/**
 * 稳定哈希：字符串 → 0~99 的整数
 *
 * 不能用 charCodeAt(固定下标) —— 日期串长度固定，越界会返回 NaN，
 * 而 NaN % 100 是 NaN，所有比较都为 false，导致数据整片为空。
 */
function hash(str, salt = 0) {
  let h = 2166136261 ^ salt
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h) % 100
}

function buildDetail(patientId, range) {
  const dates = []
  for (let i = range - 1; i >= 0; i--) {
    dates.push(dateStr(i))
  }

  // 症状热力图：伪随机但稳定（用日期做种子）
  // 每条症状带 slot —— 热力图按「日期 × 时段」取严重度，行间才有差异
  const symptoms = {}
  const interventions = {}
  let recordedDays = 0

  dates.forEach((d, idx) => {
    // 让近期记录更多（贴合真实使用曲线）
    const density = idx > range - 8 ? 0.85 : 0.45
    const seed = hash(d, 1)

    if (seed < density * 100) {
      recordedDays++
      symptoms[d] = []
      interventions[d] = []

      // 每天 1–3 个时段有记录
      const slotCount = 1 + (hash(`${d}:count`, 4) % 3)
      const usedSlots = new Set()
      for (let i = 0; i < slotCount; i++) {
        const slot = 1 + (hash(`${d}:slot${i}`, 5) % 5)
        if (usedSlots.has(slot)) continue
        usedSlots.add(slot)

        // 该时段记 1–3 项症状
        const symCount = 1 + (hash(`${d}:${slot}:n`, 6) % 3)
        for (let k = 0; k < symCount; k++) {
          const codes = Object.keys(SYMPTOM_LABELS)
          const code = codes[hash(`${d}:${slot}:${k}:code`, 7) % codes.length]
          const severity = 1 + (hash(`${d}:${slot}:${k}:sev`, 8) % 3)
          symptoms[d].push({ code, severity, slot })
        }
      }
      if (!symptoms[d].length) {
        symptoms[d].push({ code: 'dry', severity: 2, slot: 1 + (hash(d, 9) % 5) })
      }

      const cats = ['drug', 'device', 'home', 'self']
      cats.forEach((cat) => {
        const h = hash(`${d}:${cat}`, 3)
        if (h < 40) {
          interventions[d].push({
            category: cat,
            count: 1 + (h % 3),
          })
        }
      })
    }
  })

  // 统计
  const symptomCount = {}
  Object.values(symptoms).forEach((list) => {
    list.forEach((s) => {
      symptomCount[s.code] = (symptomCount[s.code] || 0) + 1
    })
  })

  const interventionCount = {}
  Object.values(interventions).forEach((list) => {
    list.forEach((i) => {
      interventionCount[i.category] = (interventionCount[i.category] || 0) + i.count
    })
  })

  // 连续记录天数
  // 今天还没打卡不算断签 —— 从今天或昨天起算
  let streak = 0
  for (let i = dates.length - 1; i >= 0; i--) {
    if (symptoms[dates[i]]) {
      streak++
    } else if (i === dates.length - 1) {
      continue // 今天未打卡 → 继续往前数
    } else {
      break
    }
  }

  return {
    patientId,
    userCode: (MOCK_PATIENTS.find((p) => p.patientId === patientId) || {}).userCode || '',
    nickname: (MOCK_PATIENTS.find((p) => p.patientId === patientId) || {}).nickname || '',
    range,
    dates,
    symptoms,
    interventions,
    slots: SLOTS,
    stats: {
      recordedDays,
      streak,
      totalSymptoms: Object.values(symptomCount).reduce((a, b) => a + b, 0),
      symptomCount,
      interventionCount,
    },
    plans: [
      {
        planId: 'mock_plan_001',
        title: '干眼急性期护理方案',
        status: 'active',
        startDate: dateStr(10),
        items: [
          { category: 'drug', item_name: '玻璃酸钠滴眼液', freq_per_day: 3, duration_days: 30 },
          { category: 'home', item_name: '热敷', instruction: '每次 10 分钟', freq_per_day: 2, duration_days: 14 },
        ],
      },
    ],
    records: [
      {
        date: dateStr(0),
        slot: 2,
        symptoms: [{ code: 'dry', severity: 3 }, { code: 'gritty', severity: 2 }],
        interventions: [{ category: 'home', item_name: '热敷', count: 2 }],
        note: '下午屏幕前眼睛干涩加重',
        createdAt: NOW - 5 * 60 * 60 * 1000,
      },
      {
        date: dateStr(1),
        slot: 4,
        symptoms: [{ code: 'itchy', severity: 2 }],
        interventions: [{ category: 'drug', item_name: '人工泪液', count: 3 }],
        note: '',
        createdAt: NOW - DAY - 2 * 60 * 60 * 1000,
      },
    ],
  }
}

const MOCK_THREADS = [
  {
    id: 'mock_t_001',
    patientId: 'mock_p_001',
    userCode: 'A1B2C3',
    nickname: '张女士',
    lastPreview: '热敷的时候眼睛会流眼泪，正常吗？',
    lastMessageAt: NOW - 40 * 60 * 1000,
    unread: 2,
    needsHuman: true,
    agentUsed: true,
    resolved: false,
    settlementStatus: 'none',
    pendingAmount: 0,
  },
  {
    id: 'mock_t_002',
    patientId: 'mock_p_002',
    userCode: 'D4E5F6',
    nickname: '李先生',
    lastPreview: '谢谢医生，我按你说的做了。',
    lastMessageAt: NOW - 5 * 60 * 60 * 1000,
    unread: 0,
    needsHuman: false,
    agentUsed: false,
    resolved: false,
    settlementStatus: 'awaiting_patient',
    pendingAmount: 5,
  },
  {
    id: 'mock_t_003',
    patientId: 'mock_p_003',
    userCode: 'G7H8J9',
    nickname: '王小姐',
    lastPreview: '这周出差没法打卡，需要补吗？',
    lastMessageAt: NOW - 2 * DAY,
    unread: 1,
    needsHuman: true,
    agentUsed: false,
    resolved: false,
    settlementStatus: 'none',
    pendingAmount: 0,
  },
]

const MOCK_MESSAGES = {
  mock_t_001: [
    { id: 'm1', fromRole: 'patient', content: '医生，我这眼睛干得越来越厉害了，热敷有用吗？', costPoints: 0, createdAt: NOW - 2 * 60 * 60 * 1000 },
    { id: 'm2', fromRole: 'agent', content: '热敷对干眼是有帮助的，可以用温热毛巾敷眼 5-10 分钟，注意温度不要太高。如果持续加重，建议咨询眼科医生。', costPoints: 0, createdAt: NOW - 2 * 60 * 60 * 1000 + 3000 },
    { id: 'm3', fromRole: 'patient', content: '热敷的时候眼睛会流眼泪，正常吗？', costPoints: 10, createdAt: NOW - 40 * 60 * 1000 },
  ],
  mock_t_002: [
    { id: 'm1', fromRole: 'patient', content: '医生，我按您说的做了一周，眼睛舒服多了。', costPoints: 10, createdAt: NOW - 6 * 60 * 60 * 1000 },
    { id: 'm2', fromRole: 'doctor', content: '很好，继续保持热敷习惯。眼部症状稳定后可以逐步延长用眼间隔。', costPoints: 5, createdAt: NOW - 5 * 60 * 60 * 1000 },
  ],
  mock_t_003: [
    { id: 'm1', fromRole: 'patient', content: '这周出差没法打卡，需要补吗？', costPoints: 10, createdAt: NOW - 2 * DAY },
  ],
}

const MOCK_DASHBOARD = {
  pendingMessages: 2,
  patientCount: MOCK_PATIENTS.length,
  activeCount7d: 3,
  adherence: { zero: 1, low: 1, high: 2 },
  peakSlots: [
    { slot: 3, count: 42 },
    { slot: 4, count: 35 },
    { slot: 2, count: 28 },
  ],
  medianResponseMinutes: 18,
  planCount: 2,
}

/* --- 经销商 / 终端统计（结构与 getDeoStats / getTerminalStats 返回一致） --- */

/** 临期复购明细：next_purchase_date 落在今天 ~ 未来 7 天（与后端口径一致） */
const MOCK_DUE_REPURCHASES = [
  { productName: '玻璃酸钠滴眼液', nextPurchaseDate: dateStr(0), repurchaseCount: 3, status: 'active' },
  { productName: '睑板腺热敷眼罩', nextPurchaseDate: dateStr(-1), repurchaseCount: 1, status: 'active' },
  { productName: '人工泪液（单支装）', nextPurchaseDate: dateStr(-3), repurchaseCount: 2, status: 'active' },
  { productName: 'Omega-3 软胶囊', nextPurchaseDate: dateStr(-5), repurchaseCount: 0, status: 'paused' },
  { productName: '眼部清洁湿巾', nextPurchaseDate: dateStr(-7), repurchaseCount: 4, status: 'active' },
]

const MOCK_DEO_STATS = {
  orgId: 'mock_org_002',
  orgName: '明视医疗器械经销',
  doctorCount: 12,
  patientCount: 128,
  newPatients7d: 9,
  usageCount: 96,
  repurchaseDue7d: MOCK_DUE_REPURCHASES.length,
  repurchaseOverdue: 2,
  dueRepurchases: MOCK_DUE_REPURCHASES.map((x) => ({ ...x })),
}

const MOCK_TERMINAL_STATS = {
  orgId: 'mock_org_003',
  orgName: '康明大药房',
  productCount: 8,
  usageCount: 64,
  newUsage7d: 7,
  repurchaseDue7d: MOCK_DUE_REPURCHASES.length,
  repurchaseOverdue: 1,
  dueRepurchases: MOCK_DUE_REPURCHASES.map((x) => ({ ...x })),
}

/**
 * 连锁总部：旗下网点经营明细（演示口径）
 * 患者数按 patient_terminal 关联实时推导；用药 / 临期复购为固定演示值，
 * 其中 mock_term_001 与 MOCK_TERMINAL_STATS（单店视角）保持一致（64 / 5 / 逾期 1）。
 */
const MOCK_CHAIN_TERMINAL_STATS = {
  mock_term_001: { usageCount: 64, newUsage7d: 7, dueRepurchaseCount: 5, overdueCount: 1 },
  mock_term_002: { usageCount: 38, newUsage7d: 4, dueRepurchaseCount: 2, overdueCount: 0 },
  mock_term_004: { usageCount: 27, newUsage7d: 3, dueRepurchaseCount: 1, overdueCount: 1 },
  mock_term_005: { usageCount: 45, newUsage7d: 6, dueRepurchaseCount: 3, overdueCount: 0 },
  mock_term_006: { usageCount: 19, newUsage7d: 2, dueRepurchaseCount: 0, overdueCount: 0 },
  mock_term_007: { usageCount: 12, newUsage7d: 1, dueRepurchaseCount: 2, overdueCount: 0 },
}

/* --- 终端 / 患者群 / 匹配关系（结构与 listTerminals / getTerminalPatients /
       getMatchingGraph 返回一致；可变，便于本地新建终端、关联患者） --- */

const MOCK_TERMINALS = [
  { id: 'mock_term_001', orgId: 'mock_org_003', name: '康明大药房（中山路店）', province: '浙江省', city: '杭州市', status: 'active', createdAt: NOW - 25 * DAY },
  { id: 'mock_term_002', orgId: 'mock_org_003', name: '康明大药房（钱江店）', province: '浙江省', city: '杭州市', status: 'active', createdAt: NOW - 20 * DAY },
  { id: 'mock_term_003', orgId: 'mock_org_001', name: '恩颂眼科视光中心', province: '江苏省', city: '南京市', status: 'active', createdAt: NOW - 15 * DAY },
  // 连锁总部（mock_org_003）旗下更多网点：跨省演示排序 / 筛选
  { id: 'mock_term_004', orgId: 'mock_org_003', name: '康明大药房（宁波店）', province: '浙江省', city: '宁波市', status: 'active', createdAt: NOW - 12 * DAY },
  { id: 'mock_term_005', orgId: 'mock_org_003', name: '康明大药房（南京店）', province: '江苏省', city: '南京市', status: 'active', createdAt: NOW - 9 * DAY },
  { id: 'mock_term_006', orgId: 'mock_org_003', name: '康明大药房（苏州店）', province: '江苏省', city: '苏州市', status: 'active', createdAt: NOW - 6 * DAY },
  { id: 'mock_term_007', orgId: 'mock_org_003', name: '康明大药房（合肥店）', province: '安徽省', city: '合肥市', status: 'active', createdAt: NOW - 3 * DAY },
]

/** patient_terminal 多对多关联（患者可属多终端） */
const MOCK_PATIENT_TERMINAL = [
  { id: 'mock_pt_001', patientId: 'mock_p_001', terminalId: 'mock_term_001', createdAt: NOW - 10 * DAY },
  { id: 'mock_pt_002', patientId: 'mock_p_002', terminalId: 'mock_term_001', createdAt: NOW - 8 * DAY },
  { id: 'mock_pt_003', patientId: 'mock_p_003', terminalId: 'mock_term_003', createdAt: NOW - 6 * DAY },
  { id: 'mock_pt_004', patientId: 'mock_p_004', terminalId: 'mock_term_002', createdAt: NOW - 5 * DAY },
  { id: 'mock_pt_005', patientId: 'mock_p_005', terminalId: 'mock_term_004', createdAt: NOW - 4 * DAY },
  { id: 'mock_pt_006', patientId: 'mock_p_006', terminalId: 'mock_term_005', createdAt: NOW - 4 * DAY },
  { id: 'mock_pt_007', patientId: 'mock_p_007', terminalId: 'mock_term_005', createdAt: NOW - 3 * DAY },
  { id: 'mock_pt_008', patientId: 'mock_p_008', terminalId: 'mock_term_006', createdAt: NOW - 3 * DAY },
  { id: 'mock_pt_009', patientId: 'mock_p_009', terminalId: 'mock_term_007', createdAt: NOW - 2 * DAY },
  { id: 'mock_pt_010', patientId: 'mock_p_010', terminalId: 'mock_term_002', createdAt: NOW - 2 * DAY },
]

/** doctor_patient_binding（active，患者可绑多医生） */
const MOCK_DOCTOR_PATIENT_BINDINGS = [
  { doctorId: 'mock_staff_001', patientId: 'mock_p_001' },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_002' },
  { doctorId: 'mock_staff_005', patientId: 'mock_p_003' },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_004' },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_005' },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_006' },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_007' },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_008' },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_009' },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_010' },
]

/** 当前会话终端账号所属终端 id（单店终端绑定/查询只认本终端；连锁总部走 mockIsChainHQ 分支） */
function mockActorTerminalId() {
  const profile = getProfile() || {}
  return profile.terminalId || 'mock_term_001'
}

/** 当前会话是否连锁总部（口径同后端 isChainHQ：terminal 角色 + terminal_id 空 + org_id 有值） */
function mockIsChainHQ(profile) {
  return profile.role === 'terminal' && !profile.terminalId && !!profile.orgId
}

/** 网点名下患者行（口径同 getTerminalPatients，含归属网点） */
function mockTerminalPatientsOf(terminalIds) {
  const idSet = new Set(terminalIds)
  return MOCK_PATIENT_TERMINAL.filter((l) => idSet.has(l.terminalId)).map((l) => {
    const patient = MOCK_PATIENTS.find((x) => x.patientId === l.patientId) || {}
    return {
      patientId: l.patientId,
      userCode: patient.userCode || '',
      nickname: patient.nickname || '',
      province: patient.province || '',
      city: patient.city || '',
      primaryDoctorName: mockDoctorNames(l.patientId)[0] || '',
      doctorNames: mockDoctorNames(l.patientId),
      boundAt: l.createdAt || null,
      terminalId: l.terminalId,
      terminalName: (MOCK_TERMINALS.find((t) => t.id === l.terminalId) || {}).name || '',
    }
  })
}

/**
 * 连锁总部总览（结构与 getChainOverview 返回一致）
 * 汇总：网点数 / 关联患者去重数 / 用药记录 / 临期复购（+逾期）；明细逐网点。
 */
function mockChainOverview() {
  const profile = getProfile() || {}
  if (profile.role !== 'terminal') throw new Error('无权访问该资源')
  if (!mockIsChainHQ(profile)) throw new Error('仅连锁总部可查看连锁总览')

  const terminals = MOCK_TERMINALS.filter((t) => t.orgId === profile.orgId)
  const rows = terminals.map((t) => {
    const patientCount = new Set(
      MOCK_PATIENT_TERMINAL.filter((l) => l.terminalId === t.id).map((l) => l.patientId)
    ).size
    const s = MOCK_CHAIN_TERMINAL_STATS[t.id] || {}
    return {
      terminalId: t.id,
      name: t.name,
      province: t.province,
      city: t.city,
      patientCount,
      usageCount: s.usageCount ?? 0,
      dueRepurchaseCount: s.dueRepurchaseCount ?? 0,
    }
  })

  const linkedPatientIds = new Set()
  MOCK_PATIENT_TERMINAL.forEach((l) => {
    if (terminals.some((t) => t.id === l.terminalId)) linkedPatientIds.add(l.patientId)
  })

  return {
    orgId: profile.orgId,
    orgName: (MOCK_ORGS.find((o) => o.id === profile.orgId) || {}).name || '',
    summary: {
      terminalCount: terminals.length,
      patientCount: linkedPatientIds.size,
      usageCount: rows.reduce((sum, r) => sum + (r.usageCount || 0), 0),
      repurchaseDue7d: rows.reduce((sum, r) => sum + (r.dueRepurchaseCount || 0), 0),
      repurchaseOverdue: terminals.reduce(
        (sum, t) => sum + ((MOCK_CHAIN_TERMINAL_STATS[t.id] || {}).overdueCount || 0),
        0
      ),
    },
    terminals: rows,
  }
}

/** 患者绑定的医生姓名列表（对应 doctor_patient_binding active → staff_account.name） */
function mockDoctorNames(patientId) {
  return MOCK_DOCTOR_PATIENT_BINDINGS
    .filter((b) => b.patientId === patientId)
    .map((b) => (MOCK_STAFF.find((s) => s.id === b.doctorId) || {}).name || '')
    .filter(Boolean)
}

/* ------------------------------------------------------------------ */
/* 路由                                                                */
/* ------------------------------------------------------------------ */

/**
 * 匹配关系图（经销商）：医生 ↔ 终端 ↔ 患者
 *
 * 返回结构与 getMatchingGraph 一致；区域过滤与后端同口径
 * （actor.province/city，空 = 不限区域返回全量）。
 */
function mockMatchingGraph() {
  const profile = getProfile() || {}
  const province = profile.province || ''
  const city = profile.city || ''

  const terminals = MOCK_TERMINALS
    .filter((t) => (!province || t.province === province) && (!city || t.city === city))
    .map((t) => ({
      id: t.id,
      orgId: t.orgId,
      name: t.name,
      province: t.province,
      city: t.city,
      status: t.status,
    }))
  const terminalIds = new Set(terminals.map((t) => t.id))

  const patients = MOCK_PATIENTS
    .filter((pt) => (!province || pt.province === province) && (!city || pt.city === city))
    .map((pt) => ({
      id: pt.patientId,
      userCode: pt.userCode,
      nickname: pt.nickname,
      province: pt.province,
      city: pt.city,
    }))
  const patientIds = new Set(patients.map((pt) => pt.id))

  // 挂在区域内终端名下的患者也入图（区域字段为空 / 区域外）
  MOCK_PATIENT_TERMINAL.forEach((l) => {
    if (!terminalIds.has(l.terminalId) || patientIds.has(l.patientId)) return
    const pt = MOCK_PATIENTS.find((x) => x.patientId === l.patientId)
    if (!pt) return
    patientIds.add(pt.patientId)
    patients.push({
      id: pt.patientId,
      userCode: pt.userCode,
      nickname: pt.nickname,
      province: pt.province,
      city: pt.city,
    })
  })

  const doctorPatient = MOCK_DOCTOR_PATIENT_BINDINGS
    .filter((b) => patientIds.has(b.patientId))
    .map((b) => ({ doctorId: b.doctorId, patientId: b.patientId }))
  const doctorIds = new Set(doctorPatient.map((b) => b.doctorId))
  const doctors = MOCK_STAFF
    .filter((s) => doctorIds.has(s.id))
    .map((s) => ({ id: s.id, name: s.name, title: '', hospital: s.orgName || '' }))

  return {
    region: { province, city },
    scopeAll: !province && !city,
    terminals,
    patients,
    doctors,
    edges: {
      doctorPatient,
      patientTerminal: MOCK_PATIENT_TERMINAL
        .filter((l) => terminalIds.has(l.terminalId) && patientIds.has(l.patientId))
        .map((l) => ({ patientId: l.patientId, terminalId: l.terminalId })),
    },
  }
}

export async function handle(path, { method = 'GET', body } = {}) {
  // 模拟网络延迟
  await new Promise((r) => setTimeout(r, 120))

  const p = path.split('?')[0]

  if (p === '/api/auth/login' && method === 'POST') {
    if (!body?.phone || !body?.password) {
      throw new Error('请输入手机号和密码')
    }
    const profile = MOCK_PROFILES_BY_PHONE[body.phone] || { ...MOCK_PROFILE, phone: body.phone }
    setToken('mock.token.value')
    setProfile(profile)
    return { ...profile }
  }

  if (p === '/api/auth/register' && method === 'POST') {
    setToken('mock.token.value')
    setProfile(MOCK_PROFILE)
    return { ...MOCK_PROFILE }
  }

  if (p === '/api/me') {
    // 返回会话里的角色，避免把其他角色的登录覆盖回医生
    return { ...(getProfile() || MOCK_PROFILE) }
  }

  if (p === '/api/doctor/stats') {
    return { ...MOCK_DASHBOARD }
  }

  /* --- 经销商 / 终端统计 --- */
  if (p === '/api/doctor/deo-stats') {
    return { ...MOCK_DEO_STATS, dueRepurchases: MOCK_DEO_STATS.dueRepurchases.map((x) => ({ ...x })) }
  }

  if (p === '/api/doctor/terminal-stats') {
    const profile = getProfile() || {}
    if (mockIsChainHQ(profile)) {
      // 连锁总部：org_id 维度 = 旗下全部网点汇总（口径同 getChainOverview.summary）
      const overview = mockChainOverview()
      return {
        orgId: overview.orgId,
        orgName: overview.orgName,
        productCount: 8,
        usageCount: overview.summary.usageCount,
        newUsage7d: overview.terminals.reduce(
          (sum, r) => sum + ((MOCK_CHAIN_TERMINAL_STATS[r.terminalId] || {}).newUsage7d || 0),
          0
        ),
        repurchaseDue7d: overview.summary.repurchaseDue7d,
        repurchaseOverdue: overview.summary.repurchaseOverdue,
        dueRepurchases: MOCK_DUE_REPURCHASES.map((x) => ({ ...x })),
      }
    }
    return {
      ...MOCK_TERMINAL_STATS,
      dueRepurchases: MOCK_TERMINAL_STATS.dueRepurchases.map((x) => ({ ...x })),
    }
  }

  /* --- 连锁总部：连锁总览 / 网点患者群下钻 --- */
  if (p === '/api/doctor/chain-overview') {
    return mockChainOverview()
  }

  if (p.startsWith('/api/doctor/chain-overview/terminals/')) {
    const terminalId = decodeURIComponent(p.split('/').pop())
    const profile = getProfile() || {}
    if (!mockIsChainHQ(profile)) throw new Error('仅连锁总部可查看连锁数据')
    const terminal = MOCK_TERMINALS.find((t) => t.id === terminalId)
    if (!terminal || terminal.orgId !== profile.orgId) throw new Error('网点不存在或不属于本连锁')
    return { terminalId, patients: mockTerminalPatientsOf([terminalId]) }
  }

  if (p === '/api/doctor/patients') {
    return { patients: MOCK_PATIENTS.map((x) => ({ ...x })) }
  }

  if (p.startsWith('/api/doctor/patients/messages/')) {
    const threadId = p.split('/').pop()
    return {
      threadId,
      settlementStatus: 'none',
      pendingAmount: 0,
      messages: (MOCK_MESSAGES[threadId] || []).map((m) => ({ ...m })),
    }
  }

  if (p.startsWith('/api/doctor/patients/')) {
    const id = p.split('/').pop()
    const range = Number(new URLSearchParams(path.split('?')[1]).get('range')) || 30
    return buildDetail(id, range)
  }

  if (p === '/api/doctor/threads') {
    return { threads: MOCK_THREADS.map((x) => ({ ...x })) }
  }

  if (p === '/api/doctor/careplan' && method === 'POST') {
    return { planId: 'mock_plan_new', items: body?.items || [] }
  }

  if (p === '/api/doctor/careplan') {
    const patientId = new URLSearchParams(path.split('?')[1]).get('patientId')
    const detail = buildDetail(patientId || 'mock_p_001', 30)
    return { plans: detail.plans }
  }

  /* --- Admin：干预项目审批 --- */
  if (p === '/api/admin/approvals' && method === 'POST') {
    return { id: body?.id, type: body?.type, status: 'approved' }
  }

  if (p === '/api/admin/approvals/reject') {
    return { id: body?.id, type: body?.type, status: 'rejected' }
  }

  if (p === '/api/admin/approvals') {
    return {
      categories: [
        {
          id: 'mock_cat_001',
          key: 'cat_mock001',
          label: '中医理疗',
          created_by: 'mock_openid_001',
          created_at: Date.now() - 3600e3,
        },
      ],
      items: [
        {
          id: 'mock_item_001',
          name: '蒸汽眼罩（薰衣草）',
          category_key: 'device',
          scope: 'personal',
          created_by: 'mock_openid_002',
          created_at: Date.now() - 7200e3,
        },
        {
          id: 'mock_item_002',
          name: '穴位按摩仪',
          category_key: 'cat_mock001',
          scope: 'personal',
          created_by: 'mock_openid_001',
          created_at: Date.now() - 1800e3,
        },
      ],
    }
  }

  /* --- Admin：运营管理 --- */
  if (p === '/api/admin/stats') {
    return {
      patientCount: 128,
      staffCount: MOCK_STAFF.length,
      orgCount: MOCK_ORGS.length,
      pendingApprovals: 2,
      newPatients7d: 9,
      newStaff7d: 1,
    }
  }

  if (p === '/api/admin/staff/status' && method === 'POST') {
    const target = MOCK_STAFF.find((s) => s.id === body?.id)
    if (!target) throw new Error('账号不存在')
    target.status = body?.status === 'disabled' ? 'disabled' : 'active'
    return { id: target.id, status: target.status }
  }

  if (p === '/api/admin/staff') {
    const role = new URLSearchParams(path.split('?')[1] || '').get('role') || 'all'
    const staff = role === 'all' ? MOCK_STAFF : MOCK_STAFF.filter((s) => s.role === role)
    return {
      staff: staff.map((x) => ({
        ...x,
        terminalName: x.terminalId
          ? (MOCK_TERMINALS.find((t) => t.id === x.terminalId) || {}).name || ''
          : '',
      })),
      total: staff.length,
      page: 1,
      pageSize: 50,
    }
  }

  if (p === '/api/admin/orgs' && method === 'POST') {
    const name = String(body?.name || '').trim()
    const type = String(body?.type || '')
    if (!name) throw new Error('请填写机构名称')
    if (MOCK_ORGS.some((o) => o.name === name)) throw new Error('同名机构已存在')
    const org = {
      id: `mock_org_1${MOCK_ORGS.length}`,
      name,
      type,
      status: 'active',
      contactPhone: String(body?.contactPhone || ''),
      createdAt: Date.now(),
    }
    MOCK_ORGS.push(org)
    return { ...org }
  }

  if (p === '/api/admin/orgs') {
    return { orgs: MOCK_ORGS.map((x) => ({ ...x })) }
  }

  /* --- Admin / 经销商：终端管理 --- */
  if (p === '/api/admin/terminals' && method === 'POST') {
    const profile = getProfile() || {}
    let orgId = String(body?.orgId || '').trim()
    if (profile.role === 'terminal') {
      // 连锁总部只能为本连锁新建网点（口径同 createTerminal）
      if (!mockIsChainHQ(profile)) throw new Error('仅连锁总部可新建网点')
      if (orgId && orgId !== profile.orgId) throw new Error('只能为本连锁新建网点')
      orgId = profile.orgId
    }
    const name = String(body?.name || '').trim()
    const province = String(body?.province || '').trim()
    const city = String(body?.city || '').trim()
    if (!orgId) throw new Error('缺少所属连锁机构标识')
    if (!name) throw new Error('请填写终端名称')
    if (!MOCK_ORGS.some((o) => o.id === orgId)) throw new Error('所属机构不存在')
    if (MOCK_TERMINALS.some((t) => t.orgId === orgId && t.name === name)) {
      throw new Error('该连锁下已存在同名终端')
    }
    const terminal = {
      id: `mock_term_00${MOCK_TERMINALS.length + 1}`,
      orgId,
      name,
      province,
      city,
      status: 'active',
      createdAt: Date.now(),
    }
    MOCK_TERMINALS.push(terminal)
    return { ...terminal }
  }

  if (p === '/api/admin/terminals' || p === '/api/doctor/terminals') {
    const q = new URLSearchParams(path.split('?')[1] || '')
    const profile = getProfile() || {}
    // terminal 角色（单店 / 总部）只看本连锁网点，忽略客户端 orgId（口径同 listTerminals）
    const orgId = profile.role === 'terminal' ? profile.orgId || '' : q.get('orgId') || ''
    const province = q.get('province') || ''
    const city = q.get('city') || ''
    const list = MOCK_TERMINALS.filter(
      (t) =>
        (!orgId || t.orgId === orgId) &&
        (!province || t.province === province) &&
        (!city || t.city === city)
    )
    return {
      terminals: list.map((t) => ({
        ...t,
        orgName: (MOCK_ORGS.find((o) => o.id === t.orgId) || {}).name || '',
      })),
    }
  }

  /* --- 网点患者群（单店只看本店；连锁总部聚合旗下网点，?terminalId= 下钻） --- */
  if (p === '/api/doctor/terminal-patients') {
    const profile = getProfile() || {}
    const q = new URLSearchParams(path.split('?')[1] || '')
    if (mockIsChainHQ(profile)) {
      const requested = (q.get('terminalId') || '').trim()
      if (requested) {
        const terminal = MOCK_TERMINALS.find((t) => t.id === requested)
        if (!terminal || terminal.orgId !== profile.orgId) {
          throw new Error('网点不存在或不属于本连锁')
        }
        return { terminalId: requested, patients: mockTerminalPatientsOf([requested]) }
      }
      const ids = MOCK_TERMINALS.filter((t) => t.orgId === profile.orgId).map((t) => t.id)
      return { terminalId: null, patients: mockTerminalPatientsOf(ids) }
    }
    const terminalId = mockActorTerminalId()
    return { terminalId, patients: mockTerminalPatientsOf([terminalId]) }
  }

  if (p === '/api/doctor/patient-terminal' && method === 'POST') {
    const userCode = String(body?.userCode || body?.user_code || '').trim().toUpperCase()
    let patientId = String(body?.patientId || '').trim()
    if (!patientId && userCode) {
      const patient = MOCK_PATIENTS.find((x) => x.userCode === userCode)
      if (!patient) throw new Error('未找到该绑定码对应的患者')
      patientId = patient.patientId
    }
    if (!patientId) throw new Error('缺少患者标识')
    if (!MOCK_PATIENTS.some((x) => x.patientId === patientId)) throw new Error('患者不存在')

    const profile = getProfile() || {}
    let terminalId = String(body?.terminalId || '').trim()
    if (profile.role === 'terminal') {
      if (mockIsChainHQ(profile)) {
        // 连锁总部：可关联旗下任意网点，必须归属本连锁（口径同 bindPatientTerminal）
        if (!terminalId) throw new Error('请选择所属网点')
        const target = MOCK_TERMINALS.find((t) => t.id === terminalId)
        if (!target || target.orgId !== profile.orgId) throw new Error('网点不属于本连锁，无法关联')
      } else {
        terminalId = mockActorTerminalId()
      }
    }
    if (!terminalId) throw new Error('缺少终端标识')
    if (!MOCK_TERMINALS.some((t) => t.id === terminalId)) throw new Error('终端不存在')

    const exist = MOCK_PATIENT_TERMINAL.find(
      (l) => l.patientId === patientId && l.terminalId === terminalId
    )
    if (exist) {
      return {
        bindingId: exist.id,
        patientId,
        terminalId,
        created: false,
        message: '该患者已在该终端名下',
      }
    }

    const link = {
      id: `mock_pt_00${MOCK_PATIENT_TERMINAL.length + 1}`,
      patientId,
      terminalId,
      createdAt: Date.now(),
    }
    MOCK_PATIENT_TERMINAL.push(link)
    return { bindingId: link.id, patientId, terminalId, created: true, message: '关联成功' }
  }

  /* --- 匹配关系（经销商）：医生 ↔ 终端 ↔ 患者 --- */
  if (p === '/api/doctor/matching-graph') {
    return mockMatchingGraph()
  }

  /* --- Admin：员工所属终端 / 负责区域维护 --- */
  if (p === '/api/admin/staff/scope' && method === 'POST') {
    const target = MOCK_STAFF.find((s) => s.id === body?.id)
    if (!target) throw new Error('账号不存在')
    if (body?.terminalId !== undefined) {
      const terminalId = String(body.terminalId || '').trim()
      if (terminalId && !MOCK_TERMINALS.some((t) => t.id === terminalId)) {
        throw new Error('所属终端不存在')
      }
      target.terminalId = terminalId || null
    }
    if (body?.province !== undefined) target.province = String(body.province || '').trim()
    if (body?.city !== undefined) target.city = String(body.city || '').trim()
    return {
      id: target.id,
      terminalId: target.terminalId || null,
      province: target.province || '',
      city: target.city || '',
    }
  }

  /* --- Admin：产品管理（字段口径同 listProducts / createProduct / updateProduct） --- */

  /** 机构名解析（org_id → organization.name） */
  const orgNameOf = (orgId) =>
    orgId ? (MOCK_ORGS.find((o) => o.id === orgId) || {}).name || '' : ''

  /** 产品行 → 返回结构（完整 Product 字段 + 机构名） */
  const productRow = (x) => ({ ...x, org_name: orgNameOf(x.org_id) })

  /** 非负数值解析：空 → null（必填报错由调用方判断）；非法 / 负数 → NaN */
  const toNonNegative = (value) => {
    if (value === undefined || value === null || String(value).trim() === '') return null
    const n = Number(value)
    return Number.isFinite(n) && n >= 0 ? n : NaN
  }

  if (p === '/api/admin/products' && method === 'POST') {
    const name = String(body?.name || '').trim()
    const brand = String(body?.brand || '').trim()
    const category = String(body?.category || '').trim()
    const spec = String(body?.spec || '').trim()
    if (!name) throw new Error('请填写产品名称')

    const durationDays = toNonNegative(body?.duration_days ?? body?.durationDays)
    if (durationDays === null) throw new Error('请填写疗程天数')
    if (Number.isNaN(durationDays)) throw new Error('疗程天数必须是非负数字')

    const price = toNonNegative(body?.price)
    if (price === null) throw new Error('请填写产品价格')
    if (Number.isNaN(price)) throw new Error('产品价格必须是非负数字')

    const orgId = String(body?.org_id ?? body?.orgId ?? '').trim()
    if (orgId && !MOCK_ORGS.some((o) => o.id === orgId)) throw new Error('所属机构不存在')

    const product = {
      id: `mock_prod_${String(MOCK_PRODUCTS.length + 1).padStart(3, '0')}`,
      name,
      brand,
      category,
      spec,
      duration_days: durationDays,
      price,
      org_id: orgId || null,
      status: 'active',
      created_at: Date.now(),
    }
    MOCK_PRODUCTS.push(product)
    return productRow(product)
  }

  if (p === '/api/admin/products') {
    const q = new URLSearchParams(path.split('?')[1] || '')
    const status = (q.get('status') || '').trim()
    const orgId = (q.get('orgId') || q.get('org_id') || '').trim()
    const category = (q.get('category') || '').trim()
    if (status && status !== 'active' && status !== 'disabled') throw new Error('状态取值无效')

    const list = MOCK_PRODUCTS.filter(
      (x) =>
        (!status || x.status === status) &&
        (!orgId || x.org_id === orgId) &&
        (!category || x.category === category)
    )
    // 按录入时间倒序（与后端 listProducts 一致）
    list.sort((a, b) => {
      const ta = typeof a.created_at === 'number' ? a.created_at : null
      const tb = typeof b.created_at === 'number' ? b.created_at : null
      if (ta === null && tb === null) return 0
      if (ta === null) return 1
      if (tb === null) return -1
      return tb - ta
    })
    return { products: list.map(productRow), total: list.length }
  }

  if (p.startsWith('/api/admin/products/')) {
    const parts = p.split('/')
    const id = parts[4] || ''
    const target = MOCK_PRODUCTS.find((x) => x.id === id)
    if (!target) throw new Error('产品不存在')

    if (parts[5] === 'status') {
      const status = String(body?.status || '')
      if (status !== 'active' && status !== 'disabled') throw new Error('状态取值无效')
      target.status = status
      return { id: target.id, status: target.status }
    }

    // 编辑：undefined = 不修改；空字符串 = 清空（org_id 置 null）
    if (body?.name !== undefined) {
      const name = String(body.name || '').trim()
      if (!name) throw new Error('请填写产品名称')
      target.name = name
    }
    if (body?.brand !== undefined) target.brand = String(body.brand || '').trim()
    if (body?.category !== undefined) target.category = String(body.category || '').trim()
    if (body?.spec !== undefined) target.spec = String(body.spec || '').trim()
    if (body?.duration_days !== undefined || body?.durationDays !== undefined) {
      const n = toNonNegative(body.duration_days ?? body.durationDays)
      if (n === null || Number.isNaN(n)) throw new Error('疗程天数必须是非负数字')
      target.duration_days = n
    }
    if (body?.price !== undefined) {
      const n = toNonNegative(body.price)
      if (n === null || Number.isNaN(n)) throw new Error('产品价格必须是非负数字')
      target.price = n
    }
    if (body?.org_id !== undefined || body?.orgId !== undefined) {
      const orgId = String(body.org_id ?? body.orgId ?? '').trim()
      if (orgId && !MOCK_ORGS.some((o) => o.id === orgId)) throw new Error('所属机构不存在')
      target.org_id = orgId || null
    }
    return productRow(target)
  }

  throw new Error(`mock 未实现的接口：${p}`)
}

export { SYMPTOM_LABELS, SLOTS }
