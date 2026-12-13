/**
 * 隐私授权（微信官方隐私协议机制）
 *
 * 背景（2026-12-13）：
 *   微信要求「仅有在《用户隐私保护指引》中声明所处理的用户信息，
 *   才可以调用平台提供的对应接口或组件」。本项目用到的隐私接口有两个：
 *     - wx.chooseMedia      （选图上传检查报告 / 用药记录）
 *     - wx.authorize({scope:'scope.record'})（语音记录，转文字）
 *
 *   光在后台声明不够 —— 用户必须对隐私政策点过「同意」，
 *   微信才会放行接口调用。官方机制是：
 *     1. wx.getPrivacySetting() 查 needAuthorization
 *     2. 需要同意时展示自绘弹窗 + <button open-type="agreePrivacyAuthorization">
 *     3. 在 bindagreeprivacyauthorization 回调里再调隐私接口
 *
 * 为什么不用官方自带的隐私弹窗组件：
 *   官方弹窗样式固定、无法融入品牌视觉；本项目已有 onboarding 的隐私勾选，
 *   在那里同步一次微信侧的同意状态即可，用户体验更连贯。
 *
 * 参考：https://developers.weixin.qq.com/miniprogram/dev/framework/user-privacy/PrivacyAuthorize.html
 */

import Taro from '@tarojs/taro'

/** 隐私同意状态在微信侧的同步结果 */
export interface PrivacyStatus {
  /** 用户是否还需要对隐私政策点同意 */
  needAuthorization: boolean
  /** 后台配置的隐私指引名称（后台没配会是空串） */
  privacyContractName: string
}

/**
 * 查询微信侧记录的隐私同意状态
 *
 * 查不到时按「需要同意」处理（fail closed）——
 * 宁可多弹一次，也不要在用户没同意时调用隐私接口。
 */
export async function getPrivacyStatus(): Promise<PrivacyStatus> {
  try {
    const res = await Taro.getPrivacySetting()
    return {
      needAuthorization: !!res.needAuthorization,
      privacyContractName: res.privacyContractName || '',
    }
  } catch {
    // 老基础库没有这个接口 —— 返回「需要同意」，
    // 后续走用户手动勾选路径，不会卡死。
    return { needAuthorization: true, privacyContractName: '' }
  }
}

/**
 * 拉起微信官方的隐私协议页
 *
 * 用户点「同意」后，官方组件的回调里才会真正同步同意状态。
 */
export function openPrivacyContract(): void {
  try {
    Taro.openPrivacyContract({
      fail: () => {
        // 用户拒绝打开协议页 —— 不阻断主流程
      },
    })
  } catch {
    // 忽略：老基础库不支持
  }
}
