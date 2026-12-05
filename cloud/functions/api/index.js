/**
 * 云函数：api
 * 网页端 HTTP 适配层（医生端 / 经销商端 / Admin）
 *
 * 职责边界（刻意做得很薄）：
 *   1. 把 HTTP 请求（方法 + 路径 + query + body + Authorization 头）翻译成内部 action 调用
 *   2. 把内部返回值翻译成 HTTP 响应（JSON + 状态码）
 *   3. 登录接口限频，防暴力破解
 *
 * 业务逻辑全部复用 _shared/doctor-actions.js —— 与小程序端 doctor 云函数同一份实现，
 * 保证「同一个患者详情」在两端算出完全相同的结果。
 *
 * 为什么不用云调用（cloud.callFunction）转调：
 *   云函数内调云函数会再付一次冷启动与调用费，且拿不到原始 HTTP 头。
 *   这里直接 require 共享模块，零额外开销。
 */

const { respond, fail, parseBody, parseQuery, getPath, getMethod } = require('./_shared/db')
const { ACTIONS } = require('./_shared/doctor-actions')
const { ADMIN_ACTIONS } = require('./_shared/catalog-actions')
const slideActions = require('./_shared/slides')
const terminalReports = require('./_shared/terminal-reports')
const { FILE_UPLOAD_ACTIONS } = require('./_shared/file-upload')

/** 全部可调 action：员工端业务（含 Admin 运营管理） + Admin 审批 + 开屏图文 + 分片上传 */
const ALL_ACTIONS = {
  ...ACTIONS,
  ...ADMIN_ACTIONS,
  ...slideActions.SLIDE_ACTIONS,
  ...terminalReports,
  ...FILE_UPLOAD_ACTIONS,
}

/* ------------------------------------------------------------------ */
/* CORS                                                                */
/* ------------------------------------------------------------------ */

/**
 * 允许的来源
 *
 * 默认只允许同源访问（通过 nginx 反代时不需要跨域）。
 * 需要跨域时，把域名加进白名单（生产环境请改成具体域名，不要用 *）。
 */
const ALLOWED_ORIGINS = [
  'https://nodryeye.zocular.cn',
  'http://nodryeye.zocular.cn',
  'http://localhost:8765',
  'http://127.0.0.1:8765',
]

/**
 * 生成 CORS 响应头
 *
 * @param {string} origin 请求来源
 * @returns {object} 响应头对象
 */
function corsHeaders(origin) {
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  }
  // 白名单内的来源回显具体 origin；不在白名单则不下发（浏览器会拦截）
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin
    headers['Vary'] = 'Origin'
  }
  return headers
}

/**
 * 路由表
 *
 * method + 路径模式 → { action, payload 映射 }
 * 路径支持 :param 占位符（单个 * 表示通配到结尾）。
 *
 * payloadFrom 负责把 HTTP 层的 query/body 翻译成 action 需要的 payload 字段名。
 */
const ROUTES = [
  /* ---------------- 鉴权（公开） ---------------- */
  {
    method: 'POST',
    path: '/api/auth/login',
    action: 'login',
    public: true,
    rateLimit: { key: 'login', max: 10, windowMs: 60 * 1000 },
  },
  {
    method: 'POST',
    path: '/api/auth/register',
    action: 'register',
    public: true,
    rateLimit: { key: 'register', max: 5, windowMs: 60 * 1000 },
  },

  /* ---------------- 当前登录人 ---------------- */
  {
    method: 'GET',
    path: '/api/me',
    action: 'getMe',
  },
  {
    method: 'GET',
    path: '/api/doctor/points',
    action: 'getMyPoints',
  },

  /* ---------------- 医生工作台 ---------------- */
  {
    method: 'GET',
    path: '/api/doctor/stats',
    action: 'getDashboard',
  },
  {
    method: 'GET',
    path: '/api/doctor/patients',
    action: 'listPatients',
  },
  {
    method: 'GET',
    path: '/api/doctor/patients/messages/:threadId',
    action: 'getMessages',
  },
  {
    method: 'GET',
    path: '/api/doctor/patients/:patientId',
    action: 'getPatientDetail',
  },
  {
    method: 'GET',
    path: '/api/doctor/threads',
    action: 'listThreads',
  },
  {
    method: 'POST',
    path: '/api/doctor/messages',
    action: 'replyMessage',
  },
  {
    // 终端与患者建立会话（需求 3）
    method: 'POST',
    path: '/api/doctor/terminal-thread',
    action: 'startTerminalThread',
  },
  {
    // 经销商与患者建立会话（需求 11；action 内校验沟通权限已获患者批准）
    method: 'POST',
    path: '/api/doctor/distributor-thread',
    action: 'startDistributorThread',
  },
  {
    // 医生主动发起与患者的会话（action 内校验医患绑定关系）
    method: 'POST',
    path: '/api/doctor/doctor-thread',
    action: 'startDoctorThread',
  },
  {
    method: 'POST',
    path: '/api/doctor/settlement',
    action: 'requestSettlement',
  },
  {
    method: 'GET',
    path: '/api/doctor/settlement',
    action: 'getSettlementStatus',
  },
  {
    method: 'GET',
    path: '/api/doctor/careplan',
    action: 'listCarePlans',
  },
  {
    method: 'POST',
    path: '/api/doctor/careplan',
    action: 'createCarePlan',
  },
  {
    method: 'POST',
    path: '/api/doctor/bind-patient',
    action: 'bindPatient',
  },
  {
    method: 'POST',
    path: '/api/doctor/bind-openid',
    action: 'bindOpenid',
  },

  /* ---------------- 经销商 / 终端统计 ---------------- */
  {
    method: 'GET',
    path: '/api/doctor/deo-stats',
    action: 'getDeoStats',
  },
  {
    method: 'GET',
    path: '/api/doctor/terminal-stats',
    action: 'getTerminalStats',
  },
  {
    // 连锁总部总览（action 内限连锁总部 terminal 账号，单店调用报错）
    method: 'GET',
    path: '/api/doctor/chain-overview',
    action: 'getChainOverview',
  },
  {
    // 网点患者群下钻（连锁总部看旗下单个网点；action 内校验网点归属本连锁）
    method: 'GET',
    path: '/api/doctor/chain-overview/terminals/:terminalId',
    action: 'getTerminalPatients',
  },

  /* ---------------- 终端 / 匹配关系（经销商、终端） ---------------- */
  {
    // 终端查询入口（经销商/终端侧；action 内限 admin/distributor）
    method: 'GET',
    path: '/api/doctor/terminals',
    action: 'listTerminals',
  },
  {
    method: 'POST',
    path: '/api/doctor/patient-terminal',
    action: 'bindPatientTerminal',
  },
  {
    // 终端扫码绑定：取 / 轮换 qr_token + 返回 mp 后台出码指引（action 内校验网点归属）
    method: 'GET',
    path: '/api/doctor/terminal-qrcode',
    action: 'getTerminalQrcode',
  },
  {
    method: 'POST',
    path: '/api/doctor/terminal-qrcode',
    action: 'getTerminalQrcode',
  },
  {
    method: 'GET',
    path: '/api/doctor/terminal-patients',
    action: 'getTerminalPatients',
  },
  {
    method: 'GET',
    path: '/api/doctor/matching-graph',
    action: 'getMatchingGraph',
  },

  /* ---------------- 患者数据授权（需求 13） ---------------- */
  {
    // 终端 / 经销商 / 医生：向患者申请查看诊断报告与处方（申请人身份在 action 内解析）
    method: 'POST',
    path: '/api/doctor/patient-access',
    action: 'requestPatientAccess',
  },
  {
    // 经销商：申请派专人与患者沟通（沟通权限，患者批准后才可发起会话，需求 11）
    method: 'POST',
    path: '/api/doctor/communication-access',
    action: 'requestCommunicationAccess',
  },
  {
    // 患者处方（绑定医生直接可见；终端需患者授权，action 内按授权裁剪）
    method: 'GET',
    path: '/api/doctor/patients/:patientId/prescriptions',
    action: 'listPrescriptions',
  },
  {
    // 患者诊断报告（可见性口径同上，范围 medical_report）
    method: 'GET',
    path: '/api/doctor/patients/:patientId/reports',
    action: 'listMedicalReports',
  },

  /* ---------------- Admin：干预项目审批 ---------------- */
  {
    method: 'GET',
    path: '/api/admin/approvals',
    action: 'listApprovals',
  },
  {
    method: 'POST',
    path: '/api/admin/approvals',
    action: 'approveItem',
  },
  {
    method: 'POST',
    path: '/api/admin/approvals/reject',
    action: 'rejectItem',
  },

  /* ---------------- Admin：运营管理 ---------------- */
  {
    method: 'GET',
    path: '/api/admin/stats',
    action: 'getAdminStats',
  },
  {
    method: 'GET',
    path: '/api/admin/staff',
    action: 'listStaff',
  },
  {
    method: 'POST',
    path: '/api/admin/staff/status',
    action: 'updateStaffStatus',
  },
  {
    // 员工所属终端 / 负责区域维护
    method: 'POST',
    path: '/api/admin/staff/scope',
    action: 'updateStaffScope',
  },
  {
    method: 'GET',
    path: '/api/admin/orgs',
    action: 'listOrgs',
  },
  {
    method: 'POST',
    path: '/api/admin/orgs',
    action: 'createOrg',
  },
  {
    // 机构 CRM 字段行内编辑
    method: 'POST',
    path: '/api/admin/orgs/:id',
    action: 'updateOrg',
  },

  /* ---------------- Admin：终端管理 ---------------- */
  {
    method: 'GET',
    path: '/api/admin/terminals',
    action: 'listTerminals',
  },
  {
    method: 'POST',
    path: '/api/admin/terminals',
    action: 'createTerminal',
  },
  {
    // 编辑终端（名称 / 地区 / 所属连锁）
    method: 'POST',
    path: '/api/admin/terminals/:id',
    action: 'updateTerminal',
  },
  {
    // 启用 / 停用终端
    method: 'POST',
    path: '/api/admin/terminals/:id/status',
    action: 'updateTerminalStatus',
  },

  /* ---------------- Admin：反馈与需求墙 ---------------- */
  {
    method: 'GET',
    path: '/api/admin/feedbacks',
    action: 'listFeedbacks',
  },
  {
    method: 'POST',
    path: '/api/admin/feedbacks/:id',
    action: 'updateFeedbackStatus',
  },
  {
    method: 'GET',
    path: '/api/admin/features',
    action: 'listFeatures',
  },
  {
    method: 'POST',
    path: '/api/admin/features',
    action: 'createFeature',
  },
  {
    method: 'POST',
    path: '/api/admin/features/:id',
    action: 'updateFeatureStatus',
  },

  /* ---------------- Admin：开屏 Hero 图文 ---------------- */
  {
    method: 'GET',
    path: '/api/admin/slides',
    action: 'listSlides',
  },
  {
    method: 'POST',
    path: '/api/admin/slides',
    action: 'createSlide',
  },
  {
    method: 'POST',
    path: '/api/admin/slides/:id',
    action: 'updateSlide',
  },
  {
    method: 'POST',
    path: '/api/admin/slides/:id/status',
    action: 'updateSlideStatus',
  },
  {
    method: 'POST',
    path: '/api/admin/slides/:id/delete',
    action: 'deleteSlide',
  },
  {
    // 排序：按传入 ids 顺序重排
    // 路径刻意不写成 /api/admin/slides/reorder —— 那是 4 段，
    // 会和 /api/admin/slides/:id（同样 4 段）抢匹配，先命中哪个看数组顺序。
    method: 'POST',
    path: '/api/admin/slides-order',
    action: 'reorderSlides',
  },

  /* ---------------- 终端上报（门店服务留痕） ---------------- */
  {
    method: 'GET',
    path: '/api/terminal/reports',
    action: 'listTerminalReports',
  },
  {
    method: 'POST',
    path: '/api/terminal/reports',
    action: 'createTerminalReport',
  },
  {
    method: 'POST',
    path: '/api/terminal/reports/:id',
    action: 'updateTerminalReportStatus',
  },

  /* ---------------- 文件上传（网页端分片上传） ---------------- */
  {
    // 云开发 HTTP 网关请求体上限约 100KB，网页端直传图片走不通，
    // 所以走「init → chunk* → complete」分片流程，见 _shared/file-upload.js
    method: 'POST',
    path: '/api/upload/init',
    action: 'initUpload',
  },
  {
    method: 'POST',
    path: '/api/upload/chunk',
    action: 'pushUploadChunk',
  },
  {
    method: 'POST',
    path: '/api/upload/complete',
    action: 'completeUpload',
  },
  {
    // cloud:// 文件 ID → 临时预览链接（列表缩略图 / 点开看图）
    method: 'POST',
    path: '/api/files/urls',
    action: 'resolveFileUrls',
  },

  /* ---------------- Admin：产品管理 ---------------- */
  {
    method: 'GET',
    path: '/api/admin/products',
    action: 'listProducts',
  },
  {
    method: 'POST',
    path: '/api/admin/products',
    action: 'createProduct',
  },
  {
    method: 'POST',
    path: '/api/admin/products/:id',
    action: 'updateProduct',
  },
  {
    method: 'POST',
    path: '/api/admin/products/:id/status',
    action: 'updateProductStatus',
  },

  /* ---------------- 干预项目目录（intervention_item） ---------------- */
  {
    method: 'GET',
    path: '/api/doctor/intervention-items',
    action: 'listInterventionItems',
  },
  {
    method: 'POST',
    path: '/api/doctor/intervention-items',
    action: 'createInterventionItem',
  },
  {
    // 干预项 ↔ 产品 关联
    method: 'POST',
    path: '/api/doctor/intervention-items/link-product',
    action: 'linkProduct',
  },
  {
    method: 'GET',
    path: '/api/admin/intervention-items',
    action: 'listInterventionItems',
  },
  {
    method: 'POST',
    path: '/api/admin/intervention-items',
    action: 'createInterventionItem',
  },
  {
    method: 'POST',
    path: '/api/admin/intervention-items/link-product',
    action: 'linkProduct',
  },
  {
    method: 'POST',
    path: '/api/admin/intervention-items/approve',
    action: 'approveInterventionItem',
  },
  {
    method: 'POST',
    path: '/api/admin/intervention-items/reject',
    action: 'rejectInterventionItem',
  },
  {
    // 干预分类字典（预置 4 类 + 自建分类），后台按中文标签展示分类
    method: 'GET',
    path: '/api/admin/intervention-categories',
    action: 'listCategoriesForStaff',
  },
]

/* ------------------------------------------------------------------ */
/* 路由匹配                                                            */
/* ------------------------------------------------------------------ */

/**
 * 把实际路径与路由模板比对
 *
 * @param {string} template 路由模板，如 /api/doctor/patients/:patientId
 * @param {string} actual   实际路径
 * @returns {null | object} 匹配时返回 params（键为占位符名）
 */
function matchPath(template, actual) {
  const t = template.split('/').filter(Boolean)
  const a = actual.split('/').filter(Boolean)
  if (t.length !== a.length) return null

  const params = {}
  for (let i = 0; i < t.length; i += 1) {
    const seg = t[i]
    if (seg.startsWith(':')) {
      params[seg.slice(1)] = decodeURIComponent(a[i])
    } else if (seg !== a[i]) {
      return null
    }
  }
  return params
}

/**
 * 找到匹配的路由
 *
 * 同一路径可能有多个方法（如 GET/POST /api/doctor/careplan），先按方法筛。
 *
 * @returns {null | { route, params }}
 */
function findRoute(method, path) {
  // 去掉查询串与末尾斜杠
  const clean = String(path || '').split('?')[0].replace(/\/+$/, '') || '/'
  const candidates = ROUTES.filter((r) => matchPath(r.path, clean) !== null)
  if (candidates.length === 0) return null

  const exact = candidates.find((r) => r.method === method)
  if (exact) {
    return { route: exact, params: matchPath(exact.path, clean) }
  }

  // 方法不匹配 → 明确报 405，而不是 404
  return { route: null, params: null, allowed: candidates.map((r) => r.method) }
}

/* ------------------------------------------------------------------ */
/* 限频（内存版）                                                      */
/* ------------------------------------------------------------------ */

/**
 * 登录限频
 *
 * 注意：云函数实例可被回收重建，内存计数会丢失 —— 这是「尽力而为」的软限频，
 * 不是严格防护。真正的防护还需要网关层限频或验证码。
 */
const rateBuckets = new Map()

function checkRateLimit(bucket, key) {
  const now = Date.now()
  const id = `${bucket}:${key}`
  const record = rateBuckets.get(id)

  if (!record || now - record.startAt > bucket.windowMs) {
    rateBuckets.set(id, { count: 1, startAt: now })
    return { allowed: true, remaining: bucket.max - 1 }
  }

  record.count += 1
  if (record.count > bucket.max) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.ceil((record.startAt + bucket.windowMs - now) / 1000),
    }
  }
  return { allowed: true, remaining: bucket.max - record.count }
}

/**
 * 取限频键：登录按手机号（防同号爆破），注册按 IP
 */
function rateLimitKey(event, body, headers) {
  const phone = String(body.phone || '').trim()
  if (phone) return `phone:${phone}`
  const ip =
    headers['x-forwarded-for'] ||
    headers['X-Forwarded-For'] ||
    (event.requestContext && event.requestContext.identity &&
      event.requestContext.identity.sourceIp) ||
    'unknown'
  return `ip:${String(ip).split(',')[0].trim()}`
}

/* ------------------------------------------------------------------ */
/* payload 组装                                                         */
/* ------------------------------------------------------------------ */

/**
 * 把 HTTP 层的 query + body + 路径参数合并成 action payload
 *
 * 优先级：路径参数 > body > query
 */
function buildPayload(route, params, query, body) {
  const payload = { ...query, ...body, ...params }

  // action 关心的字段名与 HTTP 层的差异，统一在这里抹平
  if (route.action === 'getPatientDetail') {
    if (params.patientId) payload.patientId = params.patientId
    // range 来自 query
  }
  if (route.action === 'getMessages' && params.threadId) {
    payload.threadId = params.threadId
  }

  return payload
}

/* ------------------------------------------------------------------ */
/* HTTP 事件适配                                                        */
/* ------------------------------------------------------------------ */

/**
 * 把 HTTP 触发事件整理成内部 action 期望的形状
 *
 * 内部 action 依赖 event.headers.Authorization（Bearer token），
 * HTTP 访问服务会把头透传到 event.headers。
 */
function toInternalEvent(httpEvent) {
  const headers = { ...(httpEvent.headers || {}) }
  return {
    headers,
    token: httpEvent.token,
    path: getPath(httpEvent),
    httpMethod: getMethod(httpEvent),
    queryStringParameters: parseQuery(httpEvent),
    body: parseBody(httpEvent),
    isHttp: true,
  }
}

/**
 * 从 HTTP 事件里取请求头（大小写不敏感）
 */
function getHeader(headers, name) {
  if (!headers) return ''
  const lower = String(name).toLowerCase()
  const key = Object.keys(headers).find((k) => k.toLowerCase() === lower)
  return key ? String(headers[key] || '') : ''
}

/* ------------------------------------------------------------------ */
/* 主入口                                                              */
/* ------------------------------------------------------------------ */

exports.main = async (event) => {
  const method = getMethod(event)
  const path = getPath(event)
  const headers = event.headers || {}
  const query = parseQuery(event)
  const body = parseBody(event)
  const origin = getHeader(headers, 'origin')
  const cors = corsHeaders(origin)

  /** 统一响应出口：自动带上 CORS 头 */
  const respondWith = (statusCode, payload, extraHeaders) => ({
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...cors,
      ...(extraHeaders || {}),
    },
    body: JSON.stringify(payload),
  })

  /* --- CORS 预检：直接 204，不进业务 --- */
  if (method === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
      body: '',
    }
  }

  /* --- 路由匹配 --- */
  const matched = findRoute(method, path)
  if (!matched) {
    return respondWith(404, { ok: false, message: '接口不存在' })
  }
  if (!matched.route) {
    return respondWith(
      405,
      { ok: false, message: `该接口不支持 ${method} 方法` },
      { Allow: matched.allowed.join(', ') }
    )
  }

  const { route, params } = matched

  /* --- 限频（仅公开接口）--- */
  if (route.rateLimit) {
    const key = rateLimitKey(event, body, headers)
    const result = checkRateLimit(route.rateLimit, key)
    if (!result.allowed) {
      return respondWith(
        429,
        {
          ok: false,
          message: `请求过于频繁，请 ${result.retryAfterSec} 秒后重试`,
        },
        { 'Retry-After': String(result.retryAfterSec) }
      )
    }
  }

  /* --- 调用内部 action --- */
  const internalEvent = toInternalEvent(event)
  const payload = buildPayload(route, params, query, body)

  const handler = ALL_ACTIONS[route.action]
  if (!handler) {
    return respondWith(500, { ok: false, message: '接口未实现' })
  }

  let result
  try {
    result = await handler(internalEvent, payload)
  } catch (err) {
    console.error('[api] handler error', route.action, err)
    const statusCode = err && err.statusCode ? err.statusCode : 500
    return respondWith(statusCode, {
      ok: false,
      message: statusCode === 500 ? '服务暂时不可用，请稍后重试' : err.message,
    })
  }

  /* --- 统一响应 --- */
  const ok = result && result.ok !== false
  const statusCode = ok ? 200 : result.statusCode || 400

  return respondWith(
    statusCode,
    ok
      ? { ok: true, data: result.data === undefined ? result : result.data }
      : { ok: false, message: result.message || '请求失败' },
    { 'Cache-Control': 'no-store' }
  )
}
