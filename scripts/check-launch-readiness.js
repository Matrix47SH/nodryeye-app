#!/usr/bin/env node
/**
 * 上线前自检（mp 后台 5 项人工操作的自动化体检）
 *
 * 这 5 项都要在微信小程序后台 / 云开发控制台点，无法用 CLI 改配置，
 * 但可以**自动检测现状** —— 让「有没有开通」不靠肉眼核对。
 *
 * 检测项：
 *   1. 定时触发器      → tcb fn detail（dailySettle / weeklyReport）
 *   2. 内容安全        → audit_log 里 moderation_unavailable 的存在与最近时间
 *   3. AI 生文模型      → agent diagnose 探测候选模型
 *   4. 服务类目        → 无法自动检测（需 mp 后台查看），列为待人工确认
 *   5. 隐私声明        → 无法自动检测（需 mp 后台查看），列为待人工确认
 *
 * 用法：node scripts/check-launch-readiness.js
 */
const { execFileSync } = require('child_process')
const path = require('path')
const fs = require('fs')

const PROJECT_PATH = path.resolve(__dirname, '..')
const ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'
const APPID = 'wx8a0479c5df9dc682'

let pass = 0
let fail = 0
let warn = 0

function ok(label, extra = '') {
  pass++
  console.log(`  ✓ ${label}${extra ? ' — ' + extra : ''}`)
}
function bad(label, extra = '') {
  fail++
  console.log(`  ✗ ${label}${extra ? ' — ' + extra : ''}`)
}
function warnLine(label, extra = '') {
  warn++
  console.log(`  ! ${label}${extra ? ' — ' + extra : ''}`)
}

function tcb(args) {
  return execFileSync('tcb', args, { cwd: PROJECT_PATH, encoding: 'utf8', timeout: 120000 })
}

/** 查云函数的触发器配置 */
function checkTrigger(fnName, expectCron) {
  let out = ''
  try {
    out = tcb(['fn', 'detail', fnName])
  } catch (err) {
    bad(`${fnName} 触发器`, `查询失败：${String(err.message).slice(0, 80)}`)
    return
  }
  const m = out.match(/Triggers\s+│\s*([^│]*)│/)
  const triggers = (m ? m[1] : '').trim()
  if (!triggers || triggers === 'None') {
    bad(`${fnName} 定时触发器未配置`, '控制台「云函数 → 触发器」为空')
    return
  }
  if (expectCron && !triggers.includes(expectCron)) {
    bad(`${fnName} 触发器 cron 不符`, `实际 ${triggers} · 期望含 ${expectCron}`)
    return
  }
  ok(`${fnName} 定时触发器已配置`, triggers)
}

/** 内容安全：查 audit_log 里有没有「审核不可用」的痕迹 */
function checkModeration() {
  const cmd = `[{"TableName":"audit_log","CommandType":"QUERY","Command":"{\\"find\\":\\"audit_log\\",\\"filter\\":{\\"action\\":{\\"$regex\\":\\"moderation_unavailable\\"}},\\"sort\\":{\\"created_at\\":-1},\\"limit\\":1,\\"projection\\":{\\"created_at\\":1,\\"action\\":1}}"}]`
  let out = ''
  try {
    out = tcb(['db', 'nosql', 'execute', '-e', ENV_ID, '--command', cmd, '--json'])
  } catch (err) {
    warnLine('内容安全状态未知', `查询失败：${String(err.message).slice(0, 60)}`)
    return
  }
  const has = /moderation_unavailable/.test(out)
  if (has) {
    warnLine('内容安全审核仍不可用（openapi -604101）',
      '需 mp 后台开通内容安全，或让云环境与小程序绑定微信凭据')
    return
  }
  ok('内容安全审核无「不可用」痕迹')
}

/** AI 生文模型：调 agent diagnose */
function checkAiModel() {
  const secretFile = path.join(PROJECT_PATH, '.secrets', 'env.json')
  if (!fs.existsSync(secretFile)) {
    warnLine('AI 模型状态未知', '缺 .secrets/env.json，拿不到 INTERNAL_KEY')
    return
  }
  const key = JSON.parse(fs.readFileSync(secretFile, 'utf8')).INTERNAL_KEY
  let out = ''
  try {
    out = tcb([
      'fn', 'invoke', 'agent',
      '--params', JSON.stringify({ action: 'diagnose', internalKey: key, payload: {} }),
    ])
  } catch (err) {
    warnLine('AI 模型状态未知', `调用失败：${String(err.message).slice(0, 60)}`)
    return
  }
  if (/"ok":true/.test(out) && /"availableModel"/.test(out)) {
    const m = out.match(/"availableModel":"([^"]*)"/)
    ok('AI 生文模型可用', m ? m[1] : '')
    return
  }
  const codes = [...out.matchAll(/"model":"([^"]*)","ok":false,"message":"[^"]*?(\d{3})/g)].map((x) => `${x[1]}:${x[2]}`)
  warnLine('AI 生文模型不可用', codes.join(' ') || '所有候选模型均失败')
}

console.log('\n=== 上线前自检 ===\n')
console.log(`环境 ${ENV_ID} · 小程序 ${APPID}\n`)

console.log('[1] 定时触发器')
checkTrigger('settleDayStatus', '5 0 0')
checkTrigger('generateWeekly', '0 0 8')

console.log('\n[2] 内容安全')
checkModeration()

console.log('\n[3] AI 生文模型')
checkAiModel()

console.log('\n[4] 服务类目（mp 后台 → 设置 → 基本设置 → 服务类目）')
warnLine('需人工确认', '应选「工具 → 健康管理」')

console.log('\n[5] 隐私声明（mp 后台 → 用户隐私保护指引）')
warnLine('需人工确认', '录音 / 相册 / 报告上传 / 用药记录上传')

console.log(`\n结果：${pass} 通过 / ${fail} 失败 / ${warn} 待处理`)
process.exit(fail > 0 ? 1 : 0)
