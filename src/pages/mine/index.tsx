import { useState, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text, Picker } from '@tarojs/components'
import { callCloud, handleCloudError } from '../../utils/cloud'
import { openPrivacyContract } from '../../utils/privacy'
import { useSettings, getTodayPoints, getTotalPoints } from '../../store'
import { useFontScaleClass } from '../../utils/font-scale'
import { DEFAULT_REMINDER_TIME, DEFAULT_WAKE_TIME } from '../../utils/constants'
import './index.scss'

const SETTINGS_KEY = 'user_settings_cache'

/** 生成 HH:mm 选项数组（每 15 分钟） */
function buildTimeRange(): string[] {
  const list: string[] = []
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += 15) {
      list.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`)
    }
  }
  return list
}

const TIME_OPTIONS = buildTimeRange()

/** 报告项（medical_report 集合） */
interface ReportItem {
  _id: string
  file_id: string
  name: string
  type: string
  created_at: number
}

/** 门店上报项（terminal_report 集合） */
interface TerminalReportItem {
  id: string
  file_id: string
  name: string
  type: string
  note: string
  status: 'pending' | 'confirmed' | 'archived'
  created_at: number
}

/** 时间戳 → M月D日 HH:mm */
function formatReportTime(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`
}

/** 查找时间在选项中的索引 */
function findTimeIndex(time: string): number {
  const idx = TIME_OPTIONS.indexOf(time)
  return idx >= 0 ? idx : TIME_OPTIONS.indexOf('21:00')
}

export default function MinePage() {
  const { settings, loading: settingsLoading, loadFromCloud, updateSettings } = useSettings()
  const fontScaleClass = useFontScaleClass()
  const [todayPoints, setTodayPoints] = useState(0)
  const [totalPoints, setTotalPoints] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [reports, setReports] = useState<ReportItem[]>([])
  const [showReports, setShowReports] = useState(false)
  /** 门店上报（门店交给我的服务记录） */
  const [terminalReports, setTerminalReports] = useState<TerminalReportItem[]>([])
  const [showTerminalReports, setShowTerminalReports] = useState(false)
  const [bindCode, setBindCode] = useState('')
  const [doctorBound, setDoctorBound] = useState(false)
  const [copied, setCopied] = useState(false)

  /** 加载积分 */
  const loadPoints = useCallback(() => {
    setTodayPoints(getTodayPoints())
    setTotalPoints(getTotalPoints())
  }, [])

  /** 加载最近的检查报告 */
  const loadReports = useCallback(async () => {
    try {
      const res = (await callCloud('patient', {
        action: 'listReports',
        payload: { limit: 3 },
      })) as {
        ok: boolean
        message?: string
        data?: { reports: ReportItem[] }
      }
      if (res && res.ok) {
        setReports(res.data?.reports || [])
      } else {
        console.error('加载报告列表失败', res?.message)
      }
    } catch (err) {
      console.error('加载报告列表失败', err)
    }
  }, [])

  /** 加载门店上报（门店交给我的服务记录） */
  const loadTerminalReports = useCallback(async () => {
    try {
      const res = (await callCloud('patient', { action: 'listMyTerminalReports' })) as {
        ok: boolean
        message?: string
        data?: { reports: TerminalReportItem[] }
      }
      if (res && res.ok) {
        setTerminalReports(res.data?.reports || [])
      } else {
        console.error('加载门店上报失败', res?.message)
      }
    } catch (err) {
      console.error('加载门店上报失败', err)
    }
  }, [])

  /** 确认收到门店上报 */
  const handleConfirmTerminalReport = useCallback(
    async (report: TerminalReportItem) => {
      try {
        const res = (await callCloud('patient', {
          action: 'confirmTerminalReport',
          payload: { id: report.id },
        })) as { ok: boolean; message?: string }
        if (!res || !res.ok) {
          Taro.showToast({ title: res?.message || '确认失败', icon: 'none' })
          return
        }
        Taro.showToast({ title: '已确认收到', icon: 'success' })
        loadTerminalReports()
      } catch (err) {
        Taro.showToast({ title: '确认失败，请重试', icon: 'none' })
      }
    },
    [loadTerminalReports],
  )

  /** 预览门店上报文件 */
  const previewTerminalReport = useCallback(async (report: TerminalReportItem) => {
    try {
      const res = await Taro.cloud.getTempFileURL({ fileList: [report.file_id] })
      const url = res.fileList && res.fileList[0] && res.fileList[0].tempFileURL
      if (!url) {
        Taro.showToast({ title: '预览失败', icon: 'none' })
        return
      }
      await Taro.previewImage({ urls: [url] })
    } catch (err) {
      Taro.showToast({ title: '预览失败', icon: 'none' })
    }
  }, [])

  /** 加载绑定码（给 DED / 药店出示以建立服务关系） */
  const loadBindCode = useCallback(async () => {
    try {
      const res = (await callCloud('patient', { action: 'getBindCode' })) as {
        ok: boolean
        message?: string
        data?: { userCode?: string; doctorId?: string | null }
      }
      if (res && res.ok) {
        setBindCode(res.data?.userCode || '')
        setDoctorBound(!!res.data?.doctorId)
      } else {
        console.error('加载绑定码失败', res?.message)
      }
    } catch (err) {
      console.error('加载绑定码失败', err)
    }
  }, [])

  /** 复制绑定码 */
  const handleCopyBindCode = useCallback(async () => {
    if (!bindCode) return
    try {
      await Taro.setClipboardData({ data: bindCode })
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch (err) {
      Taro.showToast({ title: '复制失败，请手动记录', icon: 'none' })
    }
  }, [bindCode])

  /** 页面显示时刷新 */
  useDidShow(() => {
    loadFromCloud()
    loadPoints()
    loadReports()
    loadTerminalReports()
    loadBindCode()
  })

  /** 切换大字模式 */
  const handleToggleFontScale = useCallback(async () => {
    const newScale = settings.font_scale === 'large' ? 'standard' : 'large'
    await updateSettings({ font_scale: newScale })
    // 小程序逻辑层没有 DOM，class 由 JSX 绑定（useFontScaleClass 订阅全局变化）
    Taro.showToast({
      title: newScale === 'large' ? '已开启大字模式' : '已关闭大字模式',
      icon: 'none',
      duration: 1500,
    })
  }, [settings.font_scale, updateSettings])

  /** 修改提醒时间 */
  const handleReminderChange = useCallback(
    (e: { detail: { value: string | number } }) => {
      const newTime = TIME_OPTIONS[Number(e.detail.value)]
      if (newTime) {
        updateSettings({ reminder_time: newTime })
      }
    },
    [updateSettings]
  )

  /** 修改起床时间 */
  const handleWakeTimeChange = useCallback(
    (e: { detail: { value: string | number } }) => {
      const newTime = TIME_OPTIONS[Number(e.detail.value)]
      if (newTime) {
        updateSettings({ wake_time: newTime })
      }
    },
    [updateSettings]
  )

  /** 数据导出 */
  const handleExport = useCallback(async () => {
    if (exporting) return
    setExporting(true)

    try {
      const exportData = (await callCloud('patient', {
        action: 'exportData',
        payload: { limit: 1000 },
      })) as { ok: boolean; message?: string; data?: Record<string, any> }

      if (!exportData || !exportData.ok || !exportData.data) {
        handleCloudError(new Error(exportData?.message || '导出失败'), '导出失败')
        return
      }

      const jsonStr = JSON.stringify(exportData.data, null, 2)
      const fs = Taro.getFileSystemManager()
      const filePath = `${Taro.env.USER_DATA_PATH}/dryeye_export_${Date.now()}.json`

      // 写入临时文件
      fs.writeFileSync(filePath, jsonStr, 'utf-8')

      // 保存到用户可访问位置
      await Taro.saveFile({
        tempFilePath: filePath,
        success: () => {
          Taro.showToast({ title: '导出成功', icon: 'success' })
        },
        fail: () => {
          Taro.showToast({ title: '导出失败', icon: 'none' })
        },
      })
    } catch (err) {
      handleCloudError(err, '导出失败')
    } finally {
      setExporting(false)
    }
  }, [exporting])

  /** 上传检查报告：选图 → 直传云存储 → 登记元数据 */
  const handleUpload = useCallback(async () => {
    if (uploading) return

    let files: { tempFilePath: string }[] = []
    try {
      const media = await Taro.chooseMedia({ count: 3, mediaType: ['image'] })
      files = media.tempFiles || []
    } catch {
      // 用户取消选图
      return
    }
    if (files.length === 0) return

    setUploading(true)
    Taro.showLoading({ title: '上传中' })
    try {
      // 文件按 openid 分目录存放；归属以 uploadReport 服务端写入的 _openid 为准
      const openId = settings._openid || 'self'
      let okCount = 0
      for (let i = 0; i < files.length; i++) {
        const stamp = Date.now()
        const uploadRes = await Taro.cloud.uploadFile({
          cloudPath: `medical-reports/${openId}/${stamp}_${i}.jpg`,
          filePath: files[i].tempFilePath,
        })
        const res = (await callCloud('patient', {
          action: 'uploadReport',
          payload: {
            file_id: uploadRes.fileID,
            name: `检查报告 ${formatReportTime(stamp)}`,
            type: 'image',
          },
        })) as { ok: boolean; message?: string }
        if (res && res.ok) okCount += 1
      }

      Taro.showToast({
        title: okCount > 0 ? '上传成功' : '上传失败',
        icon: okCount > 0 ? 'success' : 'none',
      })
      loadReports()
    } catch (err) {
      handleCloudError(err, '上传失败')
    } finally {
      Taro.hideLoading()
      setUploading(false)
    }
  }, [uploading, settings._openid, loadReports])

  /** 预览报告图片 */
  const previewReport = useCallback(async (report: ReportItem) => {
    try {
      const res = await Taro.cloud.getTempFileURL({ fileList: [report.file_id] })
      const url = res.fileList && res.fileList[0] && res.fileList[0].tempFileURL
      if (!url) {
        Taro.showToast({ title: '预览失败', icon: 'none' })
        return
      }
      await Taro.previewImage({ urls: [url] })
    } catch (err) {
      handleCloudError(err, '预览失败')
    }
  }, [])

  /** 展开/收起「我的报告」 */
  const toggleReports = useCallback(() => {
    setShowReports((v) => !v)
  }, [])

  /** 注销账号 */
  const handleDeactivate = useCallback(async () => {
    const confirmed = await Taro.showModal({
      title: '注销账号',
      content: '注销后账号将进入 30 天冷静期，期间可恢复。冷静期结束后数据将永久删除。确定继续？',
      confirmText: '确定注销',
      confirmColor: '#C92A2A',
    })
    if (!confirmed.confirm) return

    const secondConfirm = await Taro.showModal({
      title: '二次确认',
      content: '此操作不可轻易撤销，是否确认注销？',
      confirmText: '确认注销',
      confirmColor: '#C92A2A',
    })
    if (!secondConfirm.confirm) return

    try {
      const res = (await callCloud('patient', { action: 'deactivateAccount' })) as {
        ok: boolean
        message?: string
      }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '注销失败'), '注销失败')
        return
      }

      Taro.showToast({
        title: '已提交注销，30 天冷静期',
        icon: 'none',
        duration: 3000,
      })

      // 清除本地缓存
      Taro.removeStorageSync(SETTINGS_KEY)
    } catch (err) {
      handleCloudError(err, '注销失败')
    }
  }, [])

  /** 跳转健康数据说明 */
  const goHealthData = useCallback(() => {
    Taro.navigateTo({ url: '/pages/agreement/index?type=privacy' })
  }, [])

  /**
   * 打开微信官方的《小程序用户隐私保护指引》
   *
   * 为什么要两个入口：
   *   - 「隐私政策」= 产品自己的完整条款（读起来像人话）
   *   - 「官方隐私指引」= 后台在微信平台配置的那份（微信审核要求可访问，
   *     且这份声明了具体处理哪些信息、对应什么接口）
   * 两者并存不冲突：官方那份是合规凭证，产品那份是知情说明。
   */
  const goOfficialPrivacy = useCallback(() => {
    openPrivacyContract()
  }, [])

  /** 跳转用户协议 */
  const goTerms = useCallback(() => {
    Taro.navigateTo({ url: '/pages/agreement/index?type=terms' })
  }, [])

  /** 跳转反馈 */
  const goFeedback = useCallback(() => {
    Taro.navigateTo({ url: '/pages/feedback/index' })
  }, [])

  /** 跳转我的咨询 */
  const goMessages = useCallback(() => {
    Taro.navigateTo({ url: '/pages/message/index' })
  }, [])

  /** 跳转我的收藏（收藏的图文卡片，内驱沉淀） */
  const goFavorites = useCallback(() => {
    Taro.navigateTo({ url: '/pages/favorites/index' })
  }, [])

  /** 跳转数据授权管理（需求 13：谁能看你的检查报告 / 用药记录） */
  const goAccess = useCallback(() => {
    Taro.navigateTo({ url: '/pages/access/index' })
  }, [])

  /** 跳转我的用药记录（需求 13：上传与管理当前用药记录） */
  const goPrescription = useCallback(() => {
    Taro.navigateTo({ url: '/pages/prescription/index' })
  }, [])

  if (settingsLoading && !settings) return null

  const reminderIndex = findTimeIndex(settings.reminder_time || DEFAULT_REMINDER_TIME)
  const wakeIndex = findTimeIndex(settings.wake_time || DEFAULT_WAKE_TIME)
  const isFontLarge = settings.font_scale === 'large'

  return (
    <View className={`mine ${fontScaleClass} mine-page-root`}>
      {/* 积分徽标 */}
      <View className='mine-points'>
        <View className='mine-points-main'>
          <Text className='mine-points-num'>{totalPoints}</Text>
          <Text className='mine-points-label'>累计积分</Text>
        </View>
        <View className='mine-points-today'>
          <Text className='mine-points-today-num'>+{todayPoints}</Text>
          <Text className='mine-points-today-label'>今日获得</Text>
        </View>
      </View>

      {/* 设置列表 */}
      <View className='mine-section'>
        <Text className='mine-section-title'>我的服务</Text>

        {/* 我的咨询 */}
        <View className='mine-row' onClick={goMessages}>
          <View className='mine-row-left'>
            <Text className='mine-row-icon'>🩺</Text>
            <View className='mine-row-text'>
              <Text className='mine-row-title'>我的咨询</Text>
              <Text className='mine-row-desc'>与 DED 沟通护理方案</Text>
            </View>
          </View>
          <View className='mine-row-right'>
            <Text className='mine-row-arrow'>›</Text>
          </View>
        </View>
      </View>

      {/* 绑定码：给 DED / 药店出示，建立医患关系 */}
      <View className='mine-section'>
        <View className='mine-bind'>
          <View className='mine-bind-head'>
            <Text className='mine-bind-label'>我的绑定码</Text>
            {doctorBound && <Text className='mine-bind-count'>已有 DED 关系</Text>}
          </View>

          <View
            className='mine-bind-code'
            onClick={handleCopyBindCode}
          >
            <Text className='mine-bind-code-text'>{bindCode || '------'}</Text>
            <Text className='mine-bind-copy'>{copied ? '已复制' : '复制'}</Text>
          </View>

          <Text className='mine-bind-hint'>
            出示给眼科专家或药店药师，由对方输入此码建立服务关系。
            绑定码不公开，请勿随意转发。
          </Text>
        </View>
      </View>

      {/* 偏好设置 */}
      <View className='mine-section'>
        <Text className='mine-section-title'>偏好设置</Text>

        {/* 大字模式 */}
        <View className='mine-row' onClick={handleToggleFontScale}>
          <View className='mine-row-left'>
            <Text className='mine-row-icon'>🔤</Text>
            <View className='mine-row-text'>
              <Text className='mine-row-title'>大字模式</Text>
              <Text className='mine-row-desc'>放大应用内文字，便于阅读</Text>
            </View>
          </View>
          <View className={`mine-switch ${isFontLarge ? 'mine-switch--on' : ''}`}>
            <View className='mine-switch-thumb' />
          </View>
        </View>

        {/* 提醒时间 */}
        <Picker
          mode='selector'
          range={TIME_OPTIONS}
          value={reminderIndex}
          onChange={handleReminderChange}
        >
          <View className='mine-row'>
            <View className='mine-row-left'>
              <Text className='mine-row-icon'>⏰</Text>
              <View className='mine-row-text'>
                <Text className='mine-row-title'>记录提醒时间</Text>
                <Text className='mine-row-desc'>每天定时提醒你记录症状</Text>
              </View>
            </View>
            <View className='mine-row-right'>
              <Text className='mine-row-value'>{settings.reminder_time || DEFAULT_REMINDER_TIME}</Text>
              <Text className='mine-row-arrow'>›</Text>
            </View>
          </View>
        </Picker>

        {/* 起床时间 */}
        <Picker
          mode='selector'
          range={TIME_OPTIONS}
          value={wakeIndex}
          onChange={handleWakeTimeChange}
        >
          <View className='mine-row'>
            <View className='mine-row-left'>
              <Text className='mine-row-icon'>☀️</Text>
              <View className='mine-row-text'>
                <Text className='mine-row-title'>通常起床时间</Text>
                <Text className='mine-row-desc'>影响晨起段时间段划分</Text>
              </View>
            </View>
            <View className='mine-row-right'>
              <Text className='mine-row-value'>{settings.wake_time || DEFAULT_WAKE_TIME}</Text>
              <Text className='mine-row-arrow'>›</Text>
            </View>
          </View>
        </Picker>
      </View>

      {/* 数据管理 */}
      <View className='mine-section'>
        <Text className='mine-section-title'>数据管理</Text>

        {/* 我的收藏（收藏的图文卡片，内驱沉淀） */}
        <View className='mine-row' onClick={goFavorites}>
          <View className='mine-row-left'>
            <Text className='mine-row-icon'>📚</Text>
            <View className='mine-row-text'>
              <Text className='mine-row-title'>我的收藏</Text>
              <Text className='mine-row-desc'>你收藏的干眼护理知识卡片</Text>
            </View>
          </View>
          <View className='mine-row-right'>
            <Text className='mine-row-arrow'>›</Text>
          </View>
        </View>

        {/* 我的授权（需求 13） */}
        <View className='mine-row' onClick={goAccess}>
          <View className='mine-row-left'>
            <Text className='mine-row-icon'>🔐</Text>
            <View className='mine-row-text'>
              <Text className='mine-row-title'>我的授权</Text>
              <Text className='mine-row-desc'>管理谁能查看你的检查报告与用药记录</Text>
            </View>
          </View>
          <View className='mine-row-right'>
            <Text className='mine-row-arrow'>›</Text>
          </View>
        </View>

        {/* 我的用药记录（需求 13） */}
        <View className='mine-row' onClick={goPrescription}>
          <View className='mine-row-left'>
            <Text className='mine-row-icon'>💊</Text>
            <View className='mine-row-text'>
              <Text className='mine-row-title'>我的用药记录</Text>
              <Text className='mine-row-desc'>上传与管理你当前的用药记录</Text>
            </View>
          </View>
          <View className='mine-row-right'>
            <Text className='mine-row-arrow'>›</Text>
          </View>
        </View>

        {/* 上传报告 */}
        <View className='mine-row' onClick={handleUpload}>
          <View className='mine-row-left'>
            <Text className='mine-row-icon'>🩻</Text>
            <View className='mine-row-text'>
              <Text className='mine-row-title'>上传报告</Text>
              <Text className='mine-row-desc'>上传检查报告图片，供 DED 参考</Text>
            </View>
          </View>
          <View className='mine-row-right'>
            {uploading && <Text className='mine-row-value'>上传中...</Text>}
            <Text className='mine-row-arrow'>›</Text>
          </View>
        </View>

        {/* 数据导出 */}
        <View className='mine-row' onClick={handleExport}>
          <View className='mine-row-left'>
            <Text className='mine-row-icon'>📦</Text>
            <View className='mine-row-text'>
              <Text className='mine-row-title'>导出数据</Text>
              <Text className='mine-row-desc'>下载 JSON 格式的所有记录</Text>
            </View>
          </View>
          <View className='mine-row-right'>
            {exporting && <Text className='mine-row-value'>导出中...</Text>}
            <Text className='mine-row-arrow'>›</Text>
          </View>
        </View>

        {/* 健康数据说明 */}
        <View className='mine-row' onClick={goHealthData}>
          <View className='mine-row-left'>
            <Text className='mine-row-icon'>🔒</Text>
            <View className='mine-row-text'>
              <Text className='mine-row-title'>隐私政策</Text>
              <Text className='mine-row-desc'>了解我们如何保护你的数据</Text>
            </View>
          </View>
          <View className='mine-row-right'>
            <Text className='mine-row-arrow'>›</Text>
          </View>
        </View>

        {/* 用户协议 */}
        <View className='mine-row' onClick={goTerms}>
          <View className='mine-row-left'>
            <Text className='mine-row-icon'>📄</Text>
            <View className='mine-row-text'>
              <Text className='mine-row-title'>用户协议</Text>
              <Text className='mine-row-desc'>服务内容与使用规范</Text>
            </View>
          </View>
          <View className='mine-row-right'>
            <Text className='mine-row-arrow'>›</Text>
          </View>
        </View>

        {/* 微信官方隐私保护指引（后台配置的那份，审核要求可访问） */}
        <View className='mine-row' onClick={goOfficialPrivacy}>
          <View className='mine-row-left'>
            <Text className='mine-row-icon'>🛡</Text>
            <View className='mine-row-text'>
              <Text className='mine-row-title'>官方隐私保护指引</Text>
              <Text className='mine-row-desc'>我们收集哪些信息、为什么收集</Text>
            </View>
          </View>
          <View className='mine-row-right'>
            <Text className='mine-row-arrow'>›</Text>
          </View>
        </View>
      </View>

      {/* 我的报告（折叠区，最多展示最近 3 条） */}
      <View className='mine-section'>
        <View className='mine-row' onClick={toggleReports}>
          <View className='mine-row-left'>
            <Text className='mine-row-icon'>🧾</Text>
            <View className='mine-row-text'>
              <Text className='mine-row-title'>我的报告</Text>
              <Text className='mine-row-desc'>
                {reports.length > 0
                  ? `最近 ${reports.length} 份检查报告`
                  : '上传检查报告后在这里查看'}
              </Text>
            </View>
          </View>
          <View className='mine-row-right'>
            <Text className={`mine-row-arrow ${showReports ? 'mine-row-arrow--open' : ''}`}>›</Text>
          </View>
        </View>

        {showReports && (
          <View className='mine-reports'>
            {reports.length === 0 && <Text className='mine-reports-empty'>暂无报告</Text>}
            {reports.map((r) => (
              <View key={r._id} className='mine-report-item' onClick={() => previewReport(r)}>
                <Text className='mine-report-name'>{r.name || '检查报告'}</Text>
                <Text className='mine-report-time'>{formatReportTime(r.created_at)}</Text>
              </View>
            ))}
          </View>
        )}
      </View>

      {/* 门店上报（折叠区）—— 门店交给我的服务记录 */}
      {terminalReports.length > 0 && (
        <View className='mine-section'>
          <View className='mine-row' onClick={() => setShowTerminalReports((v) => !v)}>
            <View className='mine-row-left'>
              <Text className='mine-row-icon'>🏪</Text>
              <View className='mine-row-text'>
                <Text className='mine-row-title'>门店给我的记录</Text>
                <Text className='mine-row-desc'>
                  {terminalReports.length} 份门店服务记录
                  {terminalReports.some((r) => r.status === 'pending') ? ' · 有待确认' : ''}
                </Text>
              </View>
            </View>
            <View className='mine-row-right'>
              <Text className={`mine-row-arrow ${showTerminalReports ? 'mine-row-arrow--open' : ''}`}>
                ›
              </Text>
            </View>
          </View>

          {showTerminalReports && (
            <View className='mine-reports'>
              {terminalReports.map((r) => (
                <View key={r.id} className='mine-report-item'>
                  <View
                    className='mine-report-item-main'
                    onClick={() => previewTerminalReport(r)}
                  >
                    <Text className='mine-report-name'>{r.name || '门店服务记录'}</Text>
                    <Text className='mine-report-time'>
                      {formatReportTime(r.created_at)}
                      {r.note ? ` · ${r.note}` : ''}
                    </Text>
                  </View>
                  {r.status === 'pending' ? (
                    <View
                      className='mine-report-confirm'
                      onClick={() => handleConfirmTerminalReport(r)}
                    >
                      <Text className='mine-report-confirm-text'>确认收到</Text>
                    </View>
                  ) : (
                    <Text className='mine-report-confirmed'>已确认</Text>
                  )}
                </View>
              ))}
            </View>
          )}
        </View>
      )}

      {/* 账号 */}
      <View className='mine-section'>
        <Text className='mine-section-title'>账号</Text>

        {/* 注销 */}
        <View className='mine-row mine-row--danger' onClick={handleDeactivate}>
          <View className='mine-row-left'>
            <Text className='mine-row-icon'>⚠️</Text>
            <View className='mine-row-text'>
              <Text className='mine-row-title'>注销账号</Text>
              <Text className='mine-row-desc'>进入 30 天冷静期后数据永久删除</Text>
            </View>
          </View>
          <View className='mine-row-right'>
            <Text className='mine-row-arrow'>›</Text>
          </View>
        </View>
      </View>

      {/* 反馈入口 */}
      <View className='mine-feedback' onClick={goFeedback}>
        <Text className='mine-feedback-icon'>💬</Text>
        <Text className='mine-feedback-text'>反馈与需求</Text>
        <Text className='mine-row-arrow'>›</Text>
      </View>
    </View>
  )
}
