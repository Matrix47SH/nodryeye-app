#!/usr/bin/env node
/**
 * 网页端分片上传（api 云函数真实链路）端到端测试
 *
 * 为什么单测之外还要这条：
 *   test-file-upload.js 用 stub 验证了分片逻辑，但「cloud.uploadFile 真的能落盘」
 *   「路由表 /api/upload/* 真的接上了」只有打到云上才知道。
 *
 * 覆盖：
 *   1. init → chunk* → complete 全链路，返回 cloud:// 文件 ID
 *   2. 落盘文件真实存在（resolveFileUrls 能换出临时链接）
 *   3. 参数校验（非法 MIME / 越界分片）在真实链路上同样拦截
 *
 * 用法：node scripts/test-upload-api.js
 */
const automator = require('miniprogram-automator')
const path = require('path')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'
const TEST_PASSWORD = process.env.DRYEYE_TEST_PASSWORD || 'DryEye@Test2026'

let passed = 0
let failed = 0
const failures = []

function check(name, condition, detail) {
  if (condition) {
    passed += 1
    console.log(`  ✓ ${name}`)
  } else {
    failed += 1
    failures.push(`${name}${detail ? ' — ' + detail : ''}`)
    console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`)
  }
}

async function callApi(mp, httpEvent) {
  const res = await mp.evaluate(
    (envId, event) => {
      wx.cloud.init({ env: envId })
      return new Promise((resolve) => {
        wx.cloud
          .callFunction({ name: 'api', data: event })
          .then((r) => resolve({ ok: true, result: r.result }))
          .catch((e) => resolve({ ok: false, message: String(e && e.errMsg ? e.errMsg : e) }))
      })
    },
    CLOUD_ENV_ID,
    httpEvent
  )
  if (!res.ok) return { statusCode: 599, body: '', parsed: null }
  const raw = res.result
  const bodyText = typeof raw.body === 'string' ? raw.body : JSON.stringify(raw.body)
  let parsed = null
  try {
    parsed = JSON.parse(bodyText)
  } catch {
    parsed = null
  }
  return { statusCode: raw.statusCode, body: bodyText, parsed }
}

function httpEvent(method, urlPath, { token, body } = {}) {
  const event = {
    httpMethod: method,
    path: urlPath,
    headers: { 'Content-Type': 'application/json' },
    queryStringParameters: {},
    body: body || {},
  }
  if (token) event.headers.Authorization = `Bearer ${token}`
  return event
}

/** 造测试管理员并登录拿 token */
async function createAdminAndLogin(mp) {
  const phone = '135' + String(Date.now()).slice(-8)
  const created = await mp.evaluate(
    (envId, opsKey, payload) => {
      wx.cloud.init({ env: envId })
      return new Promise((resolve) => {
        wx.cloud
          .callFunction({ name: 'ops', data: { action: 'createDoctor', opsKey, payload } })
          .then((r) => resolve({ ok: true, result: r.result }))
          .catch((e) => resolve({ ok: false, message: String(e && e.errMsg ? e.errMsg : e) }))
      })
    },
    CLOUD_ENV_ID,
    require('./read-ops-key.js').readOpsKey(),
    { phone, password: TEST_PASSWORD, name: '上传测试管理员', role: 'admin' }
  )
  if (!created.ok || !created.result || created.result.ok === false) {
    throw new Error(`创建管理员失败：${JSON.stringify(created)}`)
  }

  const login = await callApi(
    mp,
    httpEvent('POST', '/api/auth/login', { body: { phone, password: TEST_PASSWORD } })
  )
  const token = login.parsed && login.parsed.data && login.parsed.data.token
  if (!token) throw new Error(`登录失败：${login.body}`)
  return token
}

/** 造一个确定性小文件（PNG 头 + 填充） */
function makeBytes(length) {
  const buf = Buffer.alloc(length)
  buf.write('\x89PNG\r\n\x1a\n', 0)
  for (let i = 8; i < length; i += 1) buf[i] = i % 251
  return buf
}

async function main() {
  console.log('\n=== 网页端分片上传（api 真实链路）测试 ===\n')

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    const token = await createAdminAndLogin(mp)
    console.log('[1] 全链路：init → chunk → complete')

    const buf = makeBytes(100 * 1024) // 约 100KB → 3 片
    const init = await callApi(
      mp,
      httpEvent('POST', '/api/upload/init', {
        token,
        body: { filename: '集成测试.png', mime: 'image/png', size: buf.length },
      })
    )
    check('init 成功', init.statusCode === 200, `实际 ${init.statusCode} ${init.body}`)
    const uploadId = init.parsed?.data?.uploadId
    const chunkSize = init.parsed?.data?.chunkSize || 48 * 1024
    check('返回 uploadId', /^up_/.test(uploadId || ''), String(uploadId))
    check('返回 chunkCount', init.parsed?.data?.chunkCount === 3, String(init.parsed?.data?.chunkCount))

    let pushErrors = ''
    for (let i = 0; i < 3; i += 1) {
      const slice = buf.slice(i * chunkSize, Math.min(buf.length, (i + 1) * chunkSize))
      const push = await callApi(
        mp,
        httpEvent('POST', '/api/upload/chunk', {
          token,
          body: { uploadId, index: i, data: slice.toString('base64') },
        })
      )
      if (push.statusCode !== 200) {
        pushErrors += ` 片${i}=${push.statusCode}:${push.body}`
      }
    }
    check('3 个分片全部上传成功', pushErrors === '', pushErrors)

    const done = await callApi(
      mp,
      httpEvent('POST', '/api/upload/complete', { token, body: { uploadId } })
    )
    check('complete 成功', done.statusCode === 200, `实际 ${done.statusCode} ${done.body}`)
    const fileId = done.parsed?.data?.fileId
    check('返回 cloud:// 文件 ID', /^cloud:\/\//.test(fileId || ''), String(fileId))

    console.log('\n[2] 落盘验证')
    const urls = await callApi(
      mp,
      httpEvent('POST', '/api/files/urls', { token, body: { fileIds: [fileId] } })
    )
    const tempUrl = urls.parsed?.data?.files?.[0]?.tempUrl || ''
    check('文件真实存在（换得出临时链接）', urls.statusCode === 200 && /^https?:\/\//.test(tempUrl), urls.body)

    console.log('\n[3] 参数校验（真实链路）')
    const badInit = await callApi(
      mp,
      httpEvent('POST', '/api/upload/init', {
        token,
        body: { filename: 'x.exe', mime: 'application/x-msdownload', size: 100 },
      })
    )
    check('非法 MIME 被拒', badInit.statusCode === 400, `实际 ${badInit.statusCode} ${badInit.body}`)

    // 越界分片要打在有效会话上（前面的 uploadId 已合并销毁）
    const fresh = await callApi(
      mp,
      httpEvent('POST', '/api/upload/init', {
        token,
        body: { filename: 'y.png', mime: 'image/png', size: 100 },
      })
    )
    const badChunk = await callApi(
      mp,
      httpEvent('POST', '/api/upload/chunk', {
        token,
        body: { uploadId: fresh.parsed?.data?.uploadId, index: 99, data: 'AAAA' },
      })
    )
    check('越界分片被拒', badChunk.statusCode === 400, `实际 ${badChunk.statusCode} ${badChunk.body}`)

    const noAuth = await callApi(
      mp,
      httpEvent('POST', '/api/upload/init', {
        body: { filename: 'x.png', mime: 'image/png', size: 10 },
      })
    )
    check('未登录 → 401', noAuth.statusCode === 401, `实际 ${noAuth.statusCode} ${noAuth.body}`)
  } finally {
    await mp.close()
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
  console.error('测试失败:', err && err.message ? err.message : err)
  process.exit(1)
})
