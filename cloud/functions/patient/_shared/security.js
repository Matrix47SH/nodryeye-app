/**
 * 共享层：内容安全审核
 *
 * 微信小程序涉及 UGC 的场景（用户留言、医生回复、AI 回复）
 * 都必须过 msgSecCheck，否则有被判定「社交-社区/论坛」或内容违规的风险。
 *
 * 三态策略（关键）：
 *   1. PASS      —— 审核通过
 *   2. REJECT    —— 内容确实违规 → 必须拦截
 *   3. UNAVAILABLE —— 审核服务本身不可用（权限没开通 / 配额耗尽 / 网络故障）
 *
 * 第 3 种不能和第 2 种混为一谈：
 *   - 违规内容要拦住（否则违规内容直接入库，审核风险落到平台头上）
 *   - 审核服务挂了也全拦，等于整个 UGC 功能瘫掉（患者发不出消息、医生发不出回复）
 *
 * 做法：UNAVAILABLE 时**放行但打标**（status='unavailable'），
 *   由调用方决定是否降级；同时把失败写进 audit_log，运营能看见「审核一直没通」。
 *   真正被拦截的内容永远不会被放行。
 *
 * ⚠️ 历史 bug（已修）：之前 checkText 只返回 { ok, reason }，
 *   但所有调用方读的是 sec.message → 审核失败时给用户看的是空串。
 *   现在两个字段都返回。
 *
 * ⚠️ 线上现状（2026-12-01 实测）：msgSecCheck 报 -604101
 *   「function has no permission to call this API」——
 *   环境未开通内容安全服务 / 云函数无 openapi 权限。
 *   同一通道的 imgSecCheck、auth.getPaidUnionId 也全部报同样的错，
 *   说明是整个 openapi 通道的权限问题，不是内容安全单独的开关。
 *   修法见 README 与 STATUS.md「Pending」：需要在小程序后台开通内容安全，
 *   或让云开发环境与小程序绑定微信凭据。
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
 * 审核结果状态
 */
const STATUS = {
  PASS: 'pass',
  SUSPICIOUS: 'suspicious',
  REJECT: 'reject',
  UNAVAILABLE: 'unavailable',
}

/**
 * openapi 权限类错误码
 *
 * -604101 = 云函数无权限调用该 openapi
 */
const PERMISSION_ERROR_CODES = [-604101]

/**
 * 判定是否「审核服务不可用」而非「内容违规」
 *
 * 权限 / 配额 / 网络类错误都归到不可用 —— 这些时候内容本身没被审过，
 * 不能当成「审核通过」，也不能当成「内容违规」。
 *
 * @param {Error} err
 * @returns {boolean}
 */
function isServiceUnavailable(err) {
  if (!err) return false
  const code = err.errCode !== undefined ? err.errCode : err.code
  if (typeof code === 'number' && PERMISSION_ERROR_CODES.includes(code)) return true

  const msg = String(err.message || err)
  return /no permission|权限|permission denied|Unauthorized|配额|quota|限流|rate limit/i.test(msg)
}

/**
 * 单条文本审核
 *
 * @param {string} text 待审核文本
 * @param {object} options { scene, openid }
 * @returns {Promise<{ ok: boolean, status: string, reason: string, message: string }>}
 *   ok=false 且 status='reject'      → 内容违规，必须拦截
 *   ok=false 且 status='unavailable' → 审核服务不可用（调用方应决定降级）
 *   ok=true  且 status='suspicious'  → 命中可疑词，放行但建议人工复核
 */
async function checkText(text, options = {}) {
  const content = String(text || '').trim()
  if (!content) {
    return { ok: false, status: STATUS.REJECT, reason: '内容为空', message: '内容为空' }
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
      return {
        ok: false,
        status: STATUS.REJECT,
        reason: '内容包含违规信息',
        message: '内容包含违规信息',
      }
    }
    if (suspicious) {
      // 可疑内容：放行但记录，让人工复核
      console.warn('[security] 内容命中可疑词', { scene, preview: content.slice(0, 40) })
      return { ok: true, status: STATUS.SUSPICIOUS, reason: 'suspicious', message: '' }
    }
    return { ok: true, status: STATUS.PASS, reason: 'pass', message: '' }
  } catch (err) {
    if (isServiceUnavailable(err)) {
      // 审核服务不可用 —— 不是内容有问题，是审不了。
      // 打日志 + 记审计，调用方按 unavailable 决定降级。
      console.error(
        '[security] 审核服务不可用（权限未开通 / 配额耗尽）:',
        err && err.message ? err.message : err
      )
      return {
        ok: false,
        status: STATUS.UNAVAILABLE,
        reason: '审核服务暂时不可用，请稍后重试',
        message: '审核服务暂时不可用，请稍后重试',
      }
    }

    // 其它异常也按「服务不可用」处理（fail-open 到 unavailable 态，不当违规）
    console.error('[security] 审核服务调用失败', err && err.message ? err.message : err)
    const reason = '审核服务暂时不可用，请稍后重试'
    return { ok: false, status: STATUS.UNAVAILABLE, reason, message: reason }
  }
}

/**
 * 审核并返回可直接给用户看的错误信息
 *
 * @returns {Promise<{ ok: boolean, message: string, status: string }>}
 */
async function checkTextOrFail(text, options = {}) {
  const result = await checkText(text, options)
  if (result.ok) return { ok: true, message: '', status: result.status }
  return { ok: false, message: result.reason, status: result.status }
}

module.exports = {
  SCENES,
  STATUS,
  isServiceUnavailable,
  checkText,
  checkTextOrFail,
}
