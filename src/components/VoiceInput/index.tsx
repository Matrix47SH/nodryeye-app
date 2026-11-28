import { useState, useRef } from 'react'
import { View, Text } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { callCloud, handleCloudError } from '../../utils/cloud'
import { POINTS } from '../../utils/constants'
import './index.scss'

/**
 * 语音记录转文字（需求 8）
 *
 * 流程：扣积分 → 录音 → 识别转写 → 结果交给上层填入文本框（可编辑）
 * 转写失败原路退还积分。
 *
 * 识别依赖「微信同声传译」插件。插件未添加或不可用时降级为提示，
 * 不影响其余打卡流程。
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
  const recorderRef = useRef<any>(null)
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

    // 2. 开始录音
    try {
      const recorder = Taro.getRecorderManager()
      recorderRef.current = recorder

      recorder.onStop(async (res: any) => {
        await transcribe(plugin, res && res.tempFilePath)
      })
      recorder.onError(() => {
        setStatus('idle')
        setHint('')
        refundPoint(refIdRef.current)
        Taro.showToast({ title: '录音失败，请重试', icon: 'none' })
      })

      recorder.start({ duration: 60000, sampleRate: 16000, numberOfChannels: 1, encodeBitRate: 48000 })
      setStatus('recording')
      setHint('正在录音…点击按钮结束')
    } catch {
      setStatus('idle')
      setHint('')
      refundPoint(refIdRef.current)
      Taro.showToast({ title: '无法启动录音，请检查麦克风权限', icon: 'none' })
    }
  }

  /** 识别转写 */
  async function transcribe(plugin: any, tempFilePath: string) {
    setStatus('busy')
    setHint('正在转成文字…')

    if (!tempFilePath) {
      await refundPoint(refIdRef.current)
      setStatus('idle')
      setHint('')
      return
    }

    try {
      // 微信同声传译：识别管理器（API 以插件文档为准，不可用时走降级）
      const manager = plugin.getRecordRecognitionManager ? plugin.getRecordRecognitionManager() : null
      if (!manager) throw new Error('插件不支持语音识别')

      const text: string = await new Promise((resolve, reject) => {
        manager.onRecognize = (res: any) => {
          if (res && res.result) resolve(String(res.result))
        }
        manager.onStop = (res: any) => {
          if (res && res.result) resolve(String(res.result))
          else reject(new Error('未识别到内容'))
        }
        manager.onError = (err: any) => reject(err || new Error('识别失败'))
        manager.start({ lang: 'zh_CN', filePath: tempFilePath })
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
      if (status === 'recording' && recorderRef.current) {
        recorderRef.current.stop()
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
