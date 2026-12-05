/**
 * 共享层：开屏 Hero 图文（onboarding_slide）
 *
 * 为什么要单独抽一层：
 *   患者端读公开内容（只读 enabled），admin 端做全量 CRUD ——
 *   两端必须用同一份字段口径，否则后台改了字段名患者端就渲染不出来。
 *
 * 数据模型（onboarding_slide）：
 *   title      标题（必填）
 *   subtitle   副标题
 *   link       点击跳转（只允许站内路径 /pages/xxx）
 *   image_url  背景图（https 链接或 cloud:// 文件 ID，可空 → 用主题渐变兜底）
 *   theme      无图时的配色主题（brand / moss / warm / night）
 *   kind       内容类型：brand 产品定位 / feature 功能引导 / tip 健康小知识
 *   order      排序号（升序，小的在前）
 *   enabled    是否对患者端可见
 *
 * 关于图片上传的限制（重要，实测结论）：
 *   云开发 HTTP 访问服务的请求体上限约 100KB（文本类型），
 *   超过就返回 413 EXCEED_MAX_PAYLOAD_SIZE —— base64 图片必然超限。
 *   因此 admin 端只能填「图片链接」或「云存储 fileID」，不能在网页端直传。
 *   详见 STATUS.md 的上传通道记录。
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()

const { fail } = require('./db')
const { resolveActor, requireAdmin } = require('./auth')

/** 合法主题（无图时的兜底配色） */
const THEMES = new Set(['brand', 'moss', 'warm', 'night'])

/** 合法内容类型 */
const KINDS = new Set(['brand', 'feature', 'tip'])

/** 患者端最多展示的图文数 */
const PUBLIC_LIMIT = 10

/** 正文长度上限（纯文本，患者端阅读页渲染） */
const BODY_LIMIT = 2000

/** 取 Admin 身份，否则抛 401/403 */
async function requireAdminActor(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  return requireAdmin(actor)
}

/**
 * 链接白名单校验
 *
 * 只允许站内小程序页面路径（/pages/xxx）。
 * 放开 http(s) 意味着 admin 配错一个外链就能把患者引到站外 ——
 * 干眼护理是医疗健康类内容，外链风险由平台审核承担，代价不值得。
 *
 * @returns {string} 校验后的链接（不合法返回空串）
 */
function sanitizeLink(raw) {
  const link = String(raw || '').trim().slice(0, 100)
  if (!link) return ''
  if (!link.startsWith('/pages/')) return ''
  return link
}

/**
 * 图片地址校验
 *
 * 允许两种形态：
 *   1. https:// 开头的外链（运营自己的 CDN / 图床）
 *   2. cloud:// 开头的云存储文件 ID（小程序 Image 组件原生支持）
 *
 * @returns {string} 校验后的地址（不合法返回空串）
 */
function sanitizeImageUrl(raw) {
  const url = String(raw || '').trim().slice(0, 500)
  if (!url) return ''
  if (url.startsWith('https://')) return url
  if (url.startsWith('cloud://')) return url
  return ''
}

/**
 * 排序号解析：非法 → 0
 */
function toOrder(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(999, Math.floor(n)))
}

/**
 * 统一输出结构（admin 端与患者端共用同一份字段名）
 */
function formatSlide(row) {
  return {
    id: row._id,
    title: row.title || '',
    subtitle: row.subtitle || '',
    // 正文（可空）—— 非空时患者端点开进阅读页看完整内容
    body: row.body || '',
    link: row.link || '',
    image_url: row.image_url || '',
    theme: row.theme || 'brand',
    kind: row.kind || 'feature',
    order: typeof row.order === 'number' ? row.order : 0,
    enabled: row.enabled !== false,
    created_at: row.created_at === undefined ? null : row.created_at,
    updated_at: row.updated_at === undefined ? null : row.updated_at,
  }
}

/**
 * 排序：order 升序 → created_at 升序（后建的排后面作为兜底）
 */
function sortSlides(rows) {
  return rows.sort((a, b) => {
    const oa = typeof a.order === 'number' ? a.order : 0
    const ob = typeof b.order === 'number' ? b.order : 0
    if (oa !== ob) return oa - ob
    const ta = typeof a.created_at === 'number' ? a.created_at : 0
    const tb = typeof b.created_at === 'number' ? b.created_at : 0
    return ta - tb
  })
}

/* ------------------------------------------------------------------ */
/* 患者端：公开读取                                                    */
/* ------------------------------------------------------------------ */

/**
 * 开屏 Hero 图文（患者端公开读，不鉴权）
 *
 * 只返回 enabled 的，按 order 升序。
 * 最多 PUBLIC_LIMIT 条 —— 开屏是首屏，超过 10 屏没人会看完。
 */
async function getPublicSlides() {
  const res = await db
    .collection('onboarding_slide')
    .where({ enabled: true })
    .limit(PUBLIC_LIMIT)
    .get()
    .catch(() => ({ data: [] }))

  const rows = sortSlides(res.data || []).slice(0, PUBLIC_LIMIT)
  return { slides: rows.map(formatSlide) }
}

/**
 * 单条图文正文（患者端阅读页用，不鉴权）
 *
 * 只返回 enabled 的 —— 停用的图文连正文也不该让患者看到。
 * 找不到 / 已停用 → 返回空 slide，前端展示「内容已下线」而不是报错。
 */
async function getPublicSlide(event, payload) {
  const id = String((payload && payload.id) || '').trim()
  if (!id) return fail('缺少图文标识')

  const docRes = await db.collection('onboarding_slide').doc(id).get().catch(() => null)
  const doc = docRes && docRes.data

  if (!doc || doc.enabled === false) {
    return { slide: null }
  }

  return { slide: formatSlide(doc) }
}

/* ------------------------------------------------------------------ */
/* Admin：CRUD                                                         */
/* ------------------------------------------------------------------ */

/**
 * 图文列表（admin，含停用）
 */
async function listSlides(event) {
  await requireAdminActor(event)

  const res = await db
    .collection('onboarding_slide')
    .limit(100)
    .get()
    .catch(() => ({ data: [] }))

  const rows = sortSlides(res.data || [])
  return { slides: rows.map(formatSlide), total: rows.length }
}

/**
 * 新建图文（admin）
 *
 * payload: { title, subtitle, body, link, image_url, theme, kind, order, enabled }
 */
async function createSlide(event, payload) {
  await requireAdminActor(event)

  const title = String((payload && payload.title) || '').trim().slice(0, 30)
  if (!title) return fail('请填写标题')

  const subtitle = String((payload && payload.subtitle) || '').trim().slice(0, 60)
  const body = String((payload && payload.body) || '').trim().slice(0, BODY_LIMIT)
  const link = sanitizeLink(payload && payload.link)
  const imageUrl = sanitizeImageUrl(payload && payload.image_url)

  const theme = String((payload && payload.theme) || 'brand')
  const kind = String((payload && payload.kind) || 'feature')
  if (!THEMES.has(theme)) return fail('配色主题取值无效')
  if (!KINDS.has(kind)) return fail('内容类型取值无效')

  const now = Date.now()
  const addRes = await db.collection('onboarding_slide').add({
    data: {
      title,
      subtitle,
      body,
      link,
      image_url: imageUrl,
      theme,
      kind,
      order: toOrder(payload && payload.order),
      enabled: payload && payload.enabled !== undefined ? !!payload.enabled : true,
      created_at: now,
      updated_at: now,
    },
  })

  return {
    id: addRes._id,
    title,
    subtitle,
    body,
    link,
    image_url: imageUrl,
    theme,
    kind,
    order: toOrder(payload && payload.order),
    enabled: payload && payload.enabled !== undefined ? !!payload.enabled : true,
    created_at: now,
    updated_at: now,
  }
}

/**
 * 编辑图文（admin）
 *
 * payload: { id, title?, subtitle?, body?, link?, image_url?, theme?, kind?, order?, enabled? }
 * 字段约定：undefined = 不修改；空串 = 清空。
 */
async function updateSlide(event, payload) {
  await requireAdminActor(event)

  const id = String((payload && payload.id) || '').trim()
  if (!id) return fail('缺少图文标识')

  const docRes = await db.collection('onboarding_slide').doc(id).get().catch(() => null)
  const doc = docRes && docRes.data
  if (!doc) return fail('图文不存在')

  const data = {}

  if (payload && payload.title !== undefined) {
    const title = String(payload.title || '').trim().slice(0, 30)
    if (!title) return fail('请填写标题')
    data.title = title
  }
  if (payload && payload.subtitle !== undefined) {
    data.subtitle = String(payload.subtitle || '').trim().slice(0, 60)
  }
  if (payload && payload.body !== undefined) {
    data.body = String(payload.body || '').trim().slice(0, BODY_LIMIT)
  }
  if (payload && payload.link !== undefined) {
    data.link = sanitizeLink(payload.link)
  }
  if (payload && payload.image_url !== undefined) {
    data.image_url = sanitizeImageUrl(payload.image_url)
  }
  if (payload && payload.theme !== undefined) {
    const theme = String(payload.theme || '')
    if (!THEMES.has(theme)) return fail('配色主题取值无效')
    data.theme = theme
  }
  if (payload && payload.kind !== undefined) {
    const kind = String(payload.kind || '')
    if (!KINDS.has(kind)) return fail('内容类型取值无效')
    data.kind = kind
  }
  if (payload && payload.order !== undefined) {
    data.order = toOrder(payload.order)
  }
  if (payload && payload.enabled !== undefined) {
    data.enabled = !!payload.enabled
  }

  data.updated_at = Date.now()
  await db.collection('onboarding_slide').doc(id).update({ data })

  const merged = { ...doc, ...data, _id: id }
  return formatSlide(merged)
}

/**
 * 启用 / 停用图文（admin）
 */
async function updateSlideStatus(event, payload) {
  await requireAdminActor(event)

  const id = String((payload && payload.id) || '').trim()
  if (!id) return fail('缺少图文标识')
  const enabled = !!(payload && payload.enabled)

  const docRes = await db.collection('onboarding_slide').doc(id).get().catch(() => null)
  if (!(docRes && docRes.data)) return fail('图文不存在')

  await db.collection('onboarding_slide').doc(id).update({
    data: { enabled, updated_at: Date.now() },
  })

  return { id, enabled }
}

/**
 * 删除图文（admin）
 *
 * 停用优先于删除：删掉就没法恢复了。
 * 这里仍然提供删除，因为运营确实会误建内容需要清掉。
 */
async function deleteSlide(event, payload) {
  await requireAdminActor(event)

  const id = String((payload && payload.id) || '').trim()
  if (!id) return fail('缺少图文标识')

  const docRes = await db.collection('onboarding_slide').doc(id).get().catch(() => null)
  if (!(docRes && docRes.data)) return fail('图文不存在')

  await db.collection('onboarding_slide').doc(id).remove()

  return { id, deleted: true }
}

/**
 * 调整排序（admin）
 *
 * payload: { ids: string[] } —— 按传入顺序重排 order（0,1,2…）
 * 一次性写多条：顺序就是运营在列表里看到的顺序。
 */
async function reorderSlides(event, payload) {
  await requireAdminActor(event)

  const ids = Array.isArray(payload && payload.ids) ? payload.ids : []
  if (ids.length === 0) return fail('缺少排序列表')

  const now = Date.now()
  for (let i = 0; i < ids.length; i++) {
    const id = String(ids[i] || '').trim()
    if (!id) continue
    await db
      .collection('onboarding_slide')
      .doc(id)
      .update({ data: { order: i, updated_at: now } })
      .catch(() => null)
  }

  return { count: ids.length }
}

/**
 * action 路由表
 *
 * 只放 action，不把常量（THEMES / KINDS / PUBLIC_LIMIT）混进来 ——
 * api 层会把本模块整体展开进 action 表，常量混进去会被误当成 handler。
 */
const SLIDE_ACTIONS = {
  getPublicSlides,
  getPublicSlide,
  listSlides,
  createSlide,
  updateSlide,
  updateSlideStatus,
  deleteSlide,
  reorderSlides,
}

module.exports = {
  THEMES,
  KINDS,
  PUBLIC_LIMIT,
  SLIDE_ACTIONS,
  // 患者端云函数直接调用这两个（不走 action 表）
  getPublicSlides,
  getPublicSlide,
}
