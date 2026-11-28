import Taro from '@tarojs/taro'
import { CLOUD_ENV_ID } from '../../utils/constants'

/** 医生登录态存储键 */
const TOKEN_KEY = 'dryeye_staff_token'
const PROFILE_KEY = 'dryeye_staff_profile'

/** 医生资料 */
export interface StaffProfile {
  id: string
  name: string
  title: string
  hospital: string
  phone: string
  role: string
  orgId: string | null
  /** 是否已绑定收款账户 */
  openidBound?: boolean
}

let cloudInitialized = false

function initCloud() {
  if (cloudInitialized) return
  if (!Taro.cloud) return
  Taro.cloud.init({ env: CLOUD_ENV_ID, traceUser: true })
  cloudInitialized = true
}

/** 读取 token */
export function getToken(): string {
  try {
    return (Taro.getStorageSync(TOKEN_KEY) as string) || ''
  } catch {
    return ''
  }
}

/** 读取医生资料 */
export function getProfile(): StaffProfile | null {
  try {
    const raw = Taro.getStorageSync(PROFILE_KEY)
    return raw ? (JSON.parse(raw) as StaffProfile) : null
  } catch {
    return null
  }
}

/** 保存登录态 */
export function saveSession(token: string, profile: StaffProfile) {
  Taro.setStorageSync(TOKEN_KEY, token)
  Taro.setStorageSync(PROFILE_KEY, JSON.stringify(profile))
}

/** 清除登录态 */
export function clearSession() {
  try {
    Taro.removeStorageSync(TOKEN_KEY)
    Taro.removeStorageSync(PROFILE_KEY)
  } catch {}
}

/** 是否已登录 */
export function isLoggedIn(): boolean {
  return !!getToken()
}

/**
 * 调用医生端云函数
 *
 * 自动带上 Bearer token；401 时清除登录态并跳登录页。
 */
export async function callDoctor(
  action: string,
  payload: Record<string, any> = {},
): Promise<{ ok: boolean; message?: string; data?: any }> {
  initCloud()

  const token = getToken()
  try {
    const res = await Taro.cloud.callFunction({
      name: 'doctor',
      data: { action, payload, token },
    })
    const result = res.result as {
      ok: boolean
      message?: string
      data?: any
      statusCode?: number
    }

    if (result && result.statusCode === 401) {
      clearSession()
      Taro.redirectTo({ url: '/packageDoctor/pages/login/index' })
    }

    return result
  } catch (err: any) {
    const msg = err?.errMsg || String(err)
    if (/401|unauthorized|not found/i.test(msg)) {
      clearSession()
      Taro.redirectTo({ url: '/packageDoctor/pages/login/index' })
    }
    return { ok: false, message: msg }
  }
}
