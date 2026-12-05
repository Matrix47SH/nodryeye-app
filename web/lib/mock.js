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

/**
 * 机构（CRM 全字段，口径同 src/utils/types.ts Organization）
 *
 * 必填仅 name / type，其余选填：统一社会信用代码 / 法人 / 联系人 / 电话 /
 * 省市地址 / 执业许可证号 / 经营范围 / 客户等级 / 来源 / 备注。
 */
const MOCK_ORGS = [
  { id: 'mock_org_000', name: '恩颂平台', type: 'platform', status: 'active', contactPhone: '13900000000', legal_name: '陈志远', credit_code: '91330100MA2GX0001X', contact_name: '陈志远', province: '浙江省', city: '杭州市', address: '滨江区江陵路 88 号', license_no: '', business_scope: '数字医疗服务', customer_level: 'A', source: '线上', notes: '平台总部', createdAt: NOW - 200 * DAY },
  { id: 'mock_org_001', name: '恩颂眼科中心', type: 'hospital', status: 'active', contactPhone: '13900000010', legal_name: '林建国', credit_code: '91330100MA2GX0012Y', contact_name: '林医生', province: '浙江省', city: '杭州市', address: '西湖区文一西路 100 号', license_no: 'PDY0012333010101', business_scope: '眼科诊疗', customer_level: 'A', source: '转介绍', notes: '重点合作医院', createdAt: NOW - 120 * DAY },
  { id: 'mock_org_002', name: '明视医疗器械经销', type: 'distributor', status: 'active', contactPhone: '13900000020', legal_name: '周明', credit_code: '91330100MA2GX0023Z', contact_name: '周经理', province: '浙江省', city: '杭州市', address: '余杭区仓前街道 5 号', license_no: '浙杭药监械经营许20200088号', business_scope: '医疗器械批发', customer_level: 'B', source: '地推', notes: '', createdAt: NOW - 60 * DAY },
  { id: 'mock_org_003', name: '康明大药房', type: 'pharmacy', status: 'active', contactPhone: '13900000030', legal_name: '钱伟', credit_code: '91330200MA2GX0034W', contact_name: '钱总监', province: '浙江省', city: '宁波市', address: '海曙区中山西路 66 号', license_no: '浙CB0020036', business_scope: '药品零售连锁', customer_level: 'B', source: '转介绍', notes: '连锁总部，旗下 3 家网点', createdAt: NOW - 30 * DAY },
]

/** 机构 CRM 入参归一：全部选填字段 trim（与后端 pickOrgFields 口径一致） */
function mockOrgFields(body) {
  const text = (key, max) => String(body?.[key] ?? '').trim().slice(0, max)
  return {
    contactPhone: text('contactPhone', 20),
    legal_name: text('legal_name', 50),
    credit_code: text('credit_code', 32),
    contact_name: text('contact_name', 20),
    province: text('province', 20),
    city: text('city', 20),
    address: text('address', 100),
    license_no: text('license_no', 50),
    business_scope: text('business_scope', 200),
    customer_level: text('customer_level', 10),
    source: text('source', 20),
    notes: text('notes', 200),
  }
}

/* --- Admin 管理：产品（可变，便于本地新建 / 编辑 / 启停） --- */

/**
 * 主要属性字典（与云函数 _shared/attributes.js 同步；live 模式以接口下发为准）
 *
 * 产品/干预对干眼病因侧的归类 + 游戏化「武器」定位（护盾 / 防御 / 攻击 / Buff）。
 */
const MOCK_ATTRIBUTES = [
  { key: 'inflammation', label: '炎症控制', game_tag: '攻击', desc: '对慢性炎症损伤的控制能力（抗炎类干预与产品）' },
  { key: 'tear_film', label: '泪膜稳态', game_tag: '护盾', desc: '维持泪膜水液 / 脂质 / 黏蛋白稳定的防御增强' },
  { key: 'symptom', label: '症状控制', game_tag: 'Buff', desc: '缓解干涩、异物感等主观症状的即时增益' },
  { key: 'nerve', label: '神经感觉异常', game_tag: 'Buff', desc: '针对眼表神经感觉异常（痛觉过敏等）的调节' },
  { key: 'eyelid', label: '眼睑系统', game_tag: '防御', desc: '睑缘与睑板腺的清洁、疏通与功能维护' },
]

/**
 * 产品（字段口径同 src/utils/types.ts Product）
 *
 * 产品不再归属机构（没有 org_id）—— 机构与产品不是从属关系，
 * 任何机构都能用系统里的产品。
 * attribute_* 是主要属性归类（演示数据里给了几条示例归类，真实存量留空待专业归类）。
 */
const MOCK_PRODUCTS = [
  { id: 'mock_prod_001', name: '玻璃酸钠滴眼液', brand: '恩颂', category: '药品', spec: '10ml:5mg', duration_days: 30, price: 68, registration_no: '国药准字H20030876', status: 'active', created_at: 1764200000000, attribute_key: 'tear_film', attribute_power: 3, attribute_note: '人工泪液补充水液层，维持泪膜稳态' },
  { id: 'mock_prod_002', name: '人工泪液（单支装）', brand: '明视', category: '药品', spec: '0.4ml × 30 支', duration_days: 30, price: 98, registration_no: '国械注准20193640156', status: 'active', created_at: 1764100000000, attribute_key: 'tear_film', attribute_power: 3, attribute_note: '' },
  { id: 'mock_prod_003', name: '睑板腺热敷眼罩', brand: '恩颂', category: '器械', spec: '10 片/盒', duration_days: 10, price: 58, registration_no: '粤械注准20203140215', status: 'active', created_at: 1764000000000, attribute_key: 'eyelid', attribute_power: 4, attribute_note: '热敷软化睑酯，疏通睑板腺' },
  { id: 'mock_prod_004', name: 'Omega-3 软胶囊', brand: '朗清', category: '营养补充', spec: '60 粒/瓶', duration_days: 60, price: 218, registration_no: '国卫食健字20190112', status: 'active', created_at: 1763900000000 },
  { id: 'mock_prod_005', name: '眼部清洁湿巾', brand: '视安', category: '清洁护理', spec: '30 片/盒', duration_days: 30, price: 45, registration_no: '陕械注准20202230118', status: 'active', created_at: 1763800000000 },
  { id: 'mock_prod_006', name: '环孢素滴眼液', brand: '康明', category: '药品', spec: '0.05% × 30 支', duration_days: 90, price: 328, registration_no: '国药准字H20010921', status: 'disabled', created_at: 1763700000000, attribute_key: 'inflammation', attribute_power: 4, attribute_note: '抗炎免疫调节' },
  { id: 'mock_prod_007', name: '蒸汽眼罩（无香型）', brand: '恩颂', category: '器械', spec: '7 片/盒', duration_days: 7, price: 39, registration_no: '粤械注准20203140216', status: 'active', created_at: 1763600000000 },
]

/**
 * 开屏 Hero 图文（onboarding_slide）
 *
 * 字段口径同 cloud/functions/_shared/slides.js。
 * 覆盖 brand / feature / tip 三类内容与四种配色主题，
 * 便于验证后台「开屏图文」列表的展示与启停。
 */
const MOCK_SLIDES = [
  { id: 'mock_slide_001', title: '不干眼星球', subtitle: '为干眼患者而生的每日观察', link: '', image_url: '', theme: 'brand', kind: 'brand', order: 0, enabled: true, created_at: 1764200000000, updated_at: 1764200000000 },
  { id: 'mock_slide_002', title: '30 秒记下此刻感受', subtitle: '把「今天眼睛什么感觉」变成可对比的数据', link: '/pages/quick-log/index', image_url: '', theme: 'moss', kind: 'feature', order: 1, enabled: true, created_at: 1764100000000, updated_at: 1764100000000 },
  { id: 'mock_slide_003', title: '热敷别太烫', subtitle: '睑板腺开口需要的是持续温热，不是高温刺激', link: '', image_url: '', theme: 'warm', kind: 'tip', order: 2, enabled: true, created_at: 1764000000000, updated_at: 1764000000000 },
  { id: 'mock_slide_004', title: '看得到的变化', subtitle: '连续记录两周，就能看到你自己的症状前后对比', link: '/pages/trend/index', image_url: '', theme: 'night', kind: 'feature', order: 3, enabled: false, created_at: 1763900000000, updated_at: 1763900000000 },
]

/**
 * 干预项目目录（intervention_item）
 *
 * 字段口径同 src/utils/types.ts InterventionItem。
 * product_id 非空 = 该干预由某个产品实现（打卡后自动写复购记录）。
 *
 * source 覆盖三种来源，便于验证后台「来源」列的展示：
 *   preset 预置（seed 脚本写入）
 *   admin  管理员在后台新建（global + approved）
 *   doctor 医生自建（personal + pending，等 admin 审批）
 * status 覆盖 approved / pending / rejected 三态。
 */
const MOCK_INTERVENTION_ITEMS = [
  { id: 'mock_item_001', name: '玻璃酸钠滴眼液', category_key: 'drug', product_id: 'mock_prod_001', product_name: '玻璃酸钠滴眼液', qty_per_use: 1, cycle_days: 30, source: 'preset', scope: 'global', status: 'approved', created_by: null, created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  { id: 'mock_item_002', name: '环孢素滴眼液', category_key: 'drug', product_id: 'mock_prod_006', product_name: '环孢素滴眼液', qty_per_use: 1, cycle_days: 90, source: 'preset', scope: 'global', status: 'approved', created_by: null, created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  { id: 'mock_item_003', name: '其他眼药水', category_key: 'drug', product_id: null, product_name: '', qty_per_use: 1, cycle_days: 30, source: 'preset', scope: 'global', status: 'approved', created_by: null, created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  { id: 'mock_item_004', name: '湿房镜', category_key: 'device', product_id: null, product_name: '', qty_per_use: 1, cycle_days: 60, source: 'preset', scope: 'global', status: 'approved', created_by: null, created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  { id: 'mock_item_005', name: '热敷眼罩', category_key: 'device', product_id: 'mock_prod_003', product_name: '睑板腺热敷眼罩', qty_per_use: 1, cycle_days: 10, source: 'preset', scope: 'global', status: 'approved', created_by: null, created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  { id: 'mock_item_006', name: '睑缘清洁湿巾', category_key: 'device', product_id: 'mock_prod_005', product_name: '眼部清洁湿巾', qty_per_use: 1, cycle_days: 30, source: 'preset', scope: 'global', status: 'approved', created_by: null, created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  { id: 'mock_item_007', name: '热敷', category_key: 'home', product_id: null, product_name: '', qty_per_use: 1, cycle_days: 1, source: 'preset', scope: 'global', status: 'approved', created_by: null, created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  { id: 'mock_item_008', name: '睑缘清洁', category_key: 'home', product_id: null, product_name: '', qty_per_use: 1, cycle_days: 1, source: 'preset', scope: 'global', status: 'approved', created_by: null, created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  { id: 'mock_item_009', name: '冷敷', category_key: 'home', product_id: null, product_name: '', qty_per_use: 1, cycle_days: 1, source: 'preset', scope: 'global', status: 'approved', created_by: null, created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  { id: 'mock_item_010', name: '眼部按摩', category_key: 'home', product_id: null, product_name: '', qty_per_use: 1, cycle_days: 1, source: 'preset', scope: 'global', status: 'approved', created_by: null, created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  { id: 'mock_item_011', name: '20-20-20 休息', category_key: 'self', product_id: null, product_name: '', qty_per_use: 1, cycle_days: 1, source: 'preset', scope: 'global', status: 'approved', created_by: null, created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  { id: 'mock_item_012', name: '有意识眨眼', category_key: 'self', product_id: null, product_name: '', qty_per_use: 1, cycle_days: 1, source: 'preset', scope: 'global', status: 'approved', created_by: null, created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  { id: 'mock_item_013', name: '调整屏幕/环境', category_key: 'self', product_id: null, product_name: '', qty_per_use: 1, cycle_days: 1, source: 'preset', scope: 'global', status: 'approved', created_by: null, created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  // admin 新建：立即全局生效
  { id: 'mock_item_014', name: '雾化治疗', category_key: 'device', product_id: 'mock_prod_007', product_name: '蒸汽眼罩（无香型）', qty_per_use: 1, cycle_days: 14, source: 'admin', scope: 'global', status: 'approved', created_by: 'mock_staff_003', created_at: 1764100000000, approved_by: 'mock_staff_003', approved_at: 1764100000000, rejected_reason: null },
  // doctor 自建：待审批
  { id: 'mock_item_015', name: '穴位按摩仪', category_key: 'device', product_id: null, product_name: '', qty_per_use: 1, cycle_days: 7, source: 'doctor', scope: 'personal', status: 'pending', created_by: 'mock_staff_001', created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  // patient 自建：待审批
  { id: 'mock_item_016', name: '中医理疗（热敷包）', category_key: 'cat_mock001', product_id: null, product_name: '', qty_per_use: 1, cycle_days: 10, source: 'patient', scope: 'personal', status: 'pending', created_by: 'mock_openid_002', created_at: 1764200000000, approved_by: null, approved_at: null, rejected_reason: null },
  // 已被驳回
  { id: 'mock_item_017', name: '蒸汽眼罩（薰衣草）', category_key: 'device', product_id: null, product_name: '', qty_per_use: 1, cycle_days: 7, source: 'doctor', scope: 'personal', status: 'rejected', created_by: 'mock_staff_001', created_at: 1764000000000, approved_by: 'mock_staff_003', approved_at: 1764000000000, rejected_reason: '品类与现有项目重复' },
]

/**
 * 干预分类字典（预置 4 类 + 自建分类）
 *
 * 预置 4 类在代码里（PRESET_CATEGORIES），自建分类进 categories 表。
 * 后台「干预项目管理」页按这里的 label 展示中文分类名。
 */
const MOCK_INTERVENTION_CATEGORIES = [
  { id: 'mock_cat_001', key: 'cat_mock001', label: '中医理疗', source: 'user', status: 'approved', rejected_reason: null, created_by: 'mock_openid_002', created_at: 1764100000000 },
  { id: 'mock_cat_002', key: 'cat_mock002', label: '营养补充', source: 'user', status: 'pending', rejected_reason: null, created_by: 'mock_openid_001', created_at: 1764150000000 },
]

/**
 * 预置干预分类（与 cloud/functions/_shared/catalog-actions.js PRESET_CATEGORIES 同步）
 *
 * 后台按 key 查 label 展示中文分类名，不直接显示 category_key 原始值。
 */
const PRESET_CATEGORIES = [
  { key: 'drug', label: '药品' },
  { key: 'device', label: '器械' },
  { key: 'home', label: '居家护理' },
  { key: 'self', label: '自护理' },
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

  // 需求 12 新增指标：近 30 天口径，不随 range 缩小（range < 30 时按可用日期计算）
  const recentDates = dates.slice(-30)

  // 近 30 天症状频次（code → 次数）
  const recentSymptoms = {}
  recentDates.forEach((d) => {
    ;(symptoms[d] || []).forEach((s) => {
      recentSymptoms[s.code] = (recentSymptoms[s.code] || 0) + 1
    })
  })

  // 近 14 天 vs 前 14 天平均严重度（症状改善率的可解释性）
  const windowStat = (dateList) => {
    let sum = 0
    let n = 0
    dateList.forEach((d) => {
      ;(symptoms[d] || []).forEach((s) => {
        sum += s.severity || 0
        n += 1
      })
    })
    return { avg: n > 0 ? Math.round((sum / n) * 10) / 10 : 0, n }
  }
  const prevStat = windowStat(dates.slice(-28, -14))
  const recStat = windowStat(dates.slice(-14))
  const severityTrend =
    prevStat.n > 0 && recStat.n > 0
      ? {
          sufficient: true,
          prevAvg: prevStat.avg,
          recentAvg: recStat.avg,
          change: Math.round((recStat.avg - prevStat.avg) * 10) / 10,
          prevCount: prevStat.n,
          recentCount: recStat.n,
          improved: recStat.avg < prevStat.avg,
        }
      : {
          sufficient: false,
          prevAvg: 0,
          recentAvg: 0,
          change: 0,
          prevCount: prevStat.n,
          recentCount: recStat.n,
          improved: false,
        }

  const plans = [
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
  ]

  // 干预依从性（近 30 天）：实际干预打卡天数 / 计划天数
  // 计划天数 = 生效方案条目 duration_days 最大值（方案周期），上限 30；无方案 30
  // days 固定 30 格（口径同后端，不随 range 缩小）
  const adherenceDates = []
  for (let i = 29; i >= 0; i--) adherenceDates.push(dateStr(i))
  const adherenceDays = adherenceDates.map((d) => {
    const count = (interventions[d] || []).length
    return { date: d, done: count > 0, count }
  })
  const actualAdherence = adherenceDays.filter((x) => x.done).length
  let plannedAdherence = 0
  plans.forEach((p) => {
    if (p.status !== 'active') return
    const maxDuration = (p.items || []).reduce((m, i) => Math.max(m, Number(i.duration_days) || 0), 0)
    if (maxDuration > plannedAdherence) plannedAdherence = maxDuration
  })
  plannedAdherence = plannedAdherence > 0 ? Math.min(plannedAdherence, 30) : 30
  const interventionAdherence = {
    actual: actualAdherence,
    planned: plannedAdherence,
    rate: plannedAdherence > 0 ? actualAdherence / plannedAdherence : 0,
    days: adherenceDays,
  }

  // 产品使用明细（P1 复购链路）：口径同 getPatientRepurchaseGroups
  const usageGroups = mockRepurchaseGroups([patientId])
  const productUsage = usageGroups.length > 0 ? usageGroups[0].items : []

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
    checkinStreak: streak,
    recentSymptoms,
    severityTrend,
    interventionAdherence,
    productUsage,
    plans,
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
    threadType: 'doctor',
    counterpartyRole: 'patient',
    counterpartyName: '张女士',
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
    threadType: 'doctor',
    counterpartyRole: 'patient',
    counterpartyName: '李先生',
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
    threadType: 'doctor',
    counterpartyRole: 'patient',
    counterpartyName: '王小姐',
  },
  // 终端型会话（需求 3：单店与本终端患者沟通）
  {
    id: 'mock_t_004',
    patientId: 'mock_p_004',
    userCode: 'K1M2N3',
    nickname: '陈先生',
    lastPreview: '在您这儿买的眼罩还有货吗？',
    lastMessageAt: NOW - 30 * 60 * 1000,
    unread: 1,
    needsHuman: false,
    agentUsed: false,
    resolved: false,
    settlementStatus: 'none',
    pendingAmount: 0,
    threadType: 'terminal',
    counterpartyRole: 'patient',
    counterpartyName: '陈先生',
    terminalId: 'mock_term_001',
    terminalName: '康明大药房（中山路店）',
  },
  // 经销商型会话（需求 11：派专人沟通，患者已批准 mock_grant_003）
  {
    id: 'mock_t_005',
    patientId: 'mock_p_001',
    userCode: 'A1B2C3',
    nickname: '张女士',
    lastPreview: '滴眼液记得一天三次，用前摇匀。',
    lastMessageAt: NOW - 3 * 60 * 60 * 1000,
    unread: 0,
    needsHuman: false,
    agentUsed: false,
    resolved: false,
    settlementStatus: 'none',
    pendingAmount: 0,
    threadType: 'distributor',
    counterpartyRole: 'patient',
    counterpartyName: '张女士',
    distributorId: 'mock_staff_002',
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
  mock_t_004: [
    { id: 'm1', fromRole: 'patient', content: '在您这儿买的眼罩还有货吗？我想再囤两盒。', costPoints: 0, createdAt: NOW - 30 * 60 * 1000 },
  ],
  mock_t_005: [
    { id: 'm1', fromRole: 'distributor', content: '您好，我是明视医疗的用药服务专员。想跟您确认一下滴眼液的使用情况。', costPoints: 0, createdAt: NOW - 3 * 60 * 60 * 1000 - 60000 },
    { id: 'm2', fromRole: 'patient', content: '好的，最近在按时用。', costPoints: 0, createdAt: NOW - 3 * 60 * 60 * 1000 - 30000 },
    { id: 'm3', fromRole: 'distributor', content: '滴眼液记得一天三次，用前摇匀。', costPoints: 0, createdAt: NOW - 3 * 60 * 60 * 1000 },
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
  // 今日打卡率（需求 12）：当天有打卡记录的患者 / 绑定患者
  todayCheckinRate: { checkedIn: 4, total: MOCK_PATIENTS.length, rate: 4 / MOCK_PATIENTS.length },
  // 症状改善率（需求 12）：近 14 天平均严重度较前 14 天下降的患者 / 数据足够的患者
  improvementRate: { improved: 3, evaluated: 7, rate: 3 / 7 },
}

/* --- 经销商 / 终端统计（结构与 getDeoStats / getTerminalStats 返回一致） --- */

/** 临期复购平铺明细（经销商视角 getRepurchaseStats.dueRepurchases）：未来 7 天内复购 */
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

/**
 * 单店终端统计基数（结构与 getTerminalStats 返回一致）
 * repurchaseDue7d / repurchaseOverdue / dueRepurchases 按患者维度动态推导
 * （MOCK_PATIENT_PRODUCT_USAGES → mockRepurchaseGroups，口径同 getPatientRepurchaseGroups）。
 */
const MOCK_TERMINAL_STATS = {
  orgId: 'mock_org_003',
  orgName: '康明大药房',
  // 平台产品 master（product 表）active 总数 —— 产品不再归属机构
  productCount: MOCK_PRODUCTS.filter((x) => x.status === 'active').length,
  usageCount: 64,
  newUsage7d: 7,
}

/**
 * 连锁总部：旗下网点经营明细（演示口径）
 * 患者数 / 绑定来源按 patient_terminal 关联实时推导；用药为固定演示值，
 * 其中 mock_term_001 与 MOCK_TERMINAL_STATS（单店视角）保持一致（64 / 7）。
 * 临期复购按患者维度动态推导（mockRepurchaseGroups），不再给固定值。
 */
const MOCK_CHAIN_TERMINAL_STATS = {
  mock_term_001: { usageCount: 64, newUsage7d: 7 },
  mock_term_002: { usageCount: 38, newUsage7d: 4 },
  mock_term_004: { usageCount: 27, newUsage7d: 3 },
  mock_term_005: { usageCount: 45, newUsage7d: 6 },
  mock_term_006: { usageCount: 19, newUsage7d: 2 },
  mock_term_007: { usageCount: 12, newUsage7d: 1 },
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

/**
 * 患者反馈（feedback）
 *
 * 字段口径同 cloud/functions/_shared/doctor-actions.js 的 listFeedbacks。
 * 覆盖三种 type 与四种 status，便于验证后台筛选与流转。
 */
const MOCK_FEEDBACKS = [
  { id: 'mock_fb_001', type: 'suggestion', content: '希望能导出自己的打卡记录成 PDF，方便复诊时给医生看', contact: 'wx: dryeye_01', status: 'pending', created_at: NOW - 2 * DAY, handled_at: null, handled_by: null, reply: '', patientId: 'mock_p_001', patientName: '干眼星人' },
  { id: 'mock_fb_002', type: 'issue', content: '语音输入点了没反应，权限已经开了', contact: '', status: 'pending', created_at: NOW - 1 * DAY, handled_at: null, handled_by: null, reply: '', patientId: 'mock_p_002', patientName: '小干' },
  { id: 'mock_fb_003', type: 'praise', content: '坚持记录三周，干涩确实好多了', contact: '', status: 'processing', created_at: NOW - 5 * DAY, handled_at: null, handled_by: null, reply: '', patientId: 'mock_p_003', patientName: '阿润' },
  { id: 'mock_fb_004', type: 'suggestion', content: '周报里希望能标注我用的是哪一款眼药水', contact: '138****1234', status: 'resolved', created_at: NOW - 12 * DAY, handled_at: NOW - 10 * DAY, handled_by: 'mock_staff_003', reply: '已记录，下个版本排期', patientId: 'mock_p_004', patientName: '小张' },
  { id: 'mock_fb_005', type: 'issue', content: '热敷眼罩的温度显示和实际不一致', contact: '', status: 'closed', created_at: NOW - 20 * DAY, handled_at: NOW - 18 * DAY, handled_by: 'mock_staff_003', reply: '已确认为批次问题', patientId: 'mock_p_005', patientName: '小李' },
]

/**
 * 需求墙（feature_request）
 *
 * 字段口径同 listFeatures。voted_users 不下发，mock 里也不放。
 */
const MOCK_FEATURES = [
  { id: 'mock_ft_001', feature_id: 'f_001', title: '支持导出打卡 PDF', desc: '复诊时能给医生看一份完整记录', status: 'developing', vote_count: 42, created_at: NOW - 30 * DAY, updated_at: NOW - 3 * DAY },
  { id: 'mock_ft_002', feature_id: 'f_002', title: '家庭成员共享档案', desc: '帮家人也能记录和查看', status: 'candidate', vote_count: 31, created_at: NOW - 25 * DAY, updated_at: NOW - 25 * DAY },
  { id: 'mock_ft_003', feature_id: 'f_003', title: '用药提醒定时推送', desc: '到点提醒该滴眼药了', status: 'launched', vote_count: 87, created_at: NOW - 60 * DAY, updated_at: NOW - 20 * DAY },
]

/**
 * 终端上报（terminal_report）
 *
 * 字段口径同 cloud/functions/_shared/terminal-reports.js。
 * terminal_id 为空 = 平台级上报（admin 代运营登记）。
 */
const MOCK_TERMINAL_REPORTS = [
  { id: 'mock_tr_001', terminal_id: 'mock_term_001', patient_id: 'mock_p_001', file_id: 'cloud://mock/reports/001.jpg', name: '干眼护理指导单（3 月 12 日）', type: 'image', note: '请按这份指导单上的方法做热敷', status: 'confirmed', created_at: NOW - 8 * DAY },
  { id: 'mock_tr_002', terminal_id: 'mock_term_001', patient_id: 'mock_p_002', file_id: 'cloud://mock/reports/002.jpg', name: '睑缘清洁操作说明', type: 'image', note: '清洁前请先洗手', status: 'pending', created_at: NOW - 2 * DAY },
  { id: 'mock_tr_003', terminal_id: null, patient_id: null, file_id: 'cloud://mock/reports/003.pdf', name: '门店服务规范说明', type: 'pdf', note: '', status: 'pending', created_at: NOW - 1 * DAY },
]

/** patient_terminal 多对多关联（患者可属多终端；source = scan 扫码 / manual 手动） */
const MOCK_PATIENT_TERMINAL = [
  { id: 'mock_pt_001', patientId: 'mock_p_001', terminalId: 'mock_term_001', source: 'scan', createdAt: NOW - 10 * DAY },
  { id: 'mock_pt_002', patientId: 'mock_p_002', terminalId: 'mock_term_001', source: 'manual', createdAt: NOW - 8 * DAY },
  { id: 'mock_pt_003', patientId: 'mock_p_003', terminalId: 'mock_term_003', source: 'scan', createdAt: NOW - 6 * DAY },
  { id: 'mock_pt_004', patientId: 'mock_p_004', terminalId: 'mock_term_002', source: 'scan', createdAt: NOW - 5 * DAY },
  { id: 'mock_pt_005', patientId: 'mock_p_005', terminalId: 'mock_term_004', source: 'manual', createdAt: NOW - 4 * DAY },
  { id: 'mock_pt_006', patientId: 'mock_p_006', terminalId: 'mock_term_005', source: 'scan', createdAt: NOW - 4 * DAY },
  { id: 'mock_pt_007', patientId: 'mock_p_007', terminalId: 'mock_term_005', source: 'scan', createdAt: NOW - 3 * DAY },
  { id: 'mock_pt_008', patientId: 'mock_p_008', terminalId: 'mock_term_006', source: 'manual', createdAt: NOW - 3 * DAY },
  { id: 'mock_pt_009', patientId: 'mock_p_009', terminalId: 'mock_term_007', source: 'scan', createdAt: NOW - 2 * DAY },
  { id: 'mock_pt_010', patientId: 'mock_p_010', terminalId: 'mock_term_002', source: 'scan', createdAt: NOW - 2 * DAY },
]

/**
 * patient_product_usage（患者产品使用与复购，字段口径同云数据库 /
 * src/utils/types.ts PatientProductUsage；product_id 指向 MOCK_PRODUCTS）
 *
 * 复购状态演示覆盖：逾期 / 临期 / 正常 / 无复购计划四种。
 */
const MOCK_PATIENT_PRODUCT_USAGES = [
  // 张女士（mock_term_001）：逾期 + 临期 + 正常各一条
  { id: 'mock_usage_001', patientId: 'mock_p_001', productId: 'mock_prod_001', productName: '玻璃酸钠滴眼液', brand: '恩颂', startDate: dateStr(35), expectedCycleDays: 30, nextPurchaseDate: dateStr(2), repurchaseCount: 1, purchaseQty: 2, lastPurchaseDate: dateStr(5), source: 'checkin', status: 'active', createdAt: NOW - 35 * DAY },
  { id: 'mock_usage_002', patientId: 'mock_p_001', productId: 'mock_prod_003', productName: '睑板腺热敷眼罩', brand: '恩颂', startDate: dateStr(12), expectedCycleDays: 10, nextPurchaseDate: dateStr(-2), repurchaseCount: 0, purchaseQty: 1, lastPurchaseDate: dateStr(12), source: 'checkin', status: 'active', createdAt: NOW - 12 * DAY },
  { id: 'mock_usage_003', patientId: 'mock_p_001', productId: 'mock_prod_004', productName: 'Omega-3 软胶囊', brand: '朗清', startDate: dateStr(5), expectedCycleDays: 60, nextPurchaseDate: dateStr(-55), repurchaseCount: 0, purchaseQty: 1, lastPurchaseDate: dateStr(5), source: 'checkin', status: 'active', createdAt: NOW - 5 * DAY },
  // 李先生（mock_term_001）：今天到期 + 无复购计划
  { id: 'mock_usage_004', patientId: 'mock_p_002', productId: 'mock_prod_002', productName: '人工泪液（单支装）', brand: '明视', startDate: dateStr(30), expectedCycleDays: 30, nextPurchaseDate: dateStr(0), repurchaseCount: 2, purchaseQty: 3, lastPurchaseDate: dateStr(3), source: 'checkin', status: 'active', createdAt: NOW - 30 * DAY },
  { id: 'mock_usage_005', patientId: 'mock_p_002', productId: 'mock_prod_005', productName: '眼部清洁湿巾', brand: '视安', startDate: dateStr(20), expectedCycleDays: 30, nextPurchaseDate: null, repurchaseCount: 0, purchaseQty: 1, lastPurchaseDate: dateStr(20), source: 'manual', status: 'paused', createdAt: NOW - 20 * DAY },
  // 其他网点患者（连锁总部视角演示）
  { id: 'mock_usage_006', patientId: 'mock_p_004', productId: 'mock_prod_007', productName: '蒸汽眼罩（无香型）', brand: '恩颂', startDate: dateStr(8), expectedCycleDays: 7, nextPurchaseDate: dateStr(-6), repurchaseCount: 1, purchaseQty: 1, lastPurchaseDate: dateStr(8), source: 'checkin', status: 'active', createdAt: NOW - 8 * DAY },
  { id: 'mock_usage_007', patientId: 'mock_p_005', productId: 'mock_prod_001', productName: '玻璃酸钠滴眼液', brand: '恩颂', startDate: dateStr(31), expectedCycleDays: 30, nextPurchaseDate: dateStr(1), repurchaseCount: 0, purchaseQty: 1, lastPurchaseDate: dateStr(31), source: 'checkin', status: 'active', createdAt: NOW - 31 * DAY },
  { id: 'mock_usage_008', patientId: 'mock_p_006', productId: 'mock_prod_004', productName: 'Omega-3 软胶囊', brand: '朗清', startDate: dateStr(15), expectedCycleDays: 60, nextPurchaseDate: dateStr(-45), repurchaseCount: 0, purchaseQty: 2, lastPurchaseDate: dateStr(15), source: 'checkin', status: 'active', createdAt: NOW - 15 * DAY },
  { id: 'mock_usage_009', patientId: 'mock_p_007', productId: 'mock_prod_003', productName: '睑板腺热敷眼罩', brand: '恩颂', startDate: dateStr(14), expectedCycleDays: 10, nextPurchaseDate: dateStr(-3), repurchaseCount: 1, purchaseQty: 1, lastPurchaseDate: dateStr(4), source: 'checkin', status: 'active', createdAt: NOW - 14 * DAY },
  { id: 'mock_usage_010', patientId: 'mock_p_009', productId: 'mock_prod_002', productName: '人工泪液（单支装）', brand: '明视', startDate: dateStr(34), expectedCycleDays: 30, nextPurchaseDate: dateStr(4), repurchaseCount: 0, purchaseQty: 2, lastPurchaseDate: dateStr(34), source: 'checkin', status: 'active', createdAt: NOW - 34 * DAY },
]

/**
 * 患者维度复购明细（结构与 getPatientRepurchaseGroups 返回一致）
 *
 * 产品字段以 MOCK_PRODUCTS（产品 master）为权威，usage 快照只做兜底；
 * 复购状态口径同后端：逾期（< 今天）/ 临期（今天 ~ 未来 7 天）/ 正常 / 无复购计划。
 *
 * @param {string[]} patientIds 范围内患者 ID
 * @returns {Array} 按患者分组的数组（组内 逾期 → 临期 → 正常 → 无计划）
 */
function mockRepurchaseGroups(patientIds) {
  const idSet = new Set(patientIds)
  const todayStr = dateStr(0)
  const dueLimit = dateStr(-7)
  const SEVERITY = { overdue: 0, due: 1, normal: 2, none: 3 }
  const statusOf = (next) => {
    if (!next) return 'none'
    if (next < todayStr) return 'overdue'
    if (next <= dueLimit) return 'due'
    return 'normal'
  }

  const groupMap = new Map()
  MOCK_PATIENT_PRODUCT_USAGES.filter((u) => idSet.has(u.patientId)).forEach((u) => {
    const product = MOCK_PRODUCTS.find((x) => x.id === u.productId) || {}
    const patient = MOCK_PATIENTS.find((x) => x.patientId === u.patientId) || {}
    const repurchaseStatus = statusOf(u.nextPurchaseDate || '')

    const item = {
      patientId: u.patientId,
      userCode: patient.userCode || '',
      nickname: patient.nickname || '',
      usageId: u.id,
      productId: u.productId,
      productName: product.name || u.productName || '',
      brand: product.brand || u.brand || '',
      category: product.category || '',
      spec: product.spec || '',
      registrationNo: product.registration_no || '',
      durationDays: typeof product.duration_days === 'number' ? product.duration_days : null,
      price: typeof product.price === 'number' ? product.price : null,
      startDate: u.startDate || '',
      purchaseQty: typeof u.purchaseQty === 'number' ? u.purchaseQty : null,
      lastPurchaseDate: u.lastPurchaseDate || '',
      expectedCycleDays: typeof u.expectedCycleDays === 'number' ? u.expectedCycleDays : null,
      nextPurchaseDate: u.nextPurchaseDate || '',
      repurchaseCount: u.repurchaseCount || 0,
      status: u.status || 'active',
      repurchaseStatus,
    }

    if (!groupMap.has(u.patientId)) {
      groupMap.set(u.patientId, {
        patientId: u.patientId,
        userCode: item.userCode,
        nickname: item.nickname,
        dueCount: 0,
        overdueCount: 0,
        items: [],
      })
    }
    const group = groupMap.get(u.patientId)
    if (repurchaseStatus === 'overdue') group.overdueCount += 1
    if (repurchaseStatus === 'due') group.dueCount += 1
    group.items.push(item)
  })

  const groups = [...groupMap.values()]
  groups.forEach((g) => {
    g.items.sort((a, b) => {
      const bySeverity = SEVERITY[a.repurchaseStatus] - SEVERITY[b.repurchaseStatus]
      if (bySeverity !== 0) return bySeverity
      if (a.nextPurchaseDate && b.nextPurchaseDate) {
        return a.nextPurchaseDate < b.nextPurchaseDate ? -1 : a.nextPurchaseDate > b.nextPurchaseDate ? 1 : 0
      }
      return a.nextPurchaseDate ? -1 : b.nextPurchaseDate ? 1 : 0
    })
  })
  const groupSeverity = (g) =>
    g.items.reduce((m, i) => Math.min(m, SEVERITY[i.repurchaseStatus]), 3)
  groups.sort((a, b) => {
    const bySeverity = groupSeverity(a) - groupSeverity(b)
    if (bySeverity !== 0) return bySeverity
    return a.userCode < b.userCode ? -1 : a.userCode > b.userCode ? 1 : 0
  })

  return groups
}

/** 分组明细 → 临期 / 逾期计数（结构同 getRepurchaseCounts 返回） */
function mockRepurchaseCounts(groups) {
  let repurchaseDue7d = 0
  let repurchaseOverdue = 0
  groups.forEach((g) => {
    repurchaseDue7d += g.dueCount
    repurchaseOverdue += g.overdueCount
  })
  return { repurchaseDue7d, repurchaseOverdue }
}

/**
 * doctor_patient_binding（active，患者可绑多医生）
 * createdAt 用于「近 30 天新增绑定患者数」（doctorDashboard.newBindings30d），
 * 演示数据覆盖 30 天内 / 外两档。
 */
const MOCK_DOCTOR_PATIENT_BINDINGS = [
  { doctorId: 'mock_staff_001', patientId: 'mock_p_001', createdAt: NOW - 100 * DAY },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_002', createdAt: NOW - 20 * DAY },
  { doctorId: 'mock_staff_005', patientId: 'mock_p_003', createdAt: NOW - 9 * DAY },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_004', createdAt: NOW - 45 * DAY },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_005', createdAt: NOW - 8 * DAY },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_006', createdAt: NOW - 60 * DAY },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_007', createdAt: NOW - 12 * DAY },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_008', createdAt: NOW - 3 * DAY },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_009', createdAt: NOW - 25 * DAY },
  { doctorId: 'mock_staff_001', patientId: 'mock_p_010', createdAt: NOW - 2 * DAY },
]

/* --- 患者数据授权（需求 13）：检查报告 / 用药记录默认只给绑定医生 --- */

/**
 * patient_access_grant（可变：本地点「申请查看医疗数据」会追加 pending 记录）
 * 字段口径同云数据库 patient_access_grant。
 */
const MOCK_ACCESS_GRANTS = [
  // 何药师（终端）已获 mock_p_001 的检查报告授权（用药记录未授权），剩 10 天
  {
    _id: 'mock_grant_001',
    patient_id: 'mock_p_001',
    applicant_id: 'mock_staff_004',
    applicant_role: 'terminal',
    applicant_name: '何药师',
    requested_ranges: ['medical_report', 'prescription'],
    granted_ranges: ['medical_report'],
    duration_days: 30,
    status: 'approved',
    requested_at: NOW - 20 * DAY,
    decided_at: NOW - 20 * DAY + 3600e3,
    expires_at: NOW + 10 * DAY,
    revoke_reason: null,
    reject_reason: null,
    renew_from: null,
  },
  // 周经理（经销商）申请 mock_p_002 的检查报告与用药记录，待患者处理
  {
    _id: 'mock_grant_002',
    patient_id: 'mock_p_002',
    applicant_id: 'mock_staff_002',
    applicant_role: 'distributor',
    applicant_name: '周经理',
    requested_ranges: ['medical_report', 'prescription'],
    granted_ranges: [],
    duration_days: 90,
    status: 'pending',
    requested_at: NOW - 2 * 60 * 60 * 1000,
    decided_at: null,
    expires_at: null,
    revoke_reason: null,
    reject_reason: null,
    renew_from: null,
  },
  // 周经理（经销商）已获 mock_p_001 的「派专人沟通」权限（需求 11），剩 20 天
  {
    _id: 'mock_grant_003',
    patient_id: 'mock_p_001',
    applicant_id: 'mock_staff_002',
    applicant_role: 'distributor',
    applicant_name: '周经理',
    requested_ranges: ['communication'],
    granted_ranges: ['communication'],
    duration_days: 30,
    status: 'approved',
    requested_at: NOW - 10 * DAY,
    decided_at: NOW - 10 * DAY + 3600e3,
    expires_at: NOW + 20 * DAY,
    revoke_reason: null,
    reject_reason: null,
    renew_from: null,
  },
]

/** medical_report（患者上传的检查报告元数据，按患者 id 索引） */
const MOCK_MEDICAL_REPORTS = {
  mock_p_001: [
    { _id: 'mock_report_001', name: '泪液分泌试验报告', type: 'image', file_id: '', created_at: NOW - 12 * DAY },
    { _id: 'mock_report_002', name: '睑板腺成像检查', type: 'image', file_id: '', created_at: NOW - 30 * DAY },
  ],
  mock_p_002: [
    { _id: 'mock_report_003', name: '眼表综合分析报告', type: 'image', file_id: '', created_at: NOW - 8 * DAY },
  ],
}

/** patient_prescription（患者上传的当前用药记录元数据，按患者 id 索引） */
const MOCK_PRESCRIPTIONS = {
  mock_p_001: [
    { _id: 'mock_rx_001', name: '玻璃酸钠滴眼液用药记录', file_id: '', valid_until: dateStr(-20), created_at: NOW - 10 * DAY },
    { _id: 'mock_rx_002', name: '环孢素滴眼液用药记录', file_id: '', valid_until: dateStr(-60), created_at: NOW - 25 * DAY },
  ],
  mock_p_002: [
    { _id: 'mock_rx_003', name: '人工泪液用药记录', file_id: '', valid_until: dateStr(-5), created_at: NOW - 6 * DAY },
  ],
}

/** 当前会话终端账号所属终端 id（单店终端绑定/查询只认本终端；连锁总部走 mockIsChainHQ 分支） */
function mockActorTerminalId() {
  const profile = getProfile() || {}
  return profile.terminalId || 'mock_term_001'
}

/** 当前会话是否连锁总部（口径同后端 isChainHQ：terminal 角色 + terminal_id 空 + org_id 有值） */
function mockIsChainHQ(profile) {
  return profile.role === 'terminal' && !profile.terminalId && !!profile.orgId
}

/**
 * 某申请人对某患者当前有效的授权范围（口径同后端 access-grants.getEffectiveRanges）
 * 只算 approved 且未过期记录的 granted_ranges 并集。
 */
function mockEffectiveGrantRanges(applicantId, patientId) {
  const ranges = new Set()
  MOCK_ACCESS_GRANTS.forEach((g) => {
    if (g.applicant_id !== applicantId || g.patient_id !== patientId) return
    if (g.status !== 'approved') return
    if (g.expires_at && g.expires_at <= Date.now()) return
    ;(g.granted_ranges || []).forEach((r) => ranges.add(r))
  })
  return [...ranges]
}

/**
 * 患者详情（口径同 getPatientDetail 的医疗数据裁剪，需求 13）：
 *   绑定医生 / admin 默认带 medical_reports / prescriptions；
 *   终端人员走患者授权；经销商直接拒绝（scope.js 铁律）；
 *   未授权时字段缺失（不是空数组），前端据此显示「需患者授权」。
 */
function mockPatientDetail(patientId, range) {
  const profile = getProfile() || {}
  if (profile.role === 'distributor') {
    throw new Error('经销商无权访问患者健康数据')
  }

  const detail = buildDetail(patientId, range)
  const defaultVisible = profile.role === 'doctor' || profile.role === 'admin'
  const granted = mockEffectiveGrantRanges(profile.id || '', patientId)

  if (defaultVisible || granted.includes('medical_report')) {
    detail.medical_reports = (MOCK_MEDICAL_REPORTS[patientId] || []).map((x) => ({ ...x }))
  }
  if (defaultVisible || granted.includes('prescription')) {
    detail.prescriptions = (MOCK_PRESCRIPTIONS[patientId] || []).map((x) => ({ ...x }))
  }
  return detail
}

/**
 * 网点二维码令牌（mock 版）
 *
 * 后端是 12 位 base62 随机串（crypto.randomBytes + 拒绝采样）；
 * mock 用「终端 id + 轮换序号」派生一个稳定串，
 * 保证同一终端在未轮换时每次拿到同一个 scene，轮换后拿到新 scene。
 */
function mockQrToken(terminalId, rotation = 0) {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
  let seed = rotation >>> 0
  for (let i = 0; i < terminalId.length; i++) {
    seed = (seed * 31 + terminalId.charCodeAt(i)) >>> 0
  }
  let out = ''
  for (let i = 0; i < 12; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0
    out += chars[seed % chars.length]
  }
  return out
}

/** mp 后台出码指引（口径同后端 terminal-qrcode.buildQrGuide） */
function mockQrGuide(scene) {
  return [
    '登录微信公众平台（mp.weixin.qq.com），进入「不干眼星球」小程序后台。',
    '左侧「工具」→「小程序码」，码类型选「小程序码」（不限数量）。',
    '页面路径填：pages/terminal-bind/index',
    `场景值（scene）填：${scene}`,
    '生成后下载二维码图片，打印后贴在本店收银台 / 药架等患者可见位置。',
    '患者用微信「扫一扫」即可直接进入小程序并自动绑定到本终端，无需输入任何码。',
  ]
}

/** 网点名下患者行（口径同 getTerminalPatients，含归属网点与绑定来源） */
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
      bindSource: l.source || '',
      boundAt: l.createdAt || null,
      terminalId: l.terminalId,
      terminalName: (MOCK_TERMINALS.find((t) => t.id === l.terminalId) || {}).name || '',
    }
  })
}

/**
 * 连锁总部总览（结构与 getChainOverview 返回一致）
 * 汇总：网点数 / 关联患者去重数 / 用药记录 / 临期复购（+逾期）；
 * 明细逐网点，含患者数与绑定来源拆分（扫码 / 手动）。
 */
function mockChainOverview() {
  const profile = getProfile() || {}
  if (profile.role !== 'terminal') throw new Error('无权访问该资源')
  if (!mockIsChainHQ(profile)) throw new Error('仅连锁总部可查看连锁总览')

  const terminals = MOCK_TERMINALS.filter((t) => t.orgId === profile.orgId)
  const rows = terminals.map((t) => {
    const links = MOCK_PATIENT_TERMINAL.filter((l) => l.terminalId === t.id)
    const patientIds = [...new Set(links.map((l) => l.patientId))]
    const scanBoundCount = links.filter((l) => l.source === 'scan').length
    const s = MOCK_CHAIN_TERMINAL_STATS[t.id] || {}
    const groups = mockRepurchaseGroups(patientIds)
    return {
      terminalId: t.id,
      name: t.name,
      province: t.province,
      city: t.city,
      patientCount: patientIds.length,
      scanBoundCount,
      manualBoundCount: links.length - scanBoundCount,
      usageCount: s.usageCount ?? 0,
      dueRepurchaseCount: groups.reduce((sum, g) => sum + g.dueCount, 0),
    }
  })

  const linkedPatientIds = new Set()
  MOCK_PATIENT_TERMINAL.forEach((l) => {
    if (terminals.some((t) => t.id === l.terminalId)) linkedPatientIds.add(l.patientId)
  })
  const counts = mockRepurchaseCounts(mockRepurchaseGroups([...linkedPatientIds]))

  return {
    orgId: profile.orgId,
    orgName: (MOCK_ORGS.find((o) => o.id === profile.orgId) || {}).name || '',
    summary: {
      terminalCount: terminals.length,
      patientCount: linkedPatientIds.size,
      usageCount: rows.reduce((sum, r) => sum + (r.usageCount || 0), 0),
      repurchaseDue7d: counts.repurchaseDue7d,
      repurchaseOverdue: counts.repurchaseOverdue,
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
/**
 * 医生表现（口径同后端 buildDoctorDashboard，需求 11）
 *
 * 与 mockMatchingGraph 同一患者宇宙（区域字段命中，或挂在区域内终端下）；
 * 只出计数，不含任何患者健康数据。排序：newBindings30d 降序。
 */
function mockDoctorDashboard() {
  const graph = mockMatchingGraph()
  const regionPatientIds = new Set(graph.patients.map((p) => p.id))

  const bindingsByDoctor = new Map()
  MOCK_DOCTOR_PATIENT_BINDINGS.forEach((b) => {
    if (!regionPatientIds.has(b.patientId)) return
    if (!bindingsByDoctor.has(b.doctorId)) bindingsByDoctor.set(b.doctorId, [])
    bindingsByDoctor.get(b.doctorId).push(b)
  })

  const start30 = NOW - 30 * DAY
  const todayStr = dateStr(0)
  const dueLimit = dateStr(-7)

  const rows = [...bindingsByDoctor.entries()].map(([doctorId, bindings]) => {
    const patientIds = [...new Set(bindings.map((b) => b.patientId))]
    const usages = MOCK_PATIENT_PRODUCT_USAGES.filter((u) => patientIds.includes(u.patientId))
    return {
      doctorId,
      doctorName: (MOCK_STAFF.find((s) => s.id === doctorId) || {}).name || '',
      newBindings30d: bindings.filter((b) => (b.createdAt || 0) >= start30).length,
      patientCount: patientIds.length,
      productUsageCount: usages.length,
      dueRepurchaseCount: usages.filter((u) => u.nextPurchaseDate && u.nextPurchaseDate >= todayStr && u.nextPurchaseDate <= dueLimit).length,
    }
  })

  rows.sort((a, b) => b.newBindings30d - a.newBindings30d)
  return rows
}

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

  // 沟通权限状态（需求 11）：当前经销商对各患者是否已获批「派专人沟通」
  // （口径同后端 loadCommunicationGrantedPatients，只回传授权状态布尔值）
  const communicationGranted = new Set(
    patients
      .filter((pt) => mockEffectiveGrantRanges(profile.id || '', pt.id).includes('communication'))
      .map((pt) => pt.id)
  )

  return {
    region: { province, city },
    scopeAll: !province && !city,
    terminals,
    patients: patients.map((pt) => ({ ...pt, communicationGranted: communicationGranted.has(pt.id) })),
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

  /* --- 文件上传（mock 不落盘，回假 fileId 便于走通表单流程） --- */
  if (p === '/api/upload/init' && method === 'POST') {
    const size = Number(body?.size || 0)
    return {
      uploadId: `mock_up_${Date.now()}`,
      chunkSize: 48 * 1024,
      chunkCount: Math.max(1, Math.ceil(size / (48 * 1024))),
      expiresAt: Date.now() + 3600 * 1000,
    }
  }

  if (p === '/api/upload/chunk' && method === 'POST') {
    return { received: Number(body?.index || 0) }
  }

  if (p === '/api/upload/complete' && method === 'POST') {
    return {
      fileId: `cloud://mock-env.mock/${body?.uploadId || 'file'}`,
      tempUrl: '',
      size: 0,
      mime: '',
      filename: 'mock',
    }
  }

  if (p === '/api/files/urls' && method === 'POST') {
    return {
      files: (body?.fileIds || []).map((id) => ({ fileId: id, tempUrl: '', status: 0 })),
    }
  }

  /* --- 经销商 / 终端统计 --- */
  if (p === '/api/doctor/deo-stats') {
    return {
      ...MOCK_DEO_STATS,
      dueRepurchases: MOCK_DEO_STATS.dueRepurchases.map((x) => ({ ...x })),
      // 医生表现（需求 11）：区域内按医生聚合的计数行，newBindings30d 降序
      doctorDashboard: mockDoctorDashboard(),
    }
  }

  if (p === '/api/doctor/terminal-stats') {
    const profile = getProfile() || {}
    if (mockIsChainHQ(profile)) {
      // 连锁总部：名下患者维度 = 旗下全部网点汇总（口径同 getChainOverview.summary）
      const overview = mockChainOverview()
      const patientIds = MOCK_PATIENT_TERMINAL
        .filter((l) => MOCK_TERMINALS.some((t) => t.id === l.terminalId && t.orgId === profile.orgId))
        .map((l) => l.patientId)
      const groups = mockRepurchaseGroups(patientIds)
      return {
        orgId: overview.orgId,
        orgName: overview.orgName,
        productCount: MOCK_TERMINAL_STATS.productCount,
        usageCount: overview.summary.usageCount,
        newUsage7d: overview.terminals.reduce(
          (sum, r) => sum + ((MOCK_CHAIN_TERMINAL_STATS[r.terminalId] || {}).newUsage7d || 0),
          0
        ),
        ...mockRepurchaseCounts(groups),
        dueRepurchases: groups,
      }
    }
    // 单店：本终端名下患者的复购明细（患者维度分组，口径同 getTerminalStats）
    const patientIds = mockTerminalPatientsOf([mockActorTerminalId()]).map((x) => x.patientId)
    const groups = mockRepurchaseGroups(patientIds)
    return {
      ...MOCK_TERMINAL_STATS,
      ...mockRepurchaseCounts(groups),
      dueRepurchases: groups,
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
    const thread = MOCK_THREADS.find((t) => t.id === threadId)
    const profile = getProfile() || {}
    const myRole =
      thread && thread.threadType === 'terminal'
        ? 'terminal'
        : thread && thread.threadType === 'distributor'
          ? 'distributor'
          : profile.role === 'doctor' || profile.role === 'admin'
            ? 'doctor'
            : profile.role || 'doctor'
    return {
      threadId,
      patientId: thread ? thread.patientId : '',
      userCode: thread ? thread.userCode : '',
      nickname: thread ? thread.nickname : '',
      threadType: thread ? thread.threadType : 'doctor',
      myRole,
      counterpartyRole: 'patient',
      counterpartyName: thread ? thread.counterpartyName : '',
      resolved: thread ? thread.resolved === true : false,
      settlementStatus: thread ? thread.settlementStatus : 'none',
      pendingAmount: thread ? thread.pendingAmount : 0,
      resolvedAmount: 0,
      messages: (MOCK_MESSAGES[threadId] || []).map((m) => ({ ...m })),
    }
  }

  /* --- 会话回复（医生 / 终端） --- */
  if (p === '/api/doctor/messages' && method === 'POST') {
    const threadId = String(body?.threadId || '')
    const content = String(body?.content || '').trim().slice(0, 500)
    if (!threadId) throw new Error('缺少会话标识')
    if (!content) throw new Error('回复内容不能为空')

    const thread = MOCK_THREADS.find((t) => t.id === threadId)
    if (!thread) throw new Error('会话不存在')
    if (thread.resolved) throw new Error('该咨询已标记为已解决，无法继续回复')

    // 终端 / 经销商型会话不计费（与后端口径一致）
    const cost = thread.threadType === 'doctor' ? 5 : 0
    const fromRole = thread.threadType === 'doctor' ? 'doctor' : thread.threadType
    const now = Date.now()

    if (!MOCK_MESSAGES[threadId]) MOCK_MESSAGES[threadId] = []
    MOCK_MESSAGES[threadId].push({
      id: `m_${now}`,
      fromRole,
      content,
      costPoints: cost,
      createdAt: now,
    })

    thread.lastPreview = content.slice(0, 50)
    thread.lastMessageAt = now
    thread.unread = 0
    thread.needsHuman = false
    if (cost > 0) {
      thread.pendingAmount = (thread.pendingAmount || 0) + cost
      thread.settlementStatus = 'awaiting_patient'
    }

    return {
      threadId,
      fromRole,
      costPoints: cost,
      pendingAmount: thread.pendingAmount || 0,
      patientBalance: 100,
    }
  }

  /* --- 终端与患者建立会话 --- */
  if (p === '/api/doctor/terminal-thread' && method === 'POST') {
    const profile = getProfile() || {}
    if (profile.role !== 'terminal' && profile.role !== 'admin') {
      throw new Error('仅终端账号可发起终端会话')
    }

    const patientId = String(body?.patientId || '').trim()
    if (!patientId) throw new Error('缺少患者标识')

    const patient = MOCK_PATIENTS.find((x) => x.patientId === patientId)
    if (!patient) throw new Error('患者不存在')

    const terminalId = profile.terminalId || 'mock_term_001'
    const terminal = MOCK_TERMINALS.find((t) => t.id === terminalId)

    const exist = MOCK_THREADS.find(
      (t) => t.threadType === 'terminal' && t.patientId === patientId && t.terminalId === terminalId
    )
    if (exist) {
      return {
        threadId: exist.id,
        created: false,
        terminalId,
        terminalName: terminal ? terminal.name : '',
        patientId,
        userCode: patient.userCode,
        nickname: patient.nickname,
      }
    }

    const threadId = `mock_t_${String(MOCK_THREADS.length + 1).padStart(3, '0')}`
    MOCK_THREADS.unshift({
      id: threadId,
      patientId,
      userCode: patient.userCode,
      nickname: patient.nickname,
      lastPreview: '',
      lastMessageAt: Date.now(),
      unread: 0,
      needsHuman: false,
      agentUsed: false,
      resolved: false,
      settlementStatus: 'none',
      pendingAmount: 0,
      threadType: 'terminal',
      counterpartyRole: 'patient',
      counterpartyName: patient.nickname,
      terminalId,
      terminalName: terminal ? terminal.name : '',
    })
    MOCK_MESSAGES[threadId] = []

    return {
      threadId,
      created: true,
      terminalId,
      terminalName: terminal ? terminal.name : '',
      patientId,
      userCode: patient.userCode,
      nickname: patient.nickname,
    }
  }

  /* --- 沟通权限（需求 11）：经销商申请派专人与患者沟通（患者批准后才可发起会话） --- */
  if (p === '/api/doctor/communication-access' && method === 'POST') {
    const profile = getProfile() || {}
    if (profile.role !== 'distributor') throw new Error('仅经销商可申请派专人沟通')

    const patientId = String(body?.patientId || body?.patient_id || '').trim()
    if (!patientId) throw new Error('缺少患者标识')
    const durationDays = Number(body?.durationDays || body?.duration_days)
    if (![7, 30, 90, 180, 365].includes(durationDays)) throw new Error('请选择有效的授权期限')

    // 已有待审批的相同申请 → 不重复建（口径同 createRequest）
    const dup = MOCK_ACCESS_GRANTS.find(
      (g) =>
        g.patient_id === patientId &&
        g.applicant_id === profile.id &&
        g.status === 'pending' &&
        g.requested_ranges.includes('communication')
    )
    if (dup) throw new Error('已有待审批的相同申请，请等待患者处理')

    const grant = {
      _id: `mock_grant_${String(MOCK_ACCESS_GRANTS.length + 1).padStart(3, '0')}`,
      patient_id: patientId,
      applicant_id: profile.id || '',
      applicant_role: profile.role,
      applicant_name: profile.name || '',
      requested_ranges: ['communication'],
      granted_ranges: [],
      duration_days: durationDays,
      status: 'pending',
      requested_at: Date.now(),
      decided_at: null,
      expires_at: null,
      revoke_reason: null,
      reject_reason: null,
      renew_from: null,
    }
    MOCK_ACCESS_GRANTS.push(grant)
    return { id: grant._id, status: 'pending', duration_days: durationDays }
  }

  /* --- 经销商与患者建立会话（需求 11；需已获批沟通权限） --- */
  if (p === '/api/doctor/distributor-thread' && method === 'POST') {
    const profile = getProfile() || {}
    if (profile.role !== 'distributor' && profile.role !== 'admin') {
      throw new Error('仅经销商账号可发起沟通会话')
    }

    const patientId = String(body?.patientId || '').trim()
    if (!patientId) throw new Error('缺少患者标识')

    // 沟通权限：经销商默认不可与患者沟通，须患者批准（admin 不受限）
    if (
      profile.role === 'distributor' &&
      !mockEffectiveGrantRanges(profile.id || '', patientId).includes('communication')
    ) {
      throw new Error('需患者批准「派专人沟通」后才能发起会话')
    }

    const patient = MOCK_PATIENTS.find((x) => x.patientId === patientId)
    if (!patient) throw new Error('患者不存在')

    const distributorId = profile.id || ''
    const exist = MOCK_THREADS.find(
      (t) => t.threadType === 'distributor' && t.patientId === patientId && t.distributorId === distributorId
    )
    if (exist) {
      return {
        threadId: exist.id,
        created: false,
        patientId,
        userCode: patient.userCode,
        nickname: patient.nickname,
      }
    }

    const threadId = `mock_t_${String(MOCK_THREADS.length + 1).padStart(3, '0')}`
    MOCK_THREADS.unshift({
      id: threadId,
      patientId,
      userCode: patient.userCode,
      nickname: patient.nickname,
      lastPreview: '',
      lastMessageAt: Date.now(),
      unread: 0,
      needsHuman: false,
      agentUsed: false,
      resolved: false,
      settlementStatus: 'none',
      pendingAmount: 0,
      threadType: 'distributor',
      counterpartyRole: 'patient',
      counterpartyName: patient.nickname,
      distributorId,
    })
    MOCK_MESSAGES[threadId] = []

    return {
      threadId,
      created: true,
      patientId,
      userCode: patient.userCode,
      nickname: patient.nickname,
    }
  }

  /* --- 患者数据授权（需求 13）：向患者申请查看检查报告 / 用药记录 --- */
  if (p === '/api/doctor/patient-access' && method === 'POST') {
    const profile = getProfile() || {}
    if (!['doctor', 'terminal', 'distributor'].includes(profile.role)) {
      throw new Error('当前角色不可申请患者数据授权')
    }
    const patientId = String(body?.patientId || body?.patient_id || '').trim()
    if (!patientId) throw new Error('缺少患者标识')
    // 可申请范围按角色分流（口径同 APPLICABLE_RANGES）：
    //   communication（派专人沟通）只有经销商可申请 —— 终端与本终端患者沟通无需申请
    const allowedRanges =
      profile.role === 'distributor'
        ? ['medical_report', 'prescription', 'communication']
        : ['medical_report', 'prescription']
    const ranges = (Array.isArray(body?.ranges) ? body.ranges : []).filter((r) =>
      allowedRanges.includes(r)
    )
    if (ranges.length === 0) throw new Error('请选择申请的数据范围')
    const durationDays = Number(body?.durationDays || body?.duration_days)
    if (![7, 30, 90, 180, 365].includes(durationDays)) throw new Error('请选择有效的授权期限')

    // 已有待审批的相同申请 → 不重复建（口径同 createRequest）
    const dup = MOCK_ACCESS_GRANTS.find(
      (g) =>
        g.patient_id === patientId &&
        g.applicant_id === profile.id &&
        g.status === 'pending' &&
        g.requested_ranges.length === ranges.length &&
        ranges.every((r) => g.requested_ranges.includes(r))
    )
    if (dup) throw new Error('已有待审批的相同申请，请等待患者处理')

    const grant = {
      _id: `mock_grant_${String(MOCK_ACCESS_GRANTS.length + 1).padStart(3, '0')}`,
      patient_id: patientId,
      applicant_id: profile.id || '',
      applicant_role: profile.role,
      applicant_name: profile.name || '',
      requested_ranges: ranges,
      granted_ranges: [],
      duration_days: durationDays,
      status: 'pending',
      requested_at: Date.now(),
      decided_at: null,
      expires_at: null,
      revoke_reason: null,
      reject_reason: null,
      renew_from: body?.renewFrom || body?.renew_from || null,
    }
    MOCK_ACCESS_GRANTS.push(grant)
    return { id: grant._id, status: 'pending', duration_days: durationDays }
  }

  /* --- 患者用药记录 / 检查报告（绑定医生直接可见；终端需授权；经销商不可见） --- */
  if (/^\/api\/doctor\/patients\/[^/]+\/prescriptions$/.test(p)) {
    const patientId = p.split('/')[4]
    const profile = getProfile() || {}
    if (profile.role === 'distributor') throw new Error('经销商无权访问患者健康数据')
    const granted = mockEffectiveGrantRanges(profile.id || '', patientId)
    const canSee = profile.role === 'doctor' || profile.role === 'admin' || granted.includes('prescription')
    if (!canSee) throw new Error('无权查看该患者用药记录（需患者授权）')
    return { prescriptions: (MOCK_PRESCRIPTIONS[patientId] || []).map((x) => ({ ...x })) }
  }

  if (/^\/api\/doctor\/patients\/[^/]+\/reports$/.test(p)) {
    const patientId = p.split('/')[4]
    const profile = getProfile() || {}
    if (profile.role === 'distributor') throw new Error('经销商无权访问患者健康数据')
    const granted = mockEffectiveGrantRanges(profile.id || '', patientId)
    const canSee = profile.role === 'doctor' || profile.role === 'admin' || granted.includes('medical_report')
    if (!canSee) throw new Error('无权查看该患者检查报告（需患者授权）')
    return { reports: (MOCK_MEDICAL_REPORTS[patientId] || []).map((x) => ({ ...x })) }
  }

  if (p.startsWith('/api/doctor/patients/')) {
    const id = p.split('/').pop()
    const range = Number(new URLSearchParams(path.split('?')[1]).get('range')) || 30
    return mockPatientDetail(id, range)
  }

  if (p === '/api/doctor/threads') {
    const profile = getProfile() || {}
    // 角色分流（口径同后端 listThreads）：
    //   doctor      → 只看医生型会话
    //   terminal    → 只看本终端的终端型会话
    //   distributor → 只看自己申请获批沟通权限患者的经销商型会话（需求 11）
    let list = MOCK_THREADS
    if (profile.role === 'doctor') {
      list = list.filter((t) => t.threadType === 'doctor')
    } else if (profile.role === 'terminal') {
      const terminalId = mockActorTerminalId()
      list = list.filter((t) => t.threadType === 'terminal' && t.terminalId === terminalId)
    } else if (profile.role === 'distributor') {
      list = list.filter((t) => t.threadType === 'distributor' && t.distributorId === profile.id)
    }
    return { threads: list.map((x) => ({ ...x })) }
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
    const type = String(body?.type || '')
    const id = String(body?.id || '')
    if (type === 'category') {
      const target = MOCK_INTERVENTION_CATEGORIES.find((c) => c.id === id)
      if (!target) throw new Error('审批对象不存在')
      target.status = 'approved'
      target.rejected_reason = null
    } else {
      const target = MOCK_INTERVENTION_ITEMS.find((x) => x.id === id)
      if (!target) throw new Error('审批对象不存在')
      target.status = 'approved'
      target.scope = 'global'
      target.rejected_reason = null
    }
    return { id, type, status: 'approved' }
  }

  if (p === '/api/admin/approvals/reject') {
    const type = String(body?.type || '')
    const id = String(body?.id || '')
    const reason = String(body?.reason || '').trim() || null
    if (type === 'category') {
      const target = MOCK_INTERVENTION_CATEGORIES.find((c) => c.id === id)
      if (!target) throw new Error('审批对象不存在')
      target.status = 'rejected'
      target.rejected_reason = reason
    } else {
      const target = MOCK_INTERVENTION_ITEMS.find((x) => x.id === id)
      if (!target) throw new Error('审批对象不存在')
      target.status = 'rejected'
      target.rejected_reason = reason
    }
    return { id, type, status: 'rejected' }
  }

  if (p === '/api/admin/approvals') {
    const status = new URLSearchParams(path.split('?')[1] || '').get('status') || 'pending'
    const match = (s) => status === 'all' || s === status
    // 分类只来自患者端提交（submitCategory）
    const categories = MOCK_INTERVENTION_CATEGORIES.filter((c) => match(c.status)).map((c) => ({
      id: c.id,
      key: c.key,
      label: c.label,
      status: c.status,
      rejected_reason: c.rejected_reason || null,
      source: 'patient',
      created_by: c.created_by,
      created_at: c.created_at,
    }))
    // 项目合并「医生 / admin 自建」与「患者提交」，带 source 供来源筛选
    const items = MOCK_INTERVENTION_ITEMS.filter((x) => x.source !== 'preset' && match(x.status))
      .map((x) => ({
        id: x.id,
        name: x.name,
        category_key: x.category_key,
        scope: x.scope,
        status: x.status,
        rejected_reason: x.rejected_reason || null,
        source: x.source,
        origin: 'intervention_item',
        created_by: x.created_by,
        created_at: x.created_at,
      }))
      .sort((a, b) => (a.created_at || 0) - (b.created_at || 0))
    return { categories, items }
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
    if (!['platform', 'hospital', 'distributor', 'pharmacy'].includes(type)) {
      throw new Error('机构类型无效')
    }
    if (MOCK_ORGS.some((o) => o.name === name)) throw new Error('同名机构已存在')
    const fields = mockOrgFields(body)
    if (fields.credit_code && MOCK_ORGS.some((o) => o.credit_code === fields.credit_code)) {
      throw new Error('该统一社会信用代码已登记')
    }
    const org = {
      id: `mock_org_1${MOCK_ORGS.length}`,
      name,
      type,
      status: 'active',
      ...fields,
      createdAt: Date.now(),
    }
    MOCK_ORGS.push(org)
    return { ...org }
  }

  if (/^\/api\/admin\/orgs\/[^/]+$/.test(p) && method === 'POST') {
    const id = p.split('/').pop()
    const target = MOCK_ORGS.find((o) => o.id === id)
    if (!target) throw new Error('机构不存在')
    if (body?.name !== undefined) {
      const name = String(body.name || '').trim()
      if (!name) throw new Error('请填写机构名称')
      if (MOCK_ORGS.some((o) => o.name === name && o.id !== id)) throw new Error('同名机构已存在')
      target.name = name
    }
    if (body?.type !== undefined) {
      const type = String(body.type || '')
      if (!['platform', 'hospital', 'distributor', 'pharmacy'].includes(type)) {
        throw new Error('机构类型无效')
      }
      target.type = type
    }
    const fields = mockOrgFields(body)
    if (
      fields.credit_code &&
      MOCK_ORGS.some((o) => o.credit_code === fields.credit_code && o.id !== id)
    ) {
      throw new Error('该统一社会信用代码已登记')
    }
    Object.entries(fields).forEach(([k, v]) => {
      if (body?.[k] !== undefined) target[k] = v
    })
    return { ...target }
  }

  if (p === '/api/admin/orgs') {
    return { orgs: MOCK_ORGS.map((x) => ({ ...x })) }
  }

  /* --- Admin / 经销商：终端管理 --- */
  if (p === '/api/admin/terminals' && method === 'POST') {
    const profile = getProfile() || {}
    let orgId = String(body?.orgId || '').trim()
    if (profile.role === 'terminal') {
      // 连锁总部只能为本连锁新建终端（口径同 createTerminal）
      if (!mockIsChainHQ(profile)) throw new Error('仅连锁总部可新建终端')
      if (orgId && orgId !== profile.orgId) throw new Error('只能为本连锁新建终端')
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

  /* --- 终端扫码绑定：取 / 轮换 qr_token + mp 后台出码指引 --- */
  if (p === '/api/doctor/terminal-qrcode') {
    const profile = getProfile() || {}
    const q = new URLSearchParams(path.split('?')[1] || '')
    const rotate = q.get('rotate') === '1' || q.get('rotate') === 'true'

    let terminalId = String(q.get('terminalId') || '').trim()
    if (profile.role === 'terminal' && !mockIsChainHQ(profile)) {
      // 单店：只认本终端（口径同 getTerminalQrcode）
      terminalId = mockActorTerminalId()
    }
    if (!terminalId) throw new Error('缺少终端标识')

    const terminal = MOCK_TERMINALS.find((t) => t.id === terminalId)
    if (!terminal) throw new Error('终端不存在')
    if (mockIsChainHQ(profile) && terminal.orgId !== profile.orgId) {
      throw new Error('网点不属于本连锁，无法生成二维码')
    }
    if (terminal.status && terminal.status !== 'active') throw new Error('该网点已停用')

    // 幂等生成 qr_token；rotate 时重新生成（旧码立即失效）
    if (rotate || !terminal.qrToken) {
      terminal.qrRotation = (terminal.qrRotation || 0) + 1
      terminal.qrToken = mockQrToken(terminal.id, terminal.qrRotation)
    }

    const scene = `tb_${terminal.qrToken}`
    return {
      terminalId: terminal.id,
      terminalName: terminal.name,
      orgId: terminal.orgId,
      orgName: (MOCK_ORGS.find((o) => o.id === terminal.orgId) || {}).name || '',
      province: terminal.province || '',
      city: terminal.city || '',
      qrToken: terminal.qrToken,
      scene,
      page: 'pages/terminal-bind/index',
      bindPath: `/pages/terminal-bind/index?scene=${scene}`,
      guide: mockQrGuide(scene),
      rotated: rotate,
    }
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
      // 手动关联（扫码绑定是患者侧动作，mock 不模拟患者端）
      source: 'manual',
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

  /** 产品行 → 返回结构（完整 Product 字段，属性给默认值防前端炸） */
  const productRow = (x) => ({
    ...x,
    attribute_key: x.attribute_key || '',
    attribute_power: Number(x.attribute_power) || 0,
    attribute_note: x.attribute_note || '',
  })

  /** 属性字段校验（口径同云函数 _shared/attributes.js parseAttributeFields） */
  const mockAttrFields = (b) => {
    const key = String(b?.attribute_key || '').trim()
    if (key && !MOCK_ATTRIBUTES.some((a) => a.key === key)) throw new Error('主要属性取值无效')
    const power = Number(b?.attribute_power ?? 0)
    if (!Number.isFinite(power) || power < 0 || power > 5) throw new Error('能力值需在 0-5 之间')
    return {
      attribute_key: key,
      attribute_power: Math.floor(power),
      attribute_note: String(b?.attribute_note || '').trim().slice(0, 120),
    }
  }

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
    const registrationNo = String(body?.registration_no ?? body?.registrationNo ?? '').trim()
    if (!name) throw new Error('请填写产品名称')

    const durationDays = toNonNegative(body?.duration_days ?? body?.durationDays)
    if (durationDays === null) throw new Error('请填写疗程天数')
    if (Number.isNaN(durationDays)) throw new Error('疗程天数必须是非负数字')

    const price = toNonNegative(body?.price)
    if (price === null) throw new Error('请填写产品价格')
    if (Number.isNaN(price)) throw new Error('产品价格必须是非负数字')

    const product = {
      id: `mock_prod_${String(MOCK_PRODUCTS.length + 1).padStart(3, '0')}`,
      name,
      brand,
      category,
      spec,
      duration_days: durationDays,
      price,
      registration_no: registrationNo,
      ...mockAttrFields(body),
      status: 'active',
      created_at: Date.now(),
    }
    MOCK_PRODUCTS.push(product)
    return productRow(product)
  }

  if (p === '/api/admin/products') {
    const q = new URLSearchParams(path.split('?')[1] || '')
    const status = (q.get('status') || '').trim()
    const category = (q.get('category') || '').trim()
    if (status && status !== 'active' && status !== 'disabled') throw new Error('状态取值无效')

    const list = MOCK_PRODUCTS.filter(
      (x) => (!status || x.status === status) && (!category || x.category === category)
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
    return { products: list.map(productRow), total: list.length, attributes: MOCK_ATTRIBUTES }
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

    // 编辑：undefined = 不修改；空字符串 = 清空（registration_no 置空串）
    if (body?.name !== undefined) {
      const name = String(body.name || '').trim()
      if (!name) throw new Error('请填写产品名称')
      target.name = name
    }
    if (body?.brand !== undefined) target.brand = String(body.brand || '').trim()
    if (body?.category !== undefined) target.category = String(body.category || '').trim()
    if (body?.spec !== undefined) target.spec = String(body.spec || '').trim()
    if (body?.registration_no !== undefined || body?.registrationNo !== undefined) {
      target.registration_no = String(body.registration_no ?? body.registrationNo ?? '').trim()
    }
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
    // 主要属性：三个字段任一给了就整组校验写回（其余取现值）
    if (
      body?.attribute_key !== undefined ||
      body?.attribute_power !== undefined ||
      body?.attribute_note !== undefined
    ) {
      Object.assign(
        target,
        mockAttrFields({
          attribute_key: body.attribute_key ?? target.attribute_key,
          attribute_power: body.attribute_power ?? target.attribute_power,
          attribute_note: body.attribute_note ?? target.attribute_note,
        })
      )
    }
    return productRow(target)
  }

  /* --- 干预项目目录（intervention_item） --- */

  if (p === '/api/admin/intervention-items' && method === 'POST') {
    const name = String(body?.name || '').trim()
    if (!name) throw new Error('请填写干预项目名称')
    const categoryKey = String(body?.category_key ?? body?.categoryKey ?? '').trim()
    if (!categoryKey) throw new Error('请选择干预分类')

    const productId = String(body?.product_id ?? body?.productId ?? '').trim()
    let productName = ''
    if (productId) {
      const prod = MOCK_PRODUCTS.find((x) => x.id === productId)
      if (!prod) throw new Error('关联的产品不存在')
      productName = prod.name
    }

    if (
      MOCK_INTERVENTION_ITEMS.some(
        (x) => x.name === name && x.category_key === categoryKey
      )
    ) {
      throw new Error('该干预项目已存在')
    }

    const item = {
      id: `mock_item_${String(MOCK_INTERVENTION_ITEMS.length + 1).padStart(3, '0')}`,
      name,
      category_key: categoryKey,
      product_id: productId || null,
      product_name: productName,
      qty_per_use: Number(body?.qty_per_use) > 0 ? Number(body.qty_per_use) : 1,
      cycle_days: Number(body?.cycle_days) > 0 ? Number(body.cycle_days) : 1,
      ...mockAttrFields(body),
      source: 'admin',
      scope: 'global',
      status: 'approved',
      created_by: 'mock_staff_003',
      created_at: Date.now(),
      approved_by: 'mock_staff_003',
      approved_at: Date.now(),
      rejected_reason: null,
    }
    MOCK_INTERVENTION_ITEMS.push(item)
    return { ...item }
  }

  if (p === '/api/admin/intervention-items') {
    const q = new URLSearchParams(path.split('?')[1] || '')
    const categoryKey = (q.get('category_key') || q.get('categoryKey') || '').trim()
    const list = MOCK_INTERVENTION_ITEMS.filter(
      (x) => !categoryKey || x.category_key === categoryKey
    )
    return {
      items: list.map((x) => ({ ...x, mine: false, origin: 'intervention_item' })),
      total: list.length,
      attributes: MOCK_ATTRIBUTES,
    }
  }

  if (p === '/api/admin/intervention-categories') {
    return {
      categories: [
        ...PRESET_CATEGORIES.map((c) => ({ ...c, source: 'preset', status: 'approved' })),
        ...MOCK_INTERVENTION_CATEGORIES.map((x) => ({ ...x })),
      ],
    }
  }

  if (p === '/api/admin/intervention-items/link-product' && method === 'POST') {
    const itemId = String(body?.item_id ?? body?.itemId ?? '').trim()
    const target = MOCK_INTERVENTION_ITEMS.find((x) => x.id === itemId)
    if (!target) throw new Error('干预项目不存在')
    const productId = String(body?.product_id ?? body?.productId ?? '').trim()
    let productName = ''
    if (productId) {
      const prod = MOCK_PRODUCTS.find((x) => x.id === productId)
      if (!prod) throw new Error('关联的产品不存在')
      productName = prod.name
    }
    target.product_id = productId || null
    target.product_name = productName
    return { id: target.id, product_id: target.product_id, product_name: target.product_name }
  }

  if (p === '/api/admin/intervention-items/approve' && method === 'POST') {
    const id = String(body?.id || '').trim()
    const target = MOCK_INTERVENTION_ITEMS.find((x) => x.id === id)
    if (!target) throw new Error('审批对象不存在')
    target.status = 'approved'
    target.scope = 'global'
    target.rejected_reason = null
    return { id, status: 'approved', scope: 'global' }
  }

  if (p === '/api/admin/intervention-items/reject' && method === 'POST') {
    const id = String(body?.id || '').trim()
    const target = MOCK_INTERVENTION_ITEMS.find((x) => x.id === id)
    if (!target) throw new Error('审批对象不存在')
    target.status = 'rejected'
    target.rejected_reason = String(body?.reason || '').trim() || null
    return { id, status: 'rejected' }
  }

  /* --- 开屏 Hero 图文（onboarding_slide） --- */

  if (p === '/api/admin/slides' && method === 'POST') {
    const title = String(body?.title || '').trim()
    if (!title) throw new Error('请填写标题')
    const slide = {
      id: `mock_slide_${String(MOCK_SLIDES.length + 1).padStart(3, '0')}`,
      title,
      subtitle: String(body?.subtitle || '').trim(),
      body: String(body?.body || '').trim(),
      link: String(body?.link || '').trim(),
      image_url: String(body?.image_url || '').trim(),
      theme: String(body?.theme || 'brand'),
      kind: String(body?.kind || 'feature'),
      order: Number(body?.order) || 0,
      enabled: body?.enabled !== undefined ? !!body.enabled : true,
      created_at: Date.now(),
      updated_at: Date.now(),
    }
    MOCK_SLIDES.push(slide)
    return slide
  }

  if (p === '/api/admin/slides') {
    const list = [...MOCK_SLIDES].sort((a, b) => a.order - b.order)
    return { slides: list, total: list.length }
  }

  if (p.startsWith('/api/admin/slides/')) {
    const parts = p.split('/')
    const id = parts[4] || ''
    const target = MOCK_SLIDES.find((x) => x.id === id)
    if (!target) throw new Error('图文不存在')

    if (parts[5] === 'status') {
      target.enabled = !!body?.enabled
      target.updated_at = Date.now()
      return { id: target.id, enabled: target.enabled }
    }

    if (parts[5] === 'delete') {
      const idx = MOCK_SLIDES.findIndex((x) => x.id === id)
      MOCK_SLIDES.splice(idx, 1)
      return { id, deleted: true }
    }

    if (body?.title !== undefined) {
      const title = String(body.title || '').trim()
      if (!title) throw new Error('请填写标题')
      target.title = title
    }
    if (body?.subtitle !== undefined) target.subtitle = String(body.subtitle || '').trim()
    if (body?.body !== undefined) target.body = String(body.body || '').trim()
    if (body?.link !== undefined) target.link = String(body.link || '').trim()
    if (body?.image_url !== undefined) target.image_url = String(body.image_url || '').trim()
    if (body?.theme !== undefined) target.theme = String(body.theme || 'brand')
    if (body?.kind !== undefined) target.kind = String(body.kind || 'feature')
    if (body?.order !== undefined) target.order = Number(body.order) || 0
    target.updated_at = Date.now()
    return target
  }

  /* --- Admin：反馈与需求墙 --- */

  if (p === '/api/admin/feedbacks') {
    const q = new URLSearchParams(path.split('?')[1] || '')
    const status = q.get('status') || 'pending'
    const type = q.get('type') || 'all'
    const list = MOCK_FEEDBACKS.filter(
      (x) =>
        (status === 'all' || x.status === status) && (type === 'all' || x.type === type)
    )
    return { feedbacks: list, total: list.length }
  }

  if (p.startsWith('/api/admin/feedbacks/')) {
    const id = p.split('/')[4] || ''
    const target = MOCK_FEEDBACKS.find((x) => x.id === id)
    if (!target) throw new Error('反馈不存在')
    if (body?.status !== undefined) target.status = String(body.status)
    if (body?.reply !== undefined) target.reply = String(body.reply || '').trim()
    return { id: target.id, status: target.status }
  }

  if (p === '/api/admin/features' && method === 'POST') {
    const title = String(body?.title || '').trim()
    if (!title) throw new Error('请填写需求标题')
    const feature = {
      id: `mock_feature_${String(MOCK_FEATURES.length + 1).padStart(3, '0')}`,
      feature_id: `f_${Date.now().toString(36)}`,
      title,
      desc: String(body?.desc || '').trim(),
      status: 'candidate',
      vote_count: 0,
      created_at: Date.now(),
      updated_at: Date.now(),
    }
    MOCK_FEATURES.push(feature)
    return feature
  }

  if (p === '/api/admin/features') {
    return { features: MOCK_FEATURES }
  }

  if (p.startsWith('/api/admin/features/')) {
    const id = p.split('/')[4] || ''
    const target = MOCK_FEATURES.find((x) => x.id === id)
    if (!target) throw new Error('需求不存在')
    target.status = String(body?.status || target.status)
    target.updated_at = Date.now()
    return { id: target.id, status: target.status }
  }

  /* --- Admin：终端编辑 / 启停 --- */

  if (p.startsWith('/api/admin/terminals/')) {
    const parts = p.split('/')
    const id = parts[4] || ''
    const target = MOCK_TERMINALS.find((x) => x.id === id)
    if (!target) throw new Error('终端不存在')
    if (parts[5] === 'status') {
      target.status = String(body?.status || 'active')
      return { id: target.id, status: target.status }
    }
    if (body?.name !== undefined) target.name = String(body.name || '').trim()
    if (body?.province !== undefined) target.province = String(body.province || '').trim()
    if (body?.city !== undefined) target.city = String(body.city || '').trim()
    if (body?.orgId !== undefined) {
      target.orgId = String(body.orgId || '')
      const org = MOCK_ORGS.find((o) => o.id === target.orgId)
      target.orgName = org ? org.name : ''
    }
    return target
  }

  /* --- 终端上报（门店服务留痕） --- */

  if (p === '/api/terminal/reports' && method === 'POST') {
    const fileId = String(body?.file_id || '').trim()
    if (!fileId) throw new Error('缺少文件标识')
    const report = {
      id: `mock_tr_${String(MOCK_TERMINAL_REPORTS.length + 1).padStart(3, '0')}`,
      terminal_id: String(body?.terminalId || body?.terminal_id || '') || null,
      patient_id: String(body?.patientId || body?.patient_id || '') || null,
      file_id: fileId,
      name: String(body?.name || '').trim() || '门店服务记录',
      type: body?.type === 'pdf' ? 'pdf' : 'image',
      note: String(body?.note || '').trim(),
      status: 'pending',
      created_at: Date.now(),
    }
    MOCK_TERMINAL_REPORTS.push(report)
    return report
  }

  if (p === '/api/terminal/reports') {
    const q = new URLSearchParams(path.split('?')[1] || '')
    const status = q.get('status') || ''
    const patientId = q.get('patientId') || ''
    const list = MOCK_TERMINAL_REPORTS.filter(
      (x) => (!status || x.status === status) && (!patientId || x.patient_id === patientId)
    )
    return { reports: list, total: list.length }
  }

  if (p.startsWith('/api/terminal/reports/')) {
    const id = p.split('/')[4] || ''
    const target = MOCK_TERMINAL_REPORTS.find((x) => x.id === id)
    if (!target) throw new Error('上报记录不存在')
    target.status = String(body?.status || target.status)
    return { id: target.id, status: target.status }
  }

  throw new Error(`mock 未实现的接口：${p}`)
}

export { SYMPTOM_LABELS, SLOTS }
