/**
 * 共享层：终端扫码绑定（小程序码 scene 协议）
 *
 * 需求 2 / 3 的绑定链路：
 *   终端在 mp 后台生成小程序码（scene = tb_<qr_token>）打印贴在店，
 *   患者微信扫一扫进入小程序 → 云函数校验 scene → 自动把患者挂到该终端名下。
 *
 * 为什么 scene 由 mp 后台图形化生成（而不是云调用 getwxacodeunlimit）：
 *   云调用需要小程序 AppSecret，当前密钥只有 TOKEN_SECRET / OPS_KEY，拿不到 AppSecret。
 *   因此云端只负责「生成 / 轮换 qr_token + 校验 scene + 绑定」。
 *
 * 协议（两端必须一致，改一处就要改两处）：
 *   scene      = 'tb_' + qr_token
 *   qr_token   = 12 位 base62 随机串（大小写字母 + 数字）
 *   落地页     = pages/terminal-bind/index（小程序 app.config.ts 里注册）
 */

const crypto = require('crypto')

/** scene 前缀 */
const SCENE_PREFIX = 'tb_'

/** qr_token 长度 */
const QR_TOKEN_LENGTH = 12

/** base62 字符表 */
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

/** scene 格式校验：tb_ + 12 位 base62 */
const SCENE_PATTERN = /^tb_[A-Za-z0-9]{12}$/

/** 小程序码落地页（mp 后台「页面路径」填这个） */
const BIND_PAGE = 'pages/terminal-bind/index'

/**
 * 生成 12 位 base62 随机串
 *
 * 用 crypto.randomBytes + 拒绝采样（丢弃 >= 248 的字节），
 * 避免直接取模造成的分布偏斜。
 */
function generateQrToken(length = QR_TOKEN_LENGTH) {
  const out = []
  let guard = 0
  while (out.length < length && guard < length * 20) {
    guard += 1
    const bytes = crypto.randomBytes(length)
    for (let i = 0; i < bytes.length && out.length < length; i++) {
      const byte = bytes[i]
      if (byte >= 248) continue
      out.push(BASE62[byte % BASE62.length])
    }
  }
  return out.join('')
}

/** qr_token → scene */
function buildScene(qrToken) {
  return `${SCENE_PREFIX}${qrToken}`
}

/** scene 格式是否合法 */
function isValidScene(scene) {
  return SCENE_PATTERN.test(String(scene || ''))
}

/** scene → qr_token（不合法返回空串） */
function parseScene(scene) {
  const str = String(scene || '').trim()
  if (!isValidScene(str)) return ''
  return str.slice(SCENE_PREFIX.length)
}

/**
 * 取一个未被其他终端占用的 qr_token
 *
 * @param {object} db 云数据库实例
 * @returns {Promise<string>}
 */
async function pickUniqueQrToken(db) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const token = generateQrToken()
    const res = await db
      .collection('terminal')
      .where({ qr_token: token })
      .limit(1)
      .get()
      .catch(() => ({ data: [] }))
    if (!res.data || res.data.length === 0) return token
  }
  // 兜底：极小概率连续碰撞，直接再取一个（调用方仍会做一次存在性校验）
  return generateQrToken()
}

/**
 * mp 后台出码指引（终端/连锁总部照着做就能贴码）
 *
 * @param {string} scene
 * @returns {string[]}
 */
function buildQrGuide(scene) {
  return [
    '登录微信公众平台（mp.weixin.qq.com），进入「不干眼星球」小程序后台。',
    '左侧「工具」→「小程序码」，码类型选「小程序码」（不限数量）。',
    `页面路径填：${BIND_PAGE}`,
    `场景值（scene）填：${scene}`,
    '生成后下载二维码图片，打印后贴在本店收银台 / 药架等患者可见位置。',
    '患者用微信「扫一扫」即可直接进入小程序并自动绑定到本终端，无需输入任何码。',
  ]
}

module.exports = {
  SCENE_PREFIX,
  QR_TOKEN_LENGTH,
  BASE62,
  SCENE_PATTERN,
  BIND_PAGE,
  generateQrToken,
  buildScene,
  isValidScene,
  parseScene,
  pickUniqueQrToken,
  buildQrGuide,
}
