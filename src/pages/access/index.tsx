import { useState, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text, Picker, Input } from '@tarojs/components'
import { callCloud, handleCloudError } from '../../utils/cloud'
import { useFontScaleClass } from '../../utils/font-scale'
import './index.scss'

/** 授权记录（patient_access_grant 服务端裁剪后的结构） */
interface AccessGrant {
  id: string
  applicant_name: string
  applicant_role: string
  requested_ranges: string[]
  granted_ranges: string[]
  duration_days: number
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'revoked'
  requested_at: number | null
  decided_at: number | null
  expires_at: number | null
  revoke_reason: string | null
  reject_reason: string | null
}

/** 可选授权期限（1周/1月/3月/6月/12个月） */
const DURATION_OPTIONS = [
  { days: 7, label: '1 周' },
  { days: 30, label: '1 个月' },
  { days: 90, label: '3 个月' },
  { days: 180, label: '6 个月' },
  { days: 365, label: '12 个月' },
]

/** 数据范围中文名 */
const RANGE_LABELS: Record<string, string> = {
  symptom: '症状热力图',
  intervention: '干预记录',
  medical_report: '检查报告',
  prescription: '当前用药记录',
  // 沟通权限（需求 11）：派专人与患者沟通的资格，不是医疗数据
  communication: '派专人沟通',
}

/** 申请人角色中文名 */
const ROLE_LABELS: Record<string, string> = {
  doctor: '医生',
  terminal: '终端人员',
  distributor: '经销商',
}

/** 状态中文名 */
const STATUS_LABELS: Record<string, string> = {
  pending: '待处理',
  approved: '已授权',
  rejected: '已拒绝',
  expired: '已过期',
  revoked: '已撤销',
}

/** 时间戳 → M月D日 HH:mm */
function formatTs(ts: number | null): string {
  if (!ts) return '—'
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`
}

/** 到期倒计时 */
function remainingText(expiresAt: number | null): string {
  if (!expiresAt) return '—'
  const diff = expiresAt - Date.now()
  if (diff <= 0) return '已到期'
  return `剩 ${Math.ceil(diff / 86400000)} 天`
}

/** 期限天数 → 中文 */
function durationLabel(days: number): string {
  const hit = DURATION_OPTIONS.find((d) => d.days === days)
  return hit ? hit.label : `${days} 天`
}

/** 范围数组 → 中文 */
function rangesText(ranges: string[]): string {
  const list = (ranges || []).map((r) => RANGE_LABELS[r] || r)
  return list.length > 0 ? list.join('、') : '—'
}

export default function AccessPage() {
  const fontScaleClass = useFontScaleClass()
  const [grants, setGrants] = useState<AccessGrant[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  // 批准时可改期限（不得长于申请期限，选项已按申请期限过滤）
  const [selectedDays, setSelectedDays] = useState<Record<string, number>>({})
  // 拒绝流程：展开原因输入框的申请 id + 原因文本
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [rejectReason, setRejectReason] = useState('')

  /** 加载授权列表 */
  const loadGrants = useCallback(async () => {
    setLoading(true)
    try {
      const res = (await callCloud('patient', { action: 'listMyAccessRequests' })) as {
        ok: boolean
        message?: string
        data?: { grants: AccessGrant[] }
      }
      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '加载失败'), '加载授权列表失败')
        return
      }
      setGrants(res.data?.grants || [])
    } catch (err) {
      handleCloudError(err, '加载授权列表失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useDidShow(() => {
    loadGrants()
  })

  /** 批准（可改期限，但不得长于申请期限 —— 服务端强制取 min） */
  const handleApprove = useCallback(
    async (grant: AccessGrant) => {
      if (busyId) return
      setBusyId(grant.id)
      try {
        const days = selectedDays[grant.id] || grant.duration_days
        const res = (await callCloud('patient', {
          action: 'decideAccessRequest',
          payload: { grant_id: grant.id, approve: true, duration_days: days },
        })) as { ok: boolean; message?: string }
        if (!res || !res.ok) {
          handleCloudError(new Error(res?.message || '操作失败'), '批准失败')
          return
        }
        Taro.showToast({ title: '已批准', icon: 'success' })
        loadGrants()
      } catch (err) {
        handleCloudError(err, '批准失败')
      } finally {
        setBusyId(null)
      }
    },
    [busyId, selectedDays, loadGrants],
  )

  /** 拒绝：展开 / 收起原因输入框（原因会回传给申请人） */
  const toggleReject = useCallback((grant: AccessGrant) => {
    setRejectingId((prev) => {
      const next = prev === grant.id ? null : grant.id
      if (next) setRejectReason('')
      return next
    })
  }, [])

  /** 确认拒绝（可填原因，选填） */
  const handleReject = useCallback(
    async (grant: AccessGrant) => {
      if (busyId) return
      setBusyId(grant.id)
      try {
        const res = (await callCloud('patient', {
          action: 'decideAccessRequest',
          payload: {
            grant_id: grant.id,
            approve: false,
            reason: rejectReason.trim(),
          },
        })) as { ok: boolean; message?: string }
        if (!res || !res.ok) {
          handleCloudError(new Error(res?.message || '操作失败'), '拒绝失败')
          return
        }
        Taro.showToast({ title: '已拒绝', icon: 'success' })
        setRejectingId(null)
        setRejectReason('')
        loadGrants()
      } catch (err) {
        handleCloudError(err, '拒绝失败')
      } finally {
        setBusyId(null)
      }
    },
    [busyId, rejectReason, loadGrants],
  )

  /** 撤销已批准的授权（随时可撤销，撤销后立即失效） */
  const handleRevoke = useCallback(
    async (grant: AccessGrant) => {
      if (busyId) return
      const modal = await Taro.showModal({
        title: '撤销授权',
        content: `撤销后「${grant.applicant_name || '该用户'}」将立即无法查看你的检查报告与用药记录。`,
        confirmText: '撤销',
        confirmColor: '#C92A2A',
      })
      if (!modal.confirm) return

      setBusyId(grant.id)
      try {
        const res = (await callCloud('patient', {
          action: 'revokeAccessGrant',
          payload: { grant_id: grant.id },
        })) as { ok: boolean; message?: string }
        if (!res || !res.ok) {
          handleCloudError(new Error(res?.message || '操作失败'), '撤销失败')
          return
        }
        Taro.showToast({ title: '已撤销', icon: 'success' })
        loadGrants()
      } catch (err) {
        handleCloudError(err, '撤销失败')
      } finally {
        setBusyId(null)
      }
    },
    [busyId, loadGrants],
  )

  /** 批准期限选择（选项不得超过申请期限） */
  const handleDurationChange = useCallback(
    (grant: AccessGrant, e: { detail: { value: string | number } }) => {
      const options = DURATION_OPTIONS.filter((d) => d.days <= grant.duration_days)
      const hit = options[Number(e.detail.value)]
      if (hit) {
        setSelectedDays((prev) => ({ ...prev, [grant.id]: hit.days }))
      }
    },
    [],
  )

  const pending = grants.filter((g) => g.status === 'pending')
  const active = grants.filter((g) => g.status === 'approved')
  const history = grants.filter((g) => g.status !== 'pending' && g.status !== 'approved')

  return (
    <View className={`access ${fontScaleClass}`}>
      <View className='access-intro'>
        <Text className='access-intro-text'>
          你可以决定谁能看到你的检查报告与当前用药记录。症状热力图与干预记录默认对绑定的医生和终端人员开放；
          检查报告与用药记录默认只对绑定医生开放，其他人员需向你申请，同意后才可见。
        </Text>
      </View>

      {loading && <View className='access-loading'>加载中…</View>}

      {/* 待处理申请 */}
      {!loading && (
        <View className='access-section'>
          <Text className='access-section-title'>待处理申请（{pending.length}）</Text>
          {pending.length === 0 && <View className='access-empty'>暂无待处理的申请</View>}
          {pending.map((g) => {
            const options = DURATION_OPTIONS.filter((d) => d.days <= g.duration_days)
            const currentDays = selectedDays[g.id] || g.duration_days
            const idx = Math.max(0, options.findIndex((d) => d.days === currentDays))
            return (
              <View key={g.id} className='access-card'>
                <View className='access-card-head'>
                  <Text className='access-card-name'>{g.applicant_name || '未知用户'}</Text>
                  <Text className='access-role-tag'>
                    {ROLE_LABELS[g.applicant_role] || g.applicant_role}
                  </Text>
                </View>
                <View className='access-card-meta'>
                  <Text className='access-meta-row'>申请范围：{rangesText(g.requested_ranges)}</Text>
                  <Text className='access-meta-row'>
                    申请期限：{durationLabel(g.duration_days)}
                  </Text>
                  <Text className='access-meta-row'>申请时间：{formatTs(g.requested_at)}</Text>
                </View>
                <Picker
                  mode='selector'
                  range={options.map((d) => d.label)}
                  value={idx}
                  onChange={(e) => handleDurationChange(g, e)}
                >
                  <View className='access-duration-row'>
                    <Text className='access-duration-label'>授权期限</Text>
                    <Text className='access-duration-value'>
                      {durationLabel(currentDays)}（可改，不超过申请期限）›
                    </Text>
                  </View>
                </Picker>
                <View className='access-actions'>
                  <View
                    className={`access-btn access-btn--approve ${busyId === g.id ? 'access-btn--disabled' : ''}`}
                    onClick={() => handleApprove(g)}
                  >
                    <Text className='access-btn-text'>批准</Text>
                  </View>
                  <View
                    className={`access-btn access-btn--reject ${busyId === g.id ? 'access-btn--disabled' : ''}`}
                    onClick={() => toggleReject(g)}
                  >
                    <Text className='access-btn-text access-btn-text--reject'>拒绝</Text>
                  </View>
                </View>
                {rejectingId === g.id && (
                  <View className='access-reject-form'>
                    <Input
                      className='access-reject-input'
                      value={rejectReason}
                      placeholder='填写拒绝原因（选填），会告知申请人'
                      maxlength={100}
                      onInput={(e) => setRejectReason(e.detail.value)}
                    />
                    <View className='access-actions'>
                      <View
                        className={`access-btn access-btn--reject ${busyId === g.id ? 'access-btn--disabled' : ''}`}
                        onClick={() => handleReject(g)}
                      >
                        <Text className='access-btn-text access-btn-text--reject'>确认拒绝</Text>
                      </View>
                    </View>
                  </View>
                )}
              </View>
            )
          })}
        </View>
      )}

      {/* 有效授权 */}
      {!loading && (
        <View className='access-section'>
          <Text className='access-section-title'>有效授权（{active.length}）</Text>
          {active.length === 0 && <View className='access-empty'>暂无有效授权</View>}
          {active.map((g) => (
            <View key={g.id} className='access-card'>
              <View className='access-card-head'>
                <Text className='access-card-name'>{g.applicant_name || '未知用户'}</Text>
                <Text className='access-role-tag'>
                  {ROLE_LABELS[g.applicant_role] || g.applicant_role}
                </Text>
                <Text className='access-badge access-badge--approved'>已授权</Text>
              </View>
              <View className='access-card-meta'>
                <Text className='access-meta-row'>授权范围：{rangesText(g.granted_ranges)}</Text>
                <Text className='access-meta-row'>
                  到期时间：{formatTs(g.expires_at)}（{remainingText(g.expires_at)}）
                </Text>
              </View>
              <View className='access-actions'>
                <View
                  className={`access-btn access-btn--reject ${busyId === g.id ? 'access-btn--disabled' : ''}`}
                  onClick={() => handleRevoke(g)}
                >
                  <Text className='access-btn-text access-btn-text--reject'>撤销授权</Text>
                </View>
              </View>
            </View>
          ))}
        </View>
      )}

      {/* 历史记录 */}
      {!loading && (
        <View className='access-section'>
          <Text className='access-section-title'>历史记录（{history.length}）</Text>
          {history.length === 0 && <View className='access-empty'>暂无历史记录</View>}
          {history.map((g) => (
            <View key={g.id} className='access-card access-card--history'>
              <View className='access-card-head'>
                <Text className='access-card-name'>{g.applicant_name || '未知用户'}</Text>
                <Text className='access-role-tag'>
                  {ROLE_LABELS[g.applicant_role] || g.applicant_role}
                </Text>
                <Text className={`access-badge access-badge--${g.status}`}>
                  {STATUS_LABELS[g.status] || g.status}
                </Text>
              </View>
              <View className='access-card-meta'>
                <Text className='access-meta-row'>申请范围：{rangesText(g.requested_ranges)}</Text>
                <Text className='access-meta-row'>申请时间：{formatTs(g.requested_at)}</Text>
                {g.status === 'rejected' && !!g.reject_reason && (
                  <Text className='access-meta-row'>拒绝原因：{g.reject_reason}</Text>
                )}
                {(g.status === 'revoked' || g.status === 'expired') && !!g.revoke_reason && (
                  <Text className='access-meta-row'>撤销原因：{g.revoke_reason}</Text>
                )}
              </View>
            </View>
          ))}
        </View>
      )}
    </View>
  )
}
