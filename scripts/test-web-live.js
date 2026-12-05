#!/usr/bin/env node
/**
 * 网页端 live 模式联调验证
 *
 * 目的：在真正部署到服务器前，确认「网页端 → api 云函数」这条链路是通的。
 *
 * 做法：
 *   1. 起本地静态服务器（模拟 nginx 静态托管）
 *   2. 用 api 云函数处理 HTTP 事件（模拟云开发 HTTP 访问服务）
 *   3. 起一个本地反向代理，把 /api/* 转发到步骤 2，模拟 nginx 的 proxy_pass
 *   4. 用真实 fetch 请求网页端，验证完整链路
 *
 * 这验证的是「浏览器视角」的行为，不是单测。
 *
 * 用法：node scripts/test-web-live.js
 */
const http = require('http')
const path = require('path')
const fs = require('fs')
const Module = require('module')

const WEB_DIR = path.resolve(__dirname, '..', 'web')
const API_DIR = path.resolve(__dirname, '..', 'cloud', 'functions', 'api')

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

/* ---------- 1. stub wx-server-sdk 并加载 api 云函数 ---------- */
const stub = {
  init: () => {},
  DYNAMIC_CURRENT_ENV: 'env',
  database: () => ({
    collection: () => ({
      where: () => ({
        limit: () => ({
          get: async () => ({ data: [] }),
          orderBy: () => ({ limit: () => ({ get: async () => ({ data: [] }) }) }),
        }),
      }),
      doc: () => ({ get: async () => null, update: async () => ({}) }),
      limit: () => ({ get: async () => ({ data: [] }) }),
    }),
    command: {},
  }),
  getWXContext: () => ({ OPENID: '' }),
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

const apiModule = require(path.join(API_DIR, 'index.js'))

/* ---------- 2. 模拟云开发 HTTP 访问服务 ---------- */
const apiServer = http.createServer(async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const raw = Buffer.concat(chunks).toString('utf8')

  const url = new URL(req.url, 'http://localhost')
  const event = {
    httpMethod: req.method,
    path: url.pathname,
    headers: req.headers,
    queryStringParameters: Object.fromEntries(url.searchParams),
    body: raw ? JSON.parse(raw) : {},
  }

  try {
    const out = await apiModule.main(event)
    res.writeHead(out.statusCode, out.headers || {})
    res.end(out.body || '')
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false, message: String(err.message || err) }))
  }
})

/* ---------- 3. 静态服务器 + 反向代理（模拟 nginx） ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
}

const webServer = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')

  // /api/* → 反代到 apiServer
  if (url.pathname.startsWith('/api/')) {
    const proxyReq = http.request(
      {
        host: '127.0.0.1',
        port: apiServer.address().port,
        path: req.url,
        method: req.method,
        headers: req.headers,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode, proxyRes.headers)
        proxyRes.pipe(res)
      }
    )
    req.pipe(proxyReq)
    return
  }

  // 静态文件
  // 工作台外壳是 app.html（index.html 是官网落地页，在 web/landing/）
  let filePath = path.join(WEB_DIR, url.pathname === '/' ? '/app.html' : url.pathname)
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(WEB_DIR, 'app.html') // SPA 回退
  }
  const ext = path.extname(filePath)
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
  res.end(fs.readFileSync(filePath))
})

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })
}

async function main() {
  console.log('\n=== 网页端 live 模式联调验证 ===\n')

  const apiPort = await listen(apiServer)
  const webPort = await listen(webServer)
  const BASE = `http://127.0.0.1:${webPort}`
  console.log(`  静态+代理服务: ${BASE}`)
  console.log(`  api 云函数模拟: 127.0.0.1:${apiPort}\n`)

  try {
    /* ---------- 静态资源 ---------- */
    console.log('[1] 静态资源可访问')
    for (const p of ['/', '/app.html', '/login.html', '/lib/api.js', '/lib/theme.css', '/css/app.css', '/js/app.js']) {
      const res = await fetch(`${BASE}${p}`)
      check(`GET ${p} → 200`, res.status === 200, `实际 ${res.status}`)
    }

    /* ---------- API 链路 ---------- */
    console.log('\n[2] API 反代链路')

    const notFound = await fetch(`${BASE}/api/nope`)
    check('未知 API → 404', notFound.status === 404, `实际 ${notFound.status}`)

    const noToken = await fetch(`${BASE}/api/me`)
    check('无 token → 401', noToken.status === 401, `实际 ${noToken.status}`)

    const badLogin = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '13900000000', password: 'wrong' }),
    })
    check('错误密码 → 4xx', badLogin.status >= 400 && badLogin.status < 500, `实际 ${badLogin.status}`)

    /* ---------- CORS ---------- */
    console.log('\n[3] CORS 预检')
    const preflight = await fetch(`${BASE}/api/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://nodryeye.zocular.cn',
        'Access-Control-Request-Method': 'POST',
      },
    })
    check('OPTIONS → 204', preflight.status === 204, `实际 ${preflight.status}`)
    check(
      '预检返回 Allow-Origin',
      preflight.headers.get('access-control-allow-origin') === 'https://nodryeye.zocular.cn',
      String(preflight.headers.get('access-control-allow-origin'))
    )
    check(
      '预检允许 Authorization 头',
      (preflight.headers.get('access-control-allow-headers') || '').includes('Authorization'),
      String(preflight.headers.get('access-control-allow-headers'))
    )

    const badOrigin = await fetch(`${BASE}/api/auth/login`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com' },
    })
    check(
      '非白名单来源不下发 Allow-Origin',
      !badOrigin.headers.get('access-control-allow-origin'),
      String(badOrigin.headers.get('access-control-allow-origin'))
    )

    /* ---------- 生产模式判定 ---------- */
    console.log('\n[4] 生产模式判定')
    const apiJs = fs.readFileSync(path.join(WEB_DIR, 'lib', 'api.js'), 'utf8')
    check('api.js 含本地环境判定', apiJs.includes('isLocalEnv'))
    check('api.js 本地默认 mock', apiJs.includes("isLocalEnv() ? 'mock' : 'live'"))

    const loginHtml = fs.readFileSync(path.join(WEB_DIR, 'login.html'), 'utf8')
    check('登录页模式提示默认隐藏', /id="apiModeBox"[^>]*hidden/.test(loginHtml))

    /* ---------- 部署包 ---------- */
    console.log('\n[5] 部署包')
    const tarball = path.join(WEB_DIR, '.deploy', 'nodryeye-web.tar.gz')
    check('部署包已生成', fs.existsSync(tarball), tarball)
    const nginxTpl = fs.readFileSync(path.join(WEB_DIR, 'deploy', 'nginx.conf.template'), 'utf8')
    check('nginx 配置含域名', nginxTpl.includes('nodryeye.zocular.cn'))
    check('nginx 配置含 /api/ 反代', nginxTpl.includes('location /api/'))
    check('nginx 配置含证书路径', nginxTpl.includes('ssl_certificate'))
    check('nginx 配置含健康检查', nginxTpl.includes('healthz'))
  } finally {
    webServer.close()
    apiServer.close()
  }

  console.log('\n========================================')
  console.log(`通过 ${passed} / 失败 ${failed}`)
  if (failures.length) {
    console.log('\n失败项：')
    failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`))
  }
  console.log('========================================\n')
  process.exit(failed ? 1 : 0)
}

main().catch((err) => {
  console.error('验证失败:', err && err.message ? err.message : err)
  process.exit(1)
})
