/**
 * 共享层：内容安全审核
 *
 * 微信小程序涉及 UGC 的场景（用户留言、医生回复、AI 回复）
 * 都必须过 msgSecCheck，否则有被判定「社交-社区/论坛」或内容违规的风险。
 *
 * 策略：fail-closed
 *   审核服务不可用时**拒绝**而不是放行。
 *   理由：放行意味着违规内容直接入库；拒绝只是让用户稍后重试，
 *   业务损失远小于审核风险。
 *
 * 例外：AI Agent 的回复在审核失败时转人工（不丢消息），
 *   由调用方决定降级方式。
 */

const cloud = require('wx-server-sdk')

/**
 * 场景常量
 *
 * 1=资料 2=评论 3=论坛 4=社交日志
 * 5=聊天（用户主动发起的聊天场景）
 * 6=历史UGC 7=群聊
 */
const SCENES = {
  PROFILE: '1',
  COMMENT: '2',
  FORUM: '3',
  CHAT: '5',
}

/**
 * 单条文本审核
 *
 * @param {string} text 待审核文本
 * @param {object} options { scene, openid }
 * @returns {Promise<{ ok: boolean, reason: string }>}
 *   ok=false 表示未通过（违规或审核服务不可用）
 */
async function checkText(text, options = {}) {
  const content = String(text || '').trim()
  if (!content) {
    return { ok: false, reason: '内容为空' }
  }

  const scene = options.scene || SCENES.CHAT

  try {
    const res = await cloud.openapi.security.msgSecCheck({
      content,
      scene,
      version: '2',
      openid: options.openid || '',
    })

    // v2 返回 risky（是否命中风险词），v1 返回 result（0正常 1可疑 2违规）
    const risky = res.riskful !== undefined ? res.riskful : res.result === 2
    const suspicious = res.result === 1

    if (risky) {
      return { ok: false, reason: '内容包含违规信息' }
    }
    if (suspicious) {
      // 可疑内容：放行但记录，让人工复核
      console.warn('[security] 内容命中可疑词', { scene, preview: content.slice(0, 40) })
      return { ok: true, reason: 'suspicious' }
    }
    return { ok: true, reason: 'pass' }
  } catch (err) {
    // fail-closed：审核服务异常时拒绝
    console.error('[security] 审核服务调用失败', err && err.message ? err.message : err)
    return { ok: false, reason: '审核服务暂时不可用，请稍后重试' }
  }
}

/**
 * 审核并返回可直接给用户看的错误信息
 *
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
async function checkTextOrFail(text, options = {}) {
  const result = await checkText(text, options)
  if (result.ok) return { ok: true, message: '' }
  return { ok: false, message: result.reason }
}

module.exports = {
  SCENES,
  checkText,
  checkTextOrFail,
}
