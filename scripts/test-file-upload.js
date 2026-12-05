#!/usr/bin/env node
/**
 * 网页端分片上传（_shared/file-upload.js）单测（stub wx-server-sdk，不连云）
 *
 * 背景：云开发 HTTP 网关请求体上限约 100KB，网页端直传图片必然 413 ——
 * 所以走「init → chunk* → complete」分片上传，合并写云存储。
 *
 * 覆盖：
 *   1. 参数校验：MIME 白名单 / 文件大小上限 / 分片序号与大小
 *   2. 幂等：同一分片重传不产生重复
 *   3. 合并对账：缺片 / 大小不符不落盘，齐了才 cloud.uploadFile
 *   4. 安全边界：会话绑定发起人，别人传不进合不出；患者身份 401
 *   5. 清理：合并成功后会话与分片删除
 *
 * 用法：node scripts/test-file-upload.js
 */

const path = require('path')
const Module = require('module')

/* ---------- stub wx-server-sdk ---------- */

const DB = {
  upload_chunk: [],
  staff_account: [],
}

/** 已落盘的文件（cloud.uploadFile 的捕获结果） */
const UPLOADED = []

function matchValue(value, expected) {
  if (expected && expected.__lt !== undefined) return value < expected.__lt
  if (expected && expected.__in) return expected.__in.includes(value)
  return value === expected
}

function matchWhere(doc, where) {
  return Object.keys(where || {}).every((key) => matchValue(doc[key], where[key]))
}

function makeCollection(name) {
  return {
    doc: (id) => ({
      get: async () => {
        const found = DB[name].find((d) => d._id === id)
        return found ? { data: { ...found } } : null
      },
      set: async ({ data }) => {
        const found = DB[name].find((d) => d._id === id)
        if (found) Object.assign(found, data)
        else DB[name].push({ _id: id, ...data })
        return {}
      },
    }),
    where: (w) => ({
      limit: (n) => ({
        get: async () => ({ data: DB[name].filter((d) => matchWhere(d, w)).slice(0, n) }),
      }),
      remove: async () => {
        const before = DB[name].length
        DB[name] = DB[name].filter((d) => !matchWhere(d, w))
        return { removed: before - DB[name].length }
      },
    }),
    limit: (n) => ({ get: async () => ({ data: DB[name].slice(0, n) }) }),
  }
}

const stub = {
  init: () => {},
  DYNAMIC_CURRENT_ENV: 'env',
  database: () => ({
    collection: (name) => makeCollection(name),
    command: {
      lt: (v) => ({ __lt: v }),
      in: (arr) => ({ __in: arr }),
    },
  }),
  getWXContext: () => ({ OPENID: '' }),
  uploadFile: async ({ cloudPath, fileContent }) => {
    UPLOADED.push({ cloudPath, bytes: Buffer.from(fileContent) })
    return { fileID: `cloud://test-env.mock/${cloudPath}`, statusCode: 200 }
  },
  getTempFileURL: async ({ fileList }) => ({
    fileList: (fileList || []).map((id) => ({ fileID: id, tempFileURL: `https://tmp/${id.slice(-8)}`, status: 0 })),
  }),
}

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'wx-server-sdk') return 'wx-server-sdk-stub'
  return origResolve.call(this, request, ...args)
}
require.cache['wx-server-sdk-stub'] = {
  id: 'wx-server-sdk-stub',
  filename: 'wx-server-sdk-stub',
  loaded: true,
  exports: stub,
}

const SHARED = path.resolve(__dirname, '..', 'cloud', 'functions', '_shared')
const { FILE_UPLOAD_ACTIONS: ACTIONS } = require(path.join(SHARED, 'file-upload.js'))
const { signToken } = require(path.join(SHARED, 'auth.js'))

/* ---------- 测试数据 ---------- */

const STAFF = {
  doc: { _id: 'doc_a', role: 'doctor', status: 'active', openid: 'o_doc', name: '林医生' },
  adm: { _id: 'admin_1', role: 'admin', status: 'active', openid: 'o_admin', name: '平台运营' },
}
DB.staff_account = Object.values(STAFF)

const CHUNK_BIN = 48 * 1024

let passed = 0
let failed = 0
const failures = []

function check(name, condition, detail) {
  if (condition) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    failures.push(`${name}${detail ? ' — ' + detail : ''}`)
    console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`)
  }
}

function tokenFor(key) {
  const staff = STAFF[key]
  return `Bearer ${signToken({ sid: staff._id, role: staff.role, pv: 1 })}`
}

function eventFor(key) {
  return { headers: { Authorization: tokenFor(key) } }
}

/** 造一个确定性字节内容（长度任意） */
function makeBytes(length) {
  const buf = Buffer.alloc(length)
  for (let i = 0; i < length; i += 1) buf[i] = i % 251
  return buf
}

/** 按 48KB 切片并 base64 */
function toChunks(buf) {
  const chunks = []
  for (let i = 0; i < buf.length; i += CHUNK_BIN) {
    chunks.push(buf.slice(i, Math.min(buf.length, i + CHUNK_BIN)).toString('base64'))
  }
  return chunks
}

/** 走完整上传流程，返回 complete 的结果 */
async function uploadWhole(actorKey, buf, { filename = '报告.jpg', mime = 'image/jpeg' } = {}) {
  const init = await ACTIONS.initUpload(eventFor(actorKey), { filename, mime, size: buf.length })
  const chunks = toChunks(buf)
  for (let i = 0; i < chunks.length; i += 1) {
    await ACTIONS.pushUploadChunk(eventFor(actorKey), { uploadId: init.uploadId, index: i, data: chunks[i] })
  }
  const done = await ACTIONS.completeUpload(eventFor(actorKey), { uploadId: init.uploadId })
  return { init, done }
}

async function main() {
  console.log('\n=== 网页端分片上传单测 ===\n')

  console.log('[1] 发起上传：参数校验')
  {
    const bad = await ACTIONS.initUpload(eventFor('doc'), { filename: 'a.exe', mime: 'application/x-msdownload', size: 1024 })
    check('非法 MIME 被拒', bad.ok === false && /支持/.test(bad.message || ''), JSON.stringify(bad))

    const big = await ACTIONS.initUpload(eventFor('doc'), { filename: 'big.jpg', mime: 'image/jpeg', size: 6 * 1024 * 1024 })
    check('超过 5MB 被拒', big.ok === false && /5MB/.test(big.message || ''), JSON.stringify(big))

    const ok = await ACTIONS.initUpload(eventFor('doc'), { filename: '报告.jpg', mime: 'image/jpeg', size: CHUNK_BIN * 2 + 10 })
    check('正常发起返回 uploadId', /^up_[0-9a-f]{16}$/.test(ok.uploadId || ''), JSON.stringify(ok))
    check('按 48KB 切片算 chunkCount', ok.chunkCount === 3, String(ok.chunkCount))

    const badName = await ACTIONS.initUpload(eventFor('doc'), { filename: '../../etc/passwd', mime: 'image/png', size: 10 })
    const sessionDoc = DB.upload_chunk.find((d) => d._id === `session:${badName.uploadId}`)
    check('文件名路径穿越被消毒', sessionDoc && sessionDoc.filename === 'passwd', sessionDoc && sessionDoc.filename)
  }

  console.log('\n[2] 分片上传：校验与幂等')
  {
    const init = await ACTIONS.initUpload(eventFor('doc'), { filename: 'x.jpg', mime: 'image/jpeg', size: CHUNK_BIN * 2 })
    const chunk = Buffer.alloc(CHUNK_BIN, 7).toString('base64')

    const badIndex = await ACTIONS.pushUploadChunk(eventFor('doc'), { uploadId: init.uploadId, index: 9, data: chunk })
    check('越界分片序号被拒', badIndex.ok === false, JSON.stringify(badIndex))

    const oversize = await ACTIONS.pushUploadChunk(eventFor('doc'), {
      uploadId: init.uploadId,
      index: 0,
      data: Buffer.alloc(CHUNK_BIN + 1, 7).toString('base64'),
    })
    check('超大分片被拒', oversize.ok === false, JSON.stringify(oversize))

    await ACTIONS.pushUploadChunk(eventFor('doc'), { uploadId: init.uploadId, index: 0, data: chunk })
    await ACTIONS.pushUploadChunk(eventFor('doc'), { uploadId: init.uploadId, index: 0, data: chunk })
    const count = DB.upload_chunk.filter((d) => d.upload_id === init.uploadId && d.kind === 'chunk').length
    check('同一分片重传幂等（不重复落库）', count === 1, String(count))

    const missing = await ACTIONS.completeUpload(eventFor('doc'), { uploadId: init.uploadId })
    check('缺片时不落盘', missing.ok === false && /分片不完整/.test(missing.message || ''), JSON.stringify(missing))
    check('缺片时 cloud.uploadFile 未被调用', UPLOADED.length === 0, String(UPLOADED.length))
  }

  console.log('\n[3] 合并对账')
  {
    const buf = makeBytes(CHUNK_BIN * 2 + 123)
    const { init, done } = await uploadWhole('doc', buf)
    check('整文件上传成功', !!done.fileId, JSON.stringify(done))
    check('落盘字节与原文件一致', UPLOADED.length === 1 && UPLOADED[0].bytes.equals(buf), UPLOADED[0] && String(UPLOADED[0].bytes.length))
    check('云存储路径带月份目录', /^uploads\/\d{4}-\d{2}\//.test(UPLOADED[0].cloudPath), UPLOADED[0].cloudPath)
    check('返回临时预览链接', /^https:\/\/tmp\//.test(done.tempUrl || ''), done.tempUrl)

    const left = DB.upload_chunk.filter((d) => d.upload_id === init.uploadId)
    check('合并成功后会话与分片清理干净', left.length === 0, String(left.length))
  }

  {
    // 单片文件（不足 48KB）也能走通
    const buf = makeBytes(1000)
    const { done } = await uploadWhole('adm', buf, { filename: '小图.png', mime: 'image/png' })
    check('admin 上传单片文件成功', !!done.fileId, JSON.stringify(done))
    check('单片落盘字节一致', UPLOADED[1].bytes.equals(buf), String(UPLOADED[1].bytes.length))
  }

  {
    // 中间分片被篡改成「大小不符」→ 拒绝落盘
    const init = await ACTIONS.initUpload(eventFor('doc'), { filename: 'y.jpg', mime: 'image/jpeg', size: 100 })
    await ACTIONS.pushUploadChunk(eventFor('doc'), {
      uploadId: init.uploadId,
      index: 0,
      data: Buffer.alloc(50, 1).toString('base64'),
    })
    const bad = await ACTIONS.completeUpload(eventFor('doc'), { uploadId: init.uploadId })
    check('合并大小不符被拒', bad.ok === false && /大小不符/.test(bad.message || ''), JSON.stringify(bad))
  }

  console.log('\n[4] 安全边界')
  {
    const init = await ACTIONS.initUpload(eventFor('doc'), { filename: 'z.jpg', mime: 'image/jpeg', size: 10 })

    const stolen = await ACTIONS.pushUploadChunk(eventFor('adm'), { uploadId: init.uploadId, index: 0, data: Buffer.alloc(10, 2).toString('base64') })
    check('别人写不进我的分片', stolen.ok === false && /无权/.test(stolen.message || ''), JSON.stringify(stolen))

    const stolenDone = await ACTIONS.completeUpload(eventFor('adm'), { uploadId: init.uploadId })
    check('别人合不出我的文件', stolenDone.ok === false && /无权/.test(stolenDone.message || ''), JSON.stringify(stolenDone))

    let status = 0
    try {
      await ACTIONS.initUpload({ headers: {} }, { filename: 'a.jpg', mime: 'image/jpeg', size: 10 })
    } catch (err) {
      status = err.statusCode
    }
    check('未登录发起上传 → 401', status === 401, `实际 ${status}`)
  }

  console.log('\n[5] 临时链接解析')
  {
    const res = await ACTIONS.resolveFileUrls(eventFor('doc'), {
      fileIds: ['cloud://env.mock/a.jpg', 'https://example.com/x.png', 'cloud://env.mock/b.png'],
    })
    const ids = (res.files || []).map((f) => f.fileId)
    check('非 cloud:// 的入参被过滤', ids.length === 2 && ids.every((id) => id.startsWith('cloud://')), JSON.stringify(ids))
    check('返回临时链接', (res.files || []).every((f) => /^https:\/\/tmp\//.test(f.tempUrl)), JSON.stringify(res.files))

    const tooMany = await ACTIONS.resolveFileUrls(eventFor('doc'), {
      fileIds: Array.from({ length: 21 }, (_, i) => `cloud://env.mock/f${i}.jpg`),
    })
    check('单次超过 20 个被拒', tooMany.ok === false, JSON.stringify(tooMany))
  }

  console.log('\n========================================')
  console.log(`通过 ${passed} / 失败 ${failed}`)
  console.log(`结果：${passed} 通过 / ${failed} 失败`)
  if (failures.length) {
    console.log('\n失败项：')
    failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
  }
  console.log('========================================\n')
  process.exit(failed ? 1 : 0)
}

main().catch((err) => {
  console.error('测试异常:', err && err.stack ? err.stack : err)
  process.exit(1)
})
