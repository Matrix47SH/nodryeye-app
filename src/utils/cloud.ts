import Taro from '@tarojs/taro'
import { CLOUD_ENV_ID } from './constants'

let initialized = false

/** 初始化云开发环境 */
export function initCloud() {
  if (initialized) return
  if (!Taro.cloud) {
    console.error('当前环境不支持云开发')
    return
  }
  Taro.cloud.init({
    env: CLOUD_ENV_ID,
    traceUser: true,
  })
  initialized = true
}

/** 获取数据库引用 */
export function getDB() {
  initCloud()
  return Taro.cloud.database()
}

/** 获取云函数调用结果 */
export async function callCloud(name: string, data?: Record<string, any>) {
  initCloud()
  const res = await Taro.cloud.callFunction({ name, data })
  return res.result
}

/** 通用错误处理 */
export function handleCloudError(err: any, fallbackMsg = '操作失败，请重试') {
  console.error('[Cloud Error]', err)
  Taro.showToast({
    title: err?.message || fallbackMsg,
    icon: 'none',
    duration: 2000,
  })
}