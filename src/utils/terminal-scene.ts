import Taro from '@tarojs/taro'

/**
 * 小程序码 scene 落地工具（终端扫码绑定）
 *
 * 链路：
 *   终端在 mp 后台生成小程序码（scene = tb_<qr_token>，页面 = pages/terminal-bind/index）
 *   → 患者微信扫一扫进小程序
 *   → scene 落在两处（微信行为）：
 *       1. app 级 onLaunch / onShow 的 options.query.scene（小程序码未指定 page 时）
 *       2. 指定了 page 时，scene 传给该页面的 onLoad（options.scene 顶层）
 *   → 两处都写进 storage，绑定页统一消费
 *
 * scene 协议与后端 cloud/functions/_shared/terminal-qrcode.js 保持一致。
 */

/** 待处理 scene 的 storage key（等绑定页来取） */
export const PENDING_SCENE_KEY = 'pending_terminal_scene'

/** 已绑定成功的 scene 记录（防止 app onShow 重放 query 导致反复跳转绑定页） */
const BOUND_KEY = 'bound_terminal_scenes'

/** 已绑定记录保留条数 */
const BOUND_LIMIT = 10

/** scene 格式校验：tb_ + 12 位 base62 */
const SCENE_PATTERN = /^tb_[A-Za-z0-9]{12}$/

/** 绑定页路径 */
export const TERMINAL_BIND_PAGE = '/pages/terminal-bind/index'

/**
 * 从启动参数里取 scene
 *
 * 兼容两种形状：
 *   - app 级 onLaunch / onShow：options.query.scene
 *     （app 级的 options.scene 是微信的场景值数字，不是本协议，不能直接取）
 *   - 页面级 onLoad：options.scene（小程序码指定 page 时，微信把 scene 放在顶层）
 */
export function extractScene(options?: Record<string, unknown> | null): string {
  if (!options) return ''

  const query = options.query as Record<string, unknown> | undefined
  const candidates = [query?.scene, options.scene]
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !raw) continue
    let decoded = raw.trim()
    try {
      decoded = decodeURIComponent(decoded).trim()
    } catch {
      /* 不是合法转义就用原值 */
    }
    if (decoded) return decoded
  }
  return ''
}

/** scene 是否是合法的终端绑定 scene */
export function isValidScene(scene: string): boolean {
  return SCENE_PATTERN.test(scene || '')
}

/** 读已绑定成功的 scene 列表 */
function readBound(): string[] {
  try {
    const raw = Taro.getStorageSync(BOUND_KEY)
    return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

/**
 * 记下「这个 scene 已经绑定成功」
 *
 * 用途：微信每次把小程序切回前台都会重放上一次的 query.scene，
 * 不做这个标记，患者绑定完回到首页后每次切后台再回来都会被弹回绑定页。
 */
export function markSceneBound(scene: string): void {
  if (!isValidScene(scene)) return
  try {
    const next = [scene, ...readBound().filter((x) => x !== scene)].slice(0, BOUND_LIMIT)
    Taro.setStorageSync(BOUND_KEY, next)
  } catch (err) {
    console.error('记录已绑定 scene 失败', err)
  }
}

/** scene 是否已经绑定成功过 */
export function isSceneBound(scene: string): boolean {
  return readBound().includes(scene)
}

/**
 * 记下待处理的 scene
 *
 * 只有合法格式、且此前没有绑定成功过的 scene 才写入。
 */
export function savePendingScene(scene: string): boolean {
  if (!isValidScene(scene)) return false
  if (isSceneBound(scene)) return false
  try {
    Taro.setStorageSync(PENDING_SCENE_KEY, scene)
    return true
  } catch (err) {
    console.error('保存扫码 scene 失败', err)
    return false
  }
}

/** 读取待处理的 scene（不消费） */
export function getPendingScene(): string {
  try {
    const scene = Taro.getStorageSync(PENDING_SCENE_KEY)
    return typeof scene === 'string' ? scene : ''
  } catch {
    return ''
  }
}

/** 读取并清除待处理的 scene（消费一次） */
export function consumePendingScene(): string {
  const scene = getPendingScene()
  if (scene) clearPendingScene()
  return scene
}

/** 清除待处理的 scene */
export function clearPendingScene(): void {
  try {
    Taro.removeStorageSync(PENDING_SCENE_KEY)
  } catch (err) {
    console.error('清除扫码 scene 失败', err)
  }
}
