/**
 * 共享层：积分流水类型
 *
 * 独立成无依赖模块的原因：
 *   - 云函数（_shared/points.js）需要它来写流水
 *   - 测试脚本需要它来校验流水类型，但不能直接 require 云函数模块
 *     （会拉进 wx-server-sdk，在本地 Node 环境下不可用）
 *   - 前端将来做积分明细展示也需要同一份枚举
 *
 * 新增类型时只改这里，避免多处硬编码字符串列表漂移。
 */

/** 积分流水类型 */
const POINT_TYPES = {
  LOGIN: 'login',                     // 每日登录
  SYMPTOM: 'symptom',                 // 记录症状
  INTERVENTION: 'intervention',       // 记录干预
  BACKFILL: 'backfill',               // 补录
  STREAK: 'streak',                   // 连续打卡奖励
  MESSAGE: 'message',                 // 患者发起咨询（扣分）
  MESSAGE_REPLY: 'message_reply',     // 医生回复（从患者额度扣）
  AGENT_REPLY: 'agent_reply',         // Agent 免费回复
  DOCTOR_INCOME: 'doctor_income',     // 咨询解决后划拨给医生
  GRANT: 'grant',                     // 运营侧补发
  VOICE: 'voice',                     // 语音记录转文字（扣分，需求 8）
  VOICE_REFUND: 'voice_refund',       // 语音转写失败退还（需求 8）
}

/** 全部合法类型值 */
const POINT_TYPE_VALUES = Object.values(POINT_TYPES)

module.exports = { POINT_TYPES, POINT_TYPE_VALUES }
