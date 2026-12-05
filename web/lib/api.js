/**
 * 专业人士网页 · API 层
 *
 * 三种数据源（按优先级）：
 *   1. URL 参数 ?api=mock|live —— 临时切换，优先级最高
 *   2. localStorage 覆盖层     —— 开发时手工改数据
 *   3. 默认值                  —— 生产为 live，本地为 mock
 *
 * 生产环境（部署到 nodryeye.zocular.cn）走 live，接口由 nginx 反代到
 * 云开发 HTTP 访问服务 → api 云函数。
 */

const BASE = ''

const TOKEN_KEY = 'dryeye_token'
const PROFILE_KEY = 'dryeye_profile'
const API_MODE_KEY = 'dryeye_api_mode'

/* ------------------------------------------------------------------ */
/* 模式判定                                                            */
/* ------------------------------------------------------------------ */

/**
 * 是否为本地开发环境
 *
 * 判定依据：localhost / 127.0.0.1 / file 协议
 * 生产域名（nodryeye.zocular.cn）走 live。
 */
function isLocalEnv() {
  const host = location.hostname
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '' ||
    location.protocol === 'file:'
  )
}

export function getApiMode() {
  const fromQuery = new URLSearchParams(location.search).get('api')
  if (fromQuery === 'mock' || fromQuery === 'live') return fromQuery

  const stored = localStorage.getItem(API_MODE_KEY)
  if (stored === 'mock' || stored === 'live') return stored

  // 本地默认 mock（后端未就绪也不报错）；线上默认 live
  return isLocalEnv() ? 'mock' : 'live'
}

/* ------------------------------------------------------------------ */
/* Token                                                               */
/* ------------------------------------------------------------------ */

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || ''
}

export function setToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token)
  } else {
    localStorage.removeItem(TOKEN_KEY)
  }
}

export function getProfile() {
  try {
    return JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null')
  } catch {
    return null
  }
}

export function setProfile(profile) {
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile))
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(PROFILE_KEY)
}

/* ------------------------------------------------------------------ */
/* 核心请求                                                            */
/* ------------------------------------------------------------------ */

async function request(path, { method = 'GET', body } = {}) {
  const mode = getApiMode()

  if (mode === 'mock') {
    const mock = await import('./mock.js')
    return mock.handle(path, { method, body })
  }

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })

  if (res.status === 401) {
    clearSession()
    location.href = '/login.html'
    throw new Error('登录已过期')
  }

  const json = await res.json()
  if (!json.ok) throw new Error(json.message || '请求失败')
  return json.data
}

/* ------------------------------------------------------------------ */
/* 业务接口                                                            */
/* ------------------------------------------------------------------ */

/**
 * 登录态落盘
 *
 * mock 模式由 mock.js 自己写 localStorage；live 模式的响应来自真实云函数，
 * 这里统一补上同一套写入。
 *
 * 为什么必须补：live 模式下如果 token 不落盘，index.html 的路由守卫
 * (app.js → getToken()) 取不到 token，会立刻跳回 login.html，
 * 表现为「登录成功但立刻被弹回登录页」的死循环。
 */
function persistSession(data) {
  if (!data || typeof data !== 'object') return
  const { token, ...profile } = data
  if (token) setToken(token)
  if (Object.keys(profile).length) setProfile(profile)
}

export const api = {
  /* --- 鉴权 --- */
  login: async (phone, password) => {
    const data = await request('/api/auth/login', { method: 'POST', body: { phone, password } })
    persistSession(data)
    return data
  },

  register: async (payload) => {
    const data = await request('/api/auth/register', { method: 'POST', body: payload })
    persistSession(data)
    return data
  },

  me: async () => {
    const data = await request('/api/me')
    // 刷新缓存的医生资料（姓名/职称/医院）
    if (data && typeof data === 'object') setProfile(data)
    return data
  },

  /* --- 文件上传（网页端分片上传，绕开 HTTP 网关 100KB 请求体上限） --- */
  uploadInit: (payload) => request('/api/upload/init', { method: 'POST', body: payload }),

  uploadChunk: (payload) => request('/api/upload/chunk', { method: 'POST', body: payload }),

  uploadComplete: (uploadId) =>
    request('/api/upload/complete', { method: 'POST', body: { uploadId } }),

  /** cloud:// 文件 ID → 临时预览链接 */
  fileUrls: (fileIds) => request('/api/files/urls', { method: 'POST', body: { fileIds } }),

  /* --- 医生工作台 --- */
  dashboard: () => request('/api/doctor/stats'),

  patients: () => request('/api/doctor/patients'),

  patientDetail: (id, range = 30) =>
    request(`/api/doctor/patients/${id}?range=${range}`),

  threads: () => request('/api/doctor/threads'),

  messages: (threadId) => request(`/api/doctor/patients/messages/${threadId}`),

  replyMessage: (threadId, content) =>
    request('/api/doctor/messages', {
      method: 'POST',
      body: { threadId, content },
    }),

  /** 终端与患者建立会话（terminal 角色用） */
  startTerminalThread: (payload) =>
    request('/api/doctor/terminal-thread', { method: 'POST', body: payload }),

  /**
   * 经销商与患者建立会话（需求 11：派专人沟通）
   *
   * 前提：该患者已批准「派专人沟通」权限，否则后端拒绝。
   *
   * @param {object} payload { patientId }
   */
  startDistributorThread: (payload) =>
    request('/api/doctor/distributor-thread', { method: 'POST', body: payload }),

  /**
   * 医生主动发起与患者的会话
   *
   * 前提：该患者已与当前 DED 建立绑定关系，否则后端拒绝。
   *
   * @param {object} payload { patientId }
   */
  startDoctorThread: (payload) =>
    request('/api/doctor/doctor-thread', { method: 'POST', body: payload }),

  /**
   * 用患者绑定码建立医患关系
   *
   * 患者在「我的」页出示 6 位绑定码，DED 在这里输入即可建立服务关系。
   * 幂等：已绑定则返回 created=false，不重复建。
   *
   * @param {string} userCode 6 位大写字母数字
   */
  bindPatient: (userCode) =>
    request('/api/doctor/bind-patient', { method: 'POST', body: { userCode } }),

  carePlans: (patientId) => request(`/api/doctor/careplan?patientId=${patientId}`),

  createCarePlan: (payload) =>
    request('/api/doctor/careplan', { method: 'POST', body: payload }),

  /* --- 经销商 / 终端统计 --- */
  deoStats: () => request('/api/doctor/deo-stats'),

  terminalStats: () => request('/api/doctor/terminal-stats'),

  /* --- 连锁总部（terminal · orgId 有值、terminalId 为空） --- */
  chainOverview: () => request('/api/doctor/chain-overview'),

  chainTerminalPatients: (terminalId) =>
    request(`/api/doctor/chain-overview/terminals/${encodeURIComponent(terminalId)}`),

  /* --- Admin：干预项目审批 --- */
  approvals: (status = 'pending') => request(`/api/admin/approvals?status=${status}`),

  approveItem: (type, id) =>
    request('/api/admin/approvals', { method: 'POST', body: { type, id } }),

  rejectItem: (type, id, reason) =>
    request('/api/admin/approvals/reject', { method: 'POST', body: { type, id, reason } }),

  /* --- Admin：运营管理 --- */
  adminStats: () => request('/api/admin/stats'),

  adminStaff: (role = 'all') =>
    request(`/api/admin/staff?role=${encodeURIComponent(role)}`),

  setStaffStatus: (id, status) =>
    request('/api/admin/staff/status', { method: 'POST', body: { id, status } }),

  adminOrgs: () => request('/api/admin/orgs'),

  createOrg: (payload) =>
    request('/api/admin/orgs', { method: 'POST', body: payload }),

  /** 编辑机构 CRM 字段（undefined 不改 / 空串清空，口径同后端 updateOrg） */
  updateOrg: (id, payload) =>
    request(`/api/admin/orgs/${encodeURIComponent(id)}`, { method: 'POST', body: payload }),

  /* --- Admin：终端管理 --- */
  adminTerminals: (filters = {}) => {
    const q = new URLSearchParams()
    if (filters.orgId) q.set('orgId', filters.orgId)
    if (filters.province) q.set('province', filters.province)
    if (filters.city) q.set('city', filters.city)
    const qs = q.toString()
    return request(`/api/admin/terminals${qs ? `?${qs}` : ''}`)
  },

  createTerminal: (payload) =>
    request('/api/admin/terminals', { method: 'POST', body: payload }),

  updateTerminal: (id, payload) =>
    request(`/api/admin/terminals/${encodeURIComponent(id)}`, { method: 'POST', body: payload }),

  setTerminalStatus: (id, status) =>
    request(`/api/admin/terminals/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: { status },
    }),

  /* --- Admin：反馈与需求墙 --- */
  adminFeedbacks: (filters = {}) => {
    const q = new URLSearchParams()
    if (filters.status) q.set('status', filters.status)
    if (filters.type) q.set('type', filters.type)
    const qs = q.toString()
    return request(`/api/admin/feedbacks${qs ? `?${qs}` : ''}`)
  },

  updateFeedback: (id, payload) =>
    request(`/api/admin/feedbacks/${encodeURIComponent(id)}`, { method: 'POST', body: payload }),

  adminFeatures: () => request('/api/admin/features'),

  createFeature: (payload) =>
    request('/api/admin/features', { method: 'POST', body: payload }),

  updateFeatureStatus: (id, status) =>
    request(`/api/admin/features/${encodeURIComponent(id)}`, {
      method: 'POST',
      body: { status },
    }),

  /* --- Admin：员工所属终端 / 负责区域维护 --- */
  updateStaffScope: (id, scope) =>
    request('/api/admin/staff/scope', { method: 'POST', body: { id, ...scope } }),

  /* --- 终端上报（门店服务留痕） --- */
  terminalReports: (filters = {}) => {
    const q = new URLSearchParams()
    if (filters.status) q.set('status', filters.status)
    if (filters.patientId) q.set('patientId', filters.patientId)
    if (filters.terminalId) q.set('terminalId', filters.terminalId)
    const qs = q.toString()
    return request(`/api/terminal/reports${qs ? `?${qs}` : ''}`)
  },

  createTerminalReport: (payload) =>
    request('/api/terminal/reports', { method: 'POST', body: payload }),

  setTerminalReportStatus: (id, status) =>
    request(`/api/terminal/reports/${encodeURIComponent(id)}`, {
      method: 'POST',
      body: { status },
    }),

  /* --- Admin：开屏 Hero 图文 --- */
  adminSlides: () => request('/api/admin/slides'),

  createSlide: (payload) =>
    request('/api/admin/slides', { method: 'POST', body: payload }),

  updateSlide: (id, payload) =>
    request(`/api/admin/slides/${encodeURIComponent(id)}`, { method: 'POST', body: payload }),

  setSlideStatus: (id, enabled) =>
    request(`/api/admin/slides/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: { enabled },
    }),

  deleteSlide: (id) =>
    request(`/api/admin/slides/${encodeURIComponent(id)}/delete`, { method: 'POST', body: {} }),

  /* --- Admin：产品管理（产品不再归属机构，无 orgId 筛选） --- */
  adminProducts: (filters = {}) => {
    const q = new URLSearchParams()
    if (filters.status) q.set('status', filters.status)
    if (filters.category) q.set('category', filters.category)
    const qs = q.toString()
    return request(`/api/admin/products${qs ? `?${qs}` : ''}`)
  },

  createProduct: (payload) =>
    request('/api/admin/products', { method: 'POST', body: payload }),

  updateProduct: (id, payload) =>
    request(`/api/admin/products/${encodeURIComponent(id)}`, { method: 'POST', body: payload }),

  setProductStatus: (id, status) =>
    request(`/api/admin/products/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: { status },
    }),

  /* --- 干预项目目录（intervention_item，与产品的两层拆分） --- */
  interventionItems: (category = '') =>
    request(`/api/admin/intervention-items${category ? `?category_key=${encodeURIComponent(category)}` : ''}`),

  interventionCategories: () => request('/api/admin/intervention-categories'),

  createInterventionItem: (payload) =>
    request('/api/admin/intervention-items', { method: 'POST', body: payload }),

  linkInterventionProduct: (itemId, productId) =>
    request('/api/admin/intervention-items/link-product', {
      method: 'POST',
      body: { item_id: itemId, product_id: productId || null },
    }),

  approveInterventionItem: (id) =>
    request('/api/admin/intervention-items/approve', { method: 'POST', body: { id } }),

  rejectInterventionItem: (id, reason) =>
    request('/api/admin/intervention-items/reject', {
      method: 'POST',
      body: { id, reason },
    }),

  /* --- 终端患者群 / 经销商匹配关系 --- */

  /**
   * 终端名下患者（含绑定来源 / 归属网点）
   *
   * @param {string} [terminalId] 连锁总部按网点下钻时传；单店不传（服务端强制本终端）
   */
  terminalPatients: (terminalId) =>
    request(
      `/api/doctor/terminal-patients${terminalId ? `?terminalId=${encodeURIComponent(terminalId)}` : ''}`
    ),

  bindPatientTerminal: (payload) =>
    request('/api/doctor/patient-terminal', { method: 'POST', body: payload }),

  /**
   * 终端二维码信息（扫码绑定用）
   *
   * @param {string} [terminalId] 连锁总部取旗下网点时传；单店不传（服务端强制取本终端）
   * @param {boolean} [rotate] 是否重新生成 qr_token（旧码立即失效）
   */
  terminalQrcode: (terminalId, rotate = false) => {
    const q = new URLSearchParams()
    if (terminalId) q.set('terminalId', terminalId)
    if (rotate) q.set('rotate', '1')
    const qs = q.toString()
    return request(`/api/doctor/terminal-qrcode${qs ? `?${qs}` : ''}`)
  },

  matchingGraph: () => request('/api/doctor/matching-graph'),

  /* --- 患者数据授权（需求 13） --- */

  /**
   * 向患者申请查看医疗数据（检查报告 / 用药记录）
   *
   * 患者在小程序端批准后，授权期限内才可见对应数据；到期自动失效。
   *
   * @param {string} patientId 患者 id（patient_profile._id）
   * @param {string[]} ranges 申请范围：medical_report / prescription
   * @param {number} durationDays 申请期限：7 / 30 / 90 / 180 / 365 天
   * @param {string} [renewFrom] 续期时传被续期的旧授权记录 id
   */
  requestPatientAccess: (patientId, ranges, durationDays, renewFrom) =>
    request('/api/doctor/patient-access', {
      method: 'POST',
      body: {
        patientId,
        ranges,
        durationDays,
        ...(renewFrom ? { renewFrom } : {}),
      },
    }),

  /**
   * 申请「派专人与患者沟通」权限（经销商，需求 11）
   *
   * 不是医疗数据授权：患者批准后经销商才能对该患者发起会话（startDistributorThread），
   * 到期自动失效，患者可随时撤销。
   *
   * @param {string} patientId 患者 id（patient_profile._id）
   * @param {number} durationDays 申请期限：7 / 30 / 90 / 180 / 365 天
   */
  requestCommunicationAccess: (patientId, durationDays) =>
    request('/api/doctor/communication-access', {
      method: 'POST',
      body: { patientId, durationDays },
    }),

  /** 患者用药记录列表（绑定医生直接可见；终端需授权） */
  patientPrescriptions: (patientId) =>
    request(`/api/doctor/patients/${encodeURIComponent(patientId)}/prescriptions`),

  /** 患者检查报告列表（可见性口径同上，范围 medical_report） */
  patientMedicalReports: (patientId) =>
    request(`/api/doctor/patients/${encodeURIComponent(patientId)}/reports`),
}

/* ------------------------------------------------------------------ */
/* 时间格式化                                                          */
/* ------------------------------------------------------------------ */

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前 / 日期 */
export function formatRelative(ts) {
  if (!ts) return ''
  const diff = Date.now() - ts
  const min = Math.floor(diff / 60000)

  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`

  const hour = Math.floor(min / 60)
  if (hour < 24) return `${hour} 小时前`

  const day = Math.floor(hour / 24)
  if (day < 7) return `${day} 天前`

  const d = new Date(ts)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

/** 日期：2026-11-14 → 11/14 */
export function formatDate(dateStr) {
  if (!dateStr) return ''
  const parts = dateStr.split('-')
  if (parts.length !== 3) return dateStr
  return `${Number(parts[1])}/${Number(parts[2])}`
}

/** 星期：2026-11-14 → 周六 */
export function formatWeekday(dateStr) {
  if (!dateStr) return ''
  const d = new Date(`${dateStr}T00:00:00`)
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]
}

/* ------------------------------------------------------------------ */
/* 轻量 DOM 辅助                                                       */
/* ------------------------------------------------------------------ */

export function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined && text !== null) node.textContent = String(text)
  return node
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild)
}

export function showError(container, message) {
  clear(container)
  const box = el('div', 'notice notice--danger')
  box.textContent = message
  container.appendChild(box)
}
