import { useState, useCallback } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text, Textarea } from '@tarojs/components'
import { callCloud, handleCloudError } from '../../utils/cloud'
import AsyncState from '../../components/AsyncState/index'
import type { Feedback } from '../../utils/types'
import { useFontScaleClass } from '../../utils/font-scale'
import './index.scss'

/** 页签类型 */
type TabKey = 'requests' | 'form'

/** 反馈类型 */
type FeedbackType = Feedback['type']

/** 需求项（服务端裁剪后的结构，不含 voted_users） */
interface FeatureItem {
  _id: string
  feature_id: string
  title: string
  desc: string
  status: 'candidate' | 'developing' | 'launched'
  vote_count: number
  hasVoted: boolean
}

/** 状态标签映射 */
const STATUS_MAP: Record<FeatureItem['status'], { label: string; cls: string }> = {
  candidate: { label: '候选', cls: 'feedback-badge--candidate' },
  developing: { label: '开发中', cls: 'feedback-badge--developing' },
  launched: { label: '已上线', cls: 'feedback-badge--launched' },
}

/** 反馈类型选项 */
const FEEDBACK_TYPES: { key: FeedbackType; label: string }[] = [
  { key: 'suggestion', label: '建议' },
  { key: 'issue', label: '问题' },
  { key: 'praise', label: '表扬' },
]

export default function FeedbackPage() {
  const fontScaleClass = useFontScaleClass()
  const [tab, setTab] = useState<TabKey>('requests')
  const [features, setFeatures] = useState<FeatureItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [votingId, setVotingId] = useState<string | null>(null)

  // 表单状态
  const [feedbackType, setFeedbackType] = useState<FeedbackType>('suggestion')
  const [content, setContent] = useState('')
  const [contact, setContact] = useState('')
  const [submitting, setSubmitting] = useState(false)

  /** 加载需求列表 */
  const loadFeatures = useCallback(async () => {
    setLoading(true)
    try {
      const res = (await callCloud('patient', { action: 'listFeatureRequests' })) as {
        ok: boolean
        message?: string
        data?: { features: FeatureItem[] }
      }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '加载失败'), '加载需求列表失败')
        setError(res?.message || '加载需求列表失败')
        return
      }

      setFeatures(res.data?.features || [])
    } catch (err) {
      handleCloudError(err, '加载需求列表失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useDidShow(() => {
    loadFeatures()
  })

  /** 投票/取消投票 */
  const handleVote = useCallback(async (feature: FeatureItem) => {
    if (!feature._id || votingId) return
    setVotingId(feature._id)

    try {
      const res = (await callCloud('patient', {
        action: 'voteFeature',
        payload: { featureId: feature._id },
      })) as {
        ok: boolean
        message?: string
        data?: { vote_count: number; hasVoted: boolean }
      }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '操作失败'), '操作失败')
        return
      }

      setFeatures((prev) =>
        prev.map((f) =>
          f._id === feature._id
            ? {
                ...f,
                vote_count: res.data?.vote_count ?? f.vote_count,
                hasVoted: res.data?.hasVoted ?? f.hasVoted,
              }
            : f,
        ),
      )
    } catch (err) {
      handleCloudError(err, '操作失败')
    } finally {
      setVotingId(null)
    }
  }, [votingId])

  /** 提交反馈 */
  const handleSubmit = useCallback(async () => {
    const trimmed = content.trim()
    if (!trimmed) {
      Taro.showToast({ title: '请输入反馈内容', icon: 'none' })
      return
    }
    if (trimmed.length > 500) {
      Taro.showToast({ title: '内容不超过 500 字', icon: 'none' })
      return
    }
    if (submitting) return
    setSubmitting(true)

    try {
      const res = (await callCloud('patient', {
        action: 'submitFeedback',
        payload: { type: feedbackType, content: trimmed, contact: contact.trim() },
      })) as { ok: boolean; message?: string }

      if (!res || !res.ok) {
        handleCloudError(new Error(res?.message || '提交失败'), '提交失败')
        return
      }

      Taro.showToast({
        title: '感谢反馈 · 我们会逐条阅读',
        icon: 'none',
        duration: 2500,
      })
      setContent('')
      setContact('')
      setFeedbackType('suggestion')
    } catch (err) {
      handleCloudError(err, '提交失败')
    } finally {
      setSubmitting(false)
    }
  }, [feedbackType, content, contact, submitting])

  /** 判断是否已投票 */
  const hasVoted = (feature: FeatureItem): boolean => feature.hasVoted

  return (
    <View className={`feedback ${fontScaleClass}`}>
      {/* 页签切换 */}
      <View className='feedback-tabs'>
        <View
          className={`feedback-tab ${tab === 'requests' ? 'feedback-tab--active' : ''}`}
          onClick={() => setTab('requests')}
        >
          <Text>需求墙</Text>
        </View>
        <View
          className={`feedback-tab ${tab === 'form' ? 'feedback-tab--active' : ''}`}
          onClick={() => setTab('form')}
        >
          <Text>反馈表单</Text>
        </View>
      </View>

      {/* 需求墙 */}
      {tab === 'requests' && (
        <View className='feedback-requests'>
          {loading && (
            <AsyncState loading rows={3} />
          )}

          {!loading && error && (
            <AsyncState error={error} onRetry={loadFeatures} />
          )}

          {!loading && !error && features.length === 0 && (
            <AsyncState emptyText='暂无需求，期待你的反馈' emptyHint='在「反馈表单」里写下你的想法' />
          )}

          {!loading && features.map((feature) => {
            const voted = hasVoted(feature)
            const status = STATUS_MAP[feature.status]
            return (
              <View key={feature._id || feature.feature_id} className='feedback-feature'>
                <View className='feedback-feature-main'>
                  <View className='feedback-feature-header'>
                    <Text className='feedback-feature-title'>{feature.title}</Text>
                    <View className={`feedback-badge ${status.cls}`}>
                      <Text className='feedback-badge-text'>{status.label}</Text>
                    </View>
                  </View>
                  {feature.desc && (
                    <Text className='feedback-feature-desc'>{feature.desc}</Text>
                  )}
                </View>
                <View
                  className={`feedback-vote ${voted ? 'feedback-vote--active' : ''}`}
                  onClick={() => handleVote(feature)}
                >
                  <Text className='feedback-vote-icon'>{voted ? '♥' : '♡'}</Text>
                  <Text className='feedback-vote-count'>{feature.vote_count}</Text>
                </View>
              </View>
            )
          })}
        </View>
      )}

      {/* 反馈表单 */}
      {tab === 'form' && (
        <View className='feedback-form'>
          {/* 类型选择 */}
          <View className='feedback-form-section'>
            <Text className='feedback-form-label'>反馈类型</Text>
            <View className='feedback-form-types'>
              {FEEDBACK_TYPES.map((t) => (
                <View
                  key={t.key}
                  className={`feedback-form-type ${feedbackType === t.key ? 'feedback-form-type--active' : ''}`}
                  onClick={() => setFeedbackType(t.key)}
                >
                  <Text>{t.label}</Text>
                </View>
              ))}
            </View>
          </View>

          {/* 内容输入 */}
          <View className='feedback-form-section'>
            <View className='feedback-form-label-row'>
              <Text className='feedback-form-label'>反馈内容</Text>
              <Text className='feedback-form-counter'>{content.length}/500</Text>
            </View>
            <Textarea
              className='feedback-form-textarea'
              placeholder='请描述你的建议、遇到的问题或想说的话...'
              placeholderClass='feedback-form-placeholder'
              value={content}
              onInput={(e) => setContent(e.detail.value)}
              maxlength={500}
              autoHeight
            />
          </View>

          {/* 联系方式 */}
          <View className='feedback-form-section'>
            <Text className='feedback-form-label'>联系方式（选填）</Text>
            <Textarea
              className='feedback-form-input'
              placeholder='手机号或微信号，便于我们回复你'
              placeholderClass='feedback-form-placeholder'
              value={contact}
              onInput={(e) => setContact(e.detail.value)}
              maxlength={100}
            />
          </View>

          {/* 提交按钮 */}
          <View
            className={`feedback-form-submit ${(!content.trim() || submitting) ? 'feedback-form-submit--disabled' : ''}`}
            onClick={handleSubmit}
          >
            <Text className='feedback-form-submit-text'>
              {submitting ? '提交中...' : '提交反馈'}
            </Text>
          </View>
        </View>
      )}
    </View>
  )
}