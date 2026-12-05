import { PropsWithChildren } from 'react'
import Taro from '@tarojs/taro'
import './app.scss'
import { extractScene, savePendingScene } from './utils/terminal-scene'

/**
 * 记录小程序码 scene（终端扫码绑定）
 *
 * 微信行为：扫小程序码进来时 scene 落在 options.query.scene；
 * 若小程序码指定了页面路径，scene 还会传给该页面的 onLoad（绑定页自己也会读一次）。
 * 这里 app 级先存一份，保证「进小程序 → 首页」这条链路不丢 scene。
 */
function captureScene(options?: { query?: Record<string, unknown> } | null) {
  const scene = extractScene(options)
  if (scene) savePendingScene(scene)
}

function App({ children }: PropsWithChildren) {
  Taro.useLaunch((options) => {
    captureScene(options)
  })

  Taro.useDidShow((options) => {
    captureScene(options)
  })

  return children
}

export default App
