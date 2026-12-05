import { useState, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text, Input, Picker } from '@tarojs/components'
import { callCloud, handleCloudError } from '../../utils/cloud'
import { useSettings } from '../../store'
import { useFontScaleClass } from '../../utils/font-scale'
import './index.scss'

/** 用药记录记录（patient_prescription） */
interface PrescriptionItem {
  _id: string
  file_id: string
  name: string
  valid_until: string | null
  created_at: number
}

/** 时间戳 → M月D日 HH:mm */
function formatTs(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`
}

/** YYYY-MM-DD → M月D日 */
function formatDate(dateStr: string | null): string {
  if (!dateStr) return '未填写'
  const parts = dateStr.split('-')
  if (parts.length !== 3) return dateStr
  return `${Number(parts[1])}月${Number(parts[2])}日`
}

/** 今天日期（date picker 默认值） */
function todayStr(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** 有效期是否已过 */
function isExpired(validUntil: string | null): boolean {
  if (!validUntil) return false
  return new Date(`${validUntil}T23:59:59`).getTime() < Date.now()
}

export default function PrescriptionPage() {
  const { settings } = useSettings()
  const fontScaleClass = useFontScaleClass()
  const [items, setItems] = useState<PrescriptionItem[]>([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  // 录入表单（简单录入：名称 + 有效期，不传图片）
  const [name, setName] = useState('')
  const [validUntil, setValidUntil] = useState(todayStr())

  /** 加载用药记录列表 */
  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const res = (await callCloud('patient', {
        action: 'listMyPrescriptions',
        payload: { limit: 50 },
      })) as {
        ok: boolean
        message?: string
        data?: { prescriptions: PrescriptionItem[] }
      }
      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '加载失败'), '加载用药记录列表失败')
        return
      }
      setItems(res.data?.prescriptions || [])
    } catch (err) {
      handleCloudError(err, '加载用药记录列表失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useDidShow(() => {
    loadList()
  })

  /** 上传用药记录图片：选图 → 直传云存储 → 登记元数据 */
  const handleUpload = useCallback(async () => {
    if (uploading) return

    let tempFilePath = ''
    try {
      const media = await Taro.chooseMedia({ count: 1, mediaType: ['image'] })
      tempFilePath = media.tempFiles && media.tempFiles[0] ? media.tempFiles[0].tempFilePath : ''
    } catch {
      // 用户取消选图
      return
    }
    if (!tempFilePath) return

    setUploading(true)
    Taro.showLoading({ title: '上传中' })
    try {
      const openId = settings._openid || 'self'
      const stamp = Date.now()
      const uploadRes = await Taro.cloud.uploadFile({
        cloudPath: `prescriptions/${openId}/${stamp}.jpg`,
        filePath: tempFilePath,
      })
      const res = (await callCloud('patient', {
        action: 'uploadPrescription',
        payload: {
          file_id: uploadRes.fileID,
          name: `用药记录 ${formatTs(stamp)}`,
          valid_until: '',
        },
      })) as { ok: boolean; message?: string }
      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '上传失败'), '上传失败')
        return
      }
      Taro.showToast({ title: '已上传', icon: 'success' })
      loadList()
    } catch (err) {
      handleCloudError(err, '上传失败')
    } finally {
      Taro.hideLoading()
      setUploading(false)
    }
  }, [uploading, settings._openid, loadList])

  /** 简单录入（名称 + 有效期） */
  const handleSave = useCallback(async () => {
    if (saving) return
    const trimmed = name.trim()
    if (!trimmed) {
      Taro.showToast({ title: '请填写用药记录名称', icon: 'none' })
      return
    }

    setSaving(true)
    try {
      const res = (await callCloud('patient', {
        action: 'uploadPrescription',
        payload: { name: trimmed, valid_until: validUntil, file_id: '' },
      })) as { ok: boolean; message?: string }
      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '保存失败'), '保存失败')
        return
      }
      Taro.showToast({ title: '已保存', icon: 'success' })
      setName('')
      loadList()
    } catch (err) {
      handleCloudError(err, '保存失败')
    } finally {
      setSaving(false)
    }
  }, [saving, name, validUntil, loadList])

  /** 预览用药记录图片 */
  const previewItem = useCallback(async (item: PrescriptionItem) => {
    if (!item.file_id) return
    try {
      const res = await Taro.cloud.getTempFileURL({ fileList: [item.file_id] })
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

  return (
    <View className={`rx ${fontScaleClass}`}>
      <View className='rx-intro'>
        <Text className='rx-intro-text'>
          上传或登记你当前的用药记录。用药记录默认只对绑定的医生开放，其他人员需向你申请并经你同意后才可见。
        </Text>
      </View>

      {/* 上传图片 */}
      <View className='rx-section'>
        <Text className='rx-section-title'>上传用药记录</Text>
        <View
          className={`rx-upload ${uploading ? 'rx-upload--disabled' : ''}`}
          onClick={handleUpload}
        >
          <Text className='rx-upload-icon'>📷</Text>
          <Text className='rx-upload-text'>
            {uploading ? '上传中…' : '拍照或从相册选择用药记录图片'}
          </Text>
        </View>
      </View>

      {/* 简单录入 */}
      <View className='rx-section'>
        <Text className='rx-section-title'>简单录入</Text>
        <View className='rx-form'>
          <View className='rx-field'>
            <Text className='rx-field-label'>用药记录名称</Text>
            <Input
              className='rx-field-input'
              value={name}
              placeholder='如：玻璃酸钠滴眼液'
              maxlength={100}
              onInput={(e) => setName(e.detail.value)}
            />
          </View>
          <Picker
            mode='date'
            value={validUntil}
            start={todayStr()}
            onChange={(e) => setValidUntil(String(e.detail.value))}
          >
            <View className='rx-field rx-field--picker'>
              <Text className='rx-field-label'>有效期至</Text>
              <Text className='rx-field-value'>{validUntil} ›</Text>
            </View>
          </Picker>
          <View
            className={`rx-save ${saving ? 'rx-save--disabled' : ''}`}
            onClick={handleSave}
          >
            <Text className='rx-save-text'>{saving ? '保存中…' : '保存用药记录'}</Text>
          </View>
        </View>
      </View>

      {/* 用药记录列表 */}
      <View className='rx-section'>
        <Text className='rx-section-title'>已上传的用药记录（{items.length}）</Text>
        {loading && <View className='rx-empty'>加载中…</View>}
        {!loading && items.length === 0 && (
          <View className='rx-empty'>还没有用药记录，上传图片或在上方录入</View>
        )}
        {!loading &&
          items.map((item) => (
            <View
              key={item._id}
              className='rx-card'
              onClick={() => previewItem(item)}
            >
              <View className='rx-card-head'>
                <Text className='rx-card-name'>{item.name || '用药记录'}</Text>
                {isExpired(item.valid_until) && (
                  <Text className='rx-badge rx-badge--expired'>已过期</Text>
                )}
              </View>
              <Text className='rx-card-meta'>
                上传时间：{formatTs(item.created_at)}
              </Text>
              <Text className='rx-card-meta'>
                有效期至：{formatDate(item.valid_until)}
              </Text>
              {!!item.file_id && <Text className='rx-card-hint'>点击查看用药记录图片</Text>}
            </View>
          ))}
      </View>
    </View>
  )
}
