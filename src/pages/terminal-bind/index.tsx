import { useState, useCallback, useRef } from 'react'
import Taro, { useDidShow, useLoad } from '@tarojs/taro'
import { View, Text, Button } from '@tarojs/components'
import { callCloud, handleCloudError } from '../../utils/cloud'
import { extractScene, consumePendingScene, savePendingScene, markSceneBound } from '../../utils/terminal-scene'
import { useFontScaleClass } from '../../utils/font-scale'
import './index.scss'

/** 绑定结果（patient.bindTerminalByScan 返回） */
interface BindResult {
  created: boolean
  terminalId: string
  terminalName: string
  orgId: string | null
  orgName: string
  province: string
  city: string
  message: string
}

type Status = 'idle' | 'binding' | 'success' | 'error'

export default function TerminalBindPage() {
  const fontScaleClass = useFontScaleClass()
  const [status, setStatus] = useState<Status>('idle')
  const [result, setResult] = useState<BindResult | null>(null)
  const [errorMsg, setErrorMsg] = useState('')
  /** 是否已发起过绑定（防止 useLoad / useDidShow 重复调用） */
  const startedRef = useRef(false)

  /** 调云函数绑定终端 */
  const bind = useCallback(async (scene: string) => {
    if (startedRef.current) return
    startedRef.current = true

    if (!scene) {
      setStatus('error')
      setErrorMsg('二维码无效，请重新扫描')
      return
    }

    setStatus('binding')
    try {
      const res = (await callCloud('patient', {
        action: 'bindTerminalByScan',
        payload: { scene },
      })) as {
        ok: boolean
        message?: string
        data?: BindResult
      }

      if (!res || !res.ok) {
        setStatus('error')
        setErrorMsg(res?.message || '绑定失败，请重新扫描')
        return
      }

      // 绑定成功即标记，防止 app onShow 重放 query.scene 把用户弹回本页
      markSceneBound(scene)
      setResult(res.data || null)
      setStatus('success')
    } catch (err) {
      setStatus('error')
      setErrorMsg('绑定失败，请检查网络后重试')
      handleCloudError(err, '绑定失败')
    }
  }, [])

  /**
   * 微信行为：小程序码指定了 page 时，scene 传到这个页面的 onLoad（options.scene 顶层）；
   * 未指定 page 时，scene 落在 app 的 onLaunch/onShow（已写进 storage）。
   * 两处都读，取到即绑定。
   */
  useLoad((options: Record<string, unknown>) => {
    const scene = extractScene(options)
    if (scene) savePendingScene(scene)
    const pending = consumePendingScene()
    // URL 里带的 scene 优先（首页 redirectTo 过来时 storage 已被消费）
    bind(scene || pending)
  })

  // 冷启动直接进本页时（app 级 onLaunch 已存 scene），useLoad 也能取到；
  // 这里兜底处理「首页跳转过来但 useLoad 没拿到 query」的场景。
  useDidShow(() => {
    if (startedRef.current) return
    const pending = consumePendingScene()
    if (pending) {
      bind(pending)
    } else {
      startedRef.current = true
      setStatus('error')
      setErrorMsg('二维码无效，请重新扫描')
    }
  })

  const goHome = () => Taro.switchTab({ url: '/pages/index/index' })

  const regionText = result
    ? [result.province, result.city].filter(Boolean).join(' ') || '—'
    : '—'

  return (
    <View className={`page tbind ${fontScaleClass}`}>
      <View className='page-header'>
        <Text className='page-header-title'>绑定药店</Text>
      </View>

      {status === 'binding' && (
        <View className='card tbind-card'>
          <View className='tbind-loading'>
            <Text className='tbind-loading-icon'>⏳</Text>
            <Text className='tbind-loading-text'>正在绑定…</Text>
          </View>
        </View>
      )}

      {status === 'success' && result && (
        <View className='card tbind-card tbind-card--success'>
          <View className='tbind-badge'>
            <Text className='tbind-badge-icon'>✓</Text>
          </View>
          <Text className='tbind-title'>{result.message || '绑定成功'}</Text>
          <Text className='tbind-terminal'>{result.terminalName || '该网点'}</Text>
          {result.orgName && <Text className='tbind-org'>{result.orgName}</Text>}
          <Text className='tbind-region'>{regionText}</Text>
          {!result.created && (
            <Text className='tbind-hint'>您此前已绑定该网点，重复扫码不会重复绑定</Text>
          )}
          <View className='tbind-tip'>
            <Text className='tbind-tip-text'>
              绑定后可在「专业咨询」里找到该药店，发起用药与护理咨询。
            </Text>
          </View>
        </View>
      )}

      {status === 'error' && (
        <View className='card tbind-card'>
          <View className='tbind-badge tbind-badge--danger'>
            <Text className='tbind-badge-icon'>!</Text>
          </View>
          <Text className='tbind-title'>绑定失败</Text>
          <Text className='tbind-error'>{errorMsg}</Text>
          <Text className='tbind-hint'>请扫描药店收银台 / 货架上贴出的小程序码</Text>
        </View>
      )}

      <View className='action-bar'>
        <Button className='btn btn-primary btn-block' onClick={goHome}>
          返回首页
        </Button>
      </View>
    </View>
  )
}
