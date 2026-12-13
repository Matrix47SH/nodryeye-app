/**
 * 共享层：内部调用鉴权（定时任务 / 内部服务间调用）
 *
 * 背景（2026-12-05 上线前检测发现的真实越权面）：
 *   `agent` / `settleDayStatus` / `generateWeekly` 三个云函数没有鉴权，
 *   小程序端任意用户可以 callFunction 直接调用：
 *     - settleDayStatus / generateWeekly：可任意触发全库结算与周报生成
 *     - agent.handlePatientMessage：可伪造他人 threadId + patientOpenid 触发自动回复
 *
 * 为什么不能直接用 resolveActor：
 *   定时触发器调用没有用户上下文（OPENID 为空），也没有员工 token，
 *   用 resolveActor 会让定时任务直接失效。所以内部调用走独立的密钥通道。
 *
 * 判定口径（三条路径）：
 *   A. 定时触发器 → SOURCE 为空 + event.Type === 'Timer' → 放行（免密钥，见下）
 *   B. 内部密钥通道 → event.internalKey 匹配（常量时间比较）
 *   C. 来源白名单 → SOURCE 在受信集合内
 *   B 与 C 必须同时满足；A 单独满足即可。
 *
 * ⚠️ **SOURCE 可能是逗号组合值，不是单个枚举值**：
 *   实测（2026-12-05）开发者工具里 patient → agent 的 SOURCE 是
 *   `'wx_devtools,scf'`（逗号分隔，顺序不固定）。
 *   只做 `Set.has(SOURCE)` 全等比较会漏掉所有组合值 →
 *   Agent 被父函数调用时自我拒绝，且上层 catch 吞掉错误，
 *   症状是「Agent 静默不回复且 needs_human 没置上」。
 *   所以必须拆成逗号分隔的 token 逐个判断。
 *
 *   已观测到的取值：
 *     ',scf'            —— tcb CLI invoke（无客户端上下文 + 云调用跳转）
 *     'wx_devtools,scf' —— 开发者工具客户端 → patient → agent
 *     'wx_devtools'     —— 开发者工具客户端直调
 *     'wx_client,scf'   —— 真实小程序用户 → patient → agent（生产路径，推断）
 *
 *   小程序端（'wx_client'）与 HTTP（'wx_http'）拿不到 INTERNAL_KEY，
 *   自然被挡住 —— 密钥只存在云端 secret.json 里。
 *
 * ⚠️ **定时触发器的 SOURCE 不是 'wx_trigger'，是空字符串**（2026-12-13 真机实测）：
 *   微信官方文档说触发器可以用 `getWXContext().SOURCE === 'wx_trigger'` 判断，
 *   但微信云开发（不是腾讯云 CloudBase）的触发器实测 **SOURCE 为空**。
 *   按文档写会静默失效 —— 触发器每晚跑但每次都被 403 拦下，
 *   而排查时日志里只有「来源不在白名单（SOURCE=空）」，看不出真正原因。
 *   实测对照见 TRIGGER_SOURCE 常量的注释。
 *
 * 参考：https://developers.weixin.qq.com/miniprogram/dev/wxcloudservice/wxcloud/guide/functions/triggers.html
 */

const crypto = require('crypto')
const { getSecret } = require('./secrets')

/**
 * 单值受信来源（SOURCE 恰好是这个值时放行）
 *
 * 只包含「不含客户端标记」的三种 —— 它们各自都代表一次纯服务端发起。
 */
const TRUSTED_SOURCES = new Set(['wx_trigger', 'wx_devtools'])

/**
 * 定时触发器来源
 *
 * 定时触发器调用时 **拿不到 internalKey**（event 由微信平台生成，
 * 只有 Type / TriggerName / Time 这些平台字段，没有自定义 payload 通道），
 * 所以触发器路径必须免密钥放行，否则每晚定时任务都会 403。
 *
 * ⚠️ 实测（2026-12-13，真机触发器跑通后实测）：
 *   定时触发器调用时 `getWXContext().SOURCE` 是 **空字符串**，不是文档说的
 *   'wx_trigger'。微信云开发与腾讯云 CloudBase 的触发器行为不同。
 *   实测对照：
 *     定时触发器        → SOURCE=空   event keys = Message,Time,TriggerName,Type
 *     小程序客户端调用   → SOURCE=wx_devtools（生产是 wx_client）
 *     tcb fn invoke    → SOURCE=空
 *   所以判据是「SOURCE 为空」，而不是 'wx_trigger'。
 *
 * 为什么免密钥仍然安全：
 *   1. SOURCE 由微信平台在云函数执行时注入，**小程序端无法伪造** ——
 *      客户端伪造 event.tcbContext / event.SOURCE 只会变成普通 event 字段，
 *      平台注入的 getWXContext() 不受影响（实测已验证）。
 *      客户端路径的 SOURCE 恒为 wx_client / wx_devtools，不会是空。
 *   2. event.Type === 'Timer' 单独用**不安全**（callFunction 的 data 直接映射
 *      成 event，客户端传 {Type:'Timer'} 就能骗过），必须与 SOURCE 为空叠加。
 *
 *   3. tcb fn invoke（CLI 手动调用）同样是 SOURCE 为空 —— 它需要密钥才能过，
 *      不会因为这条豁免而放松（豁免只在 event.Type === 'Timer' 时生效）。
 */
const TRIGGER_SOURCE = ''
const TRIGGER_EVENT_TYPE = 'Timer'

/**
 * 云调用来源标记
 *
 * 'scf' 表示「这次调用经过了一次云函数跳转」。
 * 它是本次判定里最关键的一个 token ——
 * 见 isTrustedSource 的说明。
 */
const SCF_TOKEN = 'scf'

/**
 * 判断 SOURCE 是否命中白名单
 *
 * SOURCE 可能是单个值（'wx_devtools'），也可能是逗号组合值（'wx_devtools,scf'）。
 *
 * 规则（两条满足其一）：
 *   1. 含 'scf' token → 放行。
 *      理由：'scf' 意味着这次调用是被云函数转发过来的，
 *      也就是说 internalKey 只能由服务端代码附加（客户端拿不到这个密钥，
 *      也无法伪造 SOURCE —— 它由微信平台赋值）。
 *      因此 'wx_client,scf'（真实用户走 patient → agent）必须放行，
 *      否则生产环境 Agent 全程不工作。
 *
 *   2. SOURCE 是单个受信值（'wx_trigger' 定时器 / 'wx_devtools' 调试）→ 放行。
 *
 *   其余一律拒绝：'wx_client' / 'wx_http' 等「客户端直达」来源，
 *   以及 'wx_client,wx_http' 这种不含 scf 的多标记组合。
 *
 * @param {string} source
 * @returns {boolean}
 */
function isTrustedSource(source) {
  const tokens = String(source || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (tokens.length === 0) return false

  // 规则 1：经由云函数跳转
  if (tokens.includes(SCF_TOKEN)) return true

  // 规则 2：纯服务端单值
  return tokens.length === 1 && TRUSTED_SOURCES.has(tokens[0])
}

/** 定时时间比较（避免时序侧信道） */
function safeEqual(a, b) {
  const bufA = Buffer.from(String(a))
  const bufB = Buffer.from(String(b))
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

/**
 * 取调用来源
 *
 * SOURCE 取不到时返回空串（fail closed —— 拿不到来源就当不可信）。
 *
 * @returns {string}
 */
function getSource() {
  try {
    const cloud = require('wx-server-sdk')
    const ctx = cloud.getWXContext()
    return String((ctx && ctx.SOURCE) || '')
  } catch {
    return ''
  }
}

/**
 * 是否是定时触发器调用
 *
 * 判定：SOURCE 为空（平台在触发器路径下不注入来源）+ event.Type === 'Timer'。
 * 两个条件缺一不可 ——
 *   - 只看 SOURCE 为空：tcb fn invoke 也是空，会被误判成触发器
 *     （invoke 是人工操作，豁免它等于放开一条人工通道）
 *   - 只看 event.Type：客户端可伪造（callFunction 的 data 直接映射成 event）
 *
 * @param {object} event 云函数事件
 * @returns {boolean}
 */
function isTriggerCall(event) {
  if (getSource() !== TRIGGER_SOURCE) return false
  return String((event && event.Type) || '') === TRIGGER_EVENT_TYPE
}

/**
 * 是否是可信的内部调用
 *
 * 判定顺序（先触发器、后密钥）：
 *   1. 定时触发器（SOURCE 空 + Type=Timer）→ 放行（平台不传 internalKey）
 *   2. 否则要求「internalKey 匹配 + 来源可信」
 *
 * @param {object} event 云函数事件
 * @returns {boolean}
 */
function isInternalCall(event) {
  // 定时触发器：SOURCE 由平台注入、无法伪造，且平台不传 internalKey
  if (isTriggerCall(event)) return true

  const expected = getSecret('INTERNAL_KEY')
  // 未配置 INTERNAL_KEY → 内部调用通道关闭（fail closed）
  if (!expected) return false

  const provided = String((event && event.internalKey) || '')
  if (!provided) return false
  if (!safeEqual(provided, expected)) return false

  return isTrustedSource(getSource())
}

/**
 * 内部调用鉴权（不通过则抛 403）
 *
 * @param {object} event 云函数事件
 * @param {string} label 报错时展示的功能名
 */
function requireInternalCall(event, label) {
  if (isInternalCall(event)) return true
  // 拒绝原因带进错误信息 —— 否则「密钥不匹配」和「来源不在白名单」，
  // 以及「secret.json 没随包上传」三种情况在日志里长得一模一样，只能靠猜。
  const expected = getSecret('INTERNAL_KEY')
  const provided = String((event && event.internalKey) || '')
  const reason = !expected
    ? 'INTERNAL_KEY 未配置'
    : !provided
      ? '缺少 internalKey'
      : !safeEqual(provided, expected)
        ? 'internalKey 不匹配'
        : `来源不在白名单（SOURCE=${getSource() || '空'}）`

  const err = new Error(`${label || '该操作'}仅限内部调用：${reason}`)
  err.statusCode = 403
  throw err
}

module.exports = {
  TRUSTED_SOURCES,
  TRIGGER_SOURCE,
  TRIGGER_EVENT_TYPE,
  getSource,
  isTrustedSource,
  isTriggerCall,
  isInternalCall,
  requireInternalCall,
}
