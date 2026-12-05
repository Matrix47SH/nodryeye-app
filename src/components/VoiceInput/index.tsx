import { useState, useRef } from 'react'
import { View, Text } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { callCloud, handleCloudError } from '../../utils/cloud'
import { POINTS } from '../../utils/constants'
import './index.scss'

/**
 * 语音记录转文字（需求 8）
 *
 * 流程：扣积分 → 录音（插件边录边识）→ 转写结果交给上层填入文本框（可编辑）
 * 转写失败原路退还积分。
 *
 * 识别依赖「微信同声传译」插件（WechatSI）。插件未添加或不可用时降级为提示，
 * 不影响其余打卡流程。
 *
 * 为什么用「同声传译」而不是别的方式：
 *   它是微信官方唯一开放的「小程序内实时语音识别」插件 ——
 *   拿不到 AppSecret 就调不了云端 getwxacodeunlimit / ASR 那类需要凭据的接口，
 *   而插件是纯前端调用、额度由微信给（语音输入 250 条/分钟、3 万条/天）。
 *   插件名里的「同声传译」是它的产品名（语音输入 + 文本翻译 + 语音合成三合一），
 *   我们只用它的「语音输入」能力。
 */

interface Props {
  /** 转写完成，把识别文本交给上层 */
  onText: (text: string) => void
}

type Status = 'idle' | 'arming' | 'recording' | 'busy' | 'unsupported'

/** 取同声传译插件；未配置返回 null */
function getSIPlugin(): any {
  try {
    // @ts-ignore requirePlugin 仅在配置了 plugins 后存在
    if (typeof Taro.requirePlugin !== 'function') return null
    // @ts-ignore
    return Taro.requirePlugin('WechatSI')
  } catch {
    return null
  }
}

export default function VoiceInput({ onText }: Props) {
  const [status, setStatus] = useState<Status>('idle')
  const [hint, setHint] = useState('')
  /** 插件的识别管理器（自己负责录音，stop() 结束） */
  const managerRef = useRef<any>(null)
  const refIdRef = useRef<string>('')

  const isBusy = status === 'arming' || status === 'recording' || status === 'busy'

  /** 扣积分，返回 refId；积分不足抛错 */
  async function consumePoint(): Promise<string> {
    const refId = `voice_${Date.now()}`
    const res: any = await callCloud('patient', {
      action: 'consumeVoicePoints',
      payload: { refId },
    })
    if (!res || !res.ok) {
      const err: any = new Error(res?.message || '语音记录暂时不可用')
      err.code = res?.code
      throw err
    }
    return refId
  }

  /** 转写失败退还积分 */
  async function refundPoint(refId: string) {
    try {
      await callCloud('patient', { action: 'refundVoicePoints', payload: { refId } })
    } catch {
      // 退还失败不阻断用户，后台流水可对账
    }
  }

  async function start() {
    const plugin = getSIPlugin()
    if (!plugin) {
      setStatus('unsupported')
      setHint('语音功能需先在小程序后台添加「微信同声传译」插件')
      return
    }

    setStatus('arming')
    setHint('正在准备录音…')

    // 1. 先扣积分（不足则不开始录音）
    try {
      refIdRef.current = await consumePoint()
    } catch (err: any) {
      setStatus('idle')
      setHint('')
      if (err?.code === 'INSUFFICIENT_POINTS') {
        Taro.showToast({ title: '积分不足，每日打卡可积累', icon: 'none', duration: 2500 })
      } else {
        handleCloudError(err, '语音记录暂时不可用')
      }
      return
    }

    // 2. 开始录音 + 实时识别
    //    插件的识别管理器自己负责录音（不接受外部音频文件），
    //    识别结果在 onStop 的 result 字段。
    try {
      await transcribe(plugin)
    } catch {
      // transcribe 内部已处理退积分与状态复位
    }
  }

  /**
   * 识别转写
   *
   * 插件用法（以微信官方文档为准）：
   *   - `getRecordRecognitionManager()` 拿到的管理器**自己负责录音**，
   *     不接受外部传入的音频文件 —— start() 只吃 { duration, lang }。
   *   - 识别结果在 `onStop` 回调的 `result` 字段（完整文本），
   *     `tempFilePath` 是录音文件地址。
   *   - 没有 onRecognize 事件。
   *
   * 所以这里不用 wx.getRecorderManager 单独录音再转写，
   * 而是直接让插件边录边识 —— 录完由用户点「结束录音」触发 onStop。
   */
  async function transcribe(plugin: any) {
    setStatus('busy')
    setHint('正在准备识别…')

    try {
      const manager = plugin.getRecordRecognitionManager ? plugin.getRecordRecognitionManager() : null
      if (!manager) throw new Error('插件不支持语音识别')
      managerRef.current = manager

      const text: string = await new Promise((resolve, reject) => {
        manager.onStart = () => {
          setStatus('recording')
          setHint('正在录音…点击按钮结束')
        }
        manager.onStop = (res: any) => {
          if (res && res.result) resolve(String(res.result))
          else reject(new Error('未识别到内容'))
        }
        manager.onError = (err: any) => reject(err || new Error('识别失败'))
        manager.start({ duration: 60000, lang: 'zh_CN' })
      })

      const clean = String(text || '').trim()
      if (!clean) throw new Error('未识别到内容')

      onText(clean)
      setStatus('idle')
      setHint('')
      Taro.showToast({ title: '已转成文字', icon: 'success' })
    } catch {
      await refundPoint(refIdRef.current)
      setStatus('idle')
      setHint('')
      Taro.showToast({ title: '识别失败，积分已退还', icon: 'none', duration: 2500 })
    }
  }

  function toggle() {
    if (isBusy) {
      if (status === 'recording' && managerRef.current) {
        // 插件的识别管理器自己录，结束时调 stop() 触发 onStop 拿识别结果
        managerRef.current.stop()
      }
      return
    }
    start()
  }

  return (
    <View className='vi'>
      <View
        className={`vi-btn vi-btn--${status}`}
        onClick={toggle}
      >
        <View className={`vi-icon ${status === 'recording' ? 'vi-icon--recording' : ''}`}>
          <View className='vi-icon-dot' />
        </View>
        <Text className='vi-text'>
          {status === 'recording' ? '结束录音' : status === 'busy' ? '转写中…' : '语音记录'}
        </Text>
      </View>
      <Text className='vi-cost'>每次 {POINTS.VOICE} 积分</Text>
      {hint ? <Text className={`vi-hint ${status === 'unsupported' ? 'vi-hint--warn' : ''}`}>{hint}</Text> : null}
    </View>
  )
}
