/**
 * 一次性脚本：首页接入消息铃铛
 *
 * 变更：
 *   1. 引入 useFontScaleClass 已有；新增消息未读 state
 *   2. 加载首页数据时并行拉取 listThreads 统计未读
 *   3. 头部右侧加铃铛 + 未读红点
 *   4. 点击跳转到会话列表
 */

const fs = require('fs')
const path = require('path')

const FILE = path.join(__dirname, '..', 'src', 'pages', 'index', 'index.tsx')
let src = fs.readFileSync(FILE, 'utf-8')

if (src.includes('idx-bell')) {
  console.log('skip：已接入铃铛')
  process.exit(0)
}

// 1. state
const STATE_ANCHOR = `  const [ready, setReady] = useState(false)`
const NEW_STATE = `${STATE_ANCHOR}
  const [unreadCount, setUnreadCount] = useState(0)`

src = src.replace(STATE_ANCHOR, NEW_STATE)

// 2. 加载未读数（挂到 loadHomeData 之后，成功时更新）
const LOAD_ANCHOR = `      setTodayDate(formatChineseDate(d.dates?.[d.dates.length - 1] || ''))
    } catch (err) {`
const LOAD_REPLACE = `      setTodayDate(formatChineseDate(d.dates?.[d.dates.length - 1] || ''))
    } catch (err) {`

src = src.replace(LOAD_ANCHOR, LOAD_REPLACE)

// 3. 独立拉取未读数（在 loadHomeData 函数之后插入）
const FUNC_ANCHOR = `  useEffect(() => {
    if (!checkOnboarding()) return
    setReady(true)
  }, [checkOnboarding])`

const NEW_FUNC = `  /** 拉取消息未读总数（不阻塞首页渲染） */
  const loadUnread = useCallback(async () => {
    try {
      const res = (await callCloud('patient', { action: 'listThreads' })) as {
        ok: boolean
        data?: { threads: { unread?: number }[] }
      }
      if (res?.ok && res.data?.threads) {
        const total = res.data.threads.reduce((sum, t) => sum + (t.unread || 0), 0)
        setUnreadCount(total)
      }
    } catch (err) {
      // 未读数拉取失败不影响主流程，静默处理
      console.error('拉取未读消息失败', err)
    }
  }, [])

  useEffect(() => {
    if (!checkOnboarding()) return
    setReady(true)
  }, [checkOnboarding])`

src = src.replace(FUNC_ANCHOR, NEW_FUNC)

// 4. useDidShow 里同时拉未读
const DIDSHOW_ANCHOR = `  useDidShow(() => {
    if (!checkOnboarding()) return
    loadHomeData()
  })`
const DIDSHOW_REPLACE = `  useDidShow(() => {
    if (!checkOnboarding()) return
    loadHomeData()
    loadUnread()
  })`

src = src.replace(DIDSHOW_ANCHOR, DIDSHOW_REPLACE)

// 5. 跳转方法
const GO_ANCHOR = `  const goQuickLog = () => Taro.navigateTo({ url: '/pages/quick-log/index' })`
const GO_REPLACE = `  const goMessages = () => Taro.navigateTo({ url: '/pages/message/index' })

  const goQuickLog = () => Taro.navigateTo({ url: '/pages/quick-log/index' })`

src = src.replace(GO_ANCHOR, GO_REPLACE)

// 6. 头部加铃铛
const HEAD_ANCHOR = `      {/* 顶部问候 */}
      <View className='idx-header'>
        <Text className='idx-eyebrow'>{todayDate}</Text>
        <Text className='idx-greeting'>
          {hasRecordToday ? '今日已完成打卡' : \`\${slotLabel}，关注你的眼睛\`}
        </Text>
      </View>`

const HEAD_REPLACE = `      {/* 顶部问候 */}
      <View className='idx-header'>
        <View className='idx-header-text'>
          <Text className='idx-eyebrow'>{todayDate}</Text>
          <Text className='idx-greeting'>
            {hasRecordToday ? '今日已完成打卡' : \`\${slotLabel}，关注你的眼睛\`}
          </Text>
        </View>
        <View className='idx-bell' onClick={goMessages}>
          <Text className='idx-bell-icon'>🔔</Text>
          {unreadCount > 0 && (
            <View className='idx-bell-badge'>
              <Text className='idx-bell-badge-text'>
                {unreadCount > 99 ? '99+' : unreadCount}
              </Text>
            </View>
          )}
        </View>
      </View>`

src = src.replace(HEAD_ANCHOR, HEAD_REPLACE)

fs.writeFileSync(FILE, src, 'utf-8')
console.log('ok：首页铃铛已接入')
