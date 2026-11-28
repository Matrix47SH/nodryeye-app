/**
 * 共享层：数据库与响应工具
 */

const cloud = require('wx-server-sdk')

function getDB() {
  cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
  return cloud.database()
}

/** 成功响应 */
function ok(data) {
  return { ok: true, data }
}

/** 失败响应 */
function fail(message, statusCode = 400) {
  return { ok: false, message, statusCode }
}

/**
 * 统一错误捕获：把 HTTP 事件与普通调用都包成 { ok, data|message }
 */
function respond(handler) {
  return async (event, context) => {
    try {
      const result = await handler(event, context)
      if (result && typeof result === 'object' && 'ok' in result) return result
      return ok(result)
    } catch (err) {
      console.error('[FunctionError]', err)
      const statusCode = err && err.statusCode ? err.statusCode : 500
      // 用户面错误不暴露堆栈
      const message = statusCode === 500 ? '服务暂时不可用，请稍后重试' : err.message
      // code 供前端做错误分支（如 INSUFFICIENT_POINTS），不依赖字符串匹配
      return { ok: false, message, statusCode, code: (err && err.code) || undefined }
    }
  }
}

/** 解析 HTTP 请求体（可能是字符串或已解析对象） */
function parseBody(event) {
  if (!event) return {}
  if (event.body) {
    try {
      return typeof event.body === 'string' ? JSON.parse(event.body) : event.body
    } catch {
      return {}
    }
  }
  return event.payload || {}
}

/** 从 HTTP 事件中取查询参数 */
function parseQuery(event) {
  return (event && event.queryStringParameters) || {}
}

/** 从 HTTP 事件中取路径 */
function getPath(event) {
  if (!event) return ''
  if (event.path) return event.path
  if (event.requestContext && event.requestContext.path) return event.requestContext.path
  return ''
}

/** 从 HTTP 事件中取请求方法 */
function getMethod(event) {
  if (!event) return 'GET'
  return (event.httpMethod || (event.requestContext && event.requestContext.httpMethod) || 'GET').toUpperCase()
}

/** 当前日期字符串 YYYY-MM-DD */
function today() {
  return formatDate(new Date())
}

/** 日期格式化 */
function formatDate(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 某天 00:00 的时间戳 */
function dayStart(date) {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** 某天 23:59:59.999 的时间戳 */
function dayEnd(date) {
  const d = new Date(date)
  d.setHours(23, 59, 59, 999)
  return d.getTime()
}

/** n 天前的日期字符串 */
function daysAgo(n) {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return formatDate(d)
}

/**
 * 幂等 upsert：命中则 update，未命中则 add
 * @param {string} collection 集合名
 * @param {object} where 查询条件
 * @param {object} data 写入数据
 * @param {object} options { docId: 直接指定 _id 写入 }
 */
async function upsert(collection, where, data) {
  const db = getDB()
  const res = await db.collection(collection).where(where).limit(1).get()
  if (res.data && res.data.length > 0) {
    await db.collection(collection).doc(res.data[0]._id).update({ data })
    return { id: res.data[0]._id, created: false }
  }
  const addRes = await db.collection(collection).add({ data: { ...where, ...data } })
  return { id: addRes._id, created: true }
}

/**
 * 分页查询
 */
async function paginate(collection, where, { page = 1, pageSize = 20, orderBy } = {}) {
  const db = getDB()
  let query = db.collection(collection)
  if (where && Object.keys(where).length > 0) {
    query = query.where(where)
  }
  if (orderBy) {
    query = query.orderBy(orderBy.field, orderBy.order || 'desc')
  }
  const skip = Math.max(0, (page - 1) * pageSize)
  const res = await query.skip(skip).limit(pageSize).get()
  return {
    list: res.data || [],
    total: res.data ? res.data.length : 0,
    page,
    pageSize,
  }
}

/** 脱敏患者码：P****3K2A */
function maskPatientCode(code) {
  if (!code) return 'P********'
  const str = String(code)
  if (str.length <= 3) return `P***${str.slice(-1)}`
  return `P****${str.slice(-2)}`
}

module.exports = {
  getDB,
  ok,
  fail,
  respond,
  parseBody,
  parseQuery,
  getPath,
  getMethod,
  today,
  formatDate,
  dayStart,
  dayEnd,
  daysAgo,
  upsert,
  paginate,
  maskPatientCode,
}
