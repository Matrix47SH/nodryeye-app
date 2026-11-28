#!/usr/bin/env node
/**
 * 验证 TOKEN_SECRET 生效
 *
 * 检查点：
 *   1. 云端 patient 用的不是开发兜底密钥
 *   2. 用当前密钥签发的 token 能被云端接受
 *   3. 用错误密钥签发的 token 被拒绝
 */
const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

let pass = 0
let fail = 0

function check(label, cond, extra = '') {
  if (cond) {
    pass++
    console.log(`  ✓ ${label}${extra ? ' — ' + extra : ''}`)
  } else {
    fail++
    console.log(`  ✗ ${label}${extra ? ' — ' + extra : ''}`)
  }
}

/** 本地签发 token（与云端 _shared/auth.js 同算法） */
function signToken(secret, payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const hmac = crypto.createHmac('sha256', secret).update(encoded).digest('hex')
  return `${encoded}.${hmac}`
}

function callFn(mp, name, data) {
  return mp.evaluate(
    (envId, fnName, payload) => {
      wx.cloud.init({ env: envId })
      return new Promise((resolve) => {
        wx.cloud
          .callFunction({ name: fnName, data: payload })
          .then((res) => resolve({ ok: true, result: res.result }))
          .catch((err) => resolve({ ok: false, message: String(err && err.errMsg ? err.errMsg : err) }))
      })
    },
    CLOUD_ENV_ID,
    name,
    data,
  )
}

async function main() {
  const secrets = JSON.parse(
    fs.readFileSync(path.join(PROJECT_PATH, '.secrets', 'env.json'), 'utf8'),
  )

  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    console.log('\nTOKEN_SECRET 生效性')

    // 云端用当前密钥签发一个 token，再让云端校验
    const probe = await callFn(mp, 'ops', {
      action: 'probeToken',
      opsKey: secrets.OPS_KEY,
    })
    check('云端可签发 token（说明已读到密钥）', probe.result?.ok === true, JSON.stringify(probe.result))
    if (!probe.result?.ok) {
      console.log('  · 完整响应：', JSON.stringify(probe))
    }
    check(
      '云端未使用开发兜底密钥',
      probe.result?.data?.usedDevFallback === false,
      `usedDevFallback=${probe.result?.data?.usedDevFallback}`,
    )

    if (probe.result?.ok && probe.result.data) {
      const sid = probe.result.data.signedSid
      const goodToken = signToken(secrets.TOKEN_SECRET, {
        sid,
        role: 'admin',
        pv: 1,
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
      const badToken = signToken('dryeye-dev-secret-change-me', {
        sid,
        role: 'admin',
        pv: 1,
        exp: Math.floor(Date.now() / 1000) + 3600,
      })

      const verify = await callFn(mp, 'ops', {
        action: 'probeToken',
        opsKey: secrets.OPS_KEY,
        token: goodToken,
      })
      check('正确密钥签发的 token 被接受', verify.result?.data?.valid === true, JSON.stringify(verify.result?.data))

      const verifyBad = await callFn(mp, 'ops', {
        action: 'probeToken',
        opsKey: secrets.OPS_KEY,
        token: badToken,
      })
      check('开发兜底密钥签发的 token 被拒绝', verifyBad.result?.data?.valid === false, JSON.stringify(verifyBad.result?.data))
    }
  } finally {
    await mp.close()
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
  process.exit(fail > 0 ? 1 : 0)
}

main().catch((err) => {
  console.error('验证失败:', err && err.message ? err.message : err)
  process.exit(1)
})
