import { useCallback } from 'react'
import Taro from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import './index.scss'

/**
 * 协议页（隐私政策 + 用户协议）
 *
 * 为什么两页合一：
 *   微信审核要求小程序内可访问《用户隐私保护指引》和《用户服务协议》，
 *   内容都是纯文本条款，结构一致，用一个页面按 type 切换更省维护成本。
 *
 * type=privacy  隐私政策
 * type=terms    用户协议
 */

type AgreementType = 'privacy' | 'terms'

interface Section {
  heading: string
  paragraphs: string[]
  bullets?: string[]
}

interface AgreementContent {
  title: string
  updatedAt: string
  intro: string
  sections: Section[]
}

const CONTENT: Record<AgreementType, AgreementContent> = {
  privacy: {
    title: '隐私政策',
    updatedAt: '2026 年 11 月 28 日',
    intro:
      '不干眼星球（以下简称「本应用」）是一款干眼护理记录工具。本政策说明我们收集哪些信息、为什么收集、如何保护，以及您如何管理自己的信息。',
    sections: [
      {
        heading: '一、我们收集的信息',
        paragraphs: ['我们仅收集为实现干眼护理记录与趋势分析所必需的信息：'],
        bullets: [
          '微信 OpenID：用于识别您的账号并关联您的记录',
          '症状与护理记录：包括症状类型、严重程度、护理方式、记录时间与时段',
          '积分与使用记录：用于记录打卡与咨询服务消耗',
          '您主动填写的反馈内容与联系方式（选填）',
        ],
      },
      {
        heading: '二、我们如何使用这些信息',
        paragraphs: [
          '收集的信息仅用于以下目的：',
          '为您生成症状趋势、周期报告与周报；',
          '在您主动发起咨询时，将相关记录提供给与您建立关联的服务人员；',
          '维护积分账户与使用记录；',
          '响应您的反馈与咨询。',
        ],
      },
      {
        heading: '三、信息存储与保护',
        paragraphs: [
          '您的记录存储于本应用所属的云开发环境中。我们通过技术与管理措施保护数据安全，包括访问控制、传输加密与操作留痕。',
          '我们不会将您的健康记录用于广告投放，不会出售或非法向第三方提供您的个人信息。',
        ],
      },
      {
        heading: '四、信息共享',
        paragraphs: [
          '在以下情形下，您的信息可能会被共享：',
          '您主动使用咨询服务并与特定服务人员建立关联后，为完成该次咨询所必需的部分记录会向该服务人员开放；',
          '获得您的单独授权或法律法规要求时。',
        ],
      },
      {
        heading: '五、您的权利',
        paragraphs: [
          '您可以在「我的」页面导出您的全部记录，或注销账号。注销后账号进入 30 天冷静期，冷静期结束后数据将被永久删除。',
          '您也可以随时通过「反馈与需求」联系我们，对本政策提出意见或行使相关权利。',
        ],
      },
      {
        heading: '六、未成年人保护',
        paragraphs: [
          '本应用面向具备完全民事行为能力的成年人。我们不会主动收集未成年人的个人信息，若发现相关情况将及时删除。',
        ],
      },
      {
        heading: '七、政策更新',
        paragraphs: [
          '本政策如有更新，我们会在本页面公示更新后的版本与生效日期。继续使用本应用即表示您接受更新后的政策。',
        ],
      },
    ],
  },
  terms: {
    title: '用户协议',
    updatedAt: '2026 年 11 月 28 日',
    intro:
      '本协议是您与不干眼星球（以下简称「本应用」）之间关于使用本应用所订立的协议。开始使用本应用即表示您已阅读并同意本协议。',
    sections: [
      {
        heading: '一、服务内容',
        paragraphs: [
          '本应用提供干眼症状记录、护理打卡、趋势与周报生成等功能，并支持用户与经平台认证的服务人员进行异步咨询。',
          '本应用是健康信息记录与自我管理工具，不提供医疗诊断、处方或治疗方案。',
        ],
      },
      {
        heading: '二、使用规范',
        paragraphs: ['您在使用本应用时应当遵守以下规范：'],
        bullets: [
          '不得发布违反法律法规或侵犯他人合法权益的内容',
          '不得利用本应用从事商业营销、诈骗等违法活动',
          '不得恶意干扰平台运行或批量调用接口',
          '提供的联系方式应真实有效，以便我们为您提供必要的服务',
        ],
      },
      {
        heading: '三、健康声明',
        paragraphs: [
          '本应用记录的健康信息及生成的报告、图表仅供您本人参考，不能替代执业医师的面对面诊疗意见。',
          '如您出现视力突然下降、剧烈眼痛、视野缺损等紧急症状，请立即前往医疗机构就诊，不要依赖本应用的信息。',
          '通过咨询服务获取的沟通内容不构成诊疗建议。',
        ],
      },
      {
        heading: '四、积分与服务',
        paragraphs: [
          '积分用于记录本应用的活跃程度，并作为咨询服务消耗的单位。积分规则由本应用统一制定并在相应页面明示。',
          '服务人员对您的回复完成后进入待结算状态，经您确认后相应积分方会划转至服务人员账户。',
        ],
      },
      {
        heading: '五、知识产权',
        paragraphs: [
          '本应用的界面设计、程序代码、文字内容及标识的知识产权归本应用权利人所有，未经许可不得复制、修改或用于商业用途。',
        ],
      },
      {
        heading: '六、协议变更与终止',
        paragraphs: [
          '本应用可能不时更新本协议。更新后的协议将在本页面公示。',
          '若您严重违反本协议或法律法规，本应用有权中止向您提供服务。',
        ],
      },
      {
        heading: '七、联系我们',
        paragraphs: [
          '如您对本协议有任何疑问，可通过「我的 → 反馈与需求」与我们联系。',
        ],
      },
    ],
  },
}

export default function AgreementPage() {
  const rawType = (Taro.getCurrentInstance() as any)?.router?.params?.type
  const type: AgreementType = rawType === 'terms' ? 'terms' : 'privacy'
  const content = CONTENT[type]

  const handleBack = useCallback(() => {
    const pages = Taro.getCurrentPages()
    if (pages.length > 1) {
      Taro.navigateBack()
    } else {
      Taro.switchTab({ url: '/pages/mine/index' })
    }
  }, [])

  return (
    <View className='agree'>
      <View className='agree-head'>
        <Text className='agree-back' onClick={handleBack}>
          ‹ 返回
        </Text>
        <Text className='t-title agree-title'>{content.title}</Text>
        <Text className='t-caption agree-updated'>更新于 {content.updatedAt}</Text>
      </View>

      <View className='agree-body'>
        <Text className='t-body agree-intro'>{content.intro}</Text>

        {content.sections.map((section) => (
          <View className='agree-section' key={section.heading}>
            <Text className='t-title agree-section-title'>{section.heading}</Text>

            {section.paragraphs.map((p, i) => (
              <Text className='t-body agree-para' key={`p-${i}`}>
                {p}
              </Text>
            ))}

            {section.bullets && (
              <View className='agree-list'>
                {section.bullets.map((b, i) => (
                  <View className='agree-list-item' key={`b-${i}`}>
                    <View className='agree-dot' />
                    <Text className='t-body agree-list-text'>{b}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        ))}

        <View className='agree-foot'>
          <Text className='t-caption'>
            本应用不提供医疗诊断、处方或治疗建议。如有健康疑问，请咨询执业医师。
          </Text>
        </View>
      </View>
    </View>
  )
}
