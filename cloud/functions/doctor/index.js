/**
 * 云函数：doctor
 * 医生端（DED）统一入口（小程序 callFunction）
 *
 * 设计要点：
 * 1. action 路由 —— 与 patient 对称，单一函数避免冷启动
 * 2. 身份只从 token 解析（resolveActor），绝不接受客户端传入的 doctor_id
 * 3. 越权防护走 _shared/scope.js 的 assertPatientInScope
 * 4. 统计指标全部服务端聚合，客户端只渲染
 *
 * 业务实现已抽到 _shared/doctor-actions.js，供 api 云函数（网页 HTTP）复用，
 * 保证两端逻辑完全一致。本文件只保留入口与 action 路由。
 */

const { respond, fail } = require('./_shared/db')
const { ACTIONS } = require('./_shared/doctor-actions')
const { ADMIN_ACTIONS } = require('./_shared/catalog-actions')

/** 员工侧全部 action：医生端业务 + Admin 审批（后者内部校验 role==='admin'） */
const ALL_ACTIONS = { ...ACTIONS, ...ADMIN_ACTIONS }

exports.main = respond(async (event) => {
  const action = event.action
  const payload = event.payload || {}

  const handler = ALL_ACTIONS[action]
  if (!handler) {
    return fail(`未知操作：${action}`)
  }

  return handler(event, payload)
})
