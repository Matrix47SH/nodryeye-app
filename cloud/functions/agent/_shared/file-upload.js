/**
 * 共享层：网页端分片上传
 *
 * 背景：云开发 HTTP 访问服务请求体上限约 100KB（200KB 就 413），
 * 网页端**不能一次直传图片 / PDF**。之前只能让运营去云存储控制台手动传，
 * 再把 cloud:// 文件 ID 粘贴回表单 —— 上传体验断链。
 *
 * 方案：文件切片逐片上传，末了合并写入云存储。
 *   每片二进制 48KB → base64 约 64KB，单请求稳过网关限制。
 *
 * 安全边界：
 *   - 只有员工账号（doctor / terminal / distributor / admin）能上传，患者走小程序 wx.cloud.uploadFile
 *   - 分片会话绑定发起人（owner_id），别人拿不到 uploadId 也写不进、合不出
 *   - 文件大小 5MB 上限、白名单 MIME，杜绝把云存储当网盘
 *
 * 用法（网页端 web/lib/upload.js 封装了这套流程）：
 *   POST /api/upload/init      { filename, mime, size }      → { uploadId, chunkSize, chunkCount }
 *   POST /api/upload/chunk     { uploadId, index, data }     → { received }   （data 为 base64）
 *   POST /api/upload/complete  { uploadId }                  → { fileId, tempUrl }
 */

const crypto = require('crypto')
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const _ = db.command

const { fail } = require('./db')
const { resolveActor } = require('./auth')

/** 单片二进制上限（base64 后约 64KB，留足网关余量） */
const CHUNK_BIN_MAX = 48 * 1024
/** 单文件上限 */
const MAX_FILE_SIZE = 5 * 1024 * 1024
/** 会话有效期：过期分片由后续 initUpload 顺手清理 */
const UPLOAD_TTL = 24 * 3600 * 1000
/** 允许的 MIME → 云存储扩展名 */
const ALLOWED_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
}

const SESSION_PREFIX = 'session:'
const CHUNK_PREFIX = 'chunk:'

/** 取员工身份（四种员工角色都能上传） */
async function requireStaffActor(event) {
  const actor = await resolveActor(event, { allowPatient: false, allowStaff: true })
  if (!actor || actor.type !== 'staff') {
    const err = new Error('未登录或登录已过期')
    err.statusCode = 401
    throw err
  }
  return actor
}

/** 文件名消毒：只留安全字符，防路径穿越 */
function sanitizeFilename(raw) {
  const base = String(raw || '').split(/[\\/]/).pop()
  return base.replace(/[^\w.一-龥-]/g, '_').slice(0, 80) || 'file'
}

/** 顺手清理过期会话的分片（尽力而为，失败不影响主流程） */
async function cleanupExpired() {
  try {
    const stale = await db.collection('upload_chunk')
      .where({ created_at: _.lt(Date.now() - UPLOAD_TTL) })
      .limit(50)
      .get()
    const ids = (stale.data || []).map((d) => d._id)
    if (ids.length > 0) {
      await db.collection('upload_chunk').where({ _id: _.in(ids) }).remove()
    }
  } catch (err) {
    console.error('[upload] 清理过期分片失败:', err && err.message ? err.message : err)
  }
}

/**
 * 1/3 发起上传：登记会话，告诉前端切几片
 */
async function initUpload(event, payload) {
  const actor = await requireStaffActor(event)

  const filename = sanitizeFilename(payload.filename)
  const mime = String(payload.mime || '').toLowerCase()
  const size = Number(payload.size || 0)

  if (!ALLOWED_MIME[mime]) {
    return fail('仅支持 JPG / PNG / WEBP / GIF / PDF 文件')
  }
  if (!Number.isInteger(size) || size <= 0) {
    return fail('文件大小无效')
  }
  if (size > MAX_FILE_SIZE) {
    return fail('单个文件不能超过 5MB')
  }

  await cleanupExpired()

  const chunkCount = Math.ceil(size / CHUNK_BIN_MAX)
  const uploadId = `up_${crypto.randomBytes(8).toString('hex')}`
  const now = Date.now()

  // doc().set 指定 _id：会话与分片都要可按 id 幂等重传（add 的自动 id 做不到）
  await db.collection('upload_chunk').doc(`${SESSION_PREFIX}${uploadId}`).set({
    data: {
      kind: 'session',
      owner_id: actor.sid,
      owner_role: actor.role,
      filename,
      mime,
      ext: ALLOWED_MIME[mime],
      size,
      chunk_count: chunkCount,
      created_at: now,
      expires_at: now + UPLOAD_TTL,
    },
  })

  return {
    uploadId,
    chunkSize: CHUNK_BIN_MAX,
    chunkCount,
    expiresAt: now + UPLOAD_TTL,
  }
}

/** 读会话并校验归属与有效期 */
async function loadSession(uploadId, actor) {
  const res = await db.collection('upload_chunk')
    .doc(`${SESSION_PREFIX}${uploadId}`)
    .get()
    .catch(() => null)
  const session = res && res.data
  if (!session || session.kind !== 'session') {
    return { error: fail('上传会话不存在或已失效') }
  }
  if (session.owner_id !== actor.sid) {
    return { error: fail('无权操作该上传会话') }
  }
  if (session.expires_at < Date.now()) {
    return { error: fail('上传会话已过期，请重新发起') }
  }
  return { session }
}

/**
 * 2/3 上传分片（可重传：同一 index 覆盖写，幂等）
 */
async function pushUploadChunk(event, payload) {
  const actor = await requireStaffActor(event)

  const uploadId = String(payload.uploadId || '')
  const index = Number(payload.index)
  const data = String(payload.data || '')

  if (!uploadId) return fail('缺少上传会话标识')
  if (!Number.isInteger(index) || index < 0) return fail('分片序号无效')

  const { session, error } = await loadSession(uploadId, actor)
  if (error) return error
  if (index >= session.chunk_count) return fail('分片序号超出范围')

  let buffer
  try {
    buffer = Buffer.from(data, 'base64')
  } catch (err) {
    return fail('分片内容不是合法的 base64')
  }
  if (buffer.length === 0) return fail('分片内容为空')
  if (buffer.length > CHUNK_BIN_MAX) return fail('分片超出大小上限')

  await db.collection('upload_chunk').doc(`${CHUNK_PREFIX}${uploadId}:${index}`).set({
    data: {
      kind: 'chunk',
      upload_id: uploadId,
      index,
      data,
      created_at: Date.now(),
    },
  })

  return { received: index }
}

/**
 * 3/3 合并分片写入云存储
 *
 * 校验顺序刻意「先对账再落盘」：分片缺一张都不写，
 * 否则半截文件进了云存储还得回头删。
 */
async function completeUpload(event, payload) {
  const actor = await requireStaffActor(event)

  const uploadId = String(payload.uploadId || '')
  if (!uploadId) return fail('缺少上传会话标识')

  const { session, error } = await loadSession(uploadId, actor)
  if (error) return error

  const chunksRes = await db.collection('upload_chunk')
    .where({ upload_id: uploadId, kind: 'chunk' })
    .limit(session.chunk_count + 1)
    .get()
  const chunks = chunksRes.data || []

  if (chunks.length !== session.chunk_count) {
    return fail(`分片不完整（${chunks.length}/${session.chunk_count}），请重新上传`)
  }
  chunks.sort((a, b) => a.index - b.index)
  for (let i = 0; i < chunks.length; i += 1) {
    if (chunks[i].index !== i) return fail('分片序号有缺失，请重新上传')
  }

  const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c.data, 'base64')))
  if (buffer.length !== session.size) {
    return fail(`文件大小不符（${buffer.length}/${session.size}），请重新上传`)
  }

  const date = new Date()
  const ym = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
  const cloudPath = `uploads/${ym}/${uploadId}-${session.filename}`

  const uploaded = await cloud.uploadFile({
    cloudPath,
    fileContent: buffer,
  })
  const fileId = uploaded && uploaded.fileID
  if (!fileId) {
    return fail('写入云存储失败，请稍后重试')
  }

  // 落盘成功再清会话与分片
  const ids = chunks.map((c) => c._id)
  ids.push(`${SESSION_PREFIX}${uploadId}`)
  await db.collection('upload_chunk').where({ _id: _.in(ids) }).remove()

  // 前端拿到临时链接可立即预览（cloud:// 不能直接当 src）
  let tempUrl = ''
  try {
    const urlRes = await cloud.getTempFileURL({ fileList: [fileId] })
    const entry = (urlRes && urlRes.fileList && urlRes.fileList[0]) || {}
    tempUrl = entry.tempFileURL || ''
  } catch (err) {
    console.error('[upload] 取临时链接失败:', err && err.message ? err.message : err)
  }

  return {
    fileId,
    tempUrl,
    size: session.size,
    mime: session.mime,
    filename: session.filename,
  }
}

/**
 * cloud:// 文件 ID → 临时预览链接（列表页缩略图 / 点开看图）
 */
async function resolveFileUrls(event, payload) {
  await requireStaffActor(event)

  // 注意优先级：map/filter 必须作用在整个数组上，
  // 写成 `cond ? arr : [].map(...)` 会只过滤 else 分支
  const rawIds = Array.isArray(payload.fileIds) ? payload.fileIds : []
  const fileIds = rawIds
    .map((id) => String(id || '').trim())
    .filter((id) => id.startsWith('cloud://'))
  if (fileIds.length === 0) return fail('缺少文件 ID')
  if (fileIds.length > 20) return fail('单次最多解析 20 个文件')

  const urlRes = await cloud.getTempFileURL({ fileList: fileIds })
  return {
    files: ((urlRes && urlRes.fileList) || []).map((f) => ({
      fileId: f.fileID,
      tempUrl: f.tempFileURL || '',
      status: f.status,
    })),
  }
}

const FILE_UPLOAD_ACTIONS = {
  initUpload,
  pushUploadChunk,
  completeUpload,
  resolveFileUrls,
}

module.exports = { FILE_UPLOAD_ACTIONS }
