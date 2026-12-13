#!/usr/bin/env node
/**
 * 全量回归调度器
 *
 * 逐个跑测试脚本，汇总结果。
 * 依赖 tcb CLI 的脚本（CLI 登录已过期）标记为 SKIP。
 *
 * 用法：node scripts/run-regression.js [脚本名片段 ...]
 */
const { execFileSync } = require('child_process')
const path = require('path')

const PROJECT_PATH = path.resolve(__dirname, '..')

/** 回归清单（按依赖顺序：先造数据再验证） */
const SUITE = [
  { name: 'test-core', desc: '核心云函数' },
  { name: 'test-auth', desc: '鉴权与 token' },
  { name: 'test-token-secret', desc: '密钥配置' },
  { name: 'test-ops-auth', desc: 'ops 访问控制' },
  { name: 'test-ops-exposure', desc: 'ops 暴露面审计' },
  { name: 'test-cron-idempotent', desc: '定时任务幂等' },
  { name: 'test-client-migration', desc: '客户端迁移' },
  { name: 'test-internal-auth-unit', desc: '内部鉴权（本地单测）' },
  { name: 'test-progress-unit', desc: '进步可见 + 护盾结算（本地单测）' },
  { name: 'test-shield-api', desc: '星球护盾 getProgress.shield' },
  { name: 'test-shield-face', desc: '星球表情（环心配色 / 口弧 / 文案，本地单测）' },
  { name: 'test-patient-actions', desc: '患者动作' },
  { name: 'test-record-edit', desc: '记录编辑与删除' },
  { name: 'test-cold-start', desc: '真实冷启动' },
  { name: 'test-b1-message', desc: 'B1 消息流程' },
  { name: 'test-b2-doctor', desc: 'B2 医生端后端' },
  { name: 'test-b3-settlement', desc: 'B3 绑定与结算闭环' },
  { name: 'test-c1-agent', desc: 'C1 AI Agent 自动回复' },
  { name: 'test-slides-api', desc: '开屏图文 admin CRUD' },
  { name: 'test-slide-favorites', desc: '图文收藏（我的收藏）' },
  { name: 'test-attribute-fields', desc: '主要属性归类字段' },
  { name: 'test-catalog-approval', desc: '干预目录审批流' },
  { name: 'test-admin-ops-api', desc: 'Admin 反馈 / 需求 / 终端管理' },
  { name: 'test-terminal-reports', desc: '终端上报通道' },
  { name: 'test-careplan-api', desc: '医生开护理方案' },
  { name: 'test-thread-access', desc: '会话参与者鉴权（含 Admin 监管）' },
  { name: 'test-file-upload', desc: '网页端分片上传' },
  { name: 'test-upload-api', desc: '分片上传真实链路' },
  { name: 'test-ui-flow', desc: 'UI 主流程' },
  { name: 'test-ui-shield-face', desc: 'UI 星球表情像素实测（devtools）' },
  { name: 'test-ui-dashboard', desc: 'UI 看板' },
  { name: 'test-ui-v024', desc: 'UI v0.2.4' },
  { name: 'test-ui-trend-edit', desc: 'UI 记录编辑' },
  { name: 'test-ui-b1-message', desc: 'UI 消息' },
  { name: 'test-ui-bubble-align', desc: 'UI 气泡对齐' },
  { name: 'test-ui-b2-doctor', desc: 'UI 医生端' },
  { name: 'test-ui-b3-settlement', desc: 'UI 绑定与结算' },
  { name: 'test-web-smoke', desc: '医生网页冒烟' },
  { name: 'test-web-module-integrity', desc: '网页模块完整性（重名/语法）' },
  { name: 'test-record-shape', desc: '打卡记录形状归一化' },
  { name: 'test-shared-consistency', desc: '共享层一致性' },
  { name: 'test-api-ratelimit', desc: 'api 路由与限频' },
  { name: 'test-web-live', desc: '网页 live 模式联调' },
  { name: 'test-api', desc: 'api 云函数端到端' },
  { name: 'check-launch-readiness', desc: '上线前自检（触发器 / 内容安全 / AI 模型）' },
]

/** 依赖 tcb CLI（登录过期，无法直写数据库） */
const CLI_DEPENDENT = ['test-seed']

const filters = process.argv.slice(2)

let pass = 0
let fail = 0
let skip = 0
const failures = []

for (const item of SUITE) {
  if (filters.length > 0 && !filters.some((f) => item.name.includes(f))) continue

  if (CLI_DEPENDENT.includes(item.name)) {
    skip++
    console.log(`\n⏭  ${item.name} — 跳过（依赖 tcb CLI，登录已过期）`)
    continue
  }

  const scriptPath = path.join(__dirname, `${item.name}.js`)
  let output = ''
  let ok = false

  try {
    output = execFileSync('node', [scriptPath], {
      encoding: 'utf8',
      stdio: 'pipe',
      maxBuffer: 20 * 1024 * 1024,
      timeout: 600000,
    })
    ok = true
  } catch (err) {
    output = (err.stdout || '') + (err.stderr || '')
  }

  // 开发者工具实例需要时间完全退出，否则下一个脚本会串扰
  // （表现为「提交后返回上一页」这类时序相关的偶发失败）
  execFileSync('sleep', ['3'])

  // 提取脚本自身的统计行
  const m = output.match(/结果：(\d+) 通过 \/ (\d+) 失败/)
  const p = m ? Number(m[1]) : 0
  const f = m ? Number(m[2]) : 0

  if (ok && f === 0) {
    pass++
    console.log(`\n✅ ${item.name} — ${item.desc}（${p} 通过）`)
  } else {
    fail++
    failures.push({ name: item.name, desc: item.desc, p, f })
    console.log(`\n❌ ${item.name} — ${item.desc}（${p} 通过 / ${f} 失败）`)
    // 打印失败明细
    output
      .split('\n')
      .filter((l) => l.includes('✗') || l.includes('Error') || l.includes('FAIL'))
      .slice(0, 8)
      .forEach((l) => console.log('   ' + l.trim()))
  }
}

console.log(`\n${'='.repeat(52)}`)
console.log(`回归汇总：${pass} 通过 / ${fail} 失败 / ${skip} 跳过`)
if (failures.length > 0) {
  console.log('\n失败清单：')
  failures.forEach((f) => console.log(`  · ${f.name}（${f.desc}）${f.p}/${f.f}`))
}
console.log('='.repeat(52))
process.exit(fail > 0 ? 1 : 0)
