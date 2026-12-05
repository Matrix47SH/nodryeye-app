/**
 * 云函数：agent
 * AI Agent（混元）—— 干眼护理咨询自动回复
 *
 * 设计要点：
 * 1. 患者发消息后自动调用，免费回复
 * 2. 走 CloudBase 原生 AI 能力（cloud.ai()）—— 不需要混元密钥，费用走资源点
 * 3. 医疗话术约束：禁用「诊断/处方/问诊」等诊疗用语
 * 4. 内容安全：msgSecCheck 拦截违规内容
 * 5. 超时控制：单次 20s 上限，超时降级为 needs_human
 * 6. 医生已回复的会话不再自动回复
 */

const cloud = require('wx-server-sdk')
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV,
  // AI 生成耗时较长，超时放宽
  timeout: 60000,
})

const db = cloud.database()
const _ = db.command

const { respond, fail, today } = require('./_shared/db')
const points = require('./_shared/points')
const security = require('./_shared/security')
const { requireInternalCall } = require('./_shared/internal-auth')

/** 模型标识（可在云开发控制台 → AI → 生文模型 中调整） */
const AI_MODEL = process.env.AGENT_MODEL || 'hy3'
const TIMEOUT_MS = 20000 // 单次生成 20s 上限

/** 医疗话术约束：系统提示词 */
const SYSTEM_PROMPT = `你是「不干眼星球」的干眼护理助手，为干眼症患者提供日常护理指导。

严格遵守以下规则：
1. **绝不提供诊断、处方、用药指导**。不做任何医学诊断，不推荐具体药物剂量。
2. **绝不替代医生**。遇到需要专业判断的问题，建议患者咨询眼科医生。
3. 只提供干眼护理的日常建议：热敷、用眼习惯、环境湿度、人工泪液使用注意事项等。
4. 语气温暖、简洁、鼓励性，像一位贴心的护理顾问。
5. 回复控制在 100 字以内。
6. 如果患者描述的症状比较严重（如视力突然下降、剧烈眼痛、眼红不退等），立即建议就医，不要自行判断。
7. 不要使用「诊断」「处方」「治疗方案」等诊疗用语，改用「护理建议」「日常调理」。

请根据患者的问题给出护理建议。如果问题超出护理指导范围，回复「建议咨询眼科医生」即可。`

/**
 * 调用 CloudBase AI 生文
 *
 * 走 wx-server-sdk 内置的 cloud.ai()：
 * - 不需要混元 SecretId/SecretKey，也不需要自己实现 tc3-hmac-sha256 签名
 * - 费用从 CloudBase 资源点扣除，与数据库/云函数同一个池子
 *
 * @param {string} userMessage 患者消息
 * @param {Array} history 历史消息 [{role, content}]
 * @returns {Promise<{text: string|null, error: object|null, model: string|null}>}
 */
async function callModel(userMessage, history = []) {
  // SDK 不支持 cloud.ai() → 走降级
  if (typeof cloud.ai !== 'function') {
    return {
      text: null,
      model: null,
      error: { kind: 'sdk_too_old', raw: 'wx-server-sdk 缺少 cloud.ai()，需 3.0.5-beta.1+' },
    }
  }

  // 组装上下文：历史 + 系统提示词 + 本轮提问
  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
    ...history
      .filter((m) => m.role !== 'system')
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: userMessage },
  ]

  let lastError = null

  // 逐个候选模型尝试 —— 某个模型未开启 / 额度耗尽时自动换下一个
  for (const name of AI_MODEL_CANDIDATES) {
    try {
      const model = cloud.ai().createModel('cloudbase')

      // SDK 不接受 signal，用 Promise.race 实现超时
      const result = await Promise.race([
        model.generateText({ model: name, messages }),
        new Promise((resolve) => setTimeout(() => resolve(null), TIMEOUT_MS)),
      ])

      if (!result) {
        lastError = { kind: 'timeout', raw: `${name} 超时 ${TIMEOUT_MS}ms` }
        continue
      }

      const text = (result.text || '').trim()
      if (text) return { text, model: name, error: null }

      lastError = { kind: 'empty', raw: `${name} 返回空内容` }
    } catch (err) {
      lastError = classifyError(err)
    }
  }

  return { text: null, model: null, error: lastError }
}

/**
 * 内容安全检查
 *
 * 返回三态结果（见 _shared/security.js 的 STATUS）：
 *   'pass' / 'suspicious' → 可用
 *   'reject'              → 内容违规，Agent 不回复
 *   'unavailable'         → 审核服务不可用（权限没开通 / 配额耗尽）
 *
 * 两种「不可用」的差别很重要：
 *   - reject      → 内容确实违规，必须拦
 *   - unavailable → 没法审，不能证明内容安全 —— Agent 不自动回复，转人工。
 *     Agent 的输出是平台生成内容，没审过就发出去风险更高，所以这里保持保守。
 */
async function checkContent(text, openid) {
  const result = await security.checkText(text, {
    scene: security.SCENES.CHAT,
    openid: openid || '',
  })
  return {
    usable: result.ok,
    status: result.status,
    reason: result.reason,
  }
}

/**
 * 判断是否需要转人工
 *
 * 基于关键词 + 回复内容判断：
 * - 回复包含「建议咨询眼科医生」→ 转人工
 * - 患者描述严重症状 → 转人工
 * - 回复为空/失败 → 转人工
 */
function needsHuman(reply, patientMessage) {
  if (!reply || reply.length < 5) return true
  if (/建议咨询眼科医生|请咨询医生|建议就医/.test(reply)) return true

  // 严重症状关键词
  const severeKeywords = [
    '视力突然下降', '剧烈眼痛', '眼红不退', '视野缺损', '视物变形',
    '头痛伴眼痛', '恶心呕吐', '眼外伤', '化学灼伤', '视网膜脱落',
  ]
  const msg = patientMessage.toLowerCase()
  return severeKeywords.some((kw) => msg.includes(kw))
}

/**
 * Agent 自动回复（内部调用）
 *
 * @param {object} options
 *   threadId   会话 ID
 *   patientOpenid  患者 openid
 *   doctorId   医生 ID
 *   patientMessage  患者消息内容
 * @returns {Promise<{reply: string|null, needsHuman: boolean}>}
 */
async function autoReply({ threadId, patientOpenid, doctorId, patientMessage, thread }) {
  // 1. 内容安全检查（患者消息）
  const safety = await checkContent(patientMessage, patientOpenid)
  if (!safety.usable) {
    return {
      reply: null,
      needsHuman: true,
      error: {
        kind: safety.status === 'unavailable' ? 'moderation_unavailable' : 'message_blocked',
        raw: safety.reason,
      },
    }
  }

  // 2. 获取会话历史（最近 10 条，用于上下文）
  const msgRes = await db.collection('message')
    .where({ thread_id: threadId })
    .orderBy('created_at', 'desc')
    .limit(10)
    .get()
  const history = (msgRes.data || []).reverse()

  // 3. 检查医生是否已回复（已回复则不再自动回复）
  // 优先看 thread.doctor_replied 标记（由 doctor.replyMessage 写入），
  // 兜底扫消息历史
  const doctorReplied = thread.doctor_replied === true || history.some((m) => m.from_role === 'doctor')
  if (doctorReplied) {
    return { reply: null, needsHuman: true }
  }

  // 4. 调用 AI 生文（带上下文）
  // 历史消息转成模型对话格式；医生/Agent 都是 assistant 角色
  const contextMessages = history
    .filter((m) => !(m.from_role === 'patient' && m.content === patientMessage))
    .map((m) => ({
      role: m.from_role === 'patient' ? 'user' : 'assistant',
      content: m.content,
    }))

  const modelRes = await callModel(patientMessage, contextMessages)
  const reply = modelRes.text

  // 5. AI 生成的回复也必须过内容安全审核
  //    AI 输出属于平台生成内容，违规同样会影响过审与用户。
  if (reply) {
    const replySafety = await checkContent(reply, patientOpenid)
    if (!replySafety.usable) {
      return {
        reply: null,
        needsHuman: true,
        error: {
          kind: replySafety.status === 'unavailable' ? 'moderation_unavailable' : 'reply_blocked',
          raw: replySafety.reason || 'AI 回复未通过内容安全审核',
        },
      }
    }
  }

  // 6. 判断是否需要转人工
  const human = needsHuman(reply, patientMessage)

  return {
    reply: human ? null : reply,
    needsHuman: human,
    model: modelRes.model,
    error: modelRes.error,
  }
}

/**
 * 患者消息触发 Agent 自动回复（被 patient.sendMessage 调用）
 */
async function handlePatientMessage(event) {
  const threadId = String(event.threadId || '')
  const patientOpenid = String(event.patientOpenid || '')
  const doctorId = String(event.doctorId || '')
  const patientMessage = String(event.patientMessage || '')

  if (!threadId || !patientOpenid || !patientMessage) {
    return fail('参数不完整')
  }

  // 检查会话状态
  const threadRes = await db.collection('message_thread').doc(threadId).get().catch(() => null)
  const thread = threadRes && threadRes.data
  if (!thread) return fail('会话不存在')

  // 已结算的会话不自动回复
  if (thread.resolved) return { reply: null, needsHuman: true }

  // Agent 自动回复
  const result = await autoReply({
    threadId,
    patientOpenid,
    doctorId,
    patientMessage,
    thread,
  })

  // 诊断信息（排查用）：把 autoReply 的判定过程回传给 patient
  // 不影响业务，但能让「Agent 为什么没回复」不用猜。
  const debug = {
    hasModel: !!(result.model),
    errorKind: result.error ? result.error.kind : '',
    errorRaw: result.error ? String(result.error.raw || '').slice(0, 200) : '',
  }

  if (result.reply && !result.needsHuman) {
    const now = Date.now()

    // 写入 Agent 消息（免费）
    await db.collection('message').add({
      data: {
        thread_id: threadId,
        from_role: 'agent',
        from_id: 'agent',
        from_id_type: 'agent',
        content: result.reply,
        cost_points: 0, // Agent 回复免费
        model: result.model || '',
        created_at: now,
      },
    })

    // 更新会话
    await db.collection('message_thread').doc(threadId).update({
      data: {
        last_message_at: now,
        last_preview: result.reply.slice(0, 50),
        patient_unread: (thread.patient_unread || 0) + 1,
        agent_used: true,
        agent_model: result.model || '',
        needs_human: false,
      },
    })

    return { reply: result.reply, needsHuman: false, model: result.model, debug }
  }

  // 需要转人工
  // 记录 Agent 失败原因，便于运维定位（模型未开通 / 额度耗尽 / 超时）
  const updateData = {
    needs_human: true,
  }
  if (result.error) {
    updateData.agent_error = result.error.kind
    updateData.agent_error_at = Date.now()
  }

  await db.collection('message_thread').doc(threadId).update({
    data: updateData,
  })

  return { reply: null, needsHuman: true, debug }
}

/**
 * 候选模型（按优先级，第一个可用的即采用）
 *
 * 名称必须与云开发控制台「AI → 生文模型」列表中的模型名完全一致，
 * 否则 generateText 抛 403（模型不存在或未开通）。
 * 核对日期：2026-11-19 控制台列表实际项。
 */
const AI_MODEL_CANDIDATES = [
  process.env.AGENT_MODEL,
  'hy4-flash',
  'hy4',
  'deepseek-v4.1-flash',
  'hy3',
].filter(Boolean)

/**
 * 错误归类
 *
 * 403 → 模型未在云开发控制台「AI → 生文模型」中开启
 * 429 → 额度耗尽或并发超限
 * 其余 → 网络/服务异常
 */
function classifyError(err) {
  const raw = String(err && err.message ? err.message : err)
  if (/403/.test(raw)) {
    return { kind: 'model_not_enabled', raw }
  }
  if (/429/.test(raw)) {
    return { kind: 'quota_or_concurrency', raw }
  }
  return { kind: 'unknown', raw }
}

/**
 * AI 能力诊断
 *
 * 区分三种失败原因：
 *   1. SDK 版本过低 → cloud.ai 不存在
 *   2. 模型未在控制台开启 / 套餐不支持 → generateText 抛错
 *   3. 正常 → 返回文本
 *
 * 同时逐个探测候选模型，找出当前环境真正可用的那个。
 */
async function diagnose() {
  const info = {
    sdkHasAi: typeof cloud.ai === 'function',
    candidates: AI_MODEL_CANDIDATES,
    probes: [],
  }

  if (!info.sdkHasAi) {
    info.stage = 'sdk'
    info.ok = false
    info.message = 'wx-server-sdk 版本过低，缺少 cloud.ai()（需 3.0.5-beta.1+）'
    return info
  }

  for (const name of AI_MODEL_CANDIDATES) {
    try {
      const model = cloud.ai().createModel('cloudbase')
      const result = await model.generateText({
        model: name,
        messages: [{ role: 'user', content: '说一句话验证连通性' }],
      })
      const text = (result?.text || '').trim()
      info.probes.push({ model: name, ok: true, text: text.slice(0, 80), usage: result?.usage || null })
      if (!info.ok) {
        info.ok = true
        info.availableModel = name
        info.text = text
        info.usage = result?.usage || null
      }
    } catch (err) {
      info.probes.push({
        model: name,
        ok: false,
        message: String(err && err.message ? err.message : err),
      })
    }
  }

  if (!info.ok) {
    info.stage = 'generateText'
    info.message = '所有候选模型均调用失败 —— 检查控制台 AI 生文模型是否开启，以及环境是否为资源点套餐'
  } else {
    info.stage = 'generateText'
  }

  return info
}

/** action 路由表 */
const ACTIONS = {
  handlePatientMessage,
  diagnose,
}

/**
 * action → 是否需要内部调用鉴权
 *
 * handlePatientMessage 必须鉴权：它能写 message 表、能改 message_thread，
 * 还能伪造他人身份（threadId + patientOpenid 由客户端传入）。
 * diagnose 只读（探测模型可用性），但也走同一通道 —— 保持一致，
 * 避免「诊断接口泄露模型名与错误原文」这类信息泄露。
 */
const INTERNAL_ONLY = new Set(['handlePatientMessage', 'diagnose'])

exports.main = respond(async (event) => {
  const action = event.action
  const payload = event.payload || {}

  const handler = ACTIONS[action]
  if (!handler) {
    return fail(`未知操作：${action}`)
  }

  if (INTERNAL_ONLY.has(action)) {
    requireInternalCall(event, 'AI Agent')
  }

  return handler(payload)
})
